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

| ID      | 症状关键词                            | 一句话根因                                                           | 里程碑 | 关联    |
| ------- | ------------------------------------- | -------------------------------------------------------------------- | ------ | ------- |
| P-P2-01 | Orthanc UID 当 REST 路径 404 / 查不到 | DICOM UID 不能直接当 REST ID，需 `/tools/lookup` 映射内部 ID         | P2     | —       |
| P-P3-01 | 加认证后阅片影像 401                  | Cornerstone wadouri 走独立 XHR，需 `beforeSend` 注入 `Authorization` | P3     | —       |
| P-P3-02 | 改角色后旧 token 仍带旧权限           | 角色不入 JWT，`requireRole` 每次以库为准                             | P3     | —       |
| P-P3-03 | 删工作单后 MPPS 残留 / 孤儿           | `pacs_mpps.worklist_id` 无索引外键，`deleteWorklist` 不校验          | P3     | BUG-001 |
| P-P3-04 | 压缩传输语法影像预览 415              | `PacsPreviewService` 仅接受未压缩 8/16 位 MONOCHROME                 | P3/P4  | BUG-003 |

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
