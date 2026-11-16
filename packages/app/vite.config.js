/** vite.config.js */
import { defineConfig } from "vite";
import uni from "@dcloudio/vite-plugin-uni";
import { unovite } from "./js_sdk/a-hua-unocss";
import { hsThemeColors } from "./uni_modules/hs-design/theme.js";
import config from "./config.json";

export default defineConfig({
	plugins: [
		uni(),
		// 主题色预设来自 hs-design/theme.js（单一来源）：bg-primary / text-main / border-line 等
		unovite({
			theme: {
				colors: hsThemeColors
			},
			// uni-app x 的 align-items/justify-content 不支持 start/end 简写值，
			// 内置预设会原样生成 align-items:start 导致编译报错，统一映射到 flex-start/flex-end 变体
			shortcuts: {
				"items-start": "items-flex-start",
				"items-end": "items-flex-end",
				"justify-start": "justify-flex-start",
				"justify-end": "justify-flex-end",
				"content-start": "content-flex-start",
				"content-end": "content-flex-end"
			}
		})
	],
	server: {
		host: "0.0.0.0",
		port: 8099,
		proxy: {
			"/sf-web": {
				target: config.baseUrl,
				rewrite: (path) => path.replace(/^\/sf-web/, ""),
				changeOrigin: true
			},
			"/stomp": {
				changeOrigin: true,
				target: "https://dev.huasuerp.com:6060/",
				ws: true
			}
		}
	}
});
