/**
 * hs-design 主题令牌（单一来源，改色只改这里）
 *
 * 用 .js 而非 .uts：vite.config.js 运行在 Node 侧，esbuild 无法加载 .uts；
 * 蒸汽模式 HBuilderX 5.31+ 支持组件直接 import .js（本项目 5.34）。
 * 本文件保持纯 JS（不 import Vue/uni API），响应式主题状态在 ./store/theme.uts（库内 pinia store）。
 *
 * 注意：unocss 颜色尾缀透明度（如 bg-primary-10）只对 hex 预设生效，var() 预设会忽略尾缀；
 * 需要浅色底请自行在 tokens 增加实色令牌。
 */

// [unocss 预设名, CSS 变量名, light 值, dark 值, 说明]
const tokens = [
	["primary", "--hs-primary", "#2376f3", "#2376f3", "品牌主色（按钮/选中态/链接）"],
	["success", "--hs-success", "#00b42a", "#00b42a", "成功"],
	["warning", "--hs-warning", "#ff7d00", "#ff7d00", "警告"],
	["error", "--hs-error", "#f53f3f", "#f53f3f", "错误/危险（表单校验、warn 按钮）"],
	// 中性灰按用途分级（冷调，保留品牌倾向）：900 主文字 / 600 次要 / 400 占位 / 300 不可用 / 200 边框
	["main", "--hs-text-main", "#12171c", "#e5eaf3", "主文本（900 标题/正文）"],
	["sub", "--hs-text-sub", "#5b6472", "#a3a6ad", "次要文本（600 说明/时间小字）"],
	["placeholder", "--hs-text-placeholder", "#a2abb8", "#7a7d85", "占位提示（400 输入框 placeholder）"],
	["disabled", "--hs-text-disabled", "#cdd4dd", "#5a5d63", "不可用（300 禁用态文字）"],
	["line", "--hs-line", "#dfe5ec", "#4c4d4f", "边框/分隔线（200 卡片/输入框描边）"],
	["gray", "--hs-gray", "#f4f6f9", "#303030", "灰底填充（默认按钮底）"],
	["white", "--hs-white", "#ffffff", "#141414", "卡片/弹层底色"],
	["page", "--hs-page", "#eef1f7", "#0a0a0a", "页面底色（hs-screen 内容区）"]
];

// CSS 变量名 → 色值，如 { '--hs-primary': '#2376f3' }
export const hsTheme = Object.fromEntries(tokens.map(([, cssVar, light]) => [cssVar, light]));
export const hsDarkTheme = Object.fromEntries(tokens.map(([, cssVar, , dark]) => [cssVar, dark]));

// 全量变量内联样式串（页面根节点 / 弹层内容 / 存量组件）：'--hs-primary:#2376f3;...'
export const hsThemeStyle = tokens.map(([, cssVar, light]) => `${cssVar}:${light};`).join("");
export const hsDarkThemeStyle = tokens.map(([, cssVar, , dark]) => `${cssVar}:${dark};`).join("");

// a-hua-unocss theme.colors 预设：{ primary: 'var(--hs-primary, #2376f3)', ... }
export const hsThemeColors = Object.fromEntries(tokens.map(([name, cssVar, light]) => [name, `var(${cssVar}, ${light})`]));

// 色板展示用（demo 页）：预设名 / 变量 / light 色值 / dark 色值 / 说明
export const hsThemeTokens = tokens.map(([name, cssVar, light, dark, desc]) => ({ name, cssVar, value: light, dark, desc }));
