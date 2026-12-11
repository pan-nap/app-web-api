# P5 生产化实施方案

> 本文件与 `PACS开发清单.md` 同级存放，作为 **P5 里程碑的规划基线**，便于问题追溯与逐步收口。
> 总纲见 [`PACS开发清单.md`](./PACS开发清单.md)（路线图 / 里程碑 / DoD / 开放问题 / 当前进度）；条目事实见其 §5；问题与坑点见 [`pacs.md`](../../.agents/skills/pitfalls/references/pacs.md)。
> 坑点库：[`../../.agents/skills/pitfalls/references/pacs.md`](../../.agents/skills/pitfalls/references/pacs.md)（记录规范见同目录 `SKILL.md`）。
> 创建：2026-12-09 ｜ 状态：**规划中（Step 0 完成，Step 1–7 未开工）**

---

## 1. 总览与约束

**目标**：把 P3/P4 已本地验证的基线推进到**可上线**——MPPS 引用完整性、AET 统一、安全收口与 TLS、容器实跑与备份恢复演练、可观测、真实模态联调。

**已拍板边界**：

1. P5 **不做** P6 合规（去标识 / PHI / 等保 / HIPAA 映射），另行立项。
2. **不引入 K8s / Helm**，只用现有 `docker-compose.yml`；规模与运维能力未到。
3. **不新拆独立仓库**，继续 pnpm monorepo（`packages/backend`、`packages/web`、`packages/app`）。
4. 真实模态设备未到位前，用 **Orthanc peer / dcm4che 模拟**，结论标注「模拟验证」，不得冒充生产验收。
5. 本阶段**只做生产化加固**，不改 P3/P4 已验收的诊断业务行为，不新增阅片/报告功能。
6. BUG-002（MPPS 基于 `dcmjs-dimse`）本阶段**只做适用性评估并留结论**，不替换底层库。

**分层与事实源铁律**：

- 改 `pacsSchema.js` / `routes/pacs.js` / `PacsWorkflowService` / `config/workflow.js` 后，必须同步 `PACS开发清单.md` §5 条目状态与本文对应 Step。
- 阶段级结论（完成度总表、验证摘要）只写 `PACS开发清单.md` §6；本文只留 Step 过程与偏差。
- 验证记录附**环境指纹**：commit sha / Node 版本 / OS / 浏览器或设备型号 / 执行时间。

**坑点收口**：

- 动手排查前先查坑点库「症状速查表」，命中即复用根因，不重复试错。
- 新坑编号 `P-P5-NN`，正文**只在** `pitfalls/references/pacs.md` 维护；本文与代码注释只写名字和 ID。

---

## 2. 变更清单（按文件）

### A. 新增

- **`packages/backend/__tests__/pacsOps.test.js`**：覆盖 `/metrics` 可采集、备份→恢复成功路径、恢复前生产环境闸门拒绝。`pacsSchema`/工作流的删除保护用例仍放回既有 `mpps.test.js`、`pacsWorkflow.test.js`，不另建文件。

### B. 修改

**`packages/backend/scripts/pacsSchema.js`**

- 改前：`pacs_mpps.worklist_id`（`BIGINT NULL`）为普通列，无索引、无外键。
- 改后：加 `KEY idx_worklist_id (worklist_id)` 与 `CONSTRAINT fk_mpps_worklist FOREIGN KEY (worklist_id) REFERENCES pacs_worklist(id) ON DELETE RESTRICT`（注意：存的是 `pacs_worklist.id` 自增主键，**不是** `worklist_uid`；可空列允许 `NULL`）。
- 注意：`CREATE TABLE IF NOT EXISTS` 对已存在库不生效，存量库必须走 `migratePacs.js`。

**`packages/backend/scripts/migratePacs.js`**

- 改前：无 MPPS 约束 retrofit。
- 改后：幂等迁移——查 `information_schema` 判断索引/外键是否存在；先清理或阻断存量孤儿记录（输出清单并中止，不静默删），再加索引与外键。

**`packages/backend/src/models/PacsWorkflowModel.js`（`deleteWorklist`）**

- 改前：直接 `DELETE`（`pacs_worklist` 按 `worklist_uid` 定位）。
- 改后：事务内锁定该工作单行并统计 `pacs_mpps WHERE worklist_id = <id>`，计数 > 0 时抛出业务错误；依赖外键 `RESTRICT` 兜底。

**`packages/backend/src/services/PacsWorkflowService.js`（`deleteWorklist`）**

- 改前：不校验关联 MPPS，直接删。
- 改后：捕获外键冲突/业务错误，转成统一响应 `{code:0,msg:"存在关联 MPPS，禁止删除"}`，并记录审计动作。

**`packages/backend/src/config/workflow.js` + `packages/backend/scripts/renderOrthancConfig.js`**

- 改前：`MPPS_AE_TITLE` 默认 `HS_MPPS`，与 Orthanc `HS_PACS` 不一致。
- 改后：AET 单一默认值 `HS_PACS`；`orthanc.json` 的 `DicomAet` 由 `renderOrthancConfig.js` 从同一配置渲染，不再两处手改。

**`packages/backend/orthanc/orthanc.json`**

- 改前：AET 手写，易与后端配置漂移。
- 改后：标注为 `renderOrthancConfig.js` 生成物，只改渲染源。

**`packages/backend/orthanc/orthanc.production.json`**

- 改前：TLS 段仅模板占位（`SslEnabled`/证书路径未落地）。
- 改后：落地证书路径、HTTPS 端口、`RemoteAccessAllowed` 收敛；保留「由部署方填写密钥」的占位注释，不提交任何私钥。

**`packages/backend/src/index.js`（CORS）**

- 改前：`app.use(cors())` 默认全放行。
- 改后：白名单来自配置（本地 `localhost` 端口 + 生产域名），非白名单来源回 403 并记审计。

**`packages/backend/scripts/seedPacsUsers.js`**

- 改前：弱口令 `123456` 无环境闸门。
- 改后：`NODE_ENV === 'production'` 直接拒绝执行；非生产需显式 `--yes` 确认参数。

**`packages/backend/src/routes/health.js`**

- 改前：仅 `/healthz`、`/readyz`。
- 改后：新增 `/metrics`，输出 text exposition（至少：进程启动时间、HTTP 请求计数/耗时、DB 查询失败数、Orthanc 调用失败数）。不引入独立 sidecar。

**`packages/backend/scripts/backupPacs.js` / `restorePacs.js`**

- 改前：恢复零测试、无环境校验、需停机。
- 改后：增加 `--dry-run` 与生产环境双重确认；备份产物含 manifest（时间/表数/影像目录校验和），恢复先校验 manifest。

**`docker-compose.yml`**

- 改前：未实跑（mysql / backend / orthanc / web 四服务已定义）。
- 改后：补 healthcheck 依赖顺序、备份与证书目录挂载、`orthanc` 生产配置挂载开关；实跑通过后记录启动耗时与内存基线。

### C. 本阶段不做

- K8s / Helm / 服务网格。
- P6 去标识、PHI 分级、等保映射。
- 替换 MPPS 底层库（BUG-002 仅评估）。
- 补齐 GSPS Cobb/CircleROI/Probe/Crosshairs（BUG-008，另排期）。
- 真机原生 DICOM 解码（范围边界，见 `PACS开发清单.md` §1）。

---

## 3. 实施顺序与依赖

0. **Step 0 文档基线**：建本文件；坑点库不预生成条目，踩到再记。✅
1. **Step 1 MPPS 引用完整性**（BUG-001）：`pacsSchema.js` → `migratePacs.js` → Model/Service 删除保护 → `mpps.test.js` / `pacsWorkflow.test.js` 补用例。无外部依赖，先做。
2. **Step 2 AET 统一**（BUG-007）：`config/workflow.js` 默认值 + `renderOrthancConfig.js` 单点渲染 + 重新生成 `orthanc.json`。依赖 Step 1（同一批配置改动一起验证）。
3. **Step 3 安全收口与 TLS**（BUG-004 / BUG-009 / BUG-010）：种子账号闸门 → CORS 白名单 → 凭据轮换流程 → `orthanc.production.json` TLS 落地。
4. **Step 4 容器实跑与备份恢复**（BUG-011 / 关联 BUG-005）：`docker-compose.yml` 实跑 → 备份/恢复脚本加固 → 演练记录（RTO/RPO）。依赖 Step 3 的证书与配置。
5. **Step 5 可观测**（BUG-006）：`/metrics` + 告警规则（位置待监控栈拍板，见 `PACS开发清单.md` §9）。依赖 Step 4（容器内可采集）。
6. **Step 6 真实模态联调**（BUG-007 / BUG-012）：MWL / HL7 / MPPS / C-STORE；同时拍板「工作流默认开关 + 最小工作单 UI 或明确不做」。设备未到则用 Orthanc peer / dcm4che，标注模拟。
7. **Step 7 收口**：逐文件定向测试、构建、回填本文 §7 与 `PACS开发清单.md` §6，沉淀 `P-P5-NN`。

---

## 4. 验证方式

> 建议**逐文件运行**（BUG-005：多测试触碰共享影像库，并发/全量容易互相污染）。`test-runner.js` 会把参数透传给 jest，并固定 `NODE_ENV=test`；mini-PACS 已下线，不再强制 `PACS_BACKEND=mini`。

| Step | 命令 / 动作                                                                                             | 通过标准                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1    | `cd packages/backend && node test-runner.js __tests__/mpps.test.js` 与 `__tests__/pacsWorkflow.test.js` | 新增删除保护用例通过；存量孤儿场景返回明确错误而非 500                         |
| 1    | `mysql> SHOW CREATE TABLE pacs_mpps`                                                                    | 含 `idx_worklist_id`，且外键指向 `pacs_worklist(id)` 并带 `ON DELETE RESTRICT` |
| 2    | `node scripts/renderOrthancConfig.js` 后 `git diff packages/backend/orthanc/orthanc.json`               | `DicomAet` 与 `config/workflow.js` 默认值一致，无手改残留                      |
| 3    | `curl -H "Origin: http://evil.test" -I http://localhost:<port>/pacs/studies`                            | 非白名单来源 403，白名单来源正常                                               |
| 3    | `NODE_ENV=production node scripts/seedPacsUsers.js`                                                     | 拒绝执行并给出明确提示                                                         |
| 3    | `openssl s_client -connect <host>:<tls-port> -CAfile <ca.pem> -verify_return_error`                     | 证书链验证通过、协议版本符合要求                                               |
| 4    | `docker compose up -d` → `/readyz`                                                                      | 四服务健康，`/readyz` 返回 `ready`，启动耗时有记录                             |
| 4    | `node scripts/backupPacs.js` → 删库/删目录 → `node scripts/restorePacs.js` → `/readyz` + 抽查影像       | 恢复后数据与 manifest 一致，记录 RTO/RPO                                       |
| 5    | `curl http://localhost:<port>/metrics`                                                                  | 文本指标可采集，含约定指标项                                                   |
| 6    | 模态/模拟端 C-ECHO、MWL 查询、MPPS N-CREATE/N-SET、C-STORE                                              | 工作流全链路连通，AET 一致，结论标注真实/模拟                                  |
| 7    | `dart`/web 类型检查、`pnpm build`、逐文件测试汇总                                                       | 无回归；偏差如实记录                                                           |

---

## 5. 关键风险与缓解

- **已存在库不会被 `CREATE TABLE IF NOT EXISTS` 补约束** → 迁移必须查询 `information_schema` 幂等添加，并在有孤儿时中止而非静默删数据。
- **备份恢复演练会碰共享影像库**（BUG-005 同源风险）→ 演练使用独立备份目录与临时库名，结束即销毁。
- **TLS 证书来源未定**（见 `PACS开发清单.md` §9）→ Step 3 先完成「配置与验证脚本」，证书在部署环境替换，不阻塞其他 Step。
- **真实设备档期不可控** → Step 6 允许模拟验证，但必须在 `PACS开发清单.md` §6 明确标注「模拟」，不得计入生产验收。
- **`/metrics` 自研实现性能开销** → 只做计数器与请求耗时直方图，不采集业务明细，避免每请求额外查询。
- **AET 改动可能使既有本地 Orthanc 数据不可查** → 改动后重跑 `orthancPacs.test.js`，并按 `P-P3-03`/`P-P2-01` 的边界确认只影响新写入路径。

---

## 6. 已拒绝的备选方案

- **上 K8s/Helm**：运维能力与规模均未到，Compose 足够；引入后调试成本大于收益。
- **`/metrics` 用独立 sidecar / 独立 exporter 进程**：多一个组件与端口，收益不明显，直接在后端路由暴露。
- **立即替换 `dcmjs-dimse`**：无明确替代品的等价比对结论前不换，先评估（BUG-002 保持 OPEN）。
- **把 P5 工作拆成新的独立仓库**：破坏 monorepo 共享中间件与统一响应约定。
- **为每个阶段建 `plans/` 子目录**：当前阶段数量少，平铺更直观（已拍板）。
- **P1–P4 事后补写实施方案**：过程无法还原，反推等于编造；只保留 `PACS开发清单.md` §6 的结论。

---

## 7. 完成状态（P5 收尾）

> 开工时为空白，每步完成后回填；全部结束时写结论与坑点清单。

| Step              | 状态      | 证据   | 偏差 / 备注 |
| ----------------- | --------- | ------ | ----------- |
| 0 文档基线        | ✅        | 本文件 | —           |
| 1 MPPS 引用完整性 | ⬜ 未开工 | —      | —           |
| 2 AET 统一        | ⬜ 未开工 | —      | —           |
| 3 安全收口与 TLS  | ⬜ 未开工 | —      | —           |
| 4 容器与备份恢复  | ⬜ 未开工 | —      | —           |
| 5 可观测          | ⬜ 未开工 | —      | —           |
| 6 真实模态联调    | ⬜ 未开工 | —      | —           |
| 7 收口验证        | ⬜ 未开工 | —      | —           |

**坑点清单**：待收口（占位 `P-P5-NN`，正文在 `pitfalls/references/pacs.md`）。

**⏭ 待人工 / 后置**：证书签发与部署环境替换、真实模态设备排期、监控栈选型（`PACS开发清单.md` §9）。
