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

## 开发生命周期门禁（大任务专用）

仅当任务同时满足「**大改动**」（涉及 ≥3 文件；改变公开接口 / 数据结构 / 架构；删除、迁移类操作）**且**「**文档驱动**」（需依据某个开发文档 / 开发清单按里程碑 / DoD 分步推进，不局限 PACS）时，才启用 `dev-lifecycle` 四阶段闭环（计划 → 实践 → 评审 → 回顾）；其余微 / 中小改动、无需文档驱动的任务走 always-on「先规划后开发」。阶段划分、checklist、记录载体、准出条件**以 `.agents/skills/dev-lifecycle/SKILL.md` 为准**，此处不重复维护。

---

## 新增模块流程

1. **阅读相关 skill 规范**：根据模块类型，先读取对应的 SKILL.md（项目级在 `.agents/skills/`，移动端/UTS 在 `~/.agents/skills/`）
2. **按照规范创建文件**：严格遵循 skill 中定义的目录结构、命名规范、代码模式
3. **验证代码质量**：确保代码符合 skill 中的所有规范要求
4. **编写测试用例**：根据模块类型，编写对应的测试用例，确保代码质量和功能正确性

> 本节即「开发生命周期」阶段②（开发实践）的落地细节；完整四阶段见 `.agents/skills/dev-lifecycle/SKILL.md`。

## 移动端开发特别说明

> 移动端 / Store / UTS 插件开发必读上表对应 skill（`uniapp-x`、`uts-plugin`）；类型范围（`.uvue` 不强类型、`uni_modules/*/utssdk/` 强类型）等具体约定**以 skill 为准**，此处不重复维护。
