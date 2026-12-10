#!/usr/bin/env node
/**
 * 数据侧验证：判断一组 CT 序列适不适合做 3D 血管渲染。
 *
 * 检查项：
 * 1. 层定位连续性：相邻切片 ImagePositionPatient 沿法向的间距分布（有无跳层/拼接/重复）
 * 2. HU 直方图：真正统计落在血管通带（200-450HU）与骨（>500HU）的体素占比
 * 3. 增强证据：血管内造影剂是否存在
 *
 * 用法：node scripts/dicom/analyze-series.mjs [序列描述关键词]
 */
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const ORTHANC = "http://localhost:8042";
const KEYWORD = process.argv[2] || "COU IV";

const dicomParser = (() => {
  for (const dir of [
    join(process.cwd(), "node_modules/.pnpm/dicom-parser@1.8.21/node_modules/dicom-parser"),
    join(process.cwd(), "packages/web/node_modules/dicom-parser")
  ]) {
    try {
      const mod = require(dir);
      const version = require(join(dir, "package.json")).version;
      console.log(`dicom-parser ${version} <- ${dir}`);
      return mod;
    } catch {
      /* 继续找 */
    }
  }
  return null;
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pool(items, concurrency, worker) {
  let cursor = 0;
  const out = new Array(items.length);
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        out[index] = await worker(items[index], index);
      }
    })
  );
  return out;
}

function parsePosition(value) {
  if (!value) return null;
  const parts = String(value).split("\\").map(Number);
  return parts.length === 3 && parts.every((n) => Number.isFinite(n)) ? parts : null;
}

async function main() {
  const all = await (await fetch(`${ORTHANC}/series?expand`)).json();
  const series = all.find((s) => new RegExp(KEYWORD, "i").test(s.MainDicomTags?.SeriesDescription || ""));
  if (!series) {
    console.log(`找不到描述含 "${KEYWORD}" 的序列`);
    return;
  }
  const instanceIds = (series.Instances || []).map((x) => (typeof x === "string" ? x : x.ID));
  console.log(`序列: ${series.MainDicomTags.SeriesDescription} | ${instanceIds.length} 张 | ID=${series.ID}\n`);

  // ---------- 1. 层定位连续性 ----------
  const metas = await pool(instanceIds, 8, async (id) => {
    const tags = await (await fetch(`${ORTHANC}/instances/${id}/simplified-tags`)).json();
    return {
      id,
      number: Number(tags.InstanceNumber || 0),
      position: parsePosition(tags.ImagePositionPatient),
      orientation: tags.ImageOrientationPatient,
      thickness: Number(tags.SliceThickness || 0),
      spacing: Number(tags.SpacingBetweenSlices || 0),
      rows: Number(tags.Rows || 0),
      cols: Number(tags.Columns || 0)
    };
  });

  const withPos = metas.filter((m) => m.position);
  console.log(`=== 1. 层定位 ===`);
  console.log(`  有 ImagePositionPatient: ${withPos.length}/${metas.length}`);
  if (withPos.length < 2) return;

  // 按 InstanceNumber 排序后看沿 z 的推进
  const sorted = [...withPos].sort((a, b) => a.number - b.number);
  const deltas = [];
  for (let i = 1; i < sorted.length; i++) {
    const dz = sorted[i].position[2] - sorted[i - 1].position[2];
    const dx = sorted[i].position[0] - sorted[i - 1].position[0];
    const dy = sorted[i].position[1] - sorted[i - 1].position[1];
    deltas.push(Math.hypot(dx, dy, dz));
  }
  const round = (n) => Math.round(n * 1000) / 1000;
  const uniq = new Map();
  for (const d of deltas) uniq.set(round(d), (uniq.get(round(d)) || 0) + 1);
  const hist = [...uniq.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`  相邻层间距分布（共 ${deltas.length} 段）:`);
  hist.slice(0, 8).forEach(([d, n]) => console.log(`    ${d} mm × ${n}`));
  const zeroJump = deltas.filter((d) => d < 0.01).length;
  const bigJump = deltas.filter((d) => d > 3 * (hist[0]?.[0] || 1)).length;
  console.log(`  重合层(间距≈0): ${zeroJump} 段 | 异常大跳: ${bigJump} 段`);
  console.log(`  声明 SliceThickness=${sorted[0].thickness} SpacingBetweenSlices=${sorted[0].spacing || "(空)"}`);
  console.log(`  矩阵 ${sorted[0].rows}x${sorted[0].cols}`);
  console.log(`  z 范围: ${round(sorted[0].position[2])} → ${round(sorted[sorted.length - 1].position[2])} mm`);

  // ---------- 2. HU 直方图 ----------
  if (!dicomParser) {
    console.log("\n=== 2. HU 直方图 ===\n  dicom-parser 不可用，跳过");
    return;
  }
  // 取序列春干的 6 张做统计
  const sampleIdx = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((p) => Math.floor(instanceIds.length * p));
  console.log(`\n=== 2. HU 直方图（抽 ${sampleIdx.length} 张，按数组位置 ${sampleIdx.join(", ")}）===`);
  const buckets = { air: 0, soft: 0, contrast: 0, bone: 0, metal: 0 };
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  const contrastSamples = [];
  // 通带体素与骨的邻接统计：判定通带到底是"血管"还是"骨边缘过渡带"
  // 通带细分桶：每 50HU 一档，分别统计紧邻骨/独立，用于定最优通带下界
  const subBuckets = new Map();
  let contrastPixels = 0;
  let contrastAdjacentBone = 0;
  let contrastIsolated = 0;

  for (const idx of sampleIdx) {
    const res = await fetch(`${ORTHANC}/instances/${instanceIds[idx]}/file`);
    const buffer = Buffer.from(await res.arrayBuffer());
    let dataSet;
    try {
      dataSet = dicomParser.parseDicom(new Uint8Array(buffer));
    } catch (error) {
      console.log(`  第 ${idx} 张解析失败: ${error.message}`);
      continue;
    }
    const pixelData = dataSet.elements.x7fe00010;
    if (!pixelData) {
      console.log(`  第 ${idx} 张无像素数据`);
      continue;
    }
    // US 类型（BitsAllocated 等）必须用 uint16 读，用 string() 会拿到二进制串导致 NaN，
    // 一不当心就会掉进 8bit 分支、把整张图像读成 0~255
    const bitsAllocated = dataSet.uint16("x00280100") || 16;
    const pixelRepresentation = dataSet.uint16("x00280103") || 0;
    const slope = Number(dataSet.string("x00281053") || 1);
    const intercept = Number(dataSet.string("x00281052") || 0);
    const rows = dataSet.uint16("x00280010");
    const cols = dataSet.uint16("x00280011");
    if (!rows || !cols) {
      console.log(`  第 ${idx} 张矩阵尺寸缺失`);
      continue;
    }
    const pixelCount = rows * cols;
    // 直接用字节数组按小端拼 16bit，避开 ArrayBuffer 池/偏移陷阱
    const bytes = dataSet.byteArray;
    const start = pixelData.dataOffset;
    if (idx === sampleIdx[0]) {
      console.log(`  [调试] 首张 dataOffset=${start} byteArray=${bytes.length} 矩阵=${rows}x${cols} bits=${bitsAllocated} repr=${pixelRepresentation} slope=${slope} intercept=${intercept}`);
    }
    let sliceMin = Infinity;
    let sliceMax = -Infinity;
    let sliceSum = 0;
    const huMap = new Float32Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      let raw;
      if (bitsAllocated === 16) {
        const lo = bytes[start + i * 2];
        const hi = bytes[start + i * 2 + 1];
        raw = pixelRepresentation === 1 ? ((hi << 8) | lo) << 16 >> 16 : (hi << 8) | lo;
      } else {
        raw = bytes[start + i];
      }
      const hu = raw * slope + intercept;
      huMap[i] = hu;
      sliceSum += hu;
      if (hu < sliceMin) sliceMin = hu;
      if (hu > sliceMax) sliceMax = hu;
      total++;
      if (hu < min) min = hu;
      if (hu > max) max = hu;
      if (hu < -300) buckets.air++;
      else if (hu < 200) buckets.soft++;
      else if (hu <= 450) {
        buckets.contrast++;
        if (contrastSamples.length < 8) contrastSamples.push(Math.round(hu));
      } else if (hu <= 1500) buckets.bone++;
      else buckets.metal++;
    }
    // 第二遍：通带体素的 8 邻域里有没有骨（>450HU）
    const isBone = (idx) => huMap[idx] > 450;
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = y * cols + x;
        const hu = huMap[i];
        if (hu < 200 || hu > 450) continue;
        contrastPixels++;
        let adjacent = false;
        for (let dy = -1; dy <= 1 && !adjacent; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            if (isBone(i + dy * cols + dx)) {
              adjacent = true;
              break;
            }
          }
        }
        if (adjacent) contrastAdjacentBone++;
        else contrastIsolated++;
        // 细分桶
        const low = Math.floor(hu / 50) * 50;
        const key = `${low}-${low + 49}`;
        const bucket = subBuckets.get(key) || { adjacent: 0, isolated: 0 };
        if (adjacent) bucket.adjacent++;
        else bucket.isolated++;
        subBuckets.set(key, bucket);
      }
    }
    console.log(`  切片 #${idx}: HU ${Math.round(sliceMin)} ~ ${Math.round(sliceMax)}，均值 ${Math.round(sliceSum / pixelCount)}`);
  }

  if (!total) {
    console.log("  没有可用像素");
    return;
  }
  const pct = (n) => ((n / total) * 100).toFixed(3) + "%";
  console.log(`  体素总数 ${total.toLocaleString()} | HU 范围 ${Math.round(min)} ~ ${Math.round(max)}`);
  console.log(`  空气 (<-300):        ${pct(buckets.air)}`);
  console.log(`  软组织 (-300~200):   ${pct(buckets.soft)}`);
  console.log(`  **血管通带 (200-450)**: ${pct(buckets.contrast)}`);
  console.log(`  骨 (450-1500):       ${pct(buckets.bone)}`);
  console.log(`  金属 (>1500):        ${pct(buckets.metal)}`);
  console.log(`  通带样本 HU: ${contrastSamples.join(", ")}`);

  if (contrastPixels) {
    const adjacentPct = (contrastAdjacentBone / contrastPixels) * 100;
    console.log(`\n=== 3. 通带体素的空间归属 ===`);
    console.log(`  通带体素（去边框后）: ${contrastPixels.toLocaleString()}`);
    console.log(`  紧邻骨(>450HU):       ${contrastAdjacentBone.toLocaleString()} (${adjacentPct.toFixed(1)}%)  → 骨边缘过渡带`);
    console.log(`  独立于高密度:         ${contrastIsolated.toLocaleString()} (${(100 - adjacentPct).toFixed(1)}%)  → 孤立高密度结构`);
  }

  if (subBuckets.size) {
    console.log(`\n=== 4. 通带细分（每 50HU）：看哪个区间最"干净" ===`);
    console.log(`  HU 区间      独立体素   紧邻骨   独立占比`);
    [...subBuckets.entries()]
      .sort((a, b) => Number(a[0].split("-")[0]) - Number(b[0].split("-")[0]))
      .forEach(([key, v]) => {
        const sum = v.adjacent + v.isolated;
        if (sum < 50) return;
        const pct = ((v.isolated / sum) * 100).toFixed(1);
        console.log(`  ${key.padEnd(12)} ${String(v.isolated).padStart(8)} ${String(v.adjacent).padStart(8)}   ${pct}%`);
      });
  }

  const ratio = buckets.contrast / Math.max(1, buckets.bone);
  console.log(`\n=== 结论 ===`);
  console.log(`  血管通带 / 骨 体素比 = ${ratio.toFixed(3)}`);
  if (contrastPixels) {
    const isolatedPct = (contrastIsolated / contrastPixels) * 100;
    if (isolatedPct >= 60) {
      console.log(`  通带体素 ${isolatedPct.toFixed(1)}% 独立于骨，符合造影剂/血管形态（骨归零后血管档应能出效果）`);
    } else if (isolatedPct >= 30) {
      console.log(`  通带体素仅 ${isolatedPct.toFixed(1)}% 独立于骨，接近一半是骨壳；骨归零后仍会剩下骨轮廓残影`);
    } else {
      console.log(`  通带体素只有 ${isolatedPct.toFixed(1)}% 脱离骨，基本上是骨边缘过渡带；用带通做血管档必然出"红色骨壳"`);
    }
  }
  if (zeroJump > 0 || bigJump > 0) {
    console.log(`  层定位异常（重合 ${zeroJump} 段 / 跳层 ${bigJump} 段），3D 可能出现层间断裂或条纹`);
  } else {
    console.log("  层定位连续，3D 重建不应出现断裂");
  }
}

main().catch((error) => {
  console.error("分析失败：", error.message);
  process.exitCode = 1;
});
