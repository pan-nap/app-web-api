import fs from 'node:fs/promises';
import path from 'node:path';
import { getConnectionWithCharset, pool } from '#config/database';
import { storageRoot } from '#utils/pacsStorage';
import { pacsTables } from '../../scripts/pacsSchema.js';

// 幂等建表：让 PACS 测试不依赖手动跑过迁移脚本。
export async function ensurePacsTables() {
  return getConnectionWithCharset(async (connection) => {
    for (const table of pacsTables) await connection.query(table.sql);
  });
}

export async function cleanupPacsTestData({ studyUids = [], annotationUids = [], userId = null } = {}) {
  const studies = [...new Set(studyUids)].filter(
    (uid) => typeof uid === 'string' && uid.length <= 64 && /^[0-9.]+$/.test(uid)
  );
  const annotations = [...new Set(annotationUids)].filter(Boolean);

  await getConnectionWithCharset(async (connection) => {
    if (annotations.length) {
      await connection.query(
        `DELETE FROM pacs_annotations WHERE annotation_uid IN (${annotations.map(() => '?').join(',')})`,
        annotations
      );
    }
    if (studies.length) {
      await connection.query(
        `DELETE FROM pacs_studies WHERE study_instance_uid IN (${studies.map(() => '?').join(',')})`,
        studies
      );
    }
    if (userId) {
      await connection.query('DELETE FROM pacs_audit_log WHERE user_id = ?', [userId]);
    }
  });

  const root = path.resolve(storageRoot);
  await Promise.all(studies.map(async (uid) => {
    const directory = path.resolve(root, uid);
    if (directory.startsWith(root + path.sep)) {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }));
}

export async function closePacsPool() {
  await pool.end();
}
