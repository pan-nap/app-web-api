// 临时验证配置（验证完即删）：把 /sf-web 代理指向带 /surface 新路由的独立后端实例（3011），
// 避免重启用户正在使用的 3001 服务。除代理目标与端口外，其余与 vite.config.ts 保持一致。
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import tailwindcss from "tailwindcss";
import vue from "@vitejs/plugin-vue";

const resolve = (src: string) => fileURLToPath(new URL(src, import.meta.url));

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      "@": resolve("./src")
    }
  },
  css: {
    charset: false,
    postcss: {
      plugins: [tailwindcss]
    }
  },
  server: {
    host: "127.0.0.1",
    port: 5198,
    proxy: {
      "/sf-web": {
        target: "http://localhost:3011/",
        rewrite: (path) => path.replace(/^\/sf-web/, ""),
        changeOrigin: true
      }
    }
  },
  define: {
    __NEXT_VERSION__: JSON.stringify("0.0.0"),
    __NEXT_NAME__: JSON.stringify("hs-sf-web"),
    __IS_DEV__: JSON.stringify(true)
  }
});
