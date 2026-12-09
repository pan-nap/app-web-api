# 项目开发规范

## Skills 使用规则

项目级规范位于仓库内 `.agents/skills/`；通用技能 `uniapp-x`、`uts-plugin` 已迁移至用户级全局 skill 目录（`~/.agents/skills/`，Windows 即 `C:\Users\Admin\.agents\skills\`），按 skill 名称调用即可。AI 在执行以下任务时，**必须**先读取相应的 skill 规范：

| 任务类型             | Skill 文件                                                 | 触发条件                                                                         |
| -------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| API 接口开发         | `api-design/SKILL.md`                                      | 创建或修改接口路由、控制器                                                       |
| 弹窗组件开发         | `popup-component/SKILL.md`                                 | 创建或修改弹窗组件                                                               |
| Store 开发           | `store-data-decoupling/SKILL.md`                           | 创建或修改 Pinia Store                                                           |
| Store 开发（移动端） | `~/.agents/skills/uniapp-x/references/state-management.md` | 创建或修改 `packages/app/store/*.uts`（pinia setup store、状态命名 `info`）      |
| 表格页面开发         | `vxe-table-usage/SKILL.md`                                 | 创建或修改表格/列表页面                                                          |
| UI 组件使用          | `hs-admin-ui/SKILL.md`                                     | 使用 Element Plus、VXE-Table 组件                                                |
| 移动端开发           | `~/.agents/skills/uniapp-x/SKILL.md`                       | 开发 uni-app x 移动端应用                                                        |
| 代码/功能评审        | `code-review/SKILL.md`                                     | 功能完成、提交/合并前评审（严重度分级 + 登记 BUG）                               |
| 问题 / 坑点沉淀      | `pitfalls/SKILL.md`                                        | PACS 查 `pitfalls/references/pacs.md`；新问题按 `BUG-xx`/`P-xx` 写入对应主题文件 |

## 开发生命周期门禁（计划 → 实践 → 评审 → 回顾）

任何涉及**代码修改 / 新功能 / 修 bug** 的开发任务，必须按四阶段闭环推进：**开工前先读对应 checklist，收口时更新对应文档**。完整流程见 `.agents/skills/dev-lifecycle/SKILL.md`。

| 阶段       | 触发       | 必读 checklist                       | 记录载体（唯一写入口）                                       | 准出条件                      |
| ---------- | ---------- | ------------------------------------ | ------------------------------------------------------------ | ----------------------------- |
| ① 计划制定 | 任务开始   | `dev-lifecycle/references/plan.md`   | `docs/pacs/<阶段>-plan.md`（如 `p5-plan.md`）                | 范围/文件/验证明确 + 用户确认 |
| ② 开发实践 | 方案获批   | `dev-lifecycle/references/dev.md`    | `docs/pacs/PACS开发清单.md`（§5 条目状态）                   | 类型检查/定向单测/构建通过    |
| ③ 功能评审 | 完成待提交 | `dev-lifecycle/references/review.md` | `.agents/skills/pitfalls/references/pacs.md`（BUG 台账）     | 无 P1/🔴 OPEN                 |
| ④ 测试回顾 | 验收收口   | `dev-lifecycle/references/retro.md`  | `docs/pacs/PACS开发清单.md`（§6 进度）+ `p<阶段>-plan.md` §7 | DoD 达成 + 坑点沉淀           |

硬约定：

- **阶段① 未获用户确认，不得进入阶段② 写码**（即 always-on「先规划后开发」）。
- **阶段方案固定七段**：总览与约束 / 变更清单（按文件，改前→改后）/ 实施顺序与依赖 / 验证方式 / 关键风险 / 已拒绝的备选方案 / 完成状态。开工前建文档，收口回填；总纲 `PACS开发清单.md` 只放路线/里程碑/范围/DoD/验证/决策/开放问题/附录。
- 文档只保留结论/证据，跨文档**只引用不复制**，避免双写漂移（事实源见 `docs/pacs/PACS开发清单.md` §0）。
- 问题与坑点**先查后记、只在一处维护**：问题编号 `BUG-NN`、坑点 `P-<里程碑>-<NN>`，正文写入 `pitfalls/references/<主题>.md`（PACS → `pacs.md`），别处仅引用 ID。

---

## 新增模块流程

1. **阅读相关 skill 规范**：根据模块类型，先读取对应的 SKILL.md（项目级在 `.agents/skills/`，移动端/UTS 在 `~/.agents/skills/`）
2. **按照规范创建文件**：严格遵循 skill 中定义的目录结构、命名规范、代码模式
3. **验证代码质量**：确保代码符合 skill 中的所有规范要求
4. **编写测试用例**：根据模块类型，编写对应的测试用例，确保代码质量和功能正确性

> 本节即「开发生命周期」阶段②（开发实践）的落地细节；完整四阶段见 `.agents/skills/dev-lifecycle/SKILL.md`。

## 移动端开发特别说明

> 必读 skill 见上表「移动端开发 / Store 开发（移动端）」两行。类型范围：`.uvue` 页面按普通 js/ts 写、不要求强类型；只有 `uni_modules/*/utssdk/`（编译为 Kotlin/Swift/ArkTS）必须遵循 UTS 强类型，详见两个 skill 的范围约定。
