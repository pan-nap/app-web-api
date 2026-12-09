---
name: "dev-lifecycle"
description: "开发生命周期门禁：计划制定→开发实践→功能评审→测试回顾 四阶段闭环。接到涉及代码修改/新功能/修 bug 的开发任务时使用，按阶段执行 checklist 并更新对应文档。"
---

# 开发生命周期门禁

> 把"记录型文档"变成"流程驱动"：四阶段闭环，每个阶段有输入、产出、准出条件与固定文档落点。
> 与 always-on 的「先规划后开发」一致并强化——阶段①即其规划流程，阶段②③④补齐实践/评审/回顾。
> 事实源与文档导航见 `docs/pacs/PACS开发清单.md` §0。

## 快速定位

| 阶段       | 触发时机                | Checklist（开工前必读）        | 记录载体（唯一写入口）                                       |
| ---------- | ----------------------- | ------------------------------ | ------------------------------------------------------------ |
| ① 计划制定 | 任务开始、需求/方案未定 | [plan](references/plan.md)     | `docs/pacs/<阶段>-plan.md`（如 `p5-plan.md`）                |
| ② 开发实践 | 方案获批、开始写码      | [dev](references/dev.md)       | `docs/pacs/PACS开发清单.md`（§5 条目状态）                   |
| ③ 功能评审 | 功能完成、提交/合并前   | [review](references/review.md) | `.agents/skills/pitfalls/references/pacs.md`（BUG 台账）     |
| ④ 测试回顾 | 功能验收、任务收口      | [retro](references/retro.md)   | `docs/pacs/PACS开发清单.md`（§6 进度）+ `p<阶段>-plan.md` §7 |

## 门禁总则（硬约定）

- **阶段不可跳**：阶段① 未获用户确认，**不得**进入阶段② 写码（= 先规划后开发）。
- **每阶段规范动作**：开工前先读该阶段 checklist；收口时**更新对应文档**。
- **不双写**：文档只保留结论/证据，跨文档**只引用不复制**；事实源唯一在 `PACS开发清单.md`。
- **可循环**：一次任务可多次迭代 ②→③→④，但每次收口都要留验证记录 + 环境指纹（commit sha / Node / OS / 浏览器 / 时间）。
- **坑点沉淀**：按 `.agents/skills/pitfalls/SKILL.md` 先查后记，分配 `P-<里程碑>-<NN>`，写入对应主题文件（PACS → `pitfalls/references/pacs.md`），别处仅引用 ID。

## 各阶段准出条件

| 阶段       | 准出（Gate）                                             |
| ---------- | -------------------------------------------------------- |
| ① 计划制定 | 目标/范围/涉及文件/关键决策/验证方式明确，且用户明确确认 |
| ② 开发实践 | 类型检查 / 定向单测 / 构建通过；`清单 §2` 条目状态已回填 |
| ③ 功能评审 | 无 P1 / 🔴 OPEN；🟠 有处理计划；变更影响与安全已评估     |
| ④ 测试回顾 | DoD 达成；验证记录入库；坑点已沉淀；相关 BUG 已关闭/更新 |

## 与其他 skill / 规则的关系

- **阶段②** 按模块类型读对应 skill：接口→`api-design`；Store→`store-data-decoupling`；弹窗→`popup-component`；表格→`vxe-table-usage`；UI→`hs-admin-ui`。
- **阶段③** 评审标准见 `.agents/skills/code-review/SKILL.md`。
- **阶段④** 坑点沉淀见 `.agents/skills/pitfalls/SKILL.md`。
- 与 `PROJECT_RULES.md` 的「新增模块流程」一致：后者是阶段②（开发实践）的落地细节。
- 移动端开发另读用户级 `~/.agents/skills/uniapp-x`、`~/.agents/skills/uts-plugin`。

## 参考文件索引

- [plan.md](references/plan.md) — 阶段① 计划制定：只读分析、需求对齐、范围边界、规模分级、产出与确认
- [dev.md](references/dev.md) — 阶段② 开发实践：按 skill 规范实现、复用与风格一致、安全红线、条目回填
- [review.md](references/review.md) — 阶段③ 功能评审：7 维评审清单 + 🔴/🟠/🟢 严重度 + BUG 登记
- [retro.md](references/retro.md) — 阶段④ 测试回顾：验证执行、环境指纹、复盘、坑点沉淀、里程碑/BUG 收口
