// 临时：把指定 HU 带的像素打印成字符画，肉眼判断"通带体素是包在骨外还是独立管状"
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const dp = require(join(process.cwd(), "node_modules/.pnpm/dicom-parser@1.8.21/node_modules/dicom-parser"));
const L = "http://localhost:8042";

async function g(u) {
  return (await fetch(L + u)).json();
}

function ascii(huMap, rows, cols, step) {
  const out = [];
  for (let y = 0; y < rows; y += step) {
    let line = "";
    for (let x = 0; x < cols; x += step) {
      const hu = huMap[y * cols + x];
      if (hu > 450) line += "#"; // 骨/高密度
      else if (hu >= 200) line += "o"; // 通带（血管档会点亮）
      else if (hu > -300) line += "."; // 软组织
      else line += " "; // 空气
    }
    out.push(line);
  }
  return out.join("\n");
}

(async () => {
  const all = await g("/series?expand");
  const keyword = process.argv[2] || "COU IV";
  const series = all.find((s) => new RegExp(keyword, "i").test(s.MainDicomTags.SeriesDescription || ""));
  const ids = series.Instances.map((x) => (typeof x === "string" ? x : x.ID));

  // 按 z 排序，取颈部三个高度
  const metas = [];
  for (let i = 0; i < ids.length; i += 6) {
    const t = await g(`/instances/${ids[i]}/simplified-tags`);
    const pos = String(t.ImagePositionPatient || "").split("\\").map(Number);
    if (pos.length === 3) metas.push({ id: ids[i], z: pos[2] });
  }
  metas.sort((a, b) => b.z - a.z);
  console.log(`z 范围 ${metas[0].z.toFixed(0)} ~ ${metas[metas.length - 1].z.toFixed(0)} mm（采样 ${metas.length} 层）`);

  const targets = [0.15, 0.35, 0.55].map((p) => metas[Math.floor(metas.length * p)]);
  for (const target of targets) {
    const buffer = Buffer.from(await (await fetch(`${L}/instances/${target.id}/file`)).arrayBuffer());
    const ds = dp.parseDicom(new Uint8Array(buffer));
    const el = ds.elements.x7fe00010;
    const bi = ds.uint16("x00280100") || 16;
    const repr = ds.uint16("x00280103") || 0;
    const slope = Number(ds.string("x00281053") || 1);
    const intercept = Number(ds.string("x00281052") || 0);
    const rows = ds.uint16("x00280010");
    const cols = ds.uint16("x00280011");
    const bytes = ds.byteArray;
    const start = el.dataOffset;
    const huMap = new Float32Array(rows * cols);
    for (let i = 0; i < rows * cols; i++) {
      let raw;
      if (bi === 16) {
        const lo = bytes[start + i * 2];
        const hi = bytes[start + i * 2 + 1];
        raw = repr === 1 ? ((hi << 8) | lo) << 16 >> 16 : (hi << 8) | lo;
      } else raw = bytes[start + i];
      huMap[i] = raw * slope + intercept;
    }
    const contrast = huMap.reduce((n, v) => n + (v >= 200 && v <= 450 ? 1 : 0), 0);
    const bone = huMap.reduce((n, v) => n + (v > 450 ? 1 : 0), 0);
    console.log(`\n===== z=${target.z.toFixed(0)}mm  通带 ${((contrast / huMap.length) * 100).toFixed(2)}%  骨 ${((bone / huMap.length) * 100).toFixed(2)}% =====`);
    console.log(`图例: # 骨(>450HU)   o 通带(200-450HU，血管档点亮)   . 软组织   空格 空气`);
    console.log(ascii(huMap, rows, cols, 8));
  }
})();
