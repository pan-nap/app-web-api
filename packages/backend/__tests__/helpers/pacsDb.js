import { getConnectionWithCharset, pool } from '#config/database';
import { pacsTables } from '../../scripts/pacsSchema.js';

// 幂等建表：让 PACS 测试不依赖手动跑过迁移脚本。
export async function ensurePacsTables() {
  return getConnectionWithCharset(async (connection) => {
    for (const table of pacsTables) await connection.query(table.sql);
  });
}

// 影像与检查元数据由 Orthanc 承担，这里只清理业务表中的测试数据。
// studyUids 保留在签名里兼容既有调用方，不再需要按检查删除记录。
export async function cleanupPacsTestData({ annotationUids = [], userId = null } = {}) {
  const annotations = [...new Set(annotationUids)].filter(Boolean);

  await getConnectionWithCharset(async (connection) => {
    if (annotations.length) {
      await connection.query(
        `DELETE FROM pacs_annotations WHERE annotation_uid IN (${annotations.map(() => '?').join(',')})`,
        annotations
      );
    }
    if (userId) {
      await connection.query('DELETE FROM pacs_audit_log WHERE user_id = ?', [userId]);
    }
  });
}

export async function closePacsPool() {
  await pool.end();
}
