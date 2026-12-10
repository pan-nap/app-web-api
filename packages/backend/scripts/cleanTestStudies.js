// 清理历次单元测试遗留在 Orthanc 里的测试检查。
//
// 背景：__tests__ 下的用例会把 fixture 影像直接 PacsService.store 进真实 Orthanc，
// 早期 cleanup 只删 MySQL 里的批注记录，影像一直留在归档里，最终把检查列表刷成
// 几十条 Dicom^Annotation / Dicom^MultiImage / Surface^Phantom（4x4 或 32x32 测试体模）。
//
// 用法：
//   node scripts/cleanTestStudies.js          # 仅列出将被删除的检查（dry-run）
//   node scripts/cleanTestStudies.js --yes    # 实际删除，并清理对应批注索引行
import OrthancClient from '#services/OrthancClient';
import PacsService from '#services/PacsService';
import { getConnectionWithCharset, pool } from '#config/database';

const TEST_PATIENTS = ['Dicom^Annotation', 'Dicom^MultiImage', 'Surface^Phantom'];
const CONFIRM = process.argv.includes('--yes');

async function listTargets() {
  const models = await OrthancClient.dicomwebStudies();
  return (models || [])
    .map((model) => ({
      uid: model['0020000D']?.Value?.[0] || '',
      patientName: model['00100010']?.Value?.[0]?.Alphabetic || '',
      studyDate: model['00080020']?.Value?.[0] || '',
      seriesCount: Number(model['00201206']?.Value?.[0] ?? 0),
      instanceCount: Number(model['00201208']?.Value?.[0] ?? 0),
    }))
    .filter((item) => item.uid && TEST_PATIENTS.includes(item.patientName))
    .sort((a, b) => a.patientName.localeCompare(b.patientName) || a.uid.localeCompare(b.uid));
}

async function main() {
  const targets = await listTargets();
  if (!targets.length) {
    console.log('没有找到测试残留检查。');
    return;
  }

  console.log(`找到 ${targets.length} 个测试残留检查：`);
  for (const item of targets) {
    console.log(
      `  ${item.patientName.padEnd(18)} ${item.studyDate || '----------'}  ` +
        `${item.seriesCount} 序列 / ${item.instanceCount} 图像  ${item.uid}`
    );
  }

  if (!CONFIRM) {
    console.log('\n[dry-run] 未做任何修改。确认无误后加 --yes 执行删除。');
    return;
  }

  const uids = targets.map((item) => item.uid);
  let deleted = 0;
  for (const uid of uids) {
    try {
      if (await PacsService.deleteStudy(uid)) deleted++;
      else console.warn(`  跳过（Orthanc 中未找到）: ${uid}`);
    } catch (error) {
      console.warn(`  删除失败 ${uid}: ${error.message}`);
    }
  }

  const placeholders = uids.map(() => '?').join(',');
  await getConnectionWithCharset(async (connection) => {
    for (const [table, column] of [
      ['pacs_dicom_annotation_objects', 'study_uid'],
      ['pacs_annotations', 'study_uid'],
    ]) {
      await connection.query(`DELETE FROM ${table} WHERE ${column} IN (${placeholders})`, uids);
    }
  });

  console.log(`\n已从 Orthanc 删除 ${deleted}/${uids.length} 个检查，并清理对应批注索引行。`);
}

try {
  await main();
} finally {
  await pool.end();
}
