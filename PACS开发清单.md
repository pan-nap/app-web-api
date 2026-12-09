# PACS 系统开发清单与路线图

> 全院级 PACS（医学影像）系统，基于现有 pnpm monorepo 开源二次开发。
> 最近更新：2026-11-28 ｜ 当前阶段：**P3/P4 本地集成与回归验证完成，部署及真实设备联调待办**
> 数据约束：样例/真实 CT 影像 **仅用于本地测试**。

## 路线总览

P1 迷你 PACS → P1.5 真实 CT 本地测试 → P2 Orthanc 生产内核 → **P3 IHE/报告/安全** → P4 高级功能

技术栈：Koa 3 后端（`hs-sf-backend`）+ Vue 3 阅片前端（`hs-sf-web`，内嵌 Cornerstone3D）+ Orthanc 影像内核 + `@cashier/emr` 报告编辑器 + MySQL 元数据/批注/审计。

---

## P1 · Mini-PACS 基础 — 已完成

- [x] dicom-parser 解析 + 最小 DICOM 样本验证
- [x] DICOMweb 风格路由：C-ECHO / STOW-RS / QIDO-RS / WADO-RS
- [x] 演示影像生成器 + seed 端点
- [x] 批注 JSON 持久化 CRUD
- [x] PACS 表结构（Study→Series→Instance）+ 非破坏迁移脚本
- [x] 数据访问层 + 磁盘存储；Jest 测试跑通
- [x] 前端 Cornerstone3D + Vue 阅片页 + 路由 + 浏览器 E2E

## P1.5 · 真实 CT 本地测试 — 已完成

- [x] 批量 STOW-RS 灌库脚本 + 灌入样例 CT（40 切片）
- [x] 窗宽窗位改用 DICOM 元数据预设
- [x] 多切片阅片验证（仅本地测试用）

## P2 · Orthanc 生产内核 — 已完成

- [x] Windows 原生 Orthanc 免安装部署（8042 HTTP / 4242 C-STORE，AET `HS_PACS`）
- [x] `OrthancClient` 封装 + 配置（UID→内部 ID 映射、`/tags?simplify`、元数据纯文本等坑已解）
- [x] `PacsService` 代理 Orthanc，**保持前端契约不变**，`mini`/`orthanc` 后端可切换
- [x] 灌入 CT + C-STORE + 阅片页 E2E
- [x] 启动脚本（`orthanc/start-orthanc.ps1` / `.sh`）+ gitignore（二进制/存储不入库）

## P3 · IHE/HL7 + 报告 + 安全 — 本地集成完成

### 安全地基

- [x] RBAC 角色授权 `requireRole`（`admin`/`technologist`/`radiologist`/`viewer`；角色以库为准、禁用账号拒绝、admin 超级放行）
- [x] 审计日志 `pacs_audit_log` 表 + 审计中间件（登录/调阅/归档/批注写删，**含拒绝尝试**；审计失败不阻断主请求）
- [x] 全部 `/pacs/*` 加认证；归档限 admin/technologist，批注写删限 admin/radiologist/technologist，读路由任意登录用户
- [x] 登录响应返回 `role`；审计查询接口 `GET /audit`（仅 admin）
- [x] 前端 Cornerstone 影像 XHR 注入 JWT + 按角色禁用写操作按钮；admin/radiologist/viewer 浏览器回归通过
- [x] 本地测试角色账号种子 `scripts/seedPacsUsers.js`（tech/radio/viewer，密码 123456）
- [x] 隔离安全测试 `__tests__/security.test.js`（自建临时账号、定向清理，不触碰已灌影像）

### 报告与工作流

- [x] EMR 结构化报告：复用 `@cashier/emr` + documents 模板，检查关联 + 草稿/审核/签发/重新打开状态流
- [x] 作者与审核/签发人必须不同；仅记录中的审核人可签发；所有更新强制正数 `version` 乐观锁
- [x] 报告 CRUD/状态接口、角色控制、审计；模板 API envelope 解包及 DocNode 恢复已验证
- [x] IHE MWL/MPPS + HL7：Orthanc Worklists 插件、`.wl` 发布、ORM/ORU、MLLP ACK/control_id 幂等、MPPS N-CREATE/N-SET
- [x] HL7/MPPS 定向集成测试通过；真实模态设备查询与联调尚未执行
- MPPS 当前使用 `dcmjs-dimse@0.3.4` 做本地集成，该依赖不按临床生产库推荐；上线前需完成真实设备兼容性与长期稳定性评估

### 生产加固基线

- [x] Orthanc 认证/TLS 配置模板 + Node 可选 HTTPS + 自定义 CA 支持
- [x] `.env` 已停止跟踪并轮换本地 JWT/Orthanc 凭据；未重写 Git 历史
- [ ] 部署环境启用认证/TLS 并完成真实证书、网络与密钥验收；本地 Orthanc 仍为 loopback、无认证，仅用于联调

## P4 · 高级功能 — 本地基线完成

- [x] MPR / 3D 重建 / 电影回放（Web 浏览器实际切换、翻帧、播放、循环、暂停验证）
- [x] 全窗口诊断工作区重构：检查/序列浏览、双/四视口 MPR、活动视口读数、分组工具、报告抽屉与状态栏
- [x] Cornerstone 多模式生命周期加固：工具绑定清理、请求代次保护、批注脏状态确认、布局回滚与体积安全释放
- [x] GSPS / SR 标准批注交换（Length/Angle/ROI/Arrow/Bidirectional；导出、UI 导入、幂等与复现验证）
- [x] 运维基线：`/healthz`、`/readyz`、优雅关闭、备份/恢复工具、Docker/Compose 模板
- [x] 移动端基础阅片：检查列表、检查详情、逐帧 Orthanc/mini-PACS PNG 预览、失败重试
- [ ] 真实负载均衡、MySQL 复制、共享存储与容器部署验收
- [ ] Android/iOS 真机与原生诊断级 DICOM 阅片（本期明确不做原生解码）

---

## 本地验证结果（2026-11-25）

### 定向后端测试：57 项通过

| 测试文件 | 结果 | 说明 |
| --- | --- | --- |
| `health.test.js` | 2 passed | 存活/就绪检查 |
| `pacsWorkflow.test.js` | 7 passed | MWL、HL7、MPPS、`.wl` 发布 |
| `mpps.test.js` | 3 passed | N-CREATE/N-SET、状态码、命令 UID |
| `pacsReports.test.js` | 14 passed | 报告状态流、职责分离、乐观锁 |
| `dicomAnnotations.test.js` | 4 passed | GSPS/SR 导入导出（`PACS_BACKEND=mini`） |
| `pacs.test.js` | 18 passed | mini-PACS 定向回归（`PACS_BACKEND=mini`） |
| `security.test.js` | 9 passed | 认证、RBAC、审计与拒绝尝试 |

每个文件均单独启动进程，未运行全量测试套件。

### 浏览器与构建

- Web：admin 登录、40 切片合成 CT 调阅、模板 `12131`、报告草稿→审核→签发→重新打开、审计查询、MPR/3D/Cine 均通过。
- Web 权限：viewer 影像只读、报告只读、写操作按钮禁用；直接调用批注/归档/审计接口被拒且落审计。
- DICOM 批注：GSPS/SR 导出与真实文件输入 UI 导入通过；清空、绘制 `125 mm` 长度批注、保存、重载复现通过。
- 移动端 Web：登录、检查列表、进入合成 CT、`1 / 40`→`2 / 40` 翻帧通过；模拟第 3 帧下载失败后显示重试入口，重试成功恢复。
- `packages/web`：`pnpm build-only` 成功；`pnpm build` 被既有非 PACS 全项目类型错误阻断。
- `packages/app`：`pnpm build:web` 成功（HBuilderX 5.34，uni-app x VDOM Web 产物）。

### 运维与边界

- 本地 `/healthz`、`/readyz` 均返回 200；就绪检查同时确认 MySQL 与 Orthanc。
- 备份/恢复 CLI 帮助与“缺少 `--confirm RESTORE` 拒绝执行”保护已验证；未对真实数据备份或恢复。
- Docker CLI 不可用，Compose 仅完成静态审查，未执行容器构建或启动。
- 精确清理了 1 条已确认的失败测试孤儿 MPPS 记录（SOP UID `1.2.826.0.1.3680043.10.999.54848900.1`），未广泛删除数据。
- 只读完整性检查另发现 9 条 2026-11-24 历史 MPPS 记录指向已删除工作单（id 2–10，SOP UID 根 `1.2.826.0.1.3680043.10.999`）。其 `MP...ACC` 访问号、数字 UID、`IN PROGRESS` 状态及失败测试日志均指向历史集成测试残留；未纳入授权清理范围，保留待确认。
- 结构性根因是 `pacs_mpps.worklist_id` 没有索引/外键，且 `deleteWorklist` 不检查关联 MPPS；`CREATE TABLE IF NOT EXISTS` 也不会 retrofit 现有库。最小修复应在事务内锁父工作单并拒绝删除关联记录，清理精确孤儿后再通过迁移增加 `ON DELETE RESTRICT` 外键，并补充删除保护测试。

## 本地验证结果（2026-11-28）

- `pnpm --filter hs-sf-web type-check`：通过。
- `pnpm --filter hs-sf-web test:run`：10 个测试文件、64 项测试全部通过，含 PACS 视口配置 6 项。
- `pnpm --filter hs-sf-backend test -- __tests__/pacs.test.js --runInBand`：定向 PACS 测试 23 项全部通过；连同 health/workflow/mpps/reports/dicomAnnotations/security 逐文件复跑，共 78 项通过、1 项按平台跳过；未运行会触碰共享影像库的全量后端套件。
- `pnpm --filter hs-sf-web build`：类型检查与生产构建通过；仍仅有 Cornerstone codec 浏览器外部化、PACS chunk 体积和 `hs-admin-ui` CommonJS 既有告警。
- 真实 Edge + WebGL 回归通过：默认冠状/轴位双视口、四视口、单视口矢状位、STACK 窗位/反色/镜像、Cine 播放/暂停、3D、报告抽屉、OT→CT 序列往返、活动视口 B。
- 回归中未出现 JavaScript 未捕获异常。OT 样例的 PNG 缩略图仍由后端明确返回 415，前端按既有占位图降级；CT 原始影像、MPR、3D 与逐帧阅片不受影响。
- 合成 CT 的冠状位/矢状位接近边缘状属于本地样例几何特征，已在本地灌入的 40 切片 CT 样例中验证；生产前仍需真实模态数据验收。

### 最终风险回归

- Cornerstone 批注事件改由全局 `eventTarget` 监听，并按渲染引擎、视口和引用影像隔离事件；加载、模式切换和保存期间的渲染事件不会误标未保存修改。
- 用户批注计数和脏状态仅统计可持久化工具，MPR 自动生成的 `Crosshairs` 不再计入批注；真实 Length 绘制、未保存确认、删除事件复测通过。
- 无序列检查会清理序列状态、影像映射、切片计数、批注状态和视口，画布数量归零；随后重新进入 CT 可正常恢复。
- 连续执行 3 次 CT→退出诊断工作区→重新进入流程，未发现旧视口、旧批注、残留画布或异常播放状态。
- Cine 启动与立即切换 MPR 的竞态复测通过；异步翻帧完成后会校验序列、视口和播放代次，不会重新开启播放或残留暂停状态。
- 体积缓存增加阅片器实例与体积构建代次标识；过期构建只销毁自身产物，快速切换与退出重进不会复用或释放其他序列的体积。
- 上述浏览器回归均未发现未捕获 JavaScript 异常；已知 OT 样例 PNG 预览返回 415 的降级路径保持不变。

## 剩余上线前工作

1. 部署环境配置 Orthanc 认证、TLS 证书与 Node HTTPS，完成网络和密钥验收。
2. 使用真实模态设备验证 MWL 查询、HL7 ORM/ORU、MPPS 状态回写及 C-STORE。
3. 在隔离环境执行容器构建、Compose 启动、备份恢复演练与健康检查。
4. 按部署需求补齐负载均衡、MySQL 复制、共享存储和监控告警。
5. 如需 Android/iOS 真机能力，单独立项；当前移动端仅提供基础 PNG 预览。

---

## 附录 A · 运行与验证

```bash
# 后端（packages/backend）
npm start                       # node src/index.js（生产/本地）
npm run dev                     # nodemon 热重载
node scripts/migratePacs.js     # 非破坏迁移：建/补 PACS 表（含 pacs_audit_log）
node scripts/seedPacsUsers.js   # 本地测试角色账号 tech/radio/viewer（密码 123456）
npm test                        # 全部测试（禁止用于本地影像库；请只跑目标测试文件）
node test-runner.js __tests__/security.test.js   # 仅跑隔离安全测试（推荐，不碰影像）

# Orthanc 内核（packages/backend/orthanc，免安装）
./start-orthanc.sh              # 或 powershell ./start-orthanc.ps1
# HTTP 8042 / DICOM C-STORE 4242 / AET HS_PACS

# 前端（packages/web）
npm run dev                     # Vite，端口 8091，/sf-web 代理到后端 3001
```

后端模式由 `.env` 的 `PACS_BACKEND` 切换：`orthanc`（默认，代理 Orthanc）/ `mini`（DB+磁盘）。测试经 `test-runner.js` 强制 `PACS_BACKEND=mini` 隔离。

### 本期新增验证命令

```bash
# packages/backend：每个测试文件单独运行，禁止全量测试；test-runner 固定 NODE_ENV=test、PACS_BACKEND=mini
node test-runner.js __tests__/health.test.js --runInBand --silent
node test-runner.js __tests__/pacsWorkflow.test.js --runInBand --silent
node test-runner.js __tests__/mpps.test.js --runInBand --silent
node test-runner.js __tests__/pacsReports.test.js --runInBand --silent
node test-runner.js __tests__/dicomAnnotations.test.js --runInBand --silent
node test-runner.js __tests__/pacs.test.js --runInBand --silent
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

## 附录 B · 关键约定与坑

- 响应契约统一 `{code:1|0, data, msg}`；认证/授权失败返回 HTTP 200 + `code:0`（前端按 code 判定）。
- 五层结构 routes→controllers→services→models→validators；导入别名 `#config/#controllers/#middleware/#models/#routes/#services/#utils/#validators`。
- 迁移单一数据源 `scripts/pacsSchema.js`（`pacsTables` 数组，`CREATE TABLE IF NOT EXISTS`），迁移/初始化/测试共用。
- Orthanc 原生 REST 用内部 ID，**DICOM UID 不能直接当 REST 标识**，需 `/tools/lookup` 映射；`/tags?simplify` 取扁平关键字；`/metadata/*` 返回纯文本。
- Cornerstone wadouri 影像走独立 XHR，不经 `Utils.useRequest`，需 `beforeSend` 手动注入 `Authorization`。
- 角色不放进 JWT（避免改权后旧 token 带旧角色），`requireRole` 每次以库为准。

## 附录 C · 安全 caution（务必遵守）

- `scripts/initAdmin.js` 是**破坏性**脚本（`DROP DATABASE`）——**严禁**对现有库运行。
- `__tests__/pacs.test.js` 当前通过 `cleanupPacsTestData` 按测试生成的精确 UID/账号清理，但全量套件仍包含其他共享库测试——**不要**跑全量测试套件，只单独跑目标测试文件。
- `packages/backend/.env` 已 `git rm --cached` 停止跟踪，本地 JWT/Orthanc 凭据已轮换；旧值仍存在于 Git 历史，生产前需按组织流程处理历史泄露。
- 样例/真实 CT 影像**仅本地测试用**；Orthanc 当前 loopback 绑定、未开认证，仅供本地联调。
