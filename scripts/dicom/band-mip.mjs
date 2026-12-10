#!/usr/bin/env node
/**
 * 轴位带通 MIP：只对 200-460HU 做最大值投影，用于回答一个关键问题——
 * 「这组数据里到底有没有能看见的血管？」
 *
 * 为什么用带通 MIP 而不是普通 MIP：普通 MIP 会被骨（>1000HU）完全饱和成白色，
 * 什么也看不见。把范围限制在造影剂通带内，骨被排除，剩下的就是血管 + 骨壳过渡带。
 * 如果连这里都看不到 Willis 环 / 颈动脉走行，那就说明这份数据本身血管增强不足，
 * 再怎么调传递函数、再怎么骨剔除都没用，必须换数据。
 *
 * 用法：node scripts/dicom/band-mip.mjs ["COU IV"]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";
const OUT_DIR = join(process.cwd(), ".vite", "vrt-sim");
const CACHE_DIR = join(OUT_DIR, "cache");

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

// -------------------------------------------------------------- 读缓存体积
async function loadVolume() {
  const all = await (await fetch(`${ORTHANC}/series?expand`)).json();
  const series = all.find((s) => new RegExp(KEYWORD, "i").test(s.MainDicomTags?.SeriesDescription || ""));
  if (!series) throw new Error(`找不到含 "${KEYWORD}" 的序列`);
  const metaPath = join(CACHE_DIR, `${series.ID}.json`);
  const binPath = join(CACHE_DIR, `${series.ID}.bin`);
  if (!existsSync(metaPath) || !existsSync(binPath)) {
    throw new Error(`体积缓存不存在，先跑一次 simulate-vrt.mjs 生成：${binPath}`);
  }
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  const raw = readFileSync(binPath);
  const plane = meta.rows * meta.cols;
  const flat = new Int16Array(raw.buffer, raw.byteOffset, plane * meta.depth);
  const slices = [];
  for (let z = 0; z < meta.depth; z++) slices.push(flat.subarray(z * plane, (z + 1) * plane));
  console.log(`体积 ${meta.cols}x${meta.rows}x${meta.depth} | ${meta.firstPosition} → ${meta.lastPosition}`);
  return { slices, rows: meta.rows, cols: meta.cols, depth: meta.depth };
}

// ------------------------------------------------------ 带通 MIP（轴位投影）
function bandMip(volume, zFrom, zTo, huMin = 200, huMax = 460) {
  const { slices, rows, cols } = volume;
  const out = Buffer.alloc(cols * rows * 3);
  let hit = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let best = -1;
      for (let z = zFrom; z <= zTo; z++) {
        const v = slices[z][y * cols + x];
        if (v >= huMin && v <= huMax && v > best) best = v;
      }
      // 背景压成深色，通带按 HU 高低映射到 冷蓝 → 亮红，便于分辨强度层级
      let r = 8, g = 10, b = 14;
      if (best >= 0) {
        const t = (best - huMin) / (huMax - huMin);
        r = Math.round(40 + 215 * t);
        g = Math.round(200 - 180 * t);
        b = Math.round(255 - 230 * t);
        hit++;
      }
      const o = (y * cols + x) * 3;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
    }
  }
  return { image: out, hitRatio: hit / (rows * cols) };
}

(async () => {
  mkdirSync(OUT_DIR, { recursive: true });
  const volume = await loadVolume();
  const { depth } = volume;
  const spans = [
    { name: "E1-skullbase", label: "颅底 / 鞍上（看 Willis 环）", from: 0, to: 70 },
    { name: "E2-neck-upper", label: "颈部上段（看颈动脉分叉）", from: 140, to: 210 },
    { name: "E3-neck-lower", label: "颈部下段（看颈总动脉）", from: 280, to: Math.min(360, depth - 1) }
  ];
  for (const span of spans) {
    const { image, hitRatio } = bandMip(volume, span.from, span.to);
    const file = join(OUT_DIR, `${span.name}.png`);
    writeFileSync(file, encodePng(volume.cols, volume.rows, image));
    console.log(`\n[${span.name}] ${span.label}  z=${span.from}..${span.to}`);
    console.log(`  通带命中像素 ${(hitRatio * 100).toFixed(2)}%  -> ${file}`);
  }
  console.log("\n判读：若能看到连续管状/环状结构 -> 数据有血管增强；若只有零星散点 -> 数据本身不行");
})();
