# 阶段② · 开发实践

> 目标：按项目规范实现，边写边回填事实。是「新增模块流程」的落地细节。

## 何时进入

方案已获用户确认后。

## 输入（先读，按模块类型）

| 模块                     | 先读 skill                                                 |
| ------------------------ | ---------------------------------------------------------- |
| 接口路由/控制器          | `.agents/skills/api-design/SKILL.md`                       |
| Pinia Store              | `.agents/skills/store-data-decoupling/SKILL.md`            |
| 弹窗组件                 | `.agents/skills/popup-component/SKILL.md`                  |
| 表格/列表页              | `.agents/skills/vxe-table-usage/SKILL.md`                  |
| Element Plus / VXE-Table | `.agents/skills/hs-admin-ui/SKILL.md`                      |
| 移动端 / UTS 插件        | `~/.agents/skills/uniapp-x`、`~/.agents/skills/uts-plugin` |

- PACS 相关：读 `docs/pacs/PACS开发清单.md` §附录 B（约定与坑）与 §附录 C（安全 caution）；其他模块读各自开发清单的对应章节。

## 步骤 checklist

- [ ] **遵循架构**：后端五层 routes→controllers→services→models→validators；前端按目录/命名约定。
- [ ] **统一契约**：响应 `{code:1|0, data, msg}`；认证/授权失败按既有约定返回。
- [ ] **复用优先**：用现有实现/组件/工具，不重复造轮子；代码风格、注释密度与周边一致。
- [ ] **安全红线**：参数化查询防注入；不绕过鉴权/审计；不擅自运行破坏性脚本（如 DROP DATABASE）。
- [ ] **范围自律**：不擅自扩大范围，不删除/回滚他人未提交改动（除非用户批准）。
- [ ] **边写边回填**：更新所属模块开发清单（PACS → `docs/pacs/PACS开发清单.md`）§2 对应条目状态（`[x] 代码` / `[x] 本地`）。

## 准出（Gate）

- 类型检查 / 定向单测 / 构建通过。
- 测试**逐文件单独运行**，不跑触碰共享数据（影像库等）的全量套件。
- `清单 §2` 条目状态已回填。未通过则停在本阶段并说明原因，不擅自扩大改动重试。
