# PACS 问题与坑点库（唯一数据本体）

> 维护规范见 [`../SKILL.md`](../SKILL.md)。本文件 = **PACS 子系统全部问题（BUG）与坑点（P-xx）**，一处维护。
> 上层导航：[`docs/pacs/PACS开发清单.md`](../../../../docs/pacs/PACS开发清单.md)（总纲）｜ 阶段方案：[`p5-plan.md`](../../../../docs/pacs/p5-plan.md)。
> 其他子系统按同构新建（如 `emr.md`），互不混放。

## 1. 已知问题（BUG）台账

### 1.1 使用说明与枚举

- 每条必须具备：`现象 / 根因(文件:符号) / 影响 / 状态 / 验收方式`，缺字段不入表。
- 证据以「文件:符号」为主、行号为辅；符号消失才需复核。
- 修复后更新 `状态` 并附验收命令/结果；P1 级未关闭不得标记阶段完成。
- **状态**：`OPEN` / `IN_PROGRESS` / `FIXED`（已修待验）/ `VERIFIED` / `WONTFIX`（需说明）
- **严重度**：`S1 致命`（数据/安全/不可用）/ `S2 严重`（核心功能受损）/ `S3 一般`（可绕过）/ `S4 轻微`
- **优先级**：`P1 上线阻塞` / `P2 高` / `P3 中` / `P4 低`

### 1.2 问题清单

| ID      | 标题                                                           | 模块        | 严重度 | 优先级 | 状态 | 根因（文件:符号）                                                                                            | 影响                                          | 验收方式                                                                       |
| ------- | -------------------------------------------------------------- | ----------- | ------ | ------ | ---- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------ |
| BUG-001 | MPPS 孤儿记录：删工作单后残留指向已删 worklist 的 MPPS         | 工作流/数据 | S2     | P1     | OPEN | `pacsSchema.js` 的 `pacs_mpps.worklist_id` 无索引/外键；`PacsWorkflowService.deleteWorklist` 不校验关联 MPPS | 审计取证失真、脏数据累积                      | 迁移加 `idx_worklist_id` + `ON DELETE RESTRICT`，删除保护测试通过（P5 Step 1） |
| BUG-002 | MPPS 基于 `dcmjs-dimse@0.3.4`，非临床生产库                    | 工作流      | S2     | P2     | OPEN | `MppsServer` + `backend/package.json`                                                                        | 长稳/并发/兼容性风险，无维护承诺              | 完成生产适用性评估或替换（P5 Step 1 附评估结论）                               |
| BUG-003 | 压缩传输语法影像预览返回 415                                   | 预览/移动端 | S2     | P2     | OPEN | `PacsPreviewService` 仅接受未压缩 8/16 位 MONOCHROME                                                         | 真实模态（JPEG Lossless/J2K）移动端预览不可用 | 服务端转码或客户端 codec，压缩语法验证通过                                     |
| BUG-004 | `.env` 旧 JWT/Orthanc 凭据仍存于 Git 历史                      | 安全        | S1     | P1     | OPEN | 停止跟踪前已提交                                                                                             | 凭据泄露风险                                  | 按组织流程处理历史泄露并轮换（P5 Step 3）                                      |
| BUG-005 | 禁止运行后端全量测试套件                                       | 测试        | S2     | P2     | OPEN | 多测试触碰共享影像库                                                                                         | 无 CI、回归靠逐文件手跑                       | 引入隔离测试库/临时 schema，恢复可全量运行                                     |
| BUG-006 | 无 `/metrics` 指标端点与告警                                   | 运维        | S2     | P2     | OPEN | 后端仅 console 日志（`routes/health.js` 无指标）                                                             | 生产无法监控/告警                             | 新增指标端点 + 告警规则，可采集可触发（P5 Step 5）                             |
| BUG-007 | AET 不一致：`MPPS_AE_TITLE` 默认 `HS_MPPS` ≠ Orthanc `HS_PACS` | 工作流/配置 | S2     | P2     | OPEN | `config/workflow.js` 与 `orthanc/orthanc.json`                                                               | 真实设备联调易踩、MPPS 回写失败               | 统一配置并真实设备联调验证（P5 Step 2/6）                                      |
| BUG-008 | GSPS 对 Cobb/CircleROI/Probe/Crosshairs 静默跳过               | 标准批注    | S2     | P2     | OPEN | `DicomAnnotationService` 对不支持工具返回 skipped                                                            | UI 可绘制但无法导出，静默数据丢失             | UI 禁用未支持工具或显式提示不可导出                                            |
| BUG-009 | CORS 全开放                                                    | 安全        | S2     | P3     | OPEN | `backend/src/index.js` `cors()` 默认放行                                                                     | 跨域策略过宽                                  | 收敛白名单并回归（P5 Step 3）                                                  |
| BUG-010 | 种子脚本弱口令无环境闸门                                       | 安全        | S2     | P2     | OPEN | `scripts/seedPacsUsers.js`（123456）                                                                         | 误跑生产即后门账号                            | 加 `NODE_ENV==='production'` 拒绝 + 确认参数（P5 Step 3）                      |
| BUG-011 | 备份/恢复零测试且需停机                                        | 运维        | S2     | P2     | OPEN | `scripts/backupPacs.js` / `restorePacs.js`                                                                   | 灾难时恢复失败风险                            | 补恢复成功路径测试 + 演练记录（RTO/RPO）（P5 Step 4）                          |
| BUG-012 | 工作流默认关闭、Web 无工作单 UI                                | 工作流/前端 | S3     | P3     | OPEN | `config/workflow.js` 默认 false；web 无 worklist 页面                                                        | MWL 无法在界面操作                            | 增加开关说明与最小工作单 UI（或明确不做）（P5 Step 6）                         |

### 1.3 新增问题模板

```markdown
| BUG-0NN | 标题 | 模块 | S? | P? | OPEN | `文件:符号` | 影响 | 验收方式 |
```

详版：

```markdown
### BUG-0NN 标题

- 现象：
- 复现步骤：
- 根因（文件:符号）：
- 影响：
- 修复方案：
- 验收方式 / 命令：
- 记录日期：2026-MM-DD
- 关联：P-P?-NN / p5-plan Step N / 里程碑
```

## 2. 坑点（已解，供复用）

### 2.1 症状速查表

| ID      | 症状关键词                                     | 一句话根因                                                            | 里程碑 | 关联    |
| ------- | ---------------------------------------------- | --------------------------------------------------------------------- | ------ | ------- |
| P-P2-01 | Orthanc UID 当 REST 路径 404 / 查不到          | DICOM UID 不能直接当 REST ID，需 `/tools/lookup` 映射内部 ID          | P2     | —       |
| P-P3-01 | 加认证后阅片影像 401                           | Cornerstone wadouri 走独立 XHR，需 `beforeSend` 注入 `Authorization`  | P3     | —       |
| P-P3-02 | 改角色后旧 token 仍带旧权限                    | 角色不入 JWT，`requireRole` 每次以库为准                              | P3     | —       |
| P-P3-03 | 删工作单后 MPPS 残留 / 孤儿                    | `pacs_mpps.worklist_id` 无索引外键，`deleteWorklist` 不校验           | P3     | BUG-001 |
| P-P3-04 | 压缩传输语法影像预览 415                       | `PacsPreviewService` 仅接受未压缩 8/16 位 MONOCHROME                  | P3/P4  | BUG-003 |
| P-P4-01 | three 着色器首帧全黑 / `gl_FragColor` 未声明   | 显式传 `glslVersion: GLSL3` 时 three 不注入 `pc_fragColor` 声明       | P4     | —       |
| P-P4-02 | `quality=high` 体数据反而比 normal 更小更糊    | 体素超限后整体步长 ×2，破坏分辨率单调性                               | P4     | —       |
| P-P4-03 | 调窗后整块体积变灰 / 空气不透明                | `clamp(scalar, lo, hi)` 把低于窗下限的体素钳到窗底颜色                | P4     | —       |
| P-P4-04 | 拖拽/缩放规律性顿挫、一帧跑几十个 rAF 回调     | tick 内句柄已清零再调 `controls.update()`，阻尼期同步 change 又排一帧 | P4     | —       |
| P-P4-05 | 滚轮缩放发卡、拖完画面一直糊、释放后再无全质量 | 滚轮逐事件同步重渲染；降采样释放只监听 mouseup/touchend               | P4     | —       |

### 2.2 坑点详情

#### P-P2-01 · Orthanc UID 不能直接当 REST 标识

- 症状：用 DICOM UID 拼 `/instances/<uid>` 等路径返回 404 或空。
- 根因：Orthanc 原生 REST 用**内部 ID**，与 DICOM UID 不同。
- 正确写法：先 `/tools/lookup` 把 UID 映射为内部 ID 再请求；`/tags?simplify` 取扁平关键字；`/metadata/*` 返回纯文本。
- 边界：仅 Orthanc 后端；`mini` 后端按自建 UID 索引。
- 关联：`PACS开发清单.md` 附录 B。

#### P-P3-01 · 阅片影像 XHR 未带 JWT

- 症状：`/pacs/*` 加认证后，Cornerstone 影像加载 401。
- 根因：wadouri loader 走独立 XHR，不经过统一请求封装 `Utils.useRequest`。
- 正确写法：在 loader 的 `beforeSend` 手动注入 `Authorization`。
- 边界：仅 wadouri 图像加载链路。
- 关联：`PACS开发清单.md` 附录 B。

#### P-P3-02 · 角色不放进 JWT

- 症状：改了数据库角色后，旧 token 仍按旧角色放行/拒绝。
- 根因：角色若写进 JWT，改权后旧 token 带旧角色。
- 正确写法：角色不入 JWT；`requireRole` 每次从库读取、以库为准（禁用账号拒绝、admin 放行）。
- 关联：`PACS开发清单.md` 附录 B。

#### P-P3-03 · 删工作单后 MPPS 孤儿

- 症状：`pacs_mpps` 存在指向已删 worklist 的记录，审计取证失真。
- 根因：`pacs_mpps.worklist_id` 无索引/外键；`PacsWorkflowService.deleteWorklist` 不校验关联 MPPS；`CREATE TABLE IF NOT EXISTS` 不 retrofit 现有库。
- 正确写法：事务内锁父单并拒绝删除关联记录；迁移加 `idx_worklist_id` + `ON DELETE RESTRICT`；补删除保护测试。
- 关联：BUG-001 / P5 Step 1。

#### P-P3-04 · 压缩传输语法预览 415

- 症状：真实模态（JPEG Lossless / J2K 等压缩语法）影像，移动端 PNG 预览返回 415。
- 根因：`PacsPreviewService` 仅接受未压缩 8/16 位 MONOCHROME。
- 正确写法（待落地）：服务端转码为可预览灰度，或客户端引入对应 codec。
- 边界：CT 原始影像 / MPR / 3D 不受影响，仅 PNG 缩略预览降级。
- 关联：BUG-003。

#### P-P4-01 · three `ShaderMaterial` 传 `glslVersion: GLSL3` 反而丢片元输出

- 症状：体渲染页面首帧全黑，控制台 `ERROR: 0:NN: 'gl_FragColor' : undeclared identifier`；材质本身写作 GLSL3 语法（`sampler3D`、`texture()`、`textureSize()`）。
- 根因：three r187 `src/renderers/webgl/WebGLProgram.js`（约 L778-779）只在**未显式指定 `glslVersion`** 的分支注入 `out highp vec4 pc_fragColor;` 与 `#define gl_FragColor pc_fragColor`；显式传 `glslVersion: THREE.GLSL3` 会跳过这段注入，shader 里的 `gl_FragColor` 就无处可写。
- 正确写法：`ShaderMaterial` **不要传 `glslVersion`**，three 会自动生成 `#version 300 es` 并注入输出变量，`sampler3D` / `texture()` / `textureSize()` 照常可用，片元仍写 `gl_FragColor`。
- 边界：three 的 WebGL2 渲染器；若确实需要自定义 glsl 版本号，必须自己声明 `layout(location = 0) out vec4`，不能依赖 `gl_FragColor`。
- 关联：`packages/web/src/views/pacs/mobile3d/volumeRenderer.ts`、`plans/20261212-mobile3d-volume.md` Step 8。

#### P-P4-02 · 体素超限「整体步长 ×2」让高质量档更糊

- 症状：`GET /volume?quality=high` 返回 128×128×99 / 1.62MB，比 `normal` 的 171×171×99 / 2.90MB 更粗，画面反而更模糊。
- 根因：`planVolumeLayout` 初始步长由目标物理体素决定（high 2mm < normal 3mm），超体素上限后代码把**所有轴步长整体 ×2**，初始越细翻倍后越粗；两档之间没有「high 不劣于 normal」的单调性保证。
- 正确写法：单轴先 `Math.ceil(sourceSize / maxEdge)` 抬到合规，超体素预算时再**按原始 spacing 从粗到细轮转 `+1`** 逐步牺牲分辨率，直到落入预算；同时补「high 各轴分辨率 ≥ normal」的守卫测试。
- 边界：仅影响降采样规划；显示坐标系、`origin`/`axis*` 与前端相机不受影响。
- 关联：`packages/backend/src/services/pacs/volumeGeometry.js#planVolumeLayout`、`__tests__/pacsVolume.test.js`。

#### P-P4-03 · 窗宽窗位用 `clamp` 会把空气染成窗底颜色

- 症状：骨骼档把窗位调到 800 / 窗宽 400 后，整块体积变灰，软组织与空气都没被剔除，只有整体变暗。
- 根因：shader 里写 `texture(uLut, vec2(clamp(scalar, lo, hi), 0.5))`，低于窗下限的体素被钳到 `lo`，采样到该 HU 对应的不透明颜色，等于给空气和低密度组织上色。
- 正确写法：**下界剔除、上界饱和**——`scalar < lo` 直接返回 `vec4(0)` 整段跳过，只有 `scalar >= lo` 才采样，`scalar > hi` 时取 `hi` 处颜色做饱和；MIP 分支同理用 `visible = max(uMipThreshold, uWindow.x)`。LUT 保持全域恒定、滑窗只改采样区间，因此调窗零重建、零请求。
- 边界：适用于「8-bit 线性量化域 + LUT 前向映射」的体渲染；若改成把窗区间拉伸到整条 LUT，必须同步改 shader 采样坐标，否则颜色错位。
- 关联：`packages/web/src/views/pacs/mobile3d/volumeShader.ts`、`volumeLut.ts#windowScalarRange`。

#### P-P4-04 · rAF 循环里“先清句柄再 update”导致重复排帧、规律性顿挫

- 症状：拖拽/缩放时画面规律性一顿一顿（实测 21 帧 / 约 1s，p90 约 116ms，帧间隔在 16ms 与 116ms 之间跳），除这些偏帧外看起来帧率正常。
- 根因：自定义渲染循环在 `tick()` 开头把 `this.raf = 0`，随后调用 `controls.update()`；阻尼期 `update()` 会**同步派发** `change` → `requestRender()`，因为句柄已是 0，又排了一帧；`tick()` 末尾的 `if (damping) this.raf = requestAnimationFrame(this.tick)` 再排一帧并覆盖前一个句柄。于是每帧净增一个待执行回调，队列指数膨胀，且 `controls.update()` 一帧被调多次（阻尼被重复衰减），画面不规则跳跃。
- 诊断：包装 `window.requestAnimationFrame` 统计每帧回调个数——修复前实测一个显示帧内执行 **46** 个 rAF 回调；修复后为 1。
- 正确写法：渲染循环只保留**一个**排帧入口（如 `scheduleFrame()`），内部靠 `this.raf` 做幂等；tick 内需要续帧时调该入口，不能直接 `requestAnimationFrame`，也不能在句柄清零后让事件回调再排。
- 边界：适用于任何“rAF 循环 + 事件回调里 requestRender”的渲染器（three、自定义 WebGL、Canvas 2D 同构）；只在**兼有阻尼/惯性续帧**时最易触发（无惯性时末尾不会再排）。
- 关联：`packages/web/src/views/pacs/mobile3d/volumeRenderer.ts#tick`、`plans/20261212-mobile3d-volume.md` §7.1。

#### P-P4-05 · 滚轮缩放逐事件重渲染、降采样释放漏兜底

- 症状：① 触控板/滚轮缩放时明显发卡，一次捏合手势卡好几下；② 拖拽结束后画面一直停在很糊的状态，直到下一次拖拽结束或切工具才恢复；③ 偶尔在拖完很久后突然闪一下清晰。
- 根因：① 滚轮回调里直接 `setCamera()` + `render()`，没有按帧合并——触控板一次手势能发几十个 wheel 事件，等于几十次全分辨率体渲染；② 交互降采样的释放只挂了 `document` 的 `mouseup` / `touchend`（`{ once: true }`），`pointercancel`、指针在窗口外松开、窗口失焦/切标签页都不会触发，倍率就留在粗采样上；且两个监听互斥，没被命中的那只常驻，之后任意一次 `touchend` 会在无关时刻再写一次属性 + 全质量重渲染（就是那个“莫名闪一下”）。
- 诊断：wheel 事件连发 30 次，看 `drawArrays`/`drawElements` 调用数是否等于事件数（原来是 1:1，修复后应远小于）；再断言 `setCamera` 次数 ≤ 帧数。
- 正确写法：滚轮与拖拽都只入队（累加格数/位移），在**同一个 rAF** 里合并成一次 `setCamera` + 一次降采样 + 一次 `render`；释放改用 `window` 捕获阶段的 `pointerup` / `pointercancel` / `blur` + `visibilitychange(hidden)` 兜底，滚轮用「事件流空闲计时」（如 140ms）收尾；升清走阶梯（粗→半档→全质量）而不是一步到 1，避免大体积单帧突刺。
- 边界：适用于「事件流驱动 + 按需渲染」的所有体渲染入口（Cornerstone 的 `setProperties({ sampleDistanceMultiplier })`、three 的步数/分辨率旋钮同理）；如果渲染器本身带惯性循环（持续每帧渲染），合并入队不会降帧，瓶颈在 GPU 侧，需改降采样矩阵而不是调度。
- 关联：`packages/web/src/views/admin/pacs/pacsVolumeOrbitTool.ts`、`__tests__/pacsVolumeOrbitTool.interactivity.spec.ts`、`plans/20261212-desktop3d-interaction.md`。
