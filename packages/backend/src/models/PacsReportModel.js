import { getConnectionWithCharset } from '#config/database';

const REPORT_FIELDS = `
  id,
  study_uid AS studyUid,
  template_id AS templateId,
  content,
  status,
  author_id AS authorId,
  reviewer_id AS reviewerId,
  version,
  created_at AS createdAt,
  updated_at AS updatedAt,
  reviewed_at AS reviewedAt,
  signed_at AS signedAt
`;

const parseContent = (content) => {
  if (typeof content !== 'string') return content;
  return JSON.parse(content);
};

// 仅转换字段名与 JSON 正文，时间值保持 mysql2 返回的原始类型。
const mapReport = (row) => (row ? {
  id: row.id,
  studyUid: row.studyUid,
  templateId: row.templateId,
  content: parseContent(row.content),
  status: row.status,
  authorId: row.authorId,
  reviewerId: row.reviewerId,
  version: row.version,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  reviewedAt: row.reviewedAt,
  signedAt: row.signedAt,
} : null);

class PacsReportModel {
  static async findByStudyUid(studyUid) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT ${REPORT_FIELDS} FROM pacs_reports WHERE study_uid = ?`,
        [studyUid]
      );
      return mapReport(rows[0]);
    });
  }

  static async findById(id) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT ${REPORT_FIELDS} FROM pacs_reports WHERE id = ?`,
        [id]
      );
      return mapReport(rows[0]);
    });
  }

  static async create(data) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `INSERT INTO pacs_reports
          (study_uid, template_id, content, status, author_id)
         VALUES (?, ?, ?, 'draft', ?)`,
        [
          data.studyUid,
          data.templateId ?? null,
          JSON.stringify(data.content),
          data.authorId,
        ]
      );
      const [rows] = await connection.query(
        `SELECT ${REPORT_FIELDS} FROM pacs_reports WHERE id = ?`,
        [result.insertId]
      );
      return mapReport(rows[0]);
    });
  }

  static async update(id, data, expectedVersion = data.version) {
    return getConnectionWithCharset(async (connection) => {
      const fields = [];
      const params = [];
      if (data.content !== undefined) {
        fields.push('content = ?');
        params.push(JSON.stringify(data.content));
      }
      if (data.templateId !== undefined) {
        fields.push('template_id = ?');
        params.push(data.templateId);
      }
      if (!fields.length) return false;

      fields.push('version = version + 1');
      params.push(id, expectedVersion);
      const [result] = await connection.query(
        `UPDATE pacs_reports SET ${fields.join(', ')}
         WHERE id = ? AND version = ? AND status = 'draft'`,
        params
      );
      return result.affectedRows > 0;
    });
  }

  static async review(id, reviewerId, expectedVersion) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `UPDATE pacs_reports
         SET status = 'reviewed', reviewer_id = ?, reviewed_at = CURRENT_TIMESTAMP,
             signed_at = NULL, version = version + 1
         WHERE id = ? AND version = ? AND status = 'draft' AND author_id <> ?`,
        [reviewerId, id, expectedVersion, reviewerId]
      );
      return result.affectedRows > 0;
    });
  }

  static async sign(id, signerId, expectedVersion) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `UPDATE pacs_reports
         SET status = 'signed', signed_at = CURRENT_TIMESTAMP, version = version + 1
         WHERE id = ? AND version = ? AND status = 'reviewed'
           AND author_id <> ? AND reviewer_id = ?`,
        [id, expectedVersion, signerId, signerId]
      );
      return result.affectedRows > 0;
    });
  }

  static async reopen(id, expectedVersion) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `UPDATE pacs_reports
         SET status = 'draft', reviewer_id = NULL, reviewed_at = NULL,
             signed_at = NULL, version = version + 1
         WHERE id = ? AND version = ? AND status IN ('reviewed', 'signed')`,
        [id, expectedVersion]
      );
      return result.affectedRows > 0;
    });
  }
}

export default PacsReportModel;
