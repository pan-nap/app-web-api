#!/usr/bin/env node
/**
 * 从公开 Orthanc 库（orthanc.uclouvain.be/demo）按序列导入 DICOM 到本地 Orthanc。
 *
 * 用法：
 *   node scripts/dicom/import-public.mjs --dry-run          # 只列出将要导入的序列
 *   node scripts/dicom/import-public.mjs --only=A,B         # 只导指定数据集
 *   node scripts/dicom/import-public.mjs                    # 全量导入 A-E
 *   node scripts/dicom/import-public.mjs --fill --dry-run   # 列出各 study 还缺哪些序列
 *   node scripts/dicom/import-public.mjs --fill             # 把各 study 缺的影像序列补齐
 *
 * 说明：
 * - 公开库必须走 https，http 会被 405/400 拦掉；
 * - 逐实例 GET /instances/{id}/file 后 POST 到本地 /instances，只入库该序列的实例；
 * - 本地已存在（409）视为成功跳过，可重复执行；
 * - A-E 模式是"按序列描述挑"，因此一个 study 只会进 1 个序列；--fill 模式则相反，
 *   按本地已有的 study 回源库补齐其余影像序列，跳过 RTDOSE/RTSTRUCT 这类无像素对象。
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";

const SOURCE = "https://orthanc.uclouvain.be/demo";
const LOCAL = process.env.ORTHANC_URL || "http://localhost:8042";
const STATE_DIR = join(process.cwd(), ".vite", "import-public");

/**
 * 数据集清单：按 demo 库里的 SeriesDescription / 图像数匹配。
 * key 是 --only 用的名字。
 */
const DATASETS = [
  { key: "A", label: "颈椎增强 1.5mm", modality: "CT", match: (d) => /COU/i.test(d.desc), use: "血管档 / 细层 MPR" },
  { key: "B", label: "头颈 2.0mm", modality: "CT", match: (d) => /HEAD\/NECK\s+2\.0/i.test(d.desc), use: "头颈 MPR / 3D" },
  { key: "C", label: "膝 MR (PD+T1)", modality: "MR", match: (d) => /Cor FSE (PD|T1)$/i.test(d.desc), use: "MR 多序列" },
  { key: "D", label: "脑 MR (FLAIR/T2)", modality: "MR", match: (d) => /sT2W\/FLAIR|T2W\/FE-EPI|sT2\/TSE/i.test(d.desc), use: "脑窗 / MR 伪彩" },
  { key: "E", label: "PET WB", modality: "PT", match: (d) => /PET WB$/i.test(d.desc.trim()) && d.images > 200, use: "核医学模态" }
];

function arg(name) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}`));
  if (!hit) return undefined;
  const [key, value] = hit.replace(/^--/, "").split("=");
  return value === undefined ? (key === name ? true : undefined) : value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(url, init = {}, retry = 3) {
  for (let attempt = 0; attempt <= retry; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60000) });
      return res;
    } catch (error) {
      if (attempt === retry) throw error;
      await sleep(600 * (attempt + 1));
    }
  }
}

async function json(url, init, retry = 3) {
  const res = await request(url, init, retry);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

/** 从公开库解析出每个数据集对应的真实序列 */
async function resolveSeries(only) {
  const wanted = new Set((only || DATASETS.map((d) => d.key)).join(",").toUpperCase().split(",").filter(Boolean));
  const allSeries = await json(`${SOURCE}/series?expand`);
  const picked = [];
  for (const dataset of DATASETS) {
    if (!wanted.has(dataset.key)) continue;
    const matched = allSeries.filter((series) => {
      const tags = series.MainDicomTags || {};
      if (tags.Modality !== dataset.modality) return false;
      return dataset.match({ desc: tags.SeriesDescription || "", body: tags.BodyPartExamined || "", images: (series.Instances || []).length });
    });
    for (const series of matched) {
      const tags = series.MainDicomTags || {};
      picked.push({
        dataset: dataset.key,
        label: dataset.label,
        use: dataset.use,
        id: series.ID,
        desc: tags.SeriesDescription || "(无描述)",
        body: tags.BodyPartExamined || "-",
        study: series.ParentStudy,
        images: (series.Instances || []).length
      });
    }
  }
  return picked;
}

/** 本地已存在的 study 级 UID 集合，用于跳过重复导入 */
async function localStudyUids() {
  const studies = await json(`${LOCAL}/studies?expand`).catch(() => []);
  return new Set(studies.map((study) => study.MainDicomTags?.StudyInstanceUID).filter(Boolean));
}

/** 无像素、前端渲染不出图像的 DICOM 对象类型：补导时跳过 */
const NON_IMAGE_MODALITIES = new Set(["RTDOSE", "RTSTRUCT", "RTPLAN", "SR", "PR", "KO", "SEG", "REG", "OT"]);

/** --fill 模式默认补齐这几个 study（按 StudyDescription 包含匹配） */
const FILL_STUDIES = ["CT2 tête", "RT^HEAD_NECK", "IRM cérébrale", "Knee (R)", "Thorax^1WB_PETCT"];

/** 本地已有序列的 SeriesInstanceUID 集合，用于只补缺口、不重复下载 */
async function localSeriesUids() {
  const series = await json(`${LOCAL}/series?expand`).catch(() => []);
  return new Set(series.map((item) => item.MainDicomTags?.SeriesInstanceUID).filter(Boolean));
}

/**
 * 补齐模式：对本地已存在的 study，回源库列出其下全部序列，
 * 跳掉非影像对象与本地已有的序列，只返回缺口。
 */
async function resolveMissingSeries(keywords) {
  const localStudies = await json(`${LOCAL}/studies?expand`).catch(() => []);
  const haveUids = await localSeriesUids();
  const picked = [];

  for (const study of localStudies) {
    const desc = study.MainDicomTags?.StudyDescription || "";
    const uid = study.MainDicomTags?.StudyInstanceUID;
    if (!uid || !keywords.some((keyword) => desc.includes(keyword))) continue;

    const res = await request(`${SOURCE}/tools/find`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ Level: "Study", Query: { StudyInstanceUID: uid }, Expand: true })
    });
    if (!res.ok) {
      console.log(`  跳过「${desc}」：源库查询返回 ${res.status}`);
      continue;
    }
    const found = await res.json();
    if (!found.length) {
      console.log(`  跳过「${desc}」：源库无此 StudyInstanceUID（应为本地自建数据）`);
      continue;
    }

    for (const seriesId of found[0].Series) {
      const series = await json(`${SOURCE}/series/${seriesId}`);
      const tags = series.MainDicomTags || {};
      const modality = tags.Modality || "";
      const images = (series.Instances || []).length;
      const seriesDesc = tags.SeriesDescription || "(无描述)";
      if (NON_IMAGE_MODALITIES.has(modality)) {
        console.log(`  跳过「${desc}」/ ${seriesDesc}：${modality} 无像素`);
        continue;
      }
      if (haveUids.has(tags.SeriesInstanceUID)) continue;
      if (!images) continue;
      picked.push({
        dataset: "FILL",
        label: desc,
        modality,
        id: seriesId,
        desc: seriesDesc,
        body: tags.BodyPartExamined || "-",
        study: series.ParentStudy,
        images
      });
    }
  }
  return picked;
}

async function importInstance(instanceId) {
  const file = await request(`${SOURCE}/instances/${instanceId}/file`);
  if (!file.ok) throw new Error(`下载失败 ${file.status} ${instanceId}`);
  const buffer = Buffer.from(await file.arrayBuffer());
  const res = await request(`${LOCAL}/instances`, {
    method: "POST",
    headers: { "Content-Type": "application/dicom" },
    body: buffer
  });
  // 201 新建成功；409 表示已存在（重复执行时正常）
  if (res.status !== 200 && res.status !== 201 && res.status !== 409) {
    throw new Error(`上传失败 ${res.status} ${instanceId}`);
  }
  return res.status;
}

/** 简易并发池 */
async function runPool(items, concurrency, worker, onProgress) {
  let cursor = 0;
  let done = 0;
  const errors = [];
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        await worker(items[index], index);
      } catch (error) {
        errors.push(error.message);
      }
      done++;
      onProgress(done, items.length);
    }
  });
  await Promise.all(runners);
  return errors;
}

async function main() {
  const only = arg("only");
  const fill = Boolean(arg("fill"));
  const dryRun = Boolean(arg("dry-run"));
  const concurrency = Number(arg("concurrency") || 4);

  console.log(`源库: ${SOURCE}`);
  console.log(`本地: ${LOCAL}`);
  console.log(`模式: ${fill ? "补齐（按 study 找缺口）" : `按序列挑选${only ? ` --only=${only}` : " A-E"}`}\n`);

  const picked = fill
    ? await resolveMissingSeries(arg("study") ? String(arg("study")).split(",") : FILL_STUDIES)
    : await resolveSeries(only);
  if (!picked.length) {
    console.log(fill ? "没有缺口，各 study 的影像序列都已齐。" : "没有匹配到任何序列，请检查匹配规则。");
    return;
  }

  const localUids = await localStudyUids();
  console.log(fill ? "待补齐序列：" : "待导入序列：");
  for (const item of picked) {
    const exists = localUids.size > 0 && item.study && localUids.has(item.study);
    console.log(
      `  [${item.dataset}] ${item.label} | ${item.modality || ""}${item.images} 张 | ${item.body} | ${item.desc}` +
        `\n        id=${item.id}${exists ? "  (study 内已有部分实例，将补全)" : ""}`
    );
  }
  const totalImages = picked.reduce((sum, item) => sum + item.images, 0);
  const estimatedMb = Math.round(totalImages * 0.55);
  console.log(`\n合计 ${picked.length} 个序列 / ${totalImages} 张 / 约 ${estimatedMb}MB`);

  if (dryRun) {
    console.log("\n[dry-run] 未写入任何数据。");
    return;
  }

  await mkdir(STATE_DIR, { recursive: true });
  const summary = [];

  for (const item of picked) {
    console.log(`\n=== 导入 [${item.dataset}] ${item.label} ${item.desc} (${item.images} 张) ===`);
    const instances = await json(`${SOURCE}/series/${item.id}/instances`);
    const ids = instances.map((instance) => (typeof instance === "string" ? instance : instance.ID));
    let lastPrint = 0;
    const errors = await runPool(
      ids,
      concurrency,
      (instanceId) => importInstance(instanceId),
      (done, total) => {
        if (done - lastPrint >= 20 || done === total) {
          lastPrint = done;
          process.stdout.write(`\r  进度 ${done}/${total}`);
        }
      }
    );
    process.stdout.write("\n");
    summary.push({ ...item, imported: ids.length - errors.length, failed: errors.length, errors: errors.slice(0, 5) });
    if (errors.length) {
      console.log(`  失败 ${errors.length} 张，前几条：${errors.slice(0, 3).join(" | ")}`);
    }
  }

  // 汇总落到 .vite，便于后续核对
  const reportPath = join(STATE_DIR, "last-import.json");
  await writeFile(reportPath, JSON.stringify({ at: new Date().toISOString(), source: SOURCE, local: LOCAL, summary }, null, 2), "utf8");

  console.log("\n=== 汇总 ===");
  for (const row of summary) {
    console.log(`  [${row.dataset}] ${row.label}: 成功 ${row.imported}/${row.imported + row.failed}`);
  }
  console.log(`\n报告: ${reportPath}`);
  console.log("刷新 PACS 页面即可在序列列表看到新数据。");
}

main().catch((error) => {
  console.error("导入失败：", error.message);
  process.exitCode = 1;
});
