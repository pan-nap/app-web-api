# 项目开发规范

## Skills 使用规则

项目级规范位于仓库内 `.agents/skills/`；移动端通用技能 `uniapp-x`（框架）、`uts-plugin`（插件）、`uniapp-x-spec`（项目信息文档 + 新项目脚手架）已迁移至用户级全局 skill 目录 `~/.agents/skills/`（Windows 为 `%USERPROFILE%\.agents\skills\`）。两级 skill 均按**名称**调用，表格中的路径只用于定位文件。AI 在执行以下任务时，**必须**先读取相应的 skill 规范：

| 任务类型             | Skill 文件                                                 | 触发条件                                                                                      |
| -------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| API 接口开发         | `api-design/SKILL.md`                                      | 创建或修改接口路由、控制器                                                                    |
| 弹窗组件开发         | `popup-component/SKILL.md`                                 | 创建或修改弹窗组件                                                                            |
| Store 开发（web端）  | `store-data-decoupling/SKILL.md`                           | 创建或修改 Pinia Store                                                                        |
| Store 开发（移动端） | `~/.agents/skills/uniapp-x/references/state-management.md` | 创建或修改 `packages/app/store/*.uts`（pinia setup store、状态命名 `info`）                   |
| 表格页面开发         | `vxe-table-usage/SKILL.md`                                 | 创建或修改表格/列表页面                                                                       |
| UI 组件使用          | `hs-admin-ui/SKILL.md`                                     | 使用 Element Plus、VXE-Table 组件                                                             |
| 移动端开发           | `~/.agents/skills/uniapp-x/SKILL.md`                       | 改 `packages/app` 的 `.uvue` 页面、组件、`uni.*` API 调用                                     |
| UTS 插件开发         | `~/.agents/skills/uts-plugin/SKILL.md`                     | 开发/调试 `uni_modules/*/utssdk/`（类型限制、STOMP/MQTT、TRTC、三平台混编）                   |
| 新建移动端项目       | `~/.agents/skills/uniapp-x-spec/SKILL.md`                  | 用 `create-project.mjs` 生成新工程骨架；维护项目信息文档                                      |
| 开发流程门禁         | `dev-lifecycle/SKILL.md`                                   | **所有开发任务**（计划制定→开发实践→功能评审→测试回顾），按 L0/L1/L2 定文档颗粒度             |
| 代码/功能评审        | `code-review/SKILL.md`                                     | 功能完成、提交/合并前评审（严重度分级 + 登记 BUG）                                            |
| 问题 / 坑点沉淀      | `pitfalls/SKILL.md`                                        | PACS 查 `pitfalls/references/pacs.md`；问题 `BUG-NN`、坑点 `P-<里程碑>-<NN>` 写入对应主题文件 |

---

## 新增模块流程

1. **阅读相关 skill 规范**：按上表确定模块类型，先读对应 SKILL.md（项目级 `.agents/skills/`，移动端/UTS 用用户级 `~/.agents/skills/`）；并先在 `docs/README.md` 定位本次改动所属**业务域**（PACS / EMR / 基础平台 / 移动端）及其开发清单。**后端新增模块**另读 `api-design/references/new-module-flow.md`，其中 `package.json` 的 `imports` 别名一步漏配会直接报 `ERR_PACKAGE_IMPORT_NOT_DEFINED`
2. **按规范建文件**：目录结构、命名、代码模式以 skill 为准，不另立风格
3. **补测试并跑验证**：新增/改动的逻辑补对应测试，**逐文件单独运行**（不跑触碰共享数据如影像库的全量套件）；验证通过才算收口

## 移动端创建新项目

唯一入口是用户级 **`uniapp-x-spec`**（不是 `uniapp-x`）：`scripts/create-project.mjs` + `templates/` 是骨架的唯一来源，禁止手抄目录树。

```bash
# 只看清单，不落盘（98 文件：文本 90 / 二进制 8 / 空文件 1）
node "$HOME/.agents/skills/uniapp-x-spec/scripts/create-project.mjs" --list

# 生成到空目录（目标非空拒写，加 --force 才覆盖同名文件）
node "$HOME/.agents/skills/uniapp-x-spec/scripts/create-project.mjs" ../新项目 \
  --name "应用名" --package com.example.app --appid "__UNI__XXXXXXX" \
  --api "https://dev.example.com:6060" --prefix rcs-web --port 8099
```

- Git Bash 下 `--prefix` **不要写前导斜杠**（写 `rcs-web`，脚本自动补 `/`），否则会被转成路径；
- 新项目组件统一 `page-` 前缀；`packages/app` 的 `hs-icon` / `hs-screen` 属历史命名，不追溯改名；
- **回灌义务**：改动框架层文件（`components/page-*`、`hook/`、`interceptors/`、`utils/`、`js_sdk/`、`uni_modules/hs-*`、根配置、`scripts/`）后，必须同步回 `templates/` 并重跑 `--list`，否则新项目会把旧 bug 继承成「标准」（规则见 `uniapp-x-spec` 附录 B/D.5）。

## 开发流程

- **所有开发任务**统一走 `dev-lifecycle` 四阶段（计划制定→开发实践→功能评审→测试回顾），阶段一个不少；规模只决定**文档颗粒度**与**是否需要显式确认方案**，不决定是否落文档。三档（L0/L1/L2）判定标准与各阶段产物落点，唯一来源在该 skill，此处不复制。
- 纯问答、解释、只读排查**不属于开发**，直接回答，不落文档。
- 评审动作对**所有**改动适用（`code-review`）；BUG 落盘登记在 L2 强制，L0/L1 在台账「验证结果」列留结论。

## 文档导航

- 总索引：`docs/README.md`（业务域 → 开发清单 / 变更台账 / plans 的映射）
- 各业务域唯一事实源：`docs/<模块>/开发清单.md`（统一 §0 文档地图 / §5 条目状态 / §6 当前进度）；PACS 为 `docs/pacs/PACS开发清单.md`
- 改动流水：`docs/<模块>/变更台账.md`（L0/L1/L2 全部登记，倒序追加）
- 阶段方案：`docs/<模块>/plans/<YYYYMMDD>-<slug>.md`（L1 五段 / L2 七段）；历史命名如 `docs/pacs/p5-plan.md` 保留原名并在索引标注
- 问题与坑点：`.agents/skills/pitfalls/references/<主题>.md`（PACS → `pacs.md`）
- 新增业务域：在 `docs/` 下建 `<域名>/`（开发清单 + 变更台账 + plans），并在 `docs/README.md` §1 登记
