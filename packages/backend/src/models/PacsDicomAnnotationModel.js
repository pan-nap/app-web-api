import { getConnectionWithCharset } from '#config/database';

const OBJECT_FIELDS = `
  id, object_uid AS objectUid, study_uid AS studyUid,
  annotation_uid AS annotationUid, sop_class_uid AS sopClassUid,
  format, version, direction, storage_backend AS storageBackend,
  file_path AS filePath, created_by AS createdBy, created_at AS createdAt
`;

class PacsDicomAnnotationModel {
  static async listObjects(studyUid) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT ${OBJECT_FIELDS}
         FROM pacs_dicom_annotation_objects
         WHERE study_uid = ?
         ORDER BY id`,
        [studyUid]
      );
      return rows;
    });
  }

  // 一个 DICOM 对象可包含多条批注，因此 annotationUid 仅在同对象单批注时填写。
  static async upsert(record) {
    const value = {
      objectUid: record.objectUid,
      studyUid: record.studyUid,
      annotationUid: record.annotationUid || null,
      sopClassUid: record.sopClassUid,
      format: record.format,
      version: record.version ?? 1,
      direction: record.direction,
      storageBackend: record.storageBackend,
      filePath: record.filePath || null,
      createdBy: record.createdBy ?? null,
    };

    return getConnectionWithCharset(async (connection) => {
      await connection.query(
        `INSERT INTO pacs_dicom_annotation_objects
          (object_uid, study_uid, annotation_uid, sop_class_uid, format, version,
           direction, storage_backend, file_path, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           study_uid = VALUES(study_uid), annotation_uid = VALUES(annotation_uid),
           sop_class_uid = VALUES(sop_class_uid), format = VALUES(format),
           version = VALUES(version), direction = VALUES(direction),
           storage_backend = VALUES(storage_backend), file_path = VALUES(file_path),
           created_by = VALUES(created_by)`,
        [
          value.objectUid, value.studyUid, value.annotationUid, value.sopClassUid,
          value.format, value.version, value.direction, value.storageBackend,
          value.filePath, value.createdBy,
        ]
      );
      return value;
    });
  }
}

export default PacsDicomAnnotationModel;
