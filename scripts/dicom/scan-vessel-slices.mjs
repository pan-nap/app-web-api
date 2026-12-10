#!/usr/bin/env node
/**
 * 扫描全部层，找出"孤立通带体素"最多的层。
 *
 * 孤立通带 = 200-460HU 且层内 8 邻域没有骨（>461HU）。这类体素最可能是真血管
 * （颅内的脑动脉周围就是脑实质，不挨着骨）。
 * 按层统计并排序，就能定位"最像有血管"的那几层，避免盲抽。
 *
 * 用法：node scripts/dicom/scan-vessel-slices.mjs ["COU IV"]
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";
const CACHE_DIR = join(process.cwd(), ".vite", "vrt-sim", "cache");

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
  return { flat: new Int16Array(raw.buffer, raw.byteOffset, plane * meta.depth), ...meta };
}

(async () => {
  const { flat, rows, cols, depth } = await resolveCache();
  const plane = rows * cols;
  const results = [];

  for (let z = 0; z < depth; z++) {
    const zBase = z * plane;
    let band = 0;
    let isolated = 0;
    for (let y = 1; y < rows - 1; y++) {
      const rowBase = zBase + y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const hu = flat[rowBase + x];
        if (hu < 200 || hu > 460) continue;
        band++;
        // 层内 8 邻域找骨
        let bone = false;
        for (let dy = -1; dy <= 1 && !bone; dy++) {
          const nBase = rowBase + dy * cols;
          for (let dx = -1; dx <= 1; dx++) {
            if (flat[nBase + x + dx] > 461) {
              bone = true;
              break;
            }
          }
        }
        if (!bone) isolated++;
      }
    }
    results.push({ z, band, isolated, ratio: isolated / plane });
  }

  const totalBand = results.reduce((n, r) => n + r.band, 0);
  const totalIsolated = results.reduce((n, r) => n + r.isolated, 0);
  console.log(`全卷通带 ${totalBand.toLocaleString()} 体素，其中孤立 ${totalIsolated.toLocaleString()}（${((totalIsolated / totalBand) * 100).toFixed(1)}%）\n`);

  const top = [...results].sort((a, b) => b.isolated - a.isolated).slice(0, 14);
  console.log("=== 孤立通带体素最多的 14 层 ===");
  console.log("  层号   孤立数   通带数   孤立占比");
  for (const r of top) {
    console.log(
      `  ${String(r.z).padStart(4)}  ${String(r.isolated).padStart(7)}  ${String(r.band).padStart(7)}   ${((r.isolated / (r.band || 1)) * 100).toFixed(1).padStart(5)}%`
    );
  }

  // 按 30 层一段做粗粒度分布，看是否集中在某个解剖区段
  console.log("\n=== 每 30 层的孤立通带总量 ===");
  for (let start = 0; start < depth; start += 30) {
    const end = Math.min(start + 29, depth - 1);
    const sum = results
      .filter((r) => r.z >= start && r.z <= end)
      .reduce((n, r) => n + r.isolated, 0);
    const bar = "#".repeat(Math.round(sum / 400));
    console.log(`  层 ${String(start).padStart(3)}-${String(end).padStart(3)}  ${String(sum).padStart(7)}  ${bar}`);
  }

  console.log(`\n建议查看层号: ${top.slice(0, 6).map((r) => r.z).join(",")}`);
})();
