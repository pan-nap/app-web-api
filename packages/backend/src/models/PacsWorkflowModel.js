import { createHash, randomUUID } from 'node:crypto';
import { getConnectionWithCharset } from '#config/database';

const WORKLIST_FIELDS = `
  id, worklist_uid AS worklistUid, accession_number AS accessionNumber,
  study_instance_uid AS studyInstanceUid, patient_id AS patientId,
  patient_name AS patientName, patient_sex AS patientSex,
  patient_birth_date AS patientBirthDate, modality,
  requested_procedure_id AS requestedProcedureId,
  scheduled_station_aet AS scheduledStationAet,
  DATE_FORMAT(scheduled_datetime, '%Y%m%d%H%i%s') AS scheduledDatetime,
  referring_physician AS referringPhysician, status, mpps_status AS mppsStatus,
  created_at AS createdAt, updated_at AS updatedAt
`;

const WORKLIST_COLUMNS = {
  worklistUid: 'worklist_uid',
  accessionNumber: 'accession_number',
  studyInstanceUid: 'study_instance_uid',
  patientId: 'patient_id',
  patientName: 'patient_name',
  patientSex: 'patient_sex',
  patientBirthDate: 'patient_birth_date',
  modality: 'modality',
  requestedProcedureId: 'requested_procedure_id',
  scheduledStationAet: 'scheduled_station_aet',
  scheduledDatetime: 'scheduled_datetime',
  referringPhysician: 'referring_physician',
  status: 'status',
  mppsStatus: 'mpps_status',
};

const MPPS_TRANSITIONS = new Map([
  ['IN PROGRESS', new Set(['COMPLETED', 'DISCONTINUED'])],
  ['COMPLETED', new Set()],
  ['DISCONTINUED', new Set()],
]);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const asJson = (value) => (value === undefined ? null : JSON.stringify(value));
const asObject = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') throw new Error('JSON 字段格式非法');
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('JSON 字段格式非法');
  }
};
const one = (rows) => (rows.length > 0 ? rows[0] : null);

export class WorklistNotFoundError extends Error {
  constructor(message = '工作单不存在') {
    super(message);
    this.name = 'WorklistNotFoundError';
  }
}

export class MppsValidationError extends Error {
  constructor(message, status = 0x0106) {
    super(message);
    this.name = 'MppsValidationError';
    this.status = status;
  }
}

export class PacsWorkflowModel {
  static async listWorklist({ patientId, accessionNumber, modality, status, studyInstanceUid, mppsStatus } = {}) {
    return getConnectionWithCharset(async (connection) => {
      const clauses = [];
      const params = [];
      const equals = (column, value) => {
        if (value !== undefined && value !== null && value !== '') {
          clauses.push(`${column} = ?`);
          params.push(value);
        }
      };
      equals('patient_id', patientId);
      equals('accession_number', accessionNumber);
      equals('modality', modality);
      equals('status', status);
      equals('study_instance_uid', studyInstanceUid);
      equals('mpps_status', mppsStatus);
      const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist${where} ORDER BY updated_at DESC, id DESC`,
        params
      );
      return rows;
    });
  }

  static async findWorklist(worklistUid) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE worklist_uid = ?`,
        [worklistUid]
      );
      return one(rows);
    });
  }

  static async findWorklistById(id) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE id = ?`,
        [id]
      );
      return one(rows);
    });
  }

  static async findWorklistByAccession(accessionNumber) {
    if (!accessionNumber) return null;
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist
         WHERE accession_number = ? ORDER BY id DESC LIMIT 1`,
        [accessionNumber]
      );
      return one(rows);
    });
  }

  static async createWorklist(data) {
    const values = { ...data };
    if (!values.worklistUid) values.worklistUid = randomUUID().replaceAll('-', '');
    values.status ||= 'SCHEDULED';
    const keys = Object.keys(values);
    if (keys.length === 0) throw new Error('工作单数据为空');
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `INSERT INTO pacs_worklist (${keys.map((key) => WORKLIST_COLUMNS[key]).join(', ')})
         VALUES (${keys.map(() => '?').join(', ')})`,
        keys.map((key) => values[key])
      );
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE id = ?`,
        [result.insertId]
      );
      return one(rows);
    });
  }

  // 白名单 + COALESCE：ORU/ORM 只更新消息实际携带的字段，空字段不会抹掉既有身份信息。
  static async updateWorklist(worklistUid, data) {
    const keys = Object.keys(data).filter((key) => hasOwn(WORKLIST_COLUMNS, key));
    if (keys.length === 0) return this.findWorklist(worklistUid);
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `UPDATE pacs_worklist SET ${keys.map((key) => `${WORKLIST_COLUMNS[key]} = COALESCE(?, ${WORKLIST_COLUMNS[key]})`).join(', ')}
         WHERE worklist_uid = ?`,
        [...keys.map((key) => data[key]), worklistUid]
      );
      if (result.affectedRows === 0) {
        const [rows] = await connection.query(
          `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE worklist_uid = ?`,
          [worklistUid]
        );
        if (rows.length === 0) throw new WorklistNotFoundError();
      }
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE worklist_uid = ?`,
        [worklistUid]
      );
      return one(rows);
    });
  }

  // 补偿更新必须精确恢复快照，包括 NULL 值与时间戳，不能沿用普通更新的 COALESCE 语义。
  static async restoreWorklist(worklistUid, snapshot) {
    const columns = { ...WORKLIST_COLUMNS, createdAt: 'created_at', updatedAt: 'updated_at' };
    const keys = Object.keys(snapshot).filter((key) => hasOwn(columns, key));
    if (keys.length === 0) throw new Error('工作单恢复快照为空');
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `UPDATE pacs_worklist SET ${keys.map((key) => `${columns[key]} = ?`).join(', ')}
         WHERE worklist_uid = ?`,
        [...keys.map((key) => snapshot[key]), worklistUid]
      );
      if (result.affectedRows === 0) {
        const [rows] = await connection.query('SELECT id FROM pacs_worklist WHERE worklist_uid = ?', [worklistUid]);
        if (rows.length === 0) throw new WorklistNotFoundError();
      }
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE worklist_uid = ?`,
        [worklistUid]
      );
      return one(rows);
    });
  }

  static async updateWorklistStatus(worklistUid, status, { mppsStatus } = {}) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `UPDATE pacs_worklist SET status = ?,
           mpps_status = CASE WHEN ? IS NULL THEN mpps_status ELSE ? END
         WHERE worklist_uid = ?`,
        [status, mppsStatus ?? null, mppsStatus ?? null, worklistUid]
      );
      if (result.affectedRows === 0) {
        const [rows] = await connection.query('SELECT id FROM pacs_worklist WHERE worklist_uid = ?', [worklistUid]);
        if (rows.length === 0) throw new WorklistNotFoundError();
      }
      const [rows] = await connection.query(
        `SELECT ${WORKLIST_FIELDS} FROM pacs_worklist WHERE worklist_uid = ?`,
        [worklistUid]
      );
      return one(rows);
    });
  }

  static async updateWorklistMppsStatus(id, mppsStatus) {
    return getConnectionWithCharset(async (connection) => {
      await connection.query('UPDATE pacs_worklist SET mpps_status = ? WHERE id = ?', [mppsStatus, id]);
    });
  }

  static async deleteWorklist(worklistUid) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query('DELETE FROM pacs_worklist WHERE worklist_uid = ?', [worklistUid]);
      if (result.affectedRows === 0) throw new WorklistNotFoundError();
    });
  }

  static async createMpps(data) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `INSERT INTO pacs_mpps
          (sop_instance_uid, worklist_id, study_instance_uid, accession_number, status,
           performed_series, performed_instances, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          data.sopInstanceUid, data.worklistId ?? null, data.studyInstanceUid ?? null,
          data.accessionNumber ?? null, data.status, asJson(data.performedSeries ?? []),
          asJson(data.performedInstances ?? []), data.startedAt ?? null, data.endedAt ?? null,
        ]
      );
      return this.findMpps(data.sopInstanceUid);
    });
  }

  static async findMpps(sopInstanceUid, connection) {
    const run = async (conn) => {
      const [rows] = await conn.query(
        `SELECT id, sop_instance_uid AS sopInstanceUid, worklist_id AS worklistId,
          study_instance_uid AS studyInstanceUid, accession_number AS accessionNumber,
          status, performed_series AS performedSeries, performed_instances AS performedInstances,
          started_at AS startedAt, ended_at AS endedAt
         FROM pacs_mpps WHERE sop_instance_uid = ?`,
        [sopInstanceUid]
      );
      return one(rows);
    };
    return connection ? run(connection) : getConnectionWithCharset(run);
  }

  static async lockMpps(sopInstanceUid, connection) {
    const lock = async (conn) => {
      const [rows] = await conn.query(
        'SELECT id FROM pacs_mpps WHERE sop_instance_uid = ? FOR UPDATE',
        [sopInstanceUid]
      );
      return one(rows);
    };
    return connection ? lock(connection) : getConnectionWithCharset(lock);
  }

  static async findMppsByStudyAndAccession(studyInstanceUid, accessionNumber, connection) {
    if (!studyInstanceUid && !accessionNumber) return null;
    const clauses = [];
    const params = [];
    if (studyInstanceUid) { clauses.push('study_instance_uid = ?'); params.push(studyInstanceUid); }
    if (accessionNumber) { clauses.push('accession_number = ?'); params.push(accessionNumber); }
    const run = async (conn) => {
      const [rows] = await conn.query(
        `SELECT id FROM pacs_mpps WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        params
      );
      return one(rows);
    };
    return connection ? run(connection) : getConnectionWithCharset(run);
  }

  static validateMppsTransition(currentStatus, nextStatus) {
    if (!MPPS_TRANSITIONS.has(nextStatus)) throw new MppsValidationError(`不支持的 MPPS 状态: ${nextStatus || '空'}`);
    if (!currentStatus || currentStatus === nextStatus) return;
    if (!MPPS_TRANSITIONS.get(currentStatus).has(nextStatus)) {
      throw new MppsValidationError(`MPPS 状态不能从 ${currentStatus} 变为 ${nextStatus}`, 0x0117);
    }
  }

  // N-SET 的读取、校验和两表更新在同一事务/行锁内完成，防止并发重复请求造成非法跳转。
  static async applyMppsCreate(data) {
    return getConnectionWithCharset(async (connection) => {
      await connection.beginTransaction();
      try {
        await connection.query('SELECT id FROM pacs_mpps WHERE sop_instance_uid = ? FOR UPDATE', [data.sopInstanceUid]);
        const [existing] = await connection.query(
          'SELECT id FROM pacs_mpps WHERE sop_instance_uid = ?', [data.sopInstanceUid]
        );
        if (existing.length) throw new MppsValidationError('MPPS SOP Instance 已存在', 0x0111);
        const worklist = data.worklistUid
          ? await this.findWorklistForUpdate(data.worklistUid, connection)
          : await this.findWorklistByAccessionForUpdate(data.accessionNumber, connection);
        if (!worklist) throw new MppsValidationError('找不到关联工作单', 0x0106);
        if (worklist.mppsStatus) {
          throw new MppsValidationError('工作单已关联其他 MPPS 实例', 0x0110);
        }
        const [inserted] = await connection.query(
          `INSERT INTO pacs_mpps
            (sop_instance_uid, worklist_id, study_instance_uid, accession_number, status,
             performed_series, performed_instances, started_at, ended_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            data.sopInstanceUid, worklist.id, data.studyInstanceUid ?? worklist.studyInstanceUid,
            data.accessionNumber ?? worklist.accessionNumber, data.status,
            asJson(data.performedSeries ?? []), asJson(data.performedInstances ?? []),
            data.startedAt ?? null, data.endedAt ?? null,
          ]
        );
        await connection.query('UPDATE pacs_worklist SET mpps_status = ? WHERE id = ?', [data.status, worklist.id]);
        await connection.commit();
        return this.findMpps(data.sopInstanceUid);
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    });
  }

  static async applyMppsSet(data) {
    return getConnectionWithCharset(async (connection) => {
      await connection.beginTransaction();
      try {
        const locked = await this.lockMpps(data.sopInstanceUid, connection);
        if (!locked) throw new MppsValidationError('MPPS SOP Instance 不存在', 0x0112);
        const current = await this.findMpps(data.sopInstanceUid, connection);
        if (current.status === data.status) {
          await connection.commit();
          return current;
        }
        this.validateMppsTransition(current.status, data.status);
        if (current.worklistId && data.worklistUid) {
          const worklist = await this.findWorklistForUpdate(data.worklistUid, connection);
          if (!worklist || worklist.id !== current.worklistId) {
            throw new MppsValidationError('N-SET 不能更改 MPPS 关联工作单', 0x0106);
          }
        }
        const sets = [];
        const params = [];
        const add = (column, value) => {
          if (value !== undefined) { sets.push(`${column} = ?`); params.push(value); }
        };
        add('status', data.status);
        add('study_instance_uid', data.studyInstanceUid ?? current.studyInstanceUid);
        add('accession_number', data.accessionNumber ?? current.accessionNumber);
        add('performed_series', data.performedSeries === undefined ? undefined : asJson(data.performedSeries));
        add('performed_instances', data.performedInstances === undefined ? undefined : asJson(data.performedInstances));
        add('started_at', data.startedAt ?? current.startedAt);
        add('ended_at', data.endedAt ?? current.endedAt);
        await connection.query(`UPDATE pacs_mpps SET ${sets.join(', ')} WHERE id = ?`, [...params, current.id]);
        if (current.worklistId) {
          await connection.query('UPDATE pacs_worklist SET mpps_status = ? WHERE id = ?', [data.status, current.worklistId]);
        }
        await connection.commit();
        return this.findMpps(data.sopInstanceUid);
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    });
  }

  static async findWorklistForUpdate(worklistUid, connection) {
    const [rows] = await connection.query(
      'SELECT id, worklist_uid AS worklistUid, study_instance_uid AS studyInstanceUid, accession_number AS accessionNumber, mpps_status AS mppsStatus FROM pacs_worklist WHERE worklist_uid = ? FOR UPDATE',
      [worklistUid]
    );
    return one(rows);
  }

  static async findWorklistByAccessionForUpdate(accessionNumber, connection) {
    if (!accessionNumber) return null;
    const [rows] = await connection.query(
      'SELECT id, worklist_uid AS worklistUid, study_instance_uid AS studyInstanceUid, accession_number AS accessionNumber, mpps_status AS mppsStatus FROM pacs_worklist WHERE accession_number = ? ORDER BY id DESC LIMIT 1 FOR UPDATE',
      [accessionNumber]
    );
    return one(rows);
  }

  static async listMppsByStudy(studyInstanceUid) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT id, sop_instance_uid AS sopInstanceUid, worklist_id AS worklistId,
          study_instance_uid AS studyInstanceUid, accession_number AS accessionNumber,
          status, performed_series AS performedSeries, performed_instances AS performedInstances,
          started_at AS startedAt, ended_at AS endedAt
         FROM pacs_mpps WHERE study_instance_uid = ? ORDER BY id DESC`,
        [studyInstanceUid]
      );
      return rows;
    });
  }

  static async findMessageByControlId(controlId) {
    return getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT id, control_id AS controlId, message_type AS messageType,
          payload_hash AS payloadHash, status, ack_code AS ackCode, ack_message AS ackMessage
         FROM pacs_hl7_messages WHERE control_id = ?`,
        [controlId]
      );
      return one(rows);
    });
  }

  static async recordHl7Message({ controlId, messageType, payloadHash, status, ackCode, ackMessage }) {
    return getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        `INSERT INTO pacs_hl7_messages
          (control_id, message_type, payload_hash, status, ack_code, ack_message)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [controlId, messageType, payloadHash, status, ackCode, ackMessage]
      );
      return { id: result.insertId, controlId, messageType, payloadHash, status, ackCode, ackMessage };
    });
  }
}

export const payloadHash = (payload) => createHash('sha256').update(payload).digest('hex');
export const parseJsonColumn = asObject;
export { MPPS_TRANSITIONS };
export default PacsWorkflowModel;
