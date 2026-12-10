#!/usr/bin/env node
/**
 * 用 CDP 驱动 headless Edge 做 PACS 3D 验证（无需登录态，直连 Orthanc DICOMweb）。
 *
 * 用法：
 *   node scripts/dicom/probe-3d.mjs --webgl-only           # 只探测 WebGL 能力
 *   node scripts/dicom/probe-3d.mjs                        # 完整验证（体积 + 三档预设 + 警告统计）
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

const EDGE_CANDIDATES = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe"
];
const PORT = 9223;
const PROFILE = join(process.cwd(), ".vite", "edge-probe-profile");
const ORTHANC = "http://localhost:8042";
const APP = "http://localhost:8090";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findBrowser() {
  const { access } = await import("node:fs/promises");
  for (const path of EDGE_CANDIDATES) {
    try {
      await access(path);
      return path;
    } catch {
      /* 下一个 */
    }
  }
  throw new Error("找不到 Edge/Chrome 可执行文件");
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP 超时 ${method}`));
        }
      }, 60000);
    });
  }
  async evaluate(expression, awaitPromise = false) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails));
    }
    return result.result?.value;
  }
}

async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener("open", resolve, { once: true });
          ws.addEventListener("error", reject, { once: true });
        });
        return new Cdp(ws);
      }
    } catch {
      /* 等浏览器起 */
    }
    await sleep(300);
  }
  throw new Error("CDP 连接失败");
}

async function launch() {
  await mkdir(PROFILE, { recursive: true });
  const exe = await findBrowser();
  console.log(`浏览器: ${exe}`);
  const child = spawn(
    exe,
    [
      "--headless=new",
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-features=Translate,MediaRouter",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--enable-features=Vulkan",
      "--window-size=1280,960",
      "--hide-scrollbars",
      "about:blank"
    ],
    { detached: false, stdio: "ignore" }
  );
  return child;
}

async function webglOnly(cdp) {
  const info = await cdp.evaluate(`(() => {
    const c = document.createElement("canvas");
    c.width = 64; c.height = 64;
    const gl2 = c.getContext("webgl2");
    if (!gl2) return { webgl2: false };
    const debugInfo = gl2.getExtension("WEBGL_debug_renderer_info");
    return {
      webgl2: true,
      renderer: debugInfo ? gl2.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl2.getParameter(gl2.RENDERER),
      colorBufferFloat: !!gl2.getExtension("EXT_color_buffer_float"),
      colorBufferHalfFloat: !!gl2.getExtension("EXT_color_buffer_half_float"),
      textureFloatLinear: !!gl2.getExtension("OES_texture_float_linear"),
      maxTextureSize: gl2.getParameter(gl2.MAX_TEXTURE_SIZE),
      max3D: gl2.getParameter(gl2.MAX_3D_TEXTURE_SIZE)
    };
  })()`);
  console.log(JSON.stringify(info, null, 2));
  return info;
}

async function seriesInfo() {
  const all = await (await fetch(`${ORTHANC}/series?expand`)).json();
  const series = all.find((s) => /COU IV/i.test(s.MainDicomTags.SeriesDescription || ""));
  if (!series) throw new Error("找不到 COU IV 序列");
  const study = await (await fetch(`${ORTHANC}/studies/${series.ParentStudy}`)).json();
  return {
    label: series.MainDicomTags.SeriesDescription,
    studyUid: study.MainDicomTags.StudyInstanceUID,
    seriesUid: series.MainDicomTags.SeriesInstanceUID,
    count: (series.Instances || []).length
  };
}

async function main() {
  const webglOnlyFlag = process.argv.includes("--webgl-only");
  const child = await launch();
  let exitCode = 0;
  try {
    const cdp = await connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    const gpu = await webglOnly(cdp);
    if (webglOnlyFlag) return;

    const info = await seriesInfo();
    console.log(`序列: ${info.label} ${info.count} 张`);

    const url = `${APP}/pacs3d-probe.html?studyUid=${encodeURIComponent(info.studyUid)}&seriesUid=${encodeURIComponent(info.seriesUid)}&count=${info.count}`;
    console.log(`打开探测页: ${url}`);
    await cdp.send("Page.navigate", { url });

    // 等页面把结果写进 window.__probe
    let state = null;
    for (let i = 0; i < 600; i++) {
      await sleep(1000);
      try {
        state = await cdp.evaluate("window.__probe ? { state: window.__probe.state, log: window.__probe.log } : null");
      } catch {
        continue;
      }
      if (state) {
        const last = state.log?.[state.log.length - 1];
        console.log(`[${i}s] ${state.state}${last ? " | " + last : ""}`);
        if (state.state === "done" || state.state === "error") break;
      }
    }

    if (state?.state !== "done") {
      console.log("未完成，抓到状态：", JSON.stringify(state).slice(0, 800));
      exitCode = 1;
    }

    const results = await cdp.evaluate("window.__probe?.results || null");
    const shots = await cdp.evaluate("window.__probe?.shots || {}");
    const warnStats = await cdp.evaluate("window.__probe?.warnStats || null");

    for (const [name, dataUrl] of Object.entries(shots || {})) {
      const base64 = String(dataUrl).split(",")[1];
      const path = join(process.cwd(), ".vite", `probe-${name}.png`);
      await writeFile(path, Buffer.from(base64, "base64"));
      console.log(`截图: ${path}`);
    }
    console.log("\n=== 结果 ===");
    console.log(JSON.stringify(results, null, 2));
    if (warnStats) {
      console.log("\n=== 警告统计 ===");
      console.log(JSON.stringify(warnStats, null, 2));
    }
  } catch (error) {
    console.error("探测失败：", error.message);
    exitCode = 1;
  } finally {
    child.kill();
  }
  process.exitCode = exitCode;
}

main();
