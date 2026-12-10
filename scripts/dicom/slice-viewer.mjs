#!/usr/bin/env node
/**
 * 从缓存的 HU 体积直接出窗位图。
 *
 * 为什么不走 Orthanc /instances/{id}/rendered：那条路要先拿到实例 ID，
 * 而 Orthanc 返回的 Instances 数组顺序和 InstanceNumber 顺序不一致，
 * 之前就是因此在"以为是第 200 层"的地方看到了别的解剖层面，白绕了一圈。
 * 直接从体积取第 i 个 z 切片，索引和 simulate-vrt 完全一致。
 *
 * 用法：node scripts/dicom/slice-viewer.mjs ["COU IV"] [窗位 preset]
 *   preset: vessel(WW350/WC120) | soft(WW400/WL40) | bone(WW2000/WC400)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";
const PRESET_NAME = process.argv[3] || "vessel";
const CACHE_DIR = join(process.cwd(), ".vite", "vrt-sim", "cache");
const OUT_DIR = join(process.cwd(), ".vite", "vrt-sim");

const PRESETS = {
  vessel: { width: 350, center: 120 },
  soft: { width: 400, center: 40 },
  bone: { width: 2000, center: 400 }
};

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

function encodePng(width, height, gray) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 0; // grayscale
  const stride = width;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    gray.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

async function resolveCache() {
  const seriesList = await (await fetch(`${ORTHANC}/series?expand`)).json();
  const series = seriesList.find((s) =>
    new RegExp(KEYWORD, "i").test(s.MainDicomTags?.SeriesDescription || "")
  );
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
  return { flat, ...meta };
}

(async () => {
  mkdirSync(OUT_DIR, { recursive: true });
  const { flat, rows, cols, depth, firstPosition, lastPosition } = await resolveCache();
  const preset = PRESETS[PRESET_NAME];
  if (!preset) throw new Error(`未知窗位 preset: ${PRESET_NAME}`);
  const plane = rows * cols;
  const low = preset.center - preset.width / 2;

  console.log(`体积 ${cols}x${rows}x${depth} | ${firstPosition} → ${lastPosition}`);
  console.log(`窗位 ${PRESET_NAME}: WW=${preset.width} WC=${preset.center}\n`);

  // 默认按深度等距取 8 层；第 4 个参数可传逗号分隔的层号，精确定位到感兴趣层
  const custom = process.argv[4];
  const picks = custom
    ? custom
        .split(",")
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v >= 0 && v < depth)
    : Array.from({ length: 8 }, (_, i) => Math.round(((i + 0.5) / 8) * (depth - 1)));
  for (const z of picks) {
    const gray = Buffer.alloc(plane);
    const zBase = z * plane;
    // 统计这一层的通带（200-460HU）体素占比，作为"这层有没有造影剂"的量化指标
    let contrast = 0;
    for (let i = 0; i < plane; i++) {
      const hu = flat[zBase + i];
      if (hu >= 200 && hu <= 460) contrast++;
      const v = Math.round(((hu - low) / preset.width) * 255);
      gray[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    const file = join(OUT_DIR, `I-${PRESET_NAME}-z${String(z).padStart(3, "0")}.png`);
    writeFileSync(file, encodePng(cols, rows, gray));
    console.log(
      `  z=${String(z).padStart(3)}  通带 ${((contrast / plane) * 100).toFixed(2).padStart(5)}%  -> ${file}`
    );
  }
})();
