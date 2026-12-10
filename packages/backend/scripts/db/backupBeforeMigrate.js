// 迁移前备份：把即将删除的 mini-PACS 表和待删列的数据落到 scripts/db/backup/。
// 仅用于 migrate-orthanc-only.js 执行前的安全网，保留一次即可。
//
// 用法：node scripts/db/backupBeforeMigrate.js
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../../src/config/database.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'backup');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

const run = async () => {
  await fs.mkdir(outDir, { recursive: true });

  for (const table of ['pacs_instances', 'pacs_series', 'pacs_studies']) {
    const [rows] = await pool.query(`SELECT * FROM \`${table}\``);
    const file = path.join(outDir, `${table}-${stamp}.json`);
    await fs.writeFile(file, JSON.stringify(rows, null, 2), 'utf8');
    console.log(`备份 ${table}: ${rows.length} 行 -> ${file}`);
  }

  // 待删列的数据单独留存，便于回滚时还原
  const [objects] = await pool.query(
    'SELECT id, object_uid, storage_backend, file_path FROM pacs_dicom_annotation_objects'
  );
  const file = path.join(outDir, `pacs_dicom_annotation_objects-storage-columns-${stamp}.json`);
  await fs.writeFile(file, JSON.stringify(objects, null, 2), 'utf8');
  console.log(`备份 pacs_dicom_annotation_objects 存储列: ${objects.length} 行 -> ${file}`);

  await pool.end();
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
