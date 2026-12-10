#!/usr/bin/env node
/**
 * 血管候选连通域分析：一锤定音地回答「这组数据里有没有血管」。
 *
 * 思路：先把「通带（200-460HU）且 26 邻域内没有骨（>461HU）」的体素挑出来——
 * 这是唯一有可能属于血管的体素。然后做 3D 连通域标记，按体积排序。
 *
 * 判读依据：
 * - 血管是细长、连续、体积上千体素的结构
 * - 噪点 / 部分容积碎片是几十个体素的小簇
 * 如果最大的连通域都只有几百体素、包围盒不超过 10 体素，那就不存在能显示的血管。
 *
 * 用法：node scripts/dicom/vessel-connectivity.mjs ["COU IV"]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";
const CACHE_DIR = join(process.cwd(), ".vite", "vrt-sim", "cache");

const HU_MIN = 200;
const HU_MAX = 460;
const BONE_MIN = 461;

async function loadVolume() {
  const all = await (await fetch(`${ORTHANC}/series?expand`)).json();
  const series = all.find((s) => new RegExp(KEYWORD, "i").test(s.MainDicomTags?.SeriesDescription || ""));
  if (!series) throw new Error(`找不到含 "${KEYWORD}" 的序列`);
  const metaPath = join(CACHE_DIR, `${series.ID}.json`);
  const binPath = join(CACHE_DIR, `${series.ID}.bin`);
  if (!existsSync(metaPath) || !existsSync(binPath)) {
    throw new Error(`体积缓存不存在，先跑 simulate-vrt.mjs：${binPath}`);
  }
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  const raw = readFileSync(binPath);
  const plane = meta.rows * meta.cols;
  const flat = new Int16Array(raw.buffer, raw.byteOffset, plane * meta.depth);
  return { flat, rows: meta.rows, cols: meta.cols, depth: meta.depth, seriesId: series.ID };
}

async function getPixelSpacing(seriesId) {
  const instances = await (await fetch(`${ORTHANC}/series/${seriesId}/instances?expand`)).json();
  const tags = await (
    await fetch(`${ORTHANC}/instances/${instances[0].ID}/simplified-tags`)
  ).json();
  return String(tags.PixelSpacing || "0.5\\0.5").split("\\").map(Number);
}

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
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

/** 把候选 mask 沿某个轴累加成一张图：count 越大越亮，用来辨认血管走行 */
function shadeCount(count) {
  if (count <= 0) return [8, 10, 14];
  const t = Math.min(1, count / 4);
  return [Math.round(60 + 195 * t), Math.round(30 + 150 * t), Math.round(120 - 100 * t)];
}

(async () => {
  const volume = await loadVolume();
  const { flat, rows, cols, depth, seriesId } = volume;
  const plane = rows * cols;
  const total = plane * depth;
  const [spacingY, spacingX] = await getPixelSpacing(seriesId);
  const spacingZ = 0.7;
  console.log(
    `体积 ${cols}x${rows}x${depth} | 体素间距 x=${spacingX} y=${spacingY} z=${spacingZ} mm`
  );

  // ---- 1. 构建候选 mask：通带 且 26 邻域无骨 ----
  const startedAt = Date.now();
  const mask = new Uint8Array(total);
  let candidates = 0;
  for (let z = 0; z < depth; z++) {
    const zBase = z * plane;
    for (let y = 0; y < rows; y++) {
      const rowBase = y * cols;
      for (let x = 0; x < cols; x++) {
        const hu = flat[zBase + rowBase + x];
        if (hu < HU_MIN || hu > HU_MAX) continue;
        let touchesBone = false;
        for (let dz = -1; dz <= 1 && !touchesBone; dz++) {
          const nz = z + dz;
          if (nz < 0 || nz >= depth) continue;
          const nzBase = nz * plane;
          for (let dy = -1; dy <= 1 && !touchesBone; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= rows) continue;
            const nyBase = nzBase + ny * cols;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              if (nx < 0 || nx >= cols) continue;
              if (flat[nyBase + nx] > BONE_MIN) {
                touchesBone = true;
                break;
              }
            }
          }
        }
        if (!touchesBone) {
          mask[zBase + rowBase + x] = 1;
          candidates++;
        }
      }
    }
  }
  console.log(
    `候选体素（通带且不贴骨）: ${candidates.toLocaleString()}（${((candidates / total) * 100).toFixed(3)}%）  构建 ${Date.now() - startedAt}ms`
  );

  // ---- 2. 3D 连通域标记（26 邻接 BFS）----
  const visited = new Uint8Array(total);
  let queue = new Int32Array(Math.max(candidates + 16, 1024));
  const components = [];
  const NEIGHBOURS = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dz || dy || dx) NEIGHBOURS.push([dz, dy, dx]);
      }
    }
  }

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let count = 0;
    let minZ = depth, maxZ = -1, minY = rows, maxY = -1, minX = cols, maxX = -1;
    while (head < tail) {
      const idx = queue[head++];
      count++;
      const z = (idx / plane) | 0;
      const rem = idx - z * plane;
      const y = (rem / cols) | 0;
      const x = rem - y * cols;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      for (const [dz, dy, dx] of NEIGHBOURS) {
        const nz = z + dz;
        const ny = y + dy;
        const nx = x + dx;
        if (nz < 0 || nz >= depth || ny < 0 || ny >= rows || nx < 0 || nx >= cols) continue;
        const nIdx = nz * plane + ny * cols + nx;
        if (mask[nIdx] && !visited[nIdx]) {
          visited[nIdx] = 1;
          if (tail >= queue.length) {
            // 队列预估偏小时扩容（极少发生）
            const grown = new Int32Array(queue.length * 2);
            grown.set(queue.subarray(0, tail));
            queue = grown;
          }
          queue[tail++] = nIdx;
        }
      }
    }
    components.push({
      count,
      zFrom: minZ,
      zTo: maxZ,
      center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
      size: [
        (maxX - minX + 1) * spacingX,
        (maxY - minY + 1) * spacingY,
        (maxZ - minZ + 1) * spacingZ
      ]
    });
  }

  components.sort((a, b) => b.count - a.count);
  console.log(`连通域总数 ${components.length}，耗时 ${Date.now() - startedAt}ms\n`);
  console.log("=== 体积最大的 12 个候选连通域 ===");
  console.log("  体素数   包围盒 (x × y × z mm)          最长轴   层范围   中心(x,y,z 体素)");
  const fmt = (n) => n.toFixed(1).padStart(6);
  for (const c of components.slice(0, 12)) {
    const [sx, sy, sz] = c.size;
    const longest = Math.max(sx, sy, sz);
    console.log(
      `  ${String(c.count).padStart(7)}   ${fmt(sx)} × ${fmt(sy)} × ${fmt(sz)}   ${fmt(longest)} mm  ${String(c.zFrom).padStart(3)}-${String(c.zTo).padStart(3)}  (${c.center.map((v) => v.toFixed(0)).join(", ")})`
    );
  }

  const big = components.filter((c) => c.count >= 2000 && Math.max(...c.size) >= 20);
  console.log(
    `\n判读：≥2000 体素且最长轴 ≥20mm 的连通域有 ${big.length} 个 —— ` +
      (big.length > 0
        ? "存在可能的血管样结构，值得继续看空间位置"
        : "没有任何结构达到血管量级，说明这组数据的 200-460HU 里没有血管")
  );
  const topTotal = components.slice(0, 12).reduce((n, c) => n + c.count, 0);
  console.log(`最大 12 个连通域合计占候选体素 ${((topTotal / candidates) * 100).toFixed(1)}%`);

  // ---- 3. 把候选 mask 三个方向投影出来，直接用眼睛判断形态 ----
  const outDir = join(process.cwd(), ".vite", "vrt-sim");
  const push = (width, height, sampler) => {
    const buffer = Buffer.alloc(width * height * 3);
    for (let v = 0; v < height; v++) {
      for (let u = 0; u < width; u++) {
        const [r, g, b] = shadeCount(sampler(u, v));
        const o = (v * width + u) * 3;
        buffer[o] = r;
        buffer[o + 1] = g;
        buffer[o + 2] = b;
      }
    }
    return buffer;
  };

  // 冠状（沿 y 累加）: 横=x 纵=z
  const coronal = push(cols, depth, (x, z) => {
    let n = 0;
    const zBase = z * plane;
    for (let y = 0; y < rows; y++) n += mask[zBase + y * cols + x];
    return n;
  });
  writeFileSync(join(outDir, "F-candidates-coronal.png"), encodePng(cols, depth, coronal));

  // 矢状（沿 x 累加）: 横=y 纵=z
  const sagittal = push(rows, depth, (y, z) => {
    let n = 0;
    const zBase = z * plane + y * cols;
    for (let x = 0; x < cols; x++) n += mask[zBase + x];
    return n;
  });
  writeFileSync(join(outDir, "F-candidates-sagittal.png"), encodePng(rows, depth, sagittal));

  // 轴位（沿 z 累加）: 横=x 纵=y
  const axial = push(cols, rows, (x, y) => {
    let n = 0;
    for (let z = 0; z < depth; z++) n += mask[z * plane + y * cols + x];
    return n;
  });
  writeFileSync(join(outDir, "F-candidates-axial.png"), encodePng(cols, rows, axial));
  console.log(`\n候选 mask 投影已输出：F-candidates-{coronal,sagittal,axial}.png`);
  console.log("看这三张图：连续细长走行 = 血管；满屏麻点 = 伪影连通");
})();
