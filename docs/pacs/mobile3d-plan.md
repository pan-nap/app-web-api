# 移动端 3D 阅片方案（mobile3d-plan）

> 关联总纲：[`PACS开发清单.md`](./PACS开发清单.md)。阶段方案固定七段：总览与约束 / 变更清单 / 实施顺序与依赖 / 验证方式 / 关键风险 / 已拒绝的备选方案 / 完成状态。

## 1. 总览与约束

**目标**：移动端（先 H5 验证）实时拖拽旋转查看 CT 3D 体积渲染。

**路线**：App 用 `<web-view>` 承载 Web 端的移动精简 3D 页，复用 Cornerstone3D 体渲染与 `pacsVolumeOrbitTool` 的触摸轨道旋转。不在 uni-app x 原生层自写体渲染。

**约束**：

- 不改动 Web 三栏工作站 `PacsDiagnosticWorkspace.vue`，避免回归已验收的 3D 行为；
- 不做原生 DICOM 解码（维持既有边界）；
- 移动端本期只做 3D，不做 MPR / 测量 / 批注；
- 先完成 H5 验证并拿到手机实测结论，再决定是否接入 App 与是否补后端 GLB 路线。

## 2. 变更清单

### Step 1 · H5 验证（已完成）

| 文件                                                                          | 改动                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/web/src/views/pacs/mobile3d/index.vue`（新增）                      | 全屏移动 3D 页：Cornerstone 初始化、`/sf-web/pacs/studies/:uid` 取检查、选最大序列、`createAndCacheVolumeFromImages` + `volume.load()` 流式加载与进度、单 `VOLUME_3D` 视口、斜视相机、`VolumeOrbitTool` 绑定（Primary + Wheel）、双指捏合改 `parallelScale`、ResizeObserver 驱动 `engine.resize`、token 从 URL fragment 注入并清理 |
| `packages/web/src/views/pacs/mobile3d/volumeCamera.ts`（新增）                | 斜视初始相机与包围球 `parallelScale`，与工作站同算法但独立文件，避免耦合                                                                                                                                                                                                                                                           |
| `packages/web/src/views/pacs/mobile3d/pacs3dParams.ts`（新增）                | 纯函数：query/fragment 解析、序列选择、层序排序、进度钳制、文案                                                                                                                                                                                                                                                                    |
| `packages/web/src/views/pacs/mobile3d/__tests__/pacs3dParams.spec.ts`（新增） | 14 项单测覆盖参数解析、token 清理、序列回退、层序与进度                                                                                                                                                                                                                                                                            |
| `packages/web/src/router/route.ts`（修改）                                    | 新增独立路由 `/pacs-3d`，`requiresAuth: false`（WebView 内无后台登录态，token 走 fragment）                                                                                                                                                                                                                                        |

### Step 2 · App 接入（待决策，未实施）

| 文件                                            | 改动                                                                 |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| `packages/app/pages/pacs/mobile3d.uvue`（新增） | `<web-view>` 承载，`onLoad` 拼 `pacs3dUrl?studyUid=..` + `#token=..` |
| `packages/app/pages.json`                       | 注册页面                                                             |
| `packages/app/pages/pacs/viewer.uvue`           | 增加「三维」入口，< 2 层时禁用                                       |
| `packages/app/config.json`                      | 增加 `pacs3dUrl` 配置项                                              |

## 3. 实施顺序与依赖

1. Step 1 全部落地 → `type-check` + 全量单测；
2. 本地起后端（3001）与 web（8090），浏览器打开 `/pacs-3d?studyUid=<226层CT>#token=<jwt>` 实测；
3. 汇报 H5 结论，再决定 Step 2（App web-view）或补后端 GLB（表面重建）路线。

## 4. 验证方式

- `pnpm --filter hs-sf-web type-check`：通过；
- `pnpm --filter hs-sf-web test:run`：11 文件 / 78 用例全绿（原 64 + 新增 14）；
- 浏览器实测（localhost:8090，手机纵向视口约 448×687）：226 层真实胸部 CT，体积加载完成、解剖结构可见、真实鼠标拖拽可旋转、控制台 0 error / 0 warning、`location.hash` 已清空无 token 残留。

## 5. 关键风险

| 风险                 | 说明                                                      | 处理                                                                                      |
| -------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 手机 WebGL 内存      | 226 层 ≈ 118MB 纹理，低端机可能 OOM                       | 先看手机实测；必要时加层数上限/降采样或改走后端 GLB                                       |
| 加载耗时             | 桌面约 20–40s，手机 + 局域网更久                          | 已有流式进度条，非阻塞                                                                    |
| token 传递           | WebView 无后台登录态                                      | fragment 注入 → 写入 `systemStore` → 立即 `replaceState` 清理                             |
| Cornerstone 画质叠层 | 5.19 的 fidelityIndicator 会压在顶部按钮上（红字 + 彩点） | 移动页 `coreInit({ dangerouslyDisableFidelityIndicator: true })` 关闭，不影响交互期降采样 |
| 双指缩放             | 内置 `ZoomTool` 在 volume viewport 上实际不缩放           | 页面自行监听双指距离改 `parallelScale`                                                    |

## 6. 已拒绝的备选方案

- **后端 dcmjs 重建体积 + Marching Cubes 出 GLB**：满足移动端流畅加载，但只输出表面网格、丢失内部结构，且需新增异步生成管线；用户定位为「形态展示/沟通」，故不作为首选，保留为手机性能不达标时的兜底。

> **2026-12-12 更新（推翻）**：该结论已被 [`plans/20261212-mobile3d-volume.md`](./plans/20261212-mobile3d-volume.md) 推翻——GLB 只能看体表、无窗宽窗位，不满足「看骨骼内部结构」的诉求；改为「后端降采样 Uint8 体数据 + 前端 three.js 光线投射真体渲染」，GLB 链路降为兜底。

- **后端输出 turntable PNG 序列**：视觉是体渲染且最轻，但只能水平切帧，无法自由上下旋转。
- **UTS 原生体渲染插件**：Kotlin/Swift + OpenGL/SceneKit 自写，工期与维护成本远超边界。
- **给 `PacsDiagnosticWorkspace.vue` 加 mobile 参数复用三栏页**：核心文件耦合批注/报告/工具组，回归风险高。

## 7. 完成状态

- [x] Step 1：Web 移动 3D 页 + 路由 + 14 项单测；type-check 与 78 项单测通过
- [x] Step 1：浏览器 H5 实测通过（渲染、旋转、进度、token 清理、无报错）
- [ ] 手机真机（同网段访问 8090）实测性能与内存
- [ ] Step 2：App `<web-view>` 接入（待确认）
- [ ] 备选：后端 GLB 表面重建管线（仅在手机 WebGL 不达标时启用）
- [x] 移动端真体渲染（`/volume` + three.js 光线投射，取代 GLB 页面）：已完成本地落地与浏览器验证，详见 [`plans/20261212-mobile3d-volume.md`](./plans/20261212-mobile3d-volume.md)；手机真机帧率/内存与 App `<web-view>` 接入待验
