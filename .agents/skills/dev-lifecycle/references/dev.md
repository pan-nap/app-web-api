# 阶段② · 开发实践

> 目标：按项目规范实现，边写边回填事实。通用步骤见 `PROJECT_RULES.md`《新增模块流程》，本文件只补充阶段② 的输入、checklist 与准出。

## 何时进入

L0：意图说明后直接进入。L1/L2：方案已获用户确认后进入。

## 输入（先读，按模块类型）

| 模块                     | 先读 skill                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| 接口路由/控制器          | `.agents/skills/api-design/SKILL.md`                                                     |
| Pinia Store              | `.agents/skills/store-data-decoupling/SKILL.md`                                          |
| 弹窗组件                 | `.agents/skills/popup-component/SKILL.md`                                                |
| 表格/列表页              | `.agents/skills/vxe-table-usage/SKILL.md`                                                |
| Element Plus / VXE-Table | `.agents/skills/hs-admin-ui/SKILL.md`                                                    |
| 移动端 / UTS 插件        | `~/.agents/skills/uniapp-x`、`~/.agents/skills/uts-plugin`（新建工程见 `uniapp-x-spec`） |

- 清单与约定：先读所属模块开发清单的对应章节（PACS → `docs/pacs/PACS开发清单.md` 附录 B 约定与坑、附录 C 安全 caution）；附录编号属 PACS 特例，其他模块按其清单自身结构定位。
- 改动归属与落点：`docs/README.md` §1 确定业务域；台账写入 `docs/<模块>/变更台账.md`。

## 步骤 checklist

- [ ] **遵循架构**：后端五层 routes→controllers→services→models→validators；前端按目录/命名约定。
- [ ] **统一契约**：响应 `{code:1|0, data, msg}`；认证/授权失败按既有约定返回。
- [ ] **复用优先**：用现有实现/组件/工具，不重复造轮子；代码风格、注释密度与周边一致。
- [ ] **安全红线**：参数化查询防注入；不绕过鉴权/审计；不擅自运行破坏性脚本（如 DROP DATABASE）。
- [ ] **范围自律**：不擅自扩大范围，不删除/回滚他人未提交改动（除非用户批准）。
- [ ] **边写边回填（按档位）**：L0 → 收口时登台账；L1 → `plans/` 方案 §5 状态；L2 → 清单 §5 条目状态（`[x] 代码` / `[x] 本地`；PACS → §5）+ 方案 §7。

## 准出（Gate）

| 验证项          | L0             | L1       | L2                |
| --------------- | -------------- | -------- | ----------------- |
| 类型检查 / 构建 | 涉及构建时须过 | 必须通过 | 必须通过          |
| 定向单测        | 有对应测试则跑 | 必须通过 | 必须通过          |
| 回填            | 台账行         | plan §5  | 清单 §5 + plan §7 |

- 测试**逐文件单独运行**，不跑触碰共享数据（影像库等）的全量套件。
- 任一项未通过则停在本阶段并说明原因，不擅自扩大改动重试。
