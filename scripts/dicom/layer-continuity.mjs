#!/usr/bin/env node
/**
 * 层序连续性验证：用相邻层图像的 Pearson 相关系数判断这个序列是否真的是
 * "从头顶一路扫到颈根"的连续扫描。
 *
 * 为什么要查这个：按 ImagePositionPatient 排序后 z 是严格 0.7mm 等距的，
 * 但按索引抽几层单独看，解剖顺序却像是乱的（颅顶 → 下颌骨 → 颅底 → 颈根）。
 * 若层序正常，相邻层图像应该高度相似（r > 0.95）；一旦出现拼接，
 * r 会在拼接处骤降，而这个断裂在 3D 重建里就是"台阶 / 断层"。
 *
 * 用法：node scripts/dicom/layer-continuity.mjs ["COU IV"]
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";
const CACHE_DIR = join(process.cwd(), ".vite", "vrt-sim", "cache");
const STEP = 4; // 降采样步长，512 -> 128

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

function correlate(a, b) {
  const n = a.length;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den === 0 ? 0 : num / den;
}

(async () => {
  const { flat, rows, cols, depth } = await resolveCache();
  const plane = rows * cols;
  const sw = Math.floor(cols / STEP);
  const sh = Math.floor(rows / STEP);

  // 降采样每一层，只保留 128x128
  const downsampled = [];
  for (let z = 0; z < depth; z++) {
    const buf = new Float32Array(sw * sh);
    const zBase = z * plane;
    for (let y = 0; y < sh; y++) {
      const srcRow = zBase + y * STEP * cols;
      for (let x = 0; x < sw; x++) {
        buf[y * sw + x] = flat[srcRow + x * STEP];
      }
    }
    downsampled.push(buf);
  }

  const scores = [];
  for (let z = 1; z < depth; z++) {
    scores.push({ z, r: correlate(downsampled[z - 1], downsampled[z]) });
  }

  const rs = scores.map((s) => s.r);
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sorted = [...rs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const min = sorted[0];

  console.log(`层数 ${depth}，相邻层相关系数：均值 ${mean.toFixed(3)}  中位数 ${median.toFixed(3)}  最小 ${min.toFixed(3)}`);

  // 分布
  const buckets = [
    [0.99, "r >= 0.99（几乎相同）"],
    [0.95, "0.95 <= r < 0.99"],
    [0.9, "0.90 <= r < 0.95"],
    [0.8, "0.80 <= r < 0.90"],
    [0.5, "0.50 <= r < 0.80"],
    [-1, "r < 0.50（疑似拼接）"]
  ];
  console.log("\n=== 相邻层相似度分布 ===");
  let prev = Infinity;
  for (const [threshold, label] of buckets) {
    const count = rs.filter((r) => r < prev && r >= threshold).length;
    const bar = "#".repeat(Math.round((count / rs.length) * 60));
    console.log(`  ${label.padEnd(24)} ${String(count).padStart(4)} 段 ${bar}`);
    prev = threshold;
  }

  // 断层候选：r 明显低于中位数
  const breaks = scores.filter((s) => s.r < 0.8).sort((a, b) => a.r - b.r);
  console.log(`\n=== r < 0.80 的相邻层（共 ${breaks.length} 处）===`);
  for (const b of breaks.slice(0, 25)) {
    console.log(`  第 ${String(b.z - 1).padStart(3)} -> ${String(b.z).padStart(3)} 层  r = ${b.r.toFixed(3)}`);
  }
  if (breaks.length > 25) console.log(`  ...还有 ${breaks.length - 25} 处`);

  // 每 20 层打印一次趋势，方便看整体走势
  console.log("\n=== 相关系数走势（每 20 层采样）===");
  for (let i = 0; i < scores.length; i += 20) {
    const s = scores[i];
    const barLen = Math.max(0, Math.round((s.r - 0.5) * 100));
    console.log(`  z=${String(s.z).padStart(3)}  r=${s.r.toFixed(3)}  ${"*".repeat(barLen)}`);
  }

  const lowCount = rs.filter((r) => r < 0.9).length;
  console.log(
    `\n结论：${((lowCount / rs.length) * 100).toFixed(1)}% 的相邻层相关性 < 0.90。` +
      (lowCount / rs.length > 0.3
        ? " 层间突变频繁，这个序列不是连续扫描，3D 重建必然碎裂。"
        : " 层序整体连续，3D 若碎裂应从渲染参数/上下文找原因。")
  );
})();
