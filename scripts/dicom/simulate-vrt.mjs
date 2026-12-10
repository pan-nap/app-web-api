#!/usr/bin/env node
/**
 * CPU 体渲染模拟（不依赖浏览器 / WebGL）。
 *
 * 为什么要这个东西：3D 视口在浏览器里，而本机的 Browser Agent 被禁用、沙箱也起不了
 * 无头浏览器，没法截图。于是把 vt.js 的 VRT 数学搬到 Node 里：
 * 用与 pacsVolumePresets.ts 完全一致的 colorTransfer + scalarOpacity 建 LUT，
 * 沿 Y 轴做 front-to-back 合成，输出冠状面投影 PNG。
 *
 * 这样就能直接回答"血管档点亮的那团红色，是血管还是骨壳"——因为同一套传递函数、
 * 同一份 HU 数据，得到的像素归属不会骗人。
 *
 * 用法：node scripts/dicom/simulate-vrt.mjs ["COU IV"]
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const require = createRequire(import.meta.url);
const dicomParser = require(
  join(process.cwd(), "node_modules/.pnpm/dicom-parser@1.8.21/node_modules/dicom-parser")
);
const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";
const OUT_DIR = join(process.cwd(), ".vite", "vrt-sim");
// 不同数据集的图不能同名，否则后跑的会覆盖前一个的产物
const SLUG = KEYWORD.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

// ---------------------------------------------------------------- PNG 编码
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function encodePng(width, height, rgb) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // color type: truecolor RGB
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

// ------------------------------------------------------- 传递函数 -> LUT
const LUT_MIN = -1024;
const LUT_MAX = 3071;
const LUT_SIZE = LUT_MAX - LUT_MIN + 1;

/** 分段线性插值；points 必须按 x 升序 */
function piecewise(points) {
  return (x) => {
    if (x <= points[0][0]) return points[0].slice(1);
    for (let i = 1; i < points.length; i++) {
      if (x <= points[i][0]) {
        const [x0, ...v0] = points[i - 1];
        const [x1, ...v1] = points[i];
        const t = (x - x0) / (x1 - x0);
        return v0.map((v, k) => v + (v1[k] - v) * t);
      }
    }
    return points[points.length - 1].slice(1);
  };
}

/**
 * 三套方案，全部直接照抄 pacsVolumePresets.ts 里的数值，只做像素级等价换算：
 * - A-current-v3  当前提交的血管档（200-460HU 带通）
 * - B-narrow      依据 HU 细分统计收窄到 200-300HU（400+ 有 89% 是骨壳）
 * - C-bone        骨骼档，作为"骨长什么样"的对照
 */
const PRESETS = {
  "A-current-v3": {
    label: "血管档 当前 v3（200-460HU 带通，骨归零）",
    color: piecewise([
      [200, 0.75, 0.15, 0.1],
      [280, 0.9, 0.18, 0.1],
      [400, 1.0, 0.3, 0.15],
      [460, 1.0, 0.85, 0.75]
    ]),
    opacity: piecewise([
      [200, 0.0],
      [240, 0.35],
      [300, 0.9],
      [400, 0.9],
      [460, 0.0]
    ])
  },
  "B-narrow": {
    label: "血管档 收窄版（200-310HU，砍掉骨壳最密的 350+）",
    color: piecewise([
      [200, 0.75, 0.15, 0.1],
      [250, 0.92, 0.2, 0.1],
      [290, 1.0, 0.4, 0.2],
      [310, 0, 0, 0]
    ]),
    opacity: piecewise([
      [200, 0.0],
      [225, 0.5],
      [260, 0.9],
      [285, 0.9],
      [310, 0.0]
    ])
  },
  "C-bone": {
    label: "骨骼档（对照）",
    color: piecewise([
      [200, 0.85, 0.78, 0.7],
      [600, 1, 1, 1],
      [3071, 1, 1, 1]
    ]),
    opacity: piecewise([
      [200, 0.0],
      [300, 0.15],
      [500, 0.9],
      [3071, 1.0]
    ])
  },
  "D-debulk": {
    label: "血管档 + 骨剔除预处理（路线 B，验证剁完骨壳还剩什么）",
    // 传递函数与 A 完全一致，唯一的差异是体积已把贴着骨的过渡带置为空气
    color: piecewise([
      [200, 0.75, 0.15, 0.1],
      [280, 0.9, 0.18, 0.1],
      [400, 1.0, 0.3, 0.15],
      [460, 1.0, 0.85, 0.75]
    ]),
    opacity: piecewise([
      [200, 0.0],
      [240, 0.35],
      [300, 0.9],
      [400, 0.9],
      [460, 0.0]
    ])
  }
};

function buildLut(preset) {
  const opacity = new Float32Array(LUT_SIZE);
  const color = new Uint8Array(LUT_SIZE * 3);
  for (let i = 0; i < LUT_SIZE; i++) {
    const hu = LUT_MIN + i;
    const a = preset.opacity(hu)[0];
    opacity[i] = Math.max(0, Math.min(1, a));
    const [r, g, b] = preset.color(hu);
    color[i * 3] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    color[i * 3 + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    color[i * 3 + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
  }
  return { opacity, color };
}

// ------------------------------------------------------------- 拉取体积
async function pool(items, concurrency, worker) {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        await worker(items[index], index);
      }
    })
  );
}

function decodeHu(buffer) {
  const dataSet = dicomParser.parseDicom(new Uint8Array(buffer));
  const pixelData = dataSet.elements.x7fe00010;
  if (!pixelData) throw new Error("无像素数据");
  const bits = dataSet.uint16("x00280100") || 16;
  const repr = dataSet.uint16("x00280103") || 0;
  const slope = Number(dataSet.string("x00281053") || 1);
  const intercept = Number(dataSet.string("x00281052") || 0);
  const rows = dataSet.uint16("x00280010");
  const cols = dataSet.uint16("x00280011");
  const bytes = dataSet.byteArray;
  const start = pixelData.dataOffset;
  const count = rows * cols;
  const hu = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    let raw;
    if (bits === 16) {
      const lo = bytes[start + i * 2];
      const hi = bytes[start + i * 2 + 1];
      raw = repr === 1 ? ((hi << 8) | lo) << 16 >> 16 : (hi << 8) | lo;
    } else {
      raw = bytes[start + i];
    }
    hu[i] = Math.round(raw * slope + intercept);
  }
  return { hu, rows, cols };
}

async function loadVolume() {
  const all = await (await fetch(`${ORTHANC}/series?expand`)).json();
  const series = all.find((s) => new RegExp(KEYWORD, "i").test(s.MainDicomTags?.SeriesDescription || ""));
  if (!series) throw new Error(`找不到含 "${KEYWORD}" 的序列`);
  const ids = series.Instances.map((x) => (typeof x === "string" ? x : x.ID));

  // 体积缓存：反复跑预设时不必重新下载 361 张（每张约 520KB）
  const cacheDir = join(OUT_DIR, "cache");
  const binPath = join(cacheDir, `${series.ID}.bin`);
  const metaPath = join(cacheDir, `${series.ID}.json`);
  if (existsSync(binPath) && existsSync(metaPath)) {
    const meta = JSON.parse(readFileSync(metaPath, "utf8"));
    const raw = readFileSync(binPath);
    const plane = meta.rows * meta.cols;
    const flat = new Int16Array(raw.buffer, raw.byteOffset, meta.rows * meta.cols * meta.depth);
    const slices = [];
    for (let z = 0; z < meta.depth; z++) slices.push(flat.subarray(z * plane, (z + 1) * plane));
    console.log(`体积缓存命中 ${series.MainDicomTags.SeriesDescription} | ${meta.cols}x${meta.rows}x${meta.depth}`);
    console.log(`ImageOrientationPatient = ${meta.orientation}`);
    console.log(`首层 ${meta.firstPosition} → 末层 ${meta.lastPosition}`);
    return { slices, rows: meta.rows, cols: meta.cols, depth: meta.depth };
  }

  // 按 InstanceNumber 排序，保证 z 单调
  const order = new Array(ids.length);
  await pool(ids, 12, async (id, index) => {
    const tags = await (await fetch(`${ORTHANC}/instances/${id}/simplified-tags`)).json();
    order[index] = { id, number: Number(tags.InstanceNumber || 0), tags };
  });
  order.sort((a, b) => a.number - b.number);

  const firstTags = order[0].tags;
  const lastTags = order[order.length - 1].tags;
  console.log(`序列 ${series.MainDicomTags.SeriesDescription} | ${order.length} 张`);
  console.log(`ImageOrientationPatient = ${firstTags.ImageOrientationPatient}`);
  console.log(`首层 ImagePositionPatient = ${firstTags.ImagePositionPatient}`);
  console.log(`末层 ImagePositionPatient = ${lastTags.ImagePositionPatient}`);

  let rows = 0;
  let cols = 0;
  const slices = new Array(order.length);
  let loaded = 0;
  await pool(order, 10, async (item, index) => {
    const buffer = Buffer.from(await (await fetch(`${ORTHANC}/instances/${item.id}/file`)).arrayBuffer());
    const decoded = decodeHu(buffer);
    rows = decoded.rows;
    cols = decoded.cols;
    slices[index] = decoded.hu;
    loaded++;
    if (loaded % 60 === 0) console.log(`  已解码 ${loaded}/${order.length}`);
  });
  console.log(`体积 ${cols}x${rows}x${slices.length}`);

  mkdirSync(cacheDir, { recursive: true });
  const flat = new Int16Array(rows * cols * slices.length);
  slices.forEach((slice, z) => flat.set(slice, z * rows * cols));
  writeFileSync(binPath, Buffer.from(flat.buffer, flat.byteOffset, flat.byteLength));
  writeFileSync(
    metaPath,
    JSON.stringify({
      rows,
      cols,
      depth: slices.length,
      orientation: firstTags.ImageOrientationPatient,
      firstPosition: firstTags.ImagePositionPatient,
      lastPosition: lastTags.ImagePositionPatient,
      seriesDesc: series.MainDicomTags.SeriesDescription
    })
  );
  return { slices, rows, cols, depth: slices.length };
}

/**
 * 模拟"骨剔除"预处理（路线 B）：把所有 200-460HU 且 26 邻域内存在 >460HU 骨体素的
 * 过渡带体素置为空气。这一步不是传递函数能做的，必须动数据。
 */
function debulk(volume, contrastMin = 200, contrastMax = 460, boneMin = 461) {
  const { slices, rows, cols, depth } = volume;
  const out = slices.map((slice) => Int16Array.from(slice));
  let cleared = 0;
  for (let z = 1; z < depth - 1; z++) {
    const current = slices[z];
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const idx = y * cols + x;
        const hu = current[idx];
        if (hu < contrastMin || hu > contrastMax) continue;
        let touchesBone = false;
        for (let dz = -1; dz <= 1 && !touchesBone; dz++) {
          const neighbour = slices[z + dz];
          for (let dy = -1; dy <= 1 && !touchesBone; dy++) {
            const rowBase = (y + dy) * cols + x;
            for (let dx = -1; dx <= 1; dx++) {
              if (neighbour[rowBase + dx] > boneMin) {
                touchesBone = true;
                break;
              }
            }
          }
        }
        if (touchesBone) {
          out[z][idx] = -1000;
          cleared++;
        }
      }
    }
  }
  return { volume: { ...volume, slices: out }, cleared };
}

// ------------------------------------------------------- 沿 Y 轴做合成
function renderCoronal(volume, preset) {
  const { slices, rows, cols, depth } = volume;
  const { opacity, color } = buildLut(preset);
  const out = Buffer.alloc(cols * depth * 3);
  const mask = new Uint8Array(cols * depth);
  const BG = [10, 12, 18];
  let hitPixels = 0;

  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < cols; x++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let y = 0; y < rows; y++) {
        const hu = slices[z][y * cols + x];
        let idx = hu - LUT_MIN;
        if (idx < 0) idx = 0;
        else if (idx >= LUT_SIZE) idx = LUT_SIZE - 1;
        const a = opacity[idx];
        if (a <= 0.004) continue;
        const w = (1 - A) * a;
        R += w * color[idx * 3];
        G += w * color[idx * 3 + 1];
        B += w * color[idx * 3 + 2];
        A += w;
        if (A > 0.995) break;
      }
      const flat = z * cols + x;
      const offset = flat * 3;
      out[offset] = Math.round(R + BG[0] * (1 - A));
      out[offset + 1] = Math.round(G + BG[1] * (1 - A));
      out[offset + 2] = Math.round(B + BG[2] * (1 - A));
      if (A > 0.02) {
        mask[flat] = 1;
        hitPixels++;
      }
    }
  }
  return { image: out, mask, hitPixels, totalPixels: cols * depth };
}

/** 两个 mask 的 Jaccard 重合度：越接近 1 说明两套传递函数点亮的是同一堆东西 */
function maskIoU(a, b) {
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) intersection++;
    if (a[i] || b[i]) union++;
  }
  return union === 0 ? 1 : intersection / union;
}

// ------------------------------------------------------------------ main
(async () => {
  mkdirSync(OUT_DIR, { recursive: true });
  const volume = await loadVolume();

  const results = {};
  for (const [name, preset] of Object.entries(PRESETS)) {
    let target = volume;
    if (name === "D-debulk") {
      const started = Date.now();
      const cleaned = debulk(volume);
      console.log(`\n骨剔除：清掉 ${cleaned.cleared.toLocaleString()} 个体素（${Date.now() - started}ms）`);
      target = cleaned.volume;
    }
    const started = Date.now();
    const result = renderCoronal(target, preset);
    const file = join(OUT_DIR, `${SLUG}-${name}.png`);
    writeFileSync(file, encodePng(volume.cols, volume.depth, result.image));
    results[name] = result;
    console.log(
      `\n[${name}] ${preset.label}\n  点亮像素 ${((result.hitPixels / result.totalPixels) * 100).toFixed(2)}%  -> ${file}  (${Date.now() - started}ms)`
    );
  }

  // 轮廓重合度：血管档与骨骼档点亮的是不是同一堆东西
  console.log("\n=== 与骨骼档的轮廓重合度（Jaccard）===");
  for (const name of ["A-current-v3", "B-narrow", "D-debulk"]) {
    if (results[name] && results["C-bone"]) {
      console.log(`  ${name} vs C-bone = ${maskIoU(results[name].mask, results["C-bone"].mask).toFixed(3)}`);
    }
  }
  console.log("  判读：接近 1 = 血管档画出来的就是骨头；明显下降 = 骨壳确实被去掉了");
})();
