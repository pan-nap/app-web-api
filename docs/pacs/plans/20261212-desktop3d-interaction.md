# 桌面工作站 3D 视口交互流畅度修复

> 档位：L1｜日期：2026-12-12｜模块：PACS 桌面阅片器（`/admin/pacs` 三维模式）

## 1. 目标与边界

**目标**：消除桌面 3D 视口在滚轮缩放与拖拽收尾时的卡顿/糊图，使交互期渲染节奏与移动端 `/pacs-3d/glb` 一致。

边界（明确不做）：

- 不做移动端页面的任何改动（`/pacs-3d`、`/pacs-3d/glb` 均不动）。
- 不改 `DEFAULT_INTERACTIVE_SAMPLE_FACTOR`（仍是 8），不调整 3D 传输函数、预设、MPR 与标注逻辑。
- 不引入 pinch 手势（桌面触摸屏双指旋转仍按原逻辑处理），不在本次扩大范围。
- 不修 `src/main.ts` 的既有类型错误（`hs-admin-ui` 升级导致，见 §4）。

## 2. 变更清单

| 类型 | 文件 | 改前 → 改后 |
| --- | --- | --- |
| B 修改 | `packages/web/src/views/admin/pacs/pacsVolumeOrbitTool.ts` | ① `mouseWheelCallback` 逐事件 `setCamera` + `render()` → 只累加 `pendingWheelNotches` 入队；② 新增唯一排帧入口 `requestFrame()` + `flushFrame`，拖拽与滚轮在**同一帧**合并成一次 `setCamera` + 一次降采样 + 一次出图；③ `applyOrbit(element)` 拆成 `applyOrbit(viewport)` + `applyWheelZoom(viewport)`，都不再各自 render；④ `downsampleDuringDrag` → `enterInteractive`/`writeSampleFactor`，滚轮也走降采样，并用 `appliedSampleFactor` 去重避免重复纹理重绑；⑤ 释放监听从 `document.mouseup/touchend`（一次性）→ `window` 捕获 `pointerup`/`pointercancel`/`pointermove(buttons===0)`/`blur` + `visibilitychange(hidden)` 兜底，滚轮用 140ms 空闲计时收尾；⑥ 释放由「直接写 1」→ 两级升清（8→4→1）；⑦ `reset()`/`onSetToolDisabled` 立即恢复全质量，不再可能停在粗采样 |
| A 新增 | `packages/web/src/views/admin/pacs/__tests__/pacsVolumeOrbitTool.interactivity.spec.ts` | — → 6 个用例：同帧合并只出一张图、滚轮也降采样、pointerup 后两级升清、滚轮空闲 140ms 才升清、拖拽中 pointermove 不误释放/松手后移动才升清、切工具立即恢复全质量 |
| C 不做 | 移动端 `volumeRenderer.ts` | 已在上一次修复（方案 §7.1），本次不回改 |

## 3. 验证方式

| 动作 | 通过标准 | 结果 |
| --- | --- | --- |
| `cd packages/web && ./node_modules/.bin/vitest run` | 全绿 | 19 spec / 152 用例通过（新增 6 例） |
| `./node_modules/.bin/vue-tsc --build --force` | 无新增 error | 仅 1 条既有错误 `src/main.ts(24,4)`（`hs-admin-ui` 新版 `OptionsDef` 必填 `closeLoading`），本文件与新 spec 无 error |
| 桌面实测 | 滚轮捏合不逐事件全质量重绘；松手后不再停在 ×8 粗采样 | **未完成**：当前浏览器窗口仅 271px 宽，`236px + 1fr + 360px` 网格把视口列压成 0，Cornerstone 在 0 尺寸下启用（canvas 停留 300×150）；强行撑宽并重建视口后 canvas 为 734×680，但合成 pointer/wheel 事件未进入 Cornerstone 监听（0 个 `cornerstonecameramodified` / 0 次 draw），且页面隐藏时 rAF 被节流，取不到真实帧间隔。需在正常桌面窗口复测 |

## 4. 风险与影响

- **行为变化**：滚轮缩放从「逐事件同步生效」变为「每帧生效一次」。快速滚动时单帧合并多格，缩放幅度按 `0.85^格数` 累计，观感与原来等价；首帧延迟最多 16ms。
- **降采样覆盖面扩大**：滚轮缩放期间也会降到 ×8，画面变糊但不再掉帧；静止后 140ms 自动升清。若某些机型上滚轮期糊得明显，可把 `WHEEL_RELEASE_IDLE_MS` 调小或对滚轮单独给一个更小的倍率。
- **升清代价**：松手后多渲染 2 帧（半档 + 全质量），换来避免单帧全质量突刺；`setProperties` 会触发一次纹理重绑，与原来的释放路径次数相同。
- **监听器生命周期**：窗口捕获阶段监听只在拖拽期间注册，`pointerup`/`pointercancel`/`blur`/`visibilitychange` 任一命中即全部解绑；`reset()` 兜底解绑，不会累积。
- **既有问题（非本次引入）**：`packages/web/package.json` 把 `hs-admin-ui` 从 `2026112897245975.tgz` 升到 `2026121232295927.tgz`（工作区既有改动），新版本 `Utils.popupPlugin` 的 `OptionsDef` 要求 `closeLoading`，`src/main.ts` 第 24 行未传 → `vue-tsc` 报 1 条 TS2769。属依赖升级遗留，需另行决定是补参数还是回落版本。

## 5. 完成状态

- 状态：**代码完成、单测与类型门禁通过；桌面运行时实测待补**。
- 证据：`pacsVolumeOrbitTool.interactivity.spec.ts` 6/6；`vitest run` 19 spec / 152 用例全绿；`vue-tsc` 仅既有 `main.ts` 一条错误。
- 偏差：
  1. 原计划「桌面实测帧间隔」未能完成，原因见 §3 表格（窗口宽度 + rAF 节流 + 合成事件不达 Cornerstone）。
  2. 未新增 pinch 支持，与 §1 边界一致。
- 坑点：`.agents/skills/pitfalls/references/pacs.md` → `P-P4-05`。
