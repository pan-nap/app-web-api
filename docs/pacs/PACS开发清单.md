# PACS 开发清单（总纲 · 唯一事实源）

> 全院级 PACS（医学影像）系统，基于现有 pnpm monorepo 开源二次开发。
> 最近更新：2026-12-12（移动端 3D 真体渲染落地：后端 `/volume` 体数据 + 前端 three.js 光线投射；此前 2026-12-09 三份文档合并为单一总纲）｜ 当前阶段：**P3/P4 本地集成与回归验证完成，部署及真实设备联调待办**
> 数据约束：样例/真实 CT 影像 **仅用于本地测试**。

> **分工（单一事实源，不双写）**：本文 = PACS **唯一总纲**，包含范围 / 技术栈 / 路线里程碑 / 阶段交付物 / 条目级事实 / 当前进度 / 验证方式 / 决策 / 开放问题 / 附录。
> 改动流水（L0/L1/L2 全部登记）→ [`变更台账.md`](./变更台账.md)；阶段实施方案（变更清单·Step·逐步验证）→ [`plans/`](./plans/) 下的 `<YYYYMMDD>-<slug>.md`（历史命名方案如 [`p5-plan.md`](./p5-plan.md) 保留原名）；**所有 PACS 问题（BUG）与坑点（P-xx）** → [`.agents/skills/pitfalls/references/pacs.md`](../../.agents/skills/pitfalls/references/pacs.md)。
> **生命周期**：全程总纲（①③④ 读）｜② 开发实践阶段回填 §5 条目状态、§6 当前进度。流程见 `.agents/skills/dev-lifecycle/SKILL.md`。

---

## 0. 文档导航与约定

### 0.1 文档地图

| 文档                                                                              | 定位                                                                                  | 权威性                   |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------ |
| `docs/pacs/PACS开发清单.md`（本文件）                                             | **总纲**：范围 / 路线 / 里程碑 / 交付物 / 条目 / 进度 / 验证 / 决策 / 开放问题 / 附录 | **PACS 唯一事实源**      |
| [`变更台账.md`](./变更台账.md)                                                    | 全部改动流水（L0/L1/L2），倒序                                                        | 改动流水事实源           |
| [`plans/`](./plans/)                                                              | 阶段方案（新任务统一 `<YYYYMMDD>-<slug>.md`）                                         | 方案权威                 |
| [`p5-plan.md`](./p5-plan.md)                                                      | P5 生产化实施方案：变更清单、Step 顺序、逐步验证、风险                                | 阶段方案权威（历史命名） |
| [`pitfalls/references/pacs.md`](../../.agents/skills/pitfalls/references/pacs.md) | PACS 全部问题（BUG-001..）与坑点（P-xx）                                              | 问题 / 坑点权威          |
| [`../emr/医疗文书系统.md`](../emr/医疗文书系统.md)                                | 医疗文书系统 `@cashier/emr` 的定位、结构、集成、数据模型                              | 文书参考                 |
| [`../../架构梳理.md`](../../架构梳理.md)                                          | 全仓库架构、分层规范、扩展点（含 §3.6 PACS 子系统）                                   | 架构参考                 |
| `packages/backend/scripts/pacsSchema.js`                                          | PACS 表结构与索引的单一数据源                                                         | 数据模型事实源           |
| `packages/backend/src/routes/pacs.js`                                             | 全部 `/pacs/*` 端点、角色矩阵、审计动作                                               | 接口 / 安全事实源        |

### 0.2 完成度状态图例

按三级判定，避免把“代码存在 / 本地人工验证 / 生产验收”混为一谈：

| 级别     | 标识       | 判定条件                                                  |
| -------- | ---------- | --------------------------------------------------------- |
| 代码完成 | `[x] 代码` | 实现已合并、可在代码中定位（文件:符号），但未做运行态验证 |
| 本地验证 | `[x] 本地` | 本地环境运行/测试通过，有可复现命令或人工回归记录         |
| 生产验收 | `[ ] 生产` | 真实设备/真实证书/目标环境完成验证并留痕，可复现          |

> 未额外标注的 `[x]` 默认按“本地验证”理解；浏览器 “E2E” 实为**人工浏览器回归（非自动化）**。仅标注 `生产` 的条目才算通过上线门禁。

### 0.3 编号与命名约定

- **阶段前缀**：`P0`（平台基座，前置）/ `P1` / `P1.5` / `P2` / `P3` / `P4`；未来 `P5`（生产化）/ `P6`（合规与规模化）。
- **类别后缀**（按需）：`SEC`（安全）/ `WF`（工作流）/ `RPT`（报告）/ `VIEW`（阅片）/ `OPS`（运维）/ `MOB`（移动端）。示例：`P3-SEC-01`。
- **问题与坑点编号**：问题 `BUG-01..NN`（原 `TD-01..06` 已并入）；坑点 `P-<里程碑>-<NN>`。两者正文都只在 `pitfalls/references/pacs.md` 维护。
- **证据锚点**：以「文件:符号（函数/类/常量）」为主、行号为辅，代码变动时优先保证符号可检索。

### 0.4 目录结构与维护规则

```
docs/
├── emr/
│   └── 医疗文书系统.md                             医疗文书系统（@cashier/emr）
└── pacs/
    ├── PACS开发清单.md                 [本文件] 总纲：范围 / 路线 / 里程碑 / 交付物 / 条目 / 进度 / 验证 / 决策 / 开放问题 / 附录
    ├── 变更台账.md                     改动流水：L0/L1/L2 全部登记，倒序
    ├── plans/                          阶段方案：<YYYYMMDD>-<slug>.md
    ├── p5-plan.md                      P5 实施方案（历史命名）：变更清单 / Step / 验证 / 风险 / 完成状态
    ├── mobile3d-plan.md                移动端 3D 实施方案（历史命名）
    └── viewer-ui-plan.md               阅片器 UI 改造方案（历史命名）

.agents/skills/pitfalls/references/
├── pacs.md                             [问题/坑点本体] BUG 台账 + P-xx 坑点（PACS 全部问题）
└── (emr.md …)                          其他子系统按需新建同构文件
```

1. **改代码即核验**：修改 `pacsSchema.js` / `routes/pacs.js` / PACS 服务或测试后，同步更新本文件 §5 条目状态与 §6 当前进度，并把新问题登记到 `pitfalls/references/pacs.md`。
2. **证据失效即发现**：证据优先写「文件:符号」；行号失效视为常态，符号消失才需复核。
3. **不双写**：总纲只留结论与条目事实；问题/坑点正文只在 `pitfalls/references/pacs.md`；改动流水只在 [`变更台账.md`](./变更台账.md)；阶段过程与 Step 偏差只在 `plans/` 方案文档。
4. **问题准入**：BUG 必须含「根因(文件:符号) + 验收方式」；坑点必须含「症状 + 根因 + 正确写法」，防止泛化为无限待办。
5. **生成物只读**：`.qoder/repowiki` 为自动生成，不手改正文；事实更新在本文完成并回链。
6. **阶段方案先行**：每个新任务开工前先按档位建方案——L1 简版五段（目标与边界 / 变更清单 / 验证方式 / 风险与影响 / 完成状态）、L2 完整七段（总览与约束 / 变更清单 / 实施顺序 / 验证方式 / 风险 / 已拒绝方案 / 完成状态）；统一落 `plans/<YYYYMMDD>-<slug>.md`，Step 状态与偏差在该文件回填，**阶段级结论**才写本文件 §6。
7. **全档位留痕**：任何改动（含 L0 微改动）都要在 [`变更台账.md`](./变更台账.md) 登记一行；L1/L2 另在 `plans/` 有方案文档，台账只留指针。

---

## 1. 项目定位与范围

全院级 PACS（医学影像）系统，基于现有 pnpm monorepo 开源二次开发，覆盖影像入库、检索、调阅、多视口诊断阅片、结构化报告、IHE/HL7 工作流与安全审计。

- **数据约束**：样例/真实 CT 影像**仅用于本地测试**，Orthanc 本地为 loopback、未开认证，仅供联调。
- **阶段编号**：从 P1 起；**P0 为已完成的平台基座**（pnpm monorepo + MySQL + JWT 鉴权 + 统一响应 `{code,data,msg}`），不单列开发阶段。
- **本期做**：本地可运行的 Mini-PACS / Orthanc 双后端、阅片工作区、结构化报告、IHE/HL7 本地集成、安全审计、移动端基础预览。
- **本期不做**（需单独立项）：
  - Android/iOS 真机原生诊断级 DICOM 解码（当前仅 PNG 预览）。
  - 多院区 / 负载均衡 / MySQL 复制 / 共享存储的生产部署验收。
  - 数据去标识与合规审计包（P6）。

## 2. 技术栈

| 层         | 选型                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| 后端       | Koa 3（`hs-sf-backend`）五层结构 routes→controllers→services→models→validators                                             |
| 影像内核   | Orthanc（8012→8042 HTTP / C-STORE 4242，AET `HS_PACS`），唯一影像归档后端（mini-PACS 已下线）                              |
| 阅片前端   | Vue 3 + Cornerstone3D（`hs-sf-web`），MPR/3D/Cine、GSPS/SR                                                                 |
| 报告编辑器 | `@cashier/emr`（Tiptap/ProseMirror 结构化文书）                                                                            |
| 数据库     | MySQL（元数据/批注/审计/报告/工作流）                                                                                      |
| 移动端     | UniApp X（`packages/app`，PNG 逐帧预览）                                                                                   |
| 存储       | 影像字节与索引均在 Orthanc（`StorageDirectory` 文件 + `IndexDirectory` SQLite）；MySQL 仅存批注/报告/工作流/审计等业务数据 |

## 3. 路线图与里程碑

### 3.1 路线图

```
P0 平台基座 → P1 Mini-PACS → P1.5 真实 CT → P2 Orthanc 内核
   → P3 IHE/报告/安全 → P4 高级功能 → P5 生产化 → P6 合规与规模化
```

> **P0 · 平台基座（已完成，前置，未单列阶段）**：pnpm monorepo、MySQL、JWT 鉴权、统一响应 `{code,data,msg}` 等基座在 P1 之前已就绪，详见 `架构梳理.md`。本清单阶段编号从 P1 起。

### 3.2 里程碑

| 里程碑              | 判定标准                                                | 状态         |
| ------------------- | ------------------------------------------------------- | ------------ |
| M1 影像闭环         | P1 全部条目本地验证通过                                 | 达成         |
| M2 内核切换         | Orthanc 内核接入，前端契约不变；mini 后端已于 P4 后下线 | 达成         |
| M3 工作流/报告/安全 | P3 定向测试 + 浏览器回归通过                            | 达成（本地） |
| M4 诊断工作区       | MPR/3D/Cine + GSPS/SR 回归通过                          | 达成（本地） |
| M5 生产就绪         | TLS/真实设备/容器/备份恢复演练全部验收                  | 未达成       |

## 4. 各阶段目标与交付物

| 阶段             | 目标                       | 关键交付物                                                                            | 现状                                        |
| ---------------- | -------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------- |
| P0 平台基座      | monorepo + 鉴权 + 统一响应 | 五层框架、JWT、`{code,data,msg}`                                                      | 已完成（前置）                              |
| P1 Mini-PACS     | 打通影像最小闭环           | DICOMweb 路由（C-ECHO/STOW/QIDO/WADO）、演示影像、批注 CRUD、表结构、磁盘存储、阅片页 | 已完成                                      |
| P1.5 真实 CT     | 批量灌库与真实样本阅片     | 批量 STOW 脚本、DICOM 窗宽窗位、多切片阅片                                            | 已完成（合成 CT）                           |
| P2 Orthanc 内核  | 生产级影像内核接入         | Orthanc 免安装部署、`OrthancClient`、双后端切换                                       | 已完成                                      |
| P3 IHE/报告/安全 | 工作流 + 报告 + 安全地基   | RBAC、审计、报告状态机、MWL/MPPS/HL7、TLS/CA 模板                                     | 本地集成完成                                |
| P4 高级功能      | 诊断工作区与标准交换       | 多视口/MPR/3D/Cine、GSPS/SR、运维基线、移动端预览                                     | 本地基线完成                                |
| P5 生产化        | 上线验收                   | TLS/证书验收、真实设备联调、容器化、LB/复制/共享存储、监控告警                        | 部分待办（见 [`p5-plan.md`](./p5-plan.md)） |
| P6 合规与规模化  | 合规与容量                 | 去标识/PHI、长稳、数据生命周期、等保/HIPAA 映射                                       | 规划                                        |

> 逐条完成度与证据见 §6；条目级 `[x]` 事实见 §5。

---

## 5. 阶段条目（P1–P4 · 条目级事实）

### P1 · Mini-PACS 基础 — 已完成

- [x] dicom-parser 解析 + 最小 DICOM 样本验证
- [x] DICOMweb 风格路由：C-ECHO / STOW-RS / QIDO-RS / WADO-RS
- [x] 演示影像生成器 + seed 端点
- [x] 批注 JSON 持久化 CRUD
- [x] PACS 表结构（Study→Series→Instance）+ 非破坏迁移脚本
- [x] 数据访问层 + 磁盘存储；Jest 测试跑通
- [x] 前端 Cornerstone3D + Vue 阅片页 + 路由 + 浏览器 E2E

### P1.5 · 真实 CT 本地测试 — 已完成

- [x] 批量 STOW-RS 灌库脚本 + 灌入样例 CT（40 切片）
- [x] 窗宽窗位改用 DICOM 元数据预设
- [x] 多切片阅片验证（仅本地测试用）

### P2 · Orthanc 生产内核 — 已完成

- [x] Windows 原生 Orthanc 免安装部署（8042 HTTP / 4242 C-STORE，AET `HS_PACS`）
- [x] `OrthancClient` 封装 + 配置（UID→内部 ID 映射、`/tags?simplify`、元数据纯文本等坑已解）
- [x] `PacsService` 代理 Orthanc，**保持前端契约不变**（P2 阶段保留 `mini`/`orthanc` 双后端开关，已于 P4 后移除）
- [x] 本地 · 灌入 CT + C-STORE + 阅片页 E2E（人工回归，非自动化）
- [x] 启动脚本（`orthanc/start-orthanc.ps1` / `.sh`）+ gitignore（二进制/存储不入库）

### P3 · IHE/HL7 + 报告 + 安全 — 本地集成完成

#### 安全地基

- [x] RBAC 角色授权 `requireRole`（`admin`/`technologist`/`radiologist`/`viewer`；角色以库为准、禁用账号拒绝、admin 超级放行）
- [x] 审计日志 `pacs_audit_log` 表 + 审计中间件（登录/调阅/归档/批注写删，**含拒绝尝试**；审计失败不阻断主请求）
- [x] 全部 `/pacs/*` 加认证；归档限 admin/technologist，批注写删限 admin/radiologist/technologist，读路由任意登录用户
- [x] 登录响应返回 `role`；审计查询接口 `GET /audit`（仅 admin）
- [x] 本地 · 前端 Cornerstone 影像 XHR 注入 JWT + 按角色禁用写操作按钮；admin/radiologist/viewer 浏览器回归通过（人工）
- [x] 本地测试角色账号种子 `scripts/seedPacsUsers.js`（tech/radio/viewer，密码 123456）
- [x] 隔离安全测试 `__tests__/security.test.js`（自建临时账号、定向清理，不触碰已灌影像）

#### 报告与工作流

- [x] EMR 结构化报告：复用 `@cashier/emr` + documents 模板，检查关联 + 草稿/审核/签发/重新打开状态流
- [x] 作者与审核/签发人必须不同；仅记录中的审核人可签发；所有更新强制正数 `version` 乐观锁
- [x] 报告 CRUD/状态接口、角色控制、审计；模板 API envelope 解包及 DocNode 恢复已验证
- [x] IHE MWL/MPPS + HL7：Orthanc Worklists 插件、`.wl` 发布、ORM/ORU、MLLP ACK/control_id 幂等、MPPS N-CREATE/N-SET
- [x] HL7/MPPS 定向集成测试通过；真实模态设备查询与联调尚未执行
- MPPS 当前使用 `dcmjs-dimse@0.3.4` 做本地集成，该依赖不按临床生产库推荐；上线前需完成真实设备兼容性与长期稳定性评估

#### 生产加固基线

- [x] 代码 · Orthanc 认证/TLS 配置模板 + Node 可选 HTTPS + 自定义 CA 支持（仅模板，靠 .env 注入）
- [x] `.env` 已停止跟踪并轮换本地 JWT/Orthanc 凭据；未重写 Git 历史
- [ ] 生产 · 部署环境启用认证/TLS 并完成真实证书、网络与密钥验收；本地 Orthanc 仍为 loopback、无认证，仅用于联调

### P4 · 高级功能 — 本地基线完成

- [x] MPR / 3D 重建 / 电影回放（Web 浏览器实际切换、翻帧、播放、循环、暂停验证）
- [x] 3D 立体视角与画布分辨率修正：进入 3D 由正对轴位改为斜向立体视角（「重置」同步），补 `ResizeObserver` 驱动 `renderingEngine.resize`，修复折叠面板/缩放窗口后画布分辨率不跟随造成的拉伸
- [x] 体积像素流式加载修复：Cornerstone 5.19 的 `setVolumes` 不再自动触发 `volume.load()`（仅预取首/中/末 3 帧），大序列（如 226 层真实胸部 CT）会长期停留在空白体积，表现为 MPR 均匀灰、3D 黑屏；改为建卷后显式 `load()` 拉全量、`rAF` 节流增量渲染并在 `modeNotice` 展示加载百分比
- [x] 3D 取景与换角度：初始斜视按体积包围球重算 `parallelScale` 避免长轴裁切；「旋转」按钮在 3D 下按罗德里格公式绕 `viewUp` 步进旋转相机（原先 3D 下直接 return）
- [x] 3D 自由轨道旋转与拖拽性能：内置 `VolumeRotateTool` 只读 `deltaPoints.canvas[0]`，垂直拖动完全无效（只能左右环绕）；改用自写 `VolumeOrbitTool`（方位角 + 俯仰角球面旋转，俯仰钳制 ±85°，`rAF` 合并 pointermove 避免同帧重复重采样）
- [x] 3D 拖拽降采样机制修正 + 体积级 LOD（`pacsVolumeQuality.ts`）：原实现直接 `mapper.setSampleDistance()`，5.19 渲染路径在纹理重绑时用 idle 倍率重算并覆盖，实测改倍率无效果；改走官方 `setProperties({ sampleDistanceMultiplier })`；交互期倍率改为实例级可配（`interactiveSampleFactor`，桌面默认 8、移动端 `setToolConfiguration` 覆盖为 12，传 1 则关闭交互期降采样）。同时启用内置体积降采样（`lossyDownsampling.final + gpuSettingsPreset('low')`，512×512×226 → 256×256×226，纹理 118MB→约 30MB），仅 3D 模式内开关（MPR 走同一 strategy provider，必须保全量分辨率）；进 3D 常驻降采样而非双向切纹理（切回全量需重传 118MB，可能更卡）；并关闭 5.19 画质指示叠层（常态 lossy 会恒亮 `Low Fidelity` 且压住视口右上角浮动按钮）
- [x] 3D 骨骼体渲染（`pacsVolumePresets.ts`）：原来用内置 `CT-Bone`，其 opacity 曲线在 -16→641HU 线性上升（100HU 肌肉约 0.11、300HU 约 0.34），叠加 `shade` 后呈"红棕色半透明皮肤"，骨骼被软组织雾遮挡；且 `applyWindow` 在 3D 下也设 `voiRange`，触发 `RGBTransferFunction.setRange(lower, upper)` 把 HU 坐标重新归一化，进一步把骨骼曲线压扁。改用自定义骨骼预设（`<260HU` 全透明、`300HU` 起跳 0.1、`600HU` 0.55、`1000HU+` 0.9，颜色改灰白避免棕调，gradientOpacity 下限 0.85 保留骨内实心感）并让 3D 模式下跳过窗宽窗位（STACK/MPR 不受影响）；PC 与移动端共用 `applyVolumeVrtPreset` 入口。实测软组织雾与皮肤轮廓消失、骨骼呈象牙白立体、3D 切窗位画面不再变化（canvas 校验和一致）、MPR 仍 `[512,512,226]` 且窗位生效。代价：阈值 300HU 会削弱松质骨，骨面有颗粒感；调参旋钮是 `scalarOpacity` 起跳点与 `gradientOpacity` 下限
- [x] 3D 渲染四档下拉（骨骼 / 软组织 / 血管 / MIP）：工具面板「视图设置」新增「3D 渲染」，仅 3D 模式显示，3D 下「预设窗位值」置灰并提示改用传递函数；四档集中在 `VOLUME_3D_PRESET_OPTIONS`（纯数据模块，便于调参），切档只下发 `setPreset`、不重建体积所以无卡顿风险；MIP 需直接改 vtk mapper（`VolumeViewport3D.setBlendMode` 在 5.19 是空实现），且切回 VRT 必须显式还原 `COMPOSITE`；血管档是 200-450HU 带通且骨质**归零**（不能只“压低”：opacity 逐采样点累积，给 0.05 穿过 3cm 骨仍成实心骨，实测占屏反而高于骨骼档）——**仅增强 CTA 有效**，平扫数据血液与肌肉同密度、骨边界过渡带又与造影剂重叠，靠传递函数无法只显示血管（实测归零后仍剩红色骨壳，非黑像素 17%→13%），需靠骨剔除/血管分割才能真解决。实测四档 preset/blendMode 均正确（MIP 为 1、其余 0）、切回骨骼恢复立体 VRT、MPR 仍 `[512,512,226]`、跨模式切换保持所选档位、控制台 0 error
- [x] 真实胸部 CT 联调数据：从 `orthanc.uclouvain.be/demo` 按 `BodyPartExamined=CHEST` 拉取 226 层 CT（Thorax^1WB_PETCT），经 REST `POST /instances` 导入本地 Orthanc，验证 STACK/MPR/3D 三模式
- [x] 全窗口诊断工作区重构：检查/序列浏览、双/四视口 MPR、活动视口读数、分组工具、报告抽屉与状态栏
- [x] Cornerstone 多模式生命周期加固：工具绑定清理、请求代次保护、批注脏状态确认、布局回滚与体积安全释放
- [x] 阅片页 UI 对齐参考工作站：三栏 236/自适应/360、6 列工具宫格、自绘 62 枚 SVG 图标、虚线活动视口与浮动图标条（详见 [`viewer-ui-plan.md`](./viewer-ui-plan.md)）
- [x] GSPS / SR 标准批注交换（Length/Angle/ROI/Arrow/Bidirectional；导出、UI 导入、幂等与复现验证）
- [x] 运维基线：`/healthz`、`/readyz`、优雅关闭、备份/恢复工具、Docker/Compose 模板
- [x] 移动端基础阅片：检查列表、检查详情、逐帧 Orthanc PNG 预览、失败重试
- [x] 移动端 3D 阅片（H5 验证）：Web 移动精简页 `/pacs-3d` 复用 Cornerstone 体渲染 + 触摸轨道旋转，浏览器实测 226 层 CT 通过；App web-view 接入待确认（详见 [`mobile3d-plan.md`](./mobile3d-plan.md)）
- [x] 后端 GLB 表面重建服务：`GET /pacs/studies/:studyUid/series/:seriesUid/surface` 返回 glTF 2.0 二进制（`skin`/`bone` × `normal`/`high`），`worker_threads` 网格化 + 磁盘缓存 + 并发去重；层距取相邻层 IPP 距离、LPS→RAS 坐标转换、扫描床/异物连通域剔除；真实 226 层 CT 实测 skin/normal 17.2 万三角 / 4.12MB / 2.5s，二次请求 21ms 命中缓存；定向单测 17 例全绿（`__tests__/pacsSurface.test.js`）
- [x] 移动端 3D 真体渲染：`GET /pacs/studies/:studyUid/series/:seriesUid/volume` 输出与预设解耦的降采样 Uint8 体数据（`PACSVOL1` 容器），前端 `/pacs-3d/glb` 改用 three.js `Data3DTexture` + 自写 GLSL 光线投射，提供骨骼 / 软组织 / 血管 / MIP 四档传递函数与窗宽窗位（下界剔除/上界饱和），GLB 链路降为 `@deprecated` 兜底。真实 198 层 CT 实测 normal 171²×99 / 2.90MB / 434ms、high 256²×99 / 6.49MB / 525ms，二次请求 `HIT`，四档切换 0 请求；后端 14/14 + 前端 146 用例全绿，详见 [`plans/20261212-mobile3d-volume.md`](./plans/20261212-mobile3d-volume.md)；上一条 GLB 表面服务「只能看体表」的局限由本条取代（手机真机帧率与 App web-view 接入待验）
- [ ] 生产 · 真实负载均衡、MySQL 复制、共享存储与容器部署验收
- [ ] 生产 · Android/iOS 真机与原生诊断级 DICOM 阅片（本期明确不做原生解码）

---

## 6. 当前进度

> **不双写**：P5 开工后，Step 级进度与偏差只在 [`p5-plan.md`](./p5-plan.md) §7 回填；本节只留**阶段级结论**（概览、完成度总表、验证摘要、下一步）。

### 6.1 阶段概览

- 已完成并本地验证：P1（Mini-PACS）、P1.5（真实/合成 CT 灌库）、P2（Orthanc 内核）、P3（安全/报告/工作流本地集成）、P4（诊断工作区与标准交换、运维基线、移动端预览）。
- 未完成（生产验收级）：部署环境 TLS/证书验收、真实模态设备联调、容器实跑、LB/MySQL 复制/共享存储、监控告警、MPPS 引用完整性修复。

### 6.2 各阶段完成度总表

| 阶段            | 声明         | 核实结论                                                        | 关键证据 / 偏差                                        |
| --------------- | ------------ | --------------------------------------------------------------- | ------------------------------------------------------ |
| P0 平台基座     | 无章节       | 事实已完成、已补登记                                            | `架构梳理.md`                                          |
| P1 Mini-PACS    | 已完成       | 已完成（E2E 为人工回归）；该阶段后端已下线                      | `routes/pacs.js`；`pacs.test.js` 23 项（已随下线删除） |
| P1.5 真实 CT    | 已完成       | 已完成（合成 CT，非临床）                                       | `scripts/ingestDicom.js`                               |
| P2 Orthanc 内核 | 已完成       | 已完成，资产多于清单                                            | 另有 `orthancPacs.test.js` 4 项未登记                  |
| P3 安全         | 本地集成完成 | 已完成（另有未登记资产）                                        | `security.test.js` 9 + `pacsSecurity.test.js` 9        |
| P3 报告         | 本地集成完成 | 已完成                                                          | `PacsReportService` + `pacsReports.test.js` 14         |
| P3 工作流       | 本地集成完成 | **部分**：默认关闭、Web 无工作单 UI、AET 不一致、真实设备未联调 | `config/workflow.js` 默认 false                        |
| P3 生产加固     | 模板完成     | 部分：TLS/CA 仅模板                                             | `orthanc.production.json`                              |
| P4 高级功能     | 本地基线完成 | 基本完成，有未登记缺口                                          | 缺 `/metrics`；GSPS 静默跳过部分工具；预览 415         |

### 6.3 当前阶段（P3/P4）明细

#### 已完成（本地验证）

- 安全：RBAC `requireRole`（角色以库为准、禁用拒绝、admin 放行）、审计中间件（含拒绝尝试）、`/pacs/*` 全量认证、登录返回 role、`GET /audit`（仅 admin）、JWT 注入 Cornerstone XHR、按角色禁用写按钮、`seedPacsUsers` 种子账号。
- 报告：复用 `@cashier/emr` 结构化报告，草稿/审核/签发/重开状态流，作者≠审核/签发人、仅审核人可签发、正数 `version` 乐观锁（冲突 409）。
- 工作流：MWL/MPPS + HL7（Worklists 插件、`.wl` 发布、ORM/ORU、MLLP ACK/control_id 幂等、MPPS N-CREATE/N-SET），定向测试通过。
- 高级：MPR/3D/Cine、全窗口诊断工作区、Cornerstone 生命周期加固、GSPS/SR（Length/Angle/ROI/Arrow/Bidirectional）、运维基线（`/healthz`、`/readyz`、优雅关闭、备份/恢复 CLI、Docker/Compose 模板）、移动端 PNG 预览。

#### 部分完成 / 待办（生产级）

| 条目              | 现状                                     | 关联问题 |
| ----------------- | ---------------------------------------- | -------- |
| 部署 TLS/证书验收 | 仅模板；本地 loopback 无认证             | BUG-004  |
| 真实设备联调      | 未接真实模态；工作流默认关闭；AET 不一致 | BUG-007  |
| 容器/备份恢复演练 | Docker 未实跑；备份恢复零测试            | BUG-011  |
| MPPS 引用完整性   | 无索引/外键、删除无校验                  | BUG-001  |
| 监控告警          | 无 `/metrics`、无告警                    | BUG-006  |

### 6.4 最近验证记录

- **桌面工作站 3D 交互流畅度修复（2026-12-12）**：`pacsVolumeOrbitTool.ts` 把滚轮缩放并入拖拽的同一 rAF 帧队列（一帧一次 `setCamera` + 一次降采样 + 一次出图），缩放期同样走 `sampleDistanceMultiplier` 降采样，释放改用 `window` 捕获 `pointerup`/`pointercancel`/`pointermove(buttons===0)`/`blur` + `visibilitychange(hidden)` 兜底、滚轮用 140ms 空闲计时，升清改为「一半倍率 → 全质量」两级；`reset()` 恢复全质量避免停在粗采样。新增 `pacsVolumeOrbitTool.interactivity.spec.ts` 6 例（同帧合并、滚轮降采样、两级升清、空闲 140ms、窗口外松开兜底、切工具复位）。`vitest run` 19 spec / 152 用例全绿。**注意**：`vue-tsc --build --force` 当前退出码 2，唯一错误为 `src/main.ts(24,4)` TS2769（工作区把 `hs-admin-ui` 升到 `2026121232295927.tgz` 后 `Utils.popupPlugin` 的 `OptionsDef` 变为必填 `closeLoading`），非本次引入、未修复；上一版「vue-tsc 无 error」的结论源于管道取了 `tail` 的退出码，属误报。桌面运行时帧间隔未实测（该浏览器窗口仅 271px 宽，视口列被压成 0，合成 pointer/wheel 事件不达 Cornerstone 且页面隐藏时 rAF 被节流），详见 [`plans/20261212-desktop3d-interaction.md`](./plans/20261212-desktop3d-interaction.md) §3。
- **移动端 3D 真体渲染（2026-12-12）**：后端 `pacsVolume.test.js` 14/14（含「high 不劣于 normal」守卫）、`pacsSurface.test.js` 17/17 回归；前端 `test:run` 18 spec / 146 用例全绿，`vue-tsc --build --force` 无 error。真实 198 层 CT 实测 normal 171×171×99 / 2.90MB / 434ms、high 256×256×99 / 6.49MB / 525ms，二次请求 `X-Volume-Cache: HIT` 且字节一致；浏览器（854×680）验证四档预设、MIP、窗宽窗位（下界剔除/上界饱和）、切档 0 请求、控制台 0 error/warn。环境：Node v26.13.1 / Windows 26H2 / Chromium；手机真机与 App `<web-view>` 未验。同日反馈「动画不流畅」后修复排帧与交互降分辨率（详见方案 §7.1）：拖拽帧间隔 mean 16.6ms / p90 17.0ms / max 17.1ms、0 帧 >28ms，rAF 回调 46→1 个/帧。
- **后端定向测试（2026-12-10 复测：14 文件 / 109 通过 / 1 跳过 / 7 失败）**：pacsSurface 17 / pacsWorkflow 18 / pacsReports 14 / pacsSecurity 9 / security 9 / dicomAnnotations 7 / mpps 5 / orthancPacs 4 / health 2，PACS 相关全部通过；student 7 / employee 6 / auth 4 通过。失败 7 项均属非 PACS 模块：`order` 6 项（`students` 表为空，`createOrder` 抛“该班级没有可用的学生”）与 `dictionary` 1 项（删除不存在的字典返回 500 而非 200），与 mini-PACS 下线无关。mini-PACS 已下线，测试不再需要 `PACS_BACKEND=mini`，`test-runner.js` 只固定 `NODE_ENV=test`。
- **Web**：类型检查通过；`test:run` 10 文件 64 项通过（含 PACS 视口配置 6 项）；生产构建通过（仅既有非阻断告警）。
- **浏览器回归（人工）**：MPR/3D/Cine、双/四/单视口、报告草稿→审核→签发→重开、权限只读、标注导出/导入复现均通过；无未捕获 JS 异常。
- **移动端**：登录、检查列表、逐帧预览、失败重试通过；OT 样例 PNG 返回 415 属已知架构限制。

> 每次更新请附环境指纹：commit sha / Node 版本 / OS / 浏览器版本 / 执行时间。

### 6.5 下一步（摘要）

1. 部署环境 TLS/证书与密钥验收。
2. 真实模态设备联调（MWL/HL7/MPPS/C-STORE，统一 AET）。
3. 容器构建、Compose 启动、备份→恢复演练（RTO/RPO）。
4. 修复 MPPS 引用完整性（迁移加索引 + `ON DELETE RESTRICT` + 删除保护测试）。
5. 增加 `/metrics` 与告警、引入 Playwright 替代部分人工回归。
6. 移动端 3D 真体渲染：**已落地**（[`plans/20261212-mobile3d-volume.md`](./plans/20261212-mobile3d-volume.md)），后端 `/volume` + 前端四档传递函数与窗宽窗位本地验证通过；剩余项为**手机真机帧率/内存实测**与 App `<web-view>` 接入，达标后单独立 L1 清理 GLB 兜底链路。

> 详细 Step、变更清单与逐步验证见 [`p5-plan.md`](./p5-plan.md)；全部 BUG 与坑点正文见 [`pacs.md`](../../.agents/skills/pitfalls/references/pacs.md)。

---

## 7. 验收标准与验证方式

### 7.1 DoD 摘要

| 维度 | 生产验收条件                                             |
| ---- | -------------------------------------------------------- |
| 功能 | 各阶段核心流程在目标环境可复现                           |
| 安全 | TLS/证书、RBAC、审计留存验收通过（对应 BUG-004/009/010） |
| 性能 | 首帧/MPR 构建/STOW 吞吐有量化基线                        |
| 运维 | 容器启动、备份→恢复演练（RTO/RPO）完成                   |

> 仅“本地验证”不算生产验收；浏览器 “E2E” 实为**人工回归（非自动化）**。

### 7.2 阶段收口四项

每个阶段收口固定四项，缺一项不得标记阶段完成：

| 项         | 命令 / 动作                                                                  | 通过标准                                       |
| ---------- | ---------------------------------------------------------------------------- | ---------------------------------------------- |
| 静态与构建 | `pnpm --filter <pkg> build`；Web 类型检查                                    | 无新增 error                                   |
| 定向测试   | `cd packages/backend && node test-runner.js __tests__/<file>.test.js`        | 相关测试文件全通过（**禁止全量**，见 BUG-005） |
| Web 测试   | `packages/web` 的 `test:run`                                                 | 用例全通过，PACS 视口配置无回归                |
| 目标环境   | 浏览器人工回归 / 移动端真机 / `docker compose up` + `/readyz` / 真实模态联调 | 流程可复现并留痕                               |

> 验证记录必须附**环境指纹**：commit sha / Node 版本 / OS / 浏览器或设备型号 / 执行时间。
> P5 具体到 Step 的命令见 [`p5-plan.md`](./p5-plan.md) §4。

## 8. 决策记录（已拒绝的备选方案）

> 避开重复讨论；功能范围本身见 §1「本期不做」。

| 备选方案                             | 拒绝理由                                                |
| ------------------------------------ | ------------------------------------------------------- |
| 引入 K8s / Helm 部署                 | 规模与运维能力未到，Compose 足够；调试成本大于收益      |
| PACS 拆成独立仓库                    | 破坏 monorepo 共享中间件、统一响应与统一构建链          |
| `/metrics` 用独立 sidecar / exporter | 多一个组件与端口，收益不明显，直接在后端路由暴露        |
| 立即替换 `dcmjs-dimse`               | 无等价比对结论前不换；先评估适用性（BUG-002 保持 OPEN） |
| 为每个阶段建 `plans/` 子目录         | 当前阶段数量少，平铺更直观，也便于与参考项目对齐        |
| 事后补写 P1–P4 实施方案              | 过程无法还原，反推等于编造；只保留 §6 的结论            |
| 移动端原生 DICOM 解码                | 超出本期范围，当前 PNG 逐帧预览已满足基本调阅           |

## 9. 开放问题（需拍板）

| #   | 问题                                                        | 影响        | 建议默认                                                 |
| --- | ----------------------------------------------------------- | ----------- | -------------------------------------------------------- |
| 1   | TLS 证书来源（自有 CA / 医院统一 CA / 公网 CA）与轮换责任人 | P5 Step 3/4 | 部署方提供，开发侧只交付配置与验证脚本                   |
| 2   | 备份 RTO / RPO 目标值                                       | P5 Step 4   | 先按 RTO ≤ 2h、RPO ≤ 24h 演练，再按院方要求调整          |
| 3   | 真实模态设备档期与 AET 命名归属                             | P5 Step 6   | 未到位时用 Orthanc peer / dcm4che 模拟，结论标注「模拟」 |
| 4   | 监控栈选型（Prometheus 自建 / 复用院方 Zabbix / 云监控）    | P5 Step 5   | 先只暴露 `/metrics`，告警规则随选型落地                  |
| 5   | 工作流默认开关 + 是否做最小工作单 UI（BUG-012）             | P5 Step 6   | 先补开关说明；UI 视联调需要再排期                        |
| 6   | 是否引入 Playwright 替代部分人工回归                        | P5 Step 7   | 本期不引入，先记录人工回归脚本化清单                     |

---

## 10. 本地验证结果（原始记录）

> 当前进度摘要见 §6.4；此处保留完整原始记录与测试台账。

### 2026-11-25 · 定向后端测试（历史记录，计数已过期）

| 测试文件                   | 结果      | 说明                                                                       |
| -------------------------- | --------- | -------------------------------------------------------------------------- |
| `health.test.js`           | 2 passed  | 存活/就绪检查                                                              |
| `pacsWorkflow.test.js`     | 7 passed  | MWL、HL7、MPPS、`.wl` 发布                                                 |
| `mpps.test.js`             | 3 passed  | N-CREATE/N-SET、状态码、命令 UID                                           |
| `pacsReports.test.js`      | 14 passed | 报告状态流、职责分离、乐观锁                                               |
| `dicomAnnotations.test.js` | 4 passed  | GSPS/SR 导入导出（当时需 `PACS_BACKEND=mini`）                             |
| `pacs.test.js`             | 18 passed | mini-PACS 定向回归（当时需 `PACS_BACKEND=mini`；该文件已随 mini 下线删除） |
| `security.test.js`         | 9 passed  | 认证、RBAC、审计与拒绝尝试                                                 |

每个文件均单独启动进程，未运行全量测试套件。

**浏览器与构建**：Web admin 登录、40 切片合成 CT 调阅、模板 `12131`、报告草稿→审核→签发→重新打开、审计查询、MPR/3D/Cine 均通过；viewer 影像/报告只读、写操作按钮禁用、直调批注/归档/审计接口被拒并落审计；GSPS/SR 导出与真实文件 UI 导入通过（清空、绘制 `125 mm` 长度批注、保存、重载复现）；移动端 Web 登录/检查列表/`1/40`→`2/40` 翻帧通过、模拟下载失败显示重试并恢复；`pnpm build-only` 成功、`pnpm build` 被既有非 PACS 类型错误阻断；`pnpm build:web` 成功（HBuilderX 5.34）。

**运维与边界**：`/healthz`、`/readyz` 返回 200（就绪检查含 MySQL+Orthanc）；备份/恢复 CLI 帮助与“缺 `--confirm RESTORE` 拒绝执行”保护已验证（未对真实数据执行）；Docker CLI 不可用，Compose 仅静态审查。精确清理 1 条失败测试孤儿 MPPS（SOP UID `1.2.826.0.1.3680043.10.999.54848900.1`）；另发现 9 条 2026-11-24 历史 MPPS 指向已删除工作单（id 2–10），判断为历史集成测试残留，保留待确认。结构性根因：`pacs_mpps.worklist_id` 无索引/外键、`deleteWorklist` 不检查关联 MPPS、`CREATE TABLE IF NOT EXISTS` 不 retrofit 现有库。

### 2026-11-28 · 复跑与真实浏览器回归

- `pnpm --filter hs-sf-web type-check`：通过。
- `pnpm --filter hs-sf-web test:run`：10 文件、64 项全部通过（含 PACS 视口配置 6 项）。
- 后端逐文件复跑共 78 项通过、1 项按平台跳过；未运行触碰共享影像库的全量套件。
- `pnpm --filter hs-sf-web build`：类型检查与生产构建通过（仅 Cornerstone codec 外部化、PACS chunk 体积、`hs-admin-ui` CommonJS 既有告警）。
- 真实 Edge + WebGL 回归通过：默认冠状/轴位双视口、四视口、单视口矢状位、STACK 窗位/反色/镜像、Cine 播放/暂停、3D、报告抽屉、OT→CT 序列往返、活动视口 B；无未捕获 JS 异常。OT 样例 PNG 缩略图后端返回 415，前端占位图降级；CT 原始/MPR/3D/逐帧不受影响。合成 CT 冠/矢状位边缘状属本地样例几何特征，生产前仍需真实模态验收。

### 最终风险回归

- 批注事件改由全局 `eventTarget` 监听并按引擎/视口/引用影像隔离；加载、模式切换、保存期间不误标未保存修改。
- 批注计数/脏状态仅统计可持久化工具，MPR 自动 `Crosshairs` 不计入；真实 Length 绘制、未保存确认、删除复测通过。
- 无序列检查清理序列状态/影像映射/切片计数/批注状态/视口，画布归零，再进 CT 正常恢复。
- 连续 3 次 CT→退出→重进无旧视口/旧批注/残留画布/异常播放；Cine 启动即切 MPR 竞态复测通过；体积缓存带实例与构建代次标识，过期构建只销毁自身产物。

### 测试台账校正（2026-12-10，mini-PACS 下线后）

`pacs.test.js` 已删除（纯 mini 回归），`dicomAnnotations` / `pacsWorkflow` 已改为不依赖 `PACS_BACKEND`。以下为全量实跑结果（`node test-runner.js --forceExit`）：

| 测试文件                   | 通过    | 失败  | 跳过  | 环境要求               |
| -------------------------- | ------- | ----- | ----- | ---------------------- |
| `pacsWorkflow.test.js`     | 18      | 0     | 1     | 需本地 Orthanc         |
| `pacsSurface.test.js`      | 17      | 0     | 0     | —                      |
| `pacsReports.test.js`      | 14      | 0     | 0     | —                      |
| `pacsSecurity.test.js`     | 9       | 0     | 0     | —                      |
| `security.test.js`         | 9       | 0     | 0     | —                      |
| `dicomAnnotations.test.js` | 7       | 0     | 0     | 需本地 Orthanc         |
| `student.test.js`          | 7       | 0     | 0     | —                      |
| `employee.test.js`         | 6       | 0     | 0     | —                      |
| `mpps.test.js`             | 5       | 0     | 0     | —                      |
| `auth.test.js`             | 4       | 0     | 0     | —                      |
| `orthancPacs.test.js`      | 4       | 0     | 0     | 需本地 Orthanc         |
| `health.test.js`           | 2       | 0     | 0     | 需本地 Orthanc         |
| `order.test.js`            | 2       | 6     | 0     | 需 `students` 表有数据 |
| `dictionary.test.js`       | 5       | 1     | 0     | —                      |
| **合计**                   | **109** | **7** | **1** | 14 文件 / 117 项       |

> - PACS 相关 8 个文件（pacsSurface / pacsWorkflow / pacsReports / pacsSecurity / dicomAnnotations / orthancPacs / health / mpps）共 **76 项全通过**。
> - 7 项失败均在非 PACS 模块：`order` 因 `students` 表为空，`dictionary` 因删除不存在字典返回 500 而非 200；与本次 mini-PACS 下线无因果关系。
> - 先前 2026-12-09 台账中 `mpps 3` / `pacsSecurity 4` 偏低，以本次实跑为准。
> - 建议每次更新附**环境指纹**：commit sha / Node 版本 / OS / 浏览器版本 / 执行时间。

---

## 11. 剩余上线前工作（三段式）

每条按「缺口 → 修复/落点 → 验收方式」，并与 [`pacs.md`](../../.agents/skills/pitfalls/references/pacs.md) 的 BUG 台账对齐：

1. **Orthanc/Node TLS 与凭据验收** — 缺口：部署环境未启用认证/TLS；本地 loopback 无认证。落点：`orthanc/orthanc.production.json` + `.env`（`ORTHANC_USER/PASSWORD`、`ORTHANC_TLS_*`、`HTTPS_ENABLED`）；`docker-compose.yml` 已用 `${VAR:?}` 校验。验收：真实证书 + 网络/密钥验收记录，`/readyz` 200。
2. **真实设备联调（MWL / HL7 ORM-ORU / MPPS / C-STORE）** — 缺口：仅本地集成，未接真实模态；`MPPS_ENABLED`/`HL7_ENABLED` 默认关闭；AET `HS_MPPS`≠`HS_PACS`。落点：`config/workflow.js` 与 `.env` 开启并统一 AET。验收：真实模态查询工作单、状态回写、C-STORE 全链路通过。
3. **容器与备份恢复演练** — 缺口：Compose 未实跑；备份恢复零测试、需停机。落点：`docker-compose.yml`、`scripts/backupPacs.js`、`scripts/restorePacs.js`（`--confirm RESTORE` 已验）。验收：隔离环境 `docker compose config` → 起容器 → 备份→恢复演练（记录 RTO/RPO）。
4. **MPPS 引用完整性修复** — 缺口：`pacs_mpps.worklist_id` 无索引/外键，`deleteWorklist` 不校验关联 MPPS。落点：迁移加 `idx_worklist_id` + `ON DELETE RESTRICT`；事务内锁父单并拒绝删除关联记录。验收：删除保护测试 + 精确清理历史孤儿。
5. **监控告警与 E2E 自动化** — 缺口：无 `/metrics`、无告警；浏览器“E2E”为人工回归。落点：新增指标端点与健康看板；引入 Playwright 替代部分人工回归。验收：指标可采集、关键告警可触发、自动化 E2E 守护核心流程。
6. **高可用与合规（可后续）**：负载均衡、MySQL 复制、共享存储、数据生命周期（去标识/PHI/保留策略）单独立项。
7. **Android/iOS 真机能力**：如需原生诊断级解码，单独立项；当前移动端仅基础 PNG 预览。

---

## 附录 A · 运行与验证

```bash
# 后端（packages/backend）
npm start                       # node src/index.js（生产/本地）
npm run dev                     # scripts/dev.js：先拉起/复用 Orthanc，再启 nodemon
npm run dev:stop                # 收摊：按 3001/8042/4242 找占用 PID 并 taskkill /T /F（POSIX 走 lsof + kill）
node scripts/migratePacs.js     # 非破坏迁移：建/补 7 张 PACS 业务表（含中文注释）
node scripts/seedPacsUsers.js   # 本地测试角色账号 tech/radio/viewer（密码 123456）
npm test                        # 全部测试（需本地 Orthanc；建议只跑目标文件）
node test-runner.js __tests__/security.test.js   # 仅跑隔离安全测试（推荐，不碰影像）

# 一次性结构迁移（mini-PACS 下线，已执行过，勿重复）
node scripts/db/migrate-orthanc-only.js --dry-run  # 预览：删 3 张索引表 + 2 列 + 全库注释
node scripts/db/inspectSchema.js --brief           # 复查：表数与空注释计数

# 测试残留影像清理（早期用例写入 Orthanc 后未删除的 Dicom^Annotation / Dicom^MultiImage / Surface^Phantom）
node scripts/cleanTestStudies.js        # 默认 dry-run，只列出将被删除的检查
node scripts/cleanTestStudies.js --yes  # 实际删除，并清 MySQL 批注/审计/报告索引行

# Orthanc 内核（packages/backend/orthanc，免安装）
# npm run dev 会在 ORTHANC_URL 指向本机时自动启动/复用，无需单独起；
# 仅在只想单独起内核时手动执行（后端用 npm start）：
./start-orthanc.sh              # 或 powershell ./start-orthanc.ps1
# HTTP 8042 / DICOM C-STORE 4242 / AET HS_PACS

# 端口收摊（终端被强关/进程残留时用）
npm run dev:stop                # 默认 3001(后端) / 8042(Orthanc HTTP) / 4242(DICOM)
node scripts/stop.js 3001       # 只收指定端口，可传多个；退出码 1 = 仍有端口未释放

# 前端（packages/web）
npm run dev                     # Vite，端口 8090，/sf-web 代理到后端 3001
```

后端只有 Orthanc 一条影像链路：`PacsService` 作为门面直接转发 `OrthancPacs`，mini-PACS（磁盘+MySQL）及其开关 `PACS_BACKEND` 已下线。影像索引表 `pacs_studies` / `pacs_series` / `pacs_instances` 及 `uploads/pacs` 目录同步移除，影像统一存于 Orthanc（`StorageDirectory` + `IndexDirectory`）。测试经 `test-runner.js` 固定 `NODE_ENV=test`，不再覆盖 PACS 后端。

### 本期新增验证命令

```bash
# packages/backend：test-runner 固定 NODE_ENV=test；需本地 Orthanc 在跑的用例已标注
node test-runner.js __tests__/health.test.js --runInBand --silent
node test-runner.js __tests__/pacsWorkflow.test.js --runInBand --silent
node test-runner.js __tests__/mpps.test.js --runInBand --silent
node test-runner.js __tests__/pacsReports.test.js --runInBand --silent
node test-runner.js __tests__/dicomAnnotations.test.js --runInBand --silent
node test-runner.js __tests__/security.test.js --runInBand --silent

# packages/web：类型检查、测试与生产构建
pnpm type-check
pnpm test:run
pnpm build

# packages/app：Web 预览产物
pnpm build:web

# packages/backend：帮助与恢复保护（不会执行恢复）
node scripts/backupPacs.js --help
node scripts/restorePacs.js --help
node scripts/restorePacs.js --from /tmp/not-a-real-backup
```

## 附录 B · 关键约定

- 响应契约统一 `{code:1|0, data, msg}`；认证/授权失败返回 HTTP 200 + `code:0`（前端按 code 判定）。
- 五层结构 routes→controllers→services→models→validators；导入别名 `#config/#controllers/#middleware/#models/#routes/#services/#utils/#validators`。
- 迁移单一数据源 `scripts/pacsSchema.js`（`pacsTables` 数组，`CREATE TABLE IF NOT EXISTS`），迁移/初始化/测试共用。
- 坑点正文（Orthanc UID 映射 → P-P2-01；Cornerstone XHR 注入 JWT → P-P3-01；角色不入 JWT → P-P3-02；MPPS 孤儿 → P-P3-03；压缩语法预览 415 → P-P3-04）见 [`pitfalls/references/pacs.md`](../../.agents/skills/pitfalls/references/pacs.md)。

## 附录 C · 安全 caution（务必遵守）

- `scripts/initAdmin.js` 是**破坏性**脚本（`DROP DATABASE`）——**严禁**对现有库运行。
- 后端测试已改为直接跑本地 Orthanc（`NODE_ENV=test`）。会写入影像的用例（`dicomAnnotations` / `pacsSurface`）在 cleanup 阶段调用 `PacsService.deleteStudy` 删除自己写入的检查，测试跑完不会在检查列表里留下 `Dicom^Annotation` / `Surface^Phantom` 残留；仍建议只跑目标测试文件，避免并发用例互相污染共享业务表。
- 历史上已堆积的测试影像（早期 cleanup 只删 MySQL 行、未删 Orthanc）用 `node scripts/cleanTestStudies.js` 查看、加 `--yes` 删除；Orthanc 的 `DELETE /studies/{id}` 只认内部 ID，需先 `/tools/lookup` 把 DICOM UID 映射过去。
- `packages/backend/.env` 已 `git rm --cached` 停止跟踪，本地 JWT/Orthanc 凭据已轮换；旧值仍存在于 Git 历史，生产前需按组织流程处理历史泄露。
- 样例/真实 CT 影像**仅本地测试用**；Orthanc 当前 loopback 绑定、未开认证，仅供本地联调。

## 附录 D · 术语与报告状态机

### 术语/缩写

| 术语                                 | 含义                                                       |
| ------------------------------------ | ---------------------------------------------------------- |
| C-ECHO / STOW-RS / QIDO-RS / WADO-RS | DICOM 连通性校验 / 影像入库 / 检索 / 取回（Web 风格 REST） |
| MWL                                  | Modality Worklist，模态工作单                              |
| MPPS                                 | Modality Performed Procedure Step，检查执行步骤回写        |
| HL7 ORM / ORU / MLLP                 | 医嘱 / 结果消息 / 传输协议                                 |
| GSPS / SR                            | 灰度软拷贝呈现状态 / 结构化报告（标准批注交换）            |
| AET                                  | AE Title（DICOM 应用实体名，如 `HS_PACS`）                 |
| Orthanc 内部 ID                      | Orthanc REST 用内部 ID，DICOM UID 需 `/tools/lookup` 映射  |
| PHI                                  | 受保护的健康信息                                           |

### 报告状态机

`draft`（草稿）→ `reviewed`（审核）→ `signed`（签发）→ `reopened`（重新打开回到草稿/审核）。
约束：仅作者可改草稿；作者≠审核/签发人；仅记录中的审核人可签发；所有更新强制正数 `version` 乐观锁（冲突返回 409）。
