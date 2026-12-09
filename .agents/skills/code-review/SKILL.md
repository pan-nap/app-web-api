---
name: "code-review"
description: "代码/功能评审标准与严重度分级（🔴/🟠/🟢）。功能完成、提交或合并前评审时使用；覆盖正确性/数据/安全/影响面/性能/可维护/可测性，并登记问题到 .agents/skills/pitfalls/references/pacs.md。"
---

# 代码 / 功能评审标准

> 开发生命周期**阶段③「功能评审」的权威细化标准**；阶段门禁见 `.agents/skills/dev-lifecycle/references/review.md`。
> 发现的问题一律登记到 `.agents/skills/pitfalls/references/pacs.md` 的 §1 问题台账（`BUG-xx`），不在此重复正文。

## 快速定位

| 维度   | 关注点                              | 详见                                 |
| ------ | ----------------------------------- | ------------------------------------ |
| 正确性 | 边界、空值、并发/竞态、状态机、幂等 | [checklist](references/checklist.md) |
| 数据   | 索引/外键/事务/乐观锁、迁移非破坏   | [checklist](references/checklist.md) |
| 安全   | 鉴权/越权/注入/凭据/TLS/审计        | [checklist](references/checklist.md) |
| 影响面 | 调用方、对外契约、配置、文档同步    | [checklist](references/checklist.md) |
| 性能   | N+1 查询、大对象、内存/体积释放     | [checklist](references/checklist.md) |
| 可维护 | 命名/分层/重复/风格                 | [checklist](references/checklist.md) |
| 可测性 | 测试补充、可复现、不碰共享数据      | [checklist](references/checklist.md) |

## 严重度分级

| 级别       | 判定                                              | 处置                   |
| ---------- | ------------------------------------------------- | ---------------------- |
| 🔴 Blocker | 数据损坏 / 安全漏洞 / 对外契约破坏 / 主流程不可用 | **阻断合并**，必修     |
| 🟠 Major   | 核心功能受损 / 健壮性缺陷 / 性能明显退化          | 有明确修复计划方可放行 |
| 🟢 Minor   | 命名 / 重复 / 可读性 / 可优化                     | 记录，择机处理         |

## 本项目高频红线（速查）

- 响应必须 `{code:1|0, data, msg}`；鉴权失败按既有约定（HTTP 200 + `code:0`）。
- 新接口必须挂鉴权/角色（`requireRole`），敏感动作必须落审计；权限以库为准，**不塞进 JWT**。
- SQL 一律参数化，禁拼接注入；分页/排序字段走白名单。
- 迁移用 `CREATE TABLE IF NOT EXISTS` 风格、非破坏；破坏性脚本（`initAdmin` 的 `DROP DATABASE`）**严禁**对现有库执行。
- PACS：`pacs_mpps.worklist_id` 需索引/外键 + 删除保护（BUG-001）；压缩传输语法预览 415 为已知限制（BUG-003）。
- 前端：Cornerstone wadouri 走独立 XHR，需 `beforeSend` 注入 `Authorization`；数据交互放 store 层，页面只做 UI。

## 输出与门禁

- 每条发现登记：`BUG-xx` + 根因(文件:符号) + 影响 + 严重度 + 优先级 + 验收方式，写入 `.agents/skills/pitfalls/references/pacs.md`。
- 准出：无 🔴 / P1 级 OPEN；🟠 有处理计划；变更影响与安全已评估。

## 参考文件索引

- [checklist.md](references/checklist.md) — 七维逐项勾选清单（含项目专属检查点）
