# hs-trtc-floating

TRTC 悬浮视频窗插件，依赖 [hs-trtc](../hs-trtc/readme.md)。用 Android `WindowManager` 把当前通话画面（本地或远端）挂到一个可拖动的悬浮窗里，用于「离开通话页面但通话继续」的场景。

| 平台    | 支持     | 说明                                                      |
| ------- | -------- | --------------------------------------------------------- |
| Android | 是       | `WindowManager` + `TYPE_APPLICATION_OVERLAY`（minSdk 24） |
| iOS     | 否（桩） | 「iOS 暂未实现悬浮窗，所有方法返回空值」                  |
| 鸿蒙    | 否（桩） | 同上                                                      |
| Web     | 否       | 未提供实现                                                |

依赖关系：`package.json` 的 `uni_modules.dependencies` 已声明 `hs-trtc`，装插件时**必须先有 hs-trtc**，否则 `setFloatVideoSource` 找不到宿主服务。

权限：`utssdk/app-android/AndroidManifest.xml` 已声明 `android.permission.SYSTEM_ALERT_WINDOW`。Android 6.0+ 该权限**没有运行时弹窗**，只能跳系统设置页由用户手动打开，插件负责跳转与授权后自动补显示。

## 快速开始

```ts
// #ifdef APP
import { FloatWindowService, FloatWindowStatusConst, checkFloatPermission, setFloatVideoSource } from "@/uni_modules/hs-trtc-floating";
// #endif

// 1. 设置画面来源：true = 本地摄像头，false = 指定远端用户
setFloatVideoSource(true);
// setFloatVideoSource(false, remoteUserId.value);

// 2. 显示（无权限时插件自动跳系统设置页，授权回到 App 后自动补显示）
FloatWindowService.show();

// 3. 判断是否真的显示了（show 是异步授权流程，返回值不代表结果）
const showing = FloatWindowService.getStatus() === FloatWindowStatusConst.Showing;

// 4. 隐藏 / 销毁
FloatWindowService.hide();
FloatWindowService.destroy();
```

项目内真实用例见 `page_room/room/index.uvue`（`showFloatingWindow` / `updateFloatingVideoSource` / `restorePageVideos`）。

## 模块级函数

| 函数                                          | 返回    | 说明                                                                           |
| --------------------------------------------- | ------- | ------------------------------------------------------------------------------ |
| `setFloatVideoSource(isLocal, remoteUserId?)` | void    | 设置悬浮窗画面来源：`true` 本地、`false` 指定远端用户；显示中会先解绑再重绑    |
| `checkFloatPermission()`                      | boolean | 是否已获得悬浮窗权限（`Settings.canDrawOverlays`）                             |
| `requestFloatPermission()`                    | void    | 打开本应用的悬浮窗权限设置页                                                   |
| `bringActivityToFront()`                      | void    | 把当前 Activity 带回前台（`FLAG_ACTIVITY_REORDER_TO_FRONT`），点悬浮窗回App 用 |

## FloatWindowService

| 方法            | 说明                                                                                |
| --------------- | ----------------------------------------------------------------------------------- |
| `onShow(cb)`    | 注册显示回调（单槽）；**只在 `addView` 成功后**触发                                 |
| `onHide(cb)`    | 注册隐藏回调（单槽）                                                                |
| `onClick(cb)`   | 注册点击回调（单槽），拖动手势位移 < 20px 时触发                                    |
| `show(config?)` | 显示悬浮窗；无权限时跳系统设置页并在 Activity resume 后自动重试；已在显示则直接返回 |
| `hide()`        | 解绑画面 + 移除窗口，成功时触发 `onHide`                                            |
| `destroy()`     | 移除窗口 + 注销 Activity 生命周期监听 + 清空所有回调，状态置 `Destroyed`            |
| `getStatus()`   | 当前状态：`Hidden`(0) / `Showing`(1) / `Destroyed`(2)                               |

`FloatWindowConfig`：

| 字段   | 类型   | 说明                     |
| ------ | ------ | ------------------------ |
| width  | number | 悬浮窗宽度，**单位像素** |
| height | number | 悬浮窗高度，**单位像素** |
| x      | number | 横坐标，像素             |
| y      | number | 纵坐标，像素             |

不传 `config` 时沿用上次位置与尺寸；首次默认 120dp × 160dp、坐标 (50, 100)。

## 内置行为

- **权限流程全自动**：`show()` 发现无权限 → 打开系统设置页 → 用户返回 App 触发 Activity resume → 自动重试显示并触发 `onShow`。
- **窗口被系统移除后自愈**：Activity resume 时若窗口还标着 `Showing` 但已脱离 parent，会重新 `addView` 并重绑画面；Activity destroy 时若窗口已脱离 parent，会先隐藏并记住「待恢复」，下次 resume 再补显示。
- **拖动手势**：`ACTION_DOWN` 记录起点，`ACTION_MOVE` 更新 `params.x/y` 并写回内部坐标，`ACTION_UP` 位移 < 20px 视为点击。
- **画面绑定**：内部调用 `TrtcService.setLocalVideoView` / `setRemoteVideoView` 把窗口的 `FrameLayout` 当作渲染容器；隐藏/销毁/换源时会先解绑。

## 注意事项

- **只有 Android 有实现**：iOS / 鸿蒙是返回空值的桩，`getStatus()` 恒为初始值。业务必须平台判断。
- **只允许一个实例**：`show()` 时若已是 `Showing` 直接返回，不会重复 `addView`，也不会重复触发 `onShow`。
- **`show()` 的返回值/调用完成 ≠ 已显示**：授权是异步的。判断是否成功请看 `getStatus() === Showing` 或等 `onShow` 回调。
- **坐标/尺寸是像素**：插件不做 dp、rpx 换算。需要 dp → px 时自己乘 density（如 `uni.getSystemInfoSync().pixelRatio` 或 `screenWidth` 推导），传错了窗口会跑到屏幕外。
- **import 即注册生命周期**：文件底部有 `registerFloatLifecycle()`，模块一加载就注册了 Activity resume/destroy 监听。不用了必须 `destroy()`（会注销监听并清空回调），否则 Activity 销毁后仍持有窗口引用。
- **回调用 `onShow/onHide` 判断状态**：`hide()` 只在真的隐藏成功（`floatHide()` 返回 true）时才触发 `onHide`；本来就是 `Hidden` 时静默返回。
- **换画面要自己通知**：主画面/画中画交换后必须重新 `setFloatVideoSource()`，否则悬浮窗还显示旧来源（本项目 `updateFloatingVideoSource()`）。
- **不要与页面抢渲染容器**：悬浮窗显示期间不要再对页面容器调用 `setLocalVideoElement` / `setRemoteVideoElement`，两边会互相抢同一路视频（本项目 `applyVideoLayout()` 里先判断 `FloatWindowService.getStatus()`）。
- **TRTC 掉线不会自动关窗**：`CallStatus.Disconnected` 时要自己 `hide()`，插件只负责窗口 UI，不订阅 TRTC 状态。
- **`destroy()` 后回到 `Destroyed` 状态**：再要显示得重新 `show()`（内部会重新注册生命周期），`getStatus()` 不会自动回到 `Hidden`。
