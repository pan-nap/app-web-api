# hs-trtc

腾讯云 TRTC 音视频通话 UTS 插件。Android 侧由 Kotlin 桥接类 `TRTCBridge.kt` 封装 `LiteAVSDK_Professional`，视频界面自研（不依赖 TRTC 自带 UI）：两个窗口（主画面 + 画中画）、大小窗切换，配合 [hs-trtc-floating](../hs-trtc-floating/readme.md) 做跨页面悬浮窗。

| 平台    | 支持     | 说明                                                                            |
| ------- | -------- | ------------------------------------------------------------------------------- |
| Android | 是       | `TRTCBridge.kt` + `LiteAVSDK_Professional:13.3.0.20247`（arm64-v8a，minSdk 24） |
| iOS     | 否（桩） | `app-ios/index.uts` 注释即「暂未实现，所有方法返回空值」                        |
| 鸿蒙    | 否（桩） | 同上                                                                            |
| Web     | 否       | 未提供实现                                                                      |

> iOS / 鸿蒙只保留了同名 API 与类型定义（保证跨平台编译），调用不会产生任何媒体能力。业务侧必须按平台判断，不要以为「调了就能用」。

## 安装与依赖

1. 首次本地编译前先跑一次脚本拉取原生依赖并解出 `classes.jar`（AAR 已存在会自动跳过）：

```bash
uni_modules/hs-trtc/scripts/init-libs.bat   # Windows
sh uni_modules/hs-trtc/scripts/init-libs.sh # macOS / Linux
```

产物：`utssdk/app-android/libs/LiteAVSDK_Professional-13.3.0.20247.aar` 与 `libs/classes.jar`。

2. `utssdk/app-android/config.json` 已声明：

```json
{ "abis": ["arm64-v8a"], "minSdkVersion": 24, "dependencies": ["com.tencent.liteav:LiteAVSDK_Professional:13.3.0.20247"] }
```

3. `utssdk/app-android/AndroidManifest.xml` 已声明权限：INTERNET、ACCESS_NETWORK_STATE、ACCESS_WIFI_STATE、RECORD_AUDIO、MODIFY_AUDIO_SETTINGS、BLUETOOTH、CAMERA、READ_PHONE_STATE、READ/WRITE_EXTERNAL_STORAGE、SYSTEM_ALERT_WINDOW，以及 `android.hardware.camera.autofocus` feature。

4. **运行时权限（相机/麦克风）插件不申请**，由宿主页面按项目既有流程处理。无相机权限时进房不会崩，但不会有画面。

## 快速开始

```ts
// #ifdef APP
import { TrtcService, CallStatusConst } from "@/uni_modules/hs-trtc";
// #endif

// 1. 先注册回调（单槽：后注册覆盖先注册）
TrtcService.onStatusChange((status) => {
	if (status === CallStatusConst.Connected) {
		cameraOn.value = true;
		micOn.value = TrtcService.isLocalMicOn();
	}
});
TrtcService.onRemoteUserEnter((userId) => {
	remoteUserId.value = userId;
});
TrtcService.onRemoteUserLeave((userId) => {
	if (remoteUserId.value === userId) remoteUserId.value = "";
});
TrtcService.onUserVideoAvailable((userId, available) => {
	remoteVideoAvailable.value = available;
});
TrtcService.onError((code, msg) => {
	console.error("TRTC", code, msg);
});

// 2. 进房
TrtcService.enterRoom({
	sdkAppId: rtc.SDKAppID,
	userId: rtc.userId,
	userSig: rtc.userSig,
	roomId: Number(userStore.info.roomId)
});

// 3. 绑定渲染容器（uvue 页面用 UniElement）
TrtcService.setLocalVideoElement(mainContainer.value);
TrtcService.setRemoteVideoElement(remoteUserId.value, remoteElement.value);

// 4. 离开
TrtcService.leaveRoom();
```

完整用法见 `page_room/room/index.uvue`。

## TrtcConfig

| 字段     | 类型   | 说明                         |
| -------- | ------ | ---------------------------- |
| sdkAppId | number | 腾讯云 TRTC 应用标识         |
| userId   | string | 进房用户标识                 |
| userSig  | string | 进房签名（服务端下发）       |
| roomId   | number | 音视频房间号，**必须是数字** |

## 常量

| CallStatusConst | 值  | 含义   |
| --------------- | --- | ------ |
| Idle            | 0   | 空闲   |
| Connecting      | 1   | 进房中 |
| Connected       | 2   | 已进房 |
| Disconnected    | 3   | 已断开 |

## API

回调注册（**均为单槽，后注册覆盖先注册**）：

| 方法                                                    | 触发时机                                    |
| ------------------------------------------------------- | ------------------------------------------- |
| `onStatusChange(cb: (status) => void)`                  | 连接状态变化                                |
| `onRemoteUserEnter(cb: (userId) => void)`               | 远端用户进房（SDK `onRemoteUserEnterRoom`） |
| `onRemoteUserLeave(cb: (userId) => void)`               | 远端用户离房（SDK `onRemoteUserLeaveRoom`） |
| `onUserVideoAvailable(cb: (userId, available) => void)` | 远端视频可用性变化，可用后才有画面          |
| `onError(cb: (code, msg) => void)`                      | 进房失败、离房异常等                        |

功能方法：

| 方法                                                             | 返回    | 说明                                                                              |
| ---------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------- |
| `enterRoom(config)`                                              | void    | 进房；内部先置 Connecting，成功回调后置 Connected                                 |
| `leaveRoom()`                                                    | void    | 离房；等原生 `onExitRoom`（最多 3s）后 destroy 并**清空回调**                     |
| `switchCamera(enable)`                                           | void    | **开关摄像头**（不是切换前后摄像头）；开启后会重新绑定本地预览                    |
| `toggleCamera()`                                                 | void    | **切换前后摄像头**                                                                |
| `switchMicrophone(enable)`                                       | void    | 开关麦克风（静音不停止采集）                                                      |
| `getCurrentStatus()`                                             | number  | 当前状态（CallStatusConst）                                                       |
| `isLocalCameraOn()` / `isLocalMicOn()`                           | boolean | 本地摄像头/麦克风开关状态                                                         |
| `setLocalVideoView(view)` / `setRemoteVideoView(userId, view)`   | void    | 直接传 Android `ViewGroup`（原生页面/Native 混合场景）                            |
| `setLocalVideoElement(el)` / `setRemoteVideoElement(userId, el)` | void    | 传 `UniElement`，内部 `getAndroidView<ViewGroup>()` 提取（**uvue 页面用这两个**） |

## 状态流转

```
enterRoom() → Connecting → (onEnterRoom result >= 0) → Connected
             ↓ 失败
        Disconnected + onError(code, msg)

leaveRoom() → Disconnected（立即通知）→ 等 onExitRoom → destroy → 清空回调
                                └─ 3s 未回调则强制 destroy
```

**离房后回调会被清空**：`leaveRoom()` 完成（或超时）后 `_callbacksRegistered = false` 且全部回调置 null，**下一次通话前必须重新注册所有回调**，否则收不到任何事件。

## 注意事项

- **回调是全局单槽静态字段**（`_onStatusChange = callback`），没有 off 方法：重复注册会覆盖，页面卸载也不会自动注销。换页面时由新页面重新注册覆盖即可；不要在多个页面同时期望收到同一回调。
- **`roomId` 必须是 number**：后端给的房间号是字符串时（如 `"000035"`）转数字会丢前导零，且 `roomId` 只用于进房匹配、**不要反推业务房间号**；需要保真的业务 ID 请另外用字符串字段传递（本项目历史上踩过前导零丢失导致前后端状态矛盾的坑）。
- **`switchCamera(enable)` ≠ `toggleCamera()`**：前者是摄像头开关（`setLocalVideoEnabled`），后者是前后摄像头切换。页面上的「开/关摄像头」与「切换前后置」是两个不同按钮。
- **进房会把本地音视频重置为开启**：`enterRoom` 内部把 `_localCameraOn/_localMicOn` 置 true。用户上一通关了摄像头，新一通进房后仍然是有画面的，若需保持关闭状态要在 Connected 回调里自己调 `switchCamera(false)`。
- **麦克风静音不停止采集**：`switchMicrophone(false)` 只 `setLocalAudioMuted(true)`。
- **解绑容器不等于关摄像头**：`setLocalVideoElement(null)` 只移除渲染容器引用（`removeLocalViewFromParent`），采集仍在继续——这是为了支持「离开页面但通话继续」（悬浮窗）。
- **容器绑定时机**：`onEnterRoom` 成功后插件会立刻按已保存的本地容器启动预览；页面应先 `setLocalVideoElement()` 再 `enterRoom()`（本项目 `bindLocalPreview()` 就是这么做的），否则进房瞬间无画面，需要等下一次重绑。
- **插件自己注册了 Activity 生命周期**（`onAppActivityResume` / `onAppActivityDestroy`）：Activity 重建回前台且状态为 Connected 时自动重新绑定本地预览；Activity destroy 时只释放容器引用，不打断跨页面通话。业务侧不要重复处理这两件事。
- **离房期间拒绝进房**：`_exitPending` 为 true 时再 `enterRoom()` 会触发 `onError(-1, "正在离开房间，请稍后重试")` 并置 Disconnected，要等约 3s 或 onExitRoom 回调后再进。
- **只做媒体链路**：混流转码、房间业务状态这些走项目自己的接口层（如 `api/DoctorWebRtcController.uts`），插件不负责。
