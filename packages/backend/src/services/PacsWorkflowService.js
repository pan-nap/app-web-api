import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { workflowConfig } from '#config/workflow';
import PacsService from '#services/PacsService';
import PacsWorkflowModel, { MppsValidationError, WorklistNotFoundError } from '#models/PacsWorkflowModel';

const DICOM_DATETIME = /^\d{14}(?:\.\d{1,6})?$/;
const DICOM_DATE = /^\d{8}$/;
const DICOM_TIME = /^\d{2}(?:\d{2})?(?:\d{2})?(?:\.\d{1,6})?$/;
const DATE_TIME_FIELDS = new Set(['scheduledDatetime', 'startedAt', 'endedAt']);
const JSON_FIELDS = new Set(['performedSeries', 'performedInstances']);
const WORKLIST_FIELDS = new Set([
  'worklistUid', 'accessionNumber', 'studyInstanceUid', 'patientId', 'patientName',
  'patientSex', 'patientBirthDate', 'modality', 'requestedProcedureId',
  'scheduledStationAet', 'scheduledDatetime', 'referringPhysician', 'status',
]);
const MPPS_FIELDS = new Set([
  'sopInstanceUid', 'worklistUid', 'worklistId', 'studyInstanceUid', 'accessionNumber',
  'status', 'performedSeries', 'performedInstances', 'startedAt', 'endedAt',
]);

const clean = (value) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
};

const pickDefined = (source, fields) => Object.fromEntries(
  fields.filter((field) => source[field] !== undefined && source[field] !== null && source[field] !== '')
    .map((field) => [field, source[field]])
);

const errorMessage = (error) => error instanceof Error ? error.message : String(error);

async function runCompensation(operation, error, compensate) {
  try {
    await compensate();
  } catch (compensationError) {
    console.error(`PacsWorkflowService ${operation}补偿失败:`, compensationError);
    throw new AggregateError(
      [error, compensationError],
      `${errorMessage(error)}；${operation}补偿失败: ${errorMessage(compensationError)}`,
      { cause: error }
    );
  }
  throw error;
}

export function validateWorklist(input = {}, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('工作单必须是对象');
  const data = pickDefined(input, [...WORKLIST_FIELDS]);
  for (const [field, value] of Object.entries(data)) {
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${field} 必须是字符串`);
    data[field] = clean(value);
    if (data[field] === undefined) delete data[field];
  }
  if (!partial) {
    for (const field of ['patientId', 'patientName', 'modality']) {
      if (!data[field]) throw new Error(`缺少必填字段: ${field}`);
    }
  }
  if (data.worklistUid !== undefined && !/^[A-Za-z0-9._-]{1,64}$/.test(data.worklistUid)) {
    throw new Error('worklistUid 仅支持 1-64 位字母、数字、点、下划线或连字符');
  }
  for (const field of ['accessionNumber', 'studyInstanceUid', 'patientId', 'requestedProcedureId']) {
    if (data[field] !== undefined && String(data[field]).length > 64) throw new Error(`${field} 超过 64 字符`);
  }
  if (data.modality !== undefined && !/^[A-Z0-9_]{1,16}$/.test(data.modality)) {
    throw new Error('modality 格式非法');
  }
  if (data.patientSex !== undefined && !['M', 'F', 'O', 'U', ''].includes(data.patientSex)) {
    throw new Error('patientSex 仅支持 M/F/O/U');
  }
  if (data.patientBirthDate !== undefined && !DICOM_DATE.test(data.patientBirthDate)) {
    throw new Error('patientBirthDate 必须为 YYYYMMDD');
  }
  if (data.scheduledStationAet !== undefined && String(data.scheduledStationAet).length > 16) {
    throw new Error('scheduledStationAet 超过 16 字符');
  }
  if (data.scheduledDatetime !== undefined && !DICOM_DATETIME.test(data.scheduledDatetime)) {
    throw new Error('scheduledDatetime 必须为 DICOM DT（YYYYMMDDHHmmss）');
  }
  return data;
}

export function validateMpps(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new MppsValidationError('MPPS 数据必须是对象', 0x0106);
  const data = pickDefined(input, [...MPPS_FIELDS]);
  if (!/^[0-9.]{1,64}$/.test(data.sopInstanceUid || '')) throw new MppsValidationError('MPPS 缺少合法 SOP Instance UID', 0x0106);
  if (data.status !== 'IN PROGRESS') throw new MppsValidationError('N-CREATE 状态必须为 IN PROGRESS', 0x0106);
  for (const field of JSON_FIELDS) {
    if (data[field] !== undefined && !Array.isArray(data[field])) throw new MppsValidationError(`${field} 必须是数组`, 0x0106);
  }
  for (const field of DATE_TIME_FIELDS) {
    if (data[field] !== undefined && !DICOM_DATETIME.test(data[field])) throw new MppsValidationError(`${field} 必须为 DICOM DT`, 0x0106);
  }
  return data;
}

export class PacsWorkflowService {
  constructor(model = PacsWorkflowModel, storage = { write: publishWorklistFile, remove: removeWorklistFile }) {
    this.model = model;
    this.storage = storage;
  }

  async listWorklist(filters = {}) {
    return this.model.listWorklist(filters);
  }

  async publishScheduledWorklists() {
    const rows = await this.model.listWorklist({ status: 'SCHEDULED' });
    for (const row of rows) await this.storage.write(row);
    return rows.length;
  }

  async createWorklist(input = {}) {
    const data = validateWorklist(input);
    if (!data.worklistUid) data.worklistUid = randomUUID().replaceAll('-', '');
    data.status ||= 'SCHEDULED';
    const row = await this.model.createWorklist(data);
    if (row.status === 'SCHEDULED') {
      try {
        await this.storage.write(row);
      } catch (error) {
        await runCompensation('创建工作单', error, async () => {
          await this.model.deleteWorklist(row.worklistUid);
          await this.storage.remove(row);
        });
      }
    }
    return row;
  }

  async updateWorklist(worklistUid, input = {}) {
    const data = validateWorklist(input, { partial: true });
    const current = await this.model.findWorklist(worklistUid);
    if (!current) throw new WorklistNotFoundError();
    const row = await this.model.updateWorklist(worklistUid, data);
    try {
      await this.storage[row.status === 'SCHEDULED' ? 'write' : 'remove'](row);
    } catch (error) {
      await runCompensation('更新工作单', error, async () => {
        await this.model.restoreWorklist(worklistUid, current);
        await this.storage[current.status === 'SCHEDULED' ? 'write' : 'remove'](current);
      });
    }
    return row;
  }

  async updateWorklistStatus(worklistUid, status, options = {}) {
    if (typeof status !== 'string' || !status.trim()) throw new Error('status 不能为空');
    const current = await this.model.findWorklist(worklistUid);
    if (!current) throw new WorklistNotFoundError();
    const row = await this.model.updateWorklistStatus(worklistUid, status.trim(), options);
    try {
      await this.storage[row.status === 'SCHEDULED' ? 'write' : 'remove'](row);
    } catch (error) {
      await runCompensation('更新工作单状态', error, async () => {
        await this.model.restoreWorklist(worklistUid, current);
        await this.storage[current.status === 'SCHEDULED' ? 'write' : 'remove'](current);
      });
    }
    return row;
  }

  async deleteWorklist(worklistUid) {
    const current = await this.model.findWorklist(worklistUid);
    if (!current) throw new WorklistNotFoundError();
    await this.storage.remove(current);
    try {
      await this.model.deleteWorklist(worklistUid);
    } catch (error) {
      await runCompensation('删除工作单', error, async () => {
        if (current.status === 'SCHEDULED') await this.storage.write(current);
      });
    }
  }

  async upsertFromHl7(fields) {
    let row = await this.model.findWorklistByAccession(fields.accessionNumber);
    if (!row && fields.worklistUid) row = await this.model.findWorklist(fields.worklistUid);
    const current = row;
    if (current) {
      row = await this.model.updateWorklist(current.worklistUid, fields);
    } else {
      row = await this.model.createWorklist({ ...fields, status: fields.status || 'SCHEDULED' });
    }
    try {
      await this.storage[row.status === 'SCHEDULED' ? 'write' : 'remove'](row);
    } catch (error) {
      await runCompensation(current ? '更新 HL7 工作单' : '创建 HL7 工作单', error, async () => {
        if (current) {
          await this.model.restoreWorklist(current.worklistUid, current);
          await this.storage[current.status === 'SCHEDULED' ? 'write' : 'remove'](current);
        } else {
          await this.model.deleteWorklist(row.worklistUid);
          await this.storage.remove(row);
        }
      });
    }
    return row;
  }

  async createMpps(input) {
    const data = validateMpps(input);
    return this.model.applyMppsCreate(data);
  }

  async setMpps(input) {
    const data = validateMppsSet(input);
    return this.model.applyMppsSet(data);
  }

  async getStudyWorkflow(studyInstanceUid) {
    // 检查信息统一从 PACS 门面（Orthanc）取，不再读已下线的 pacs_studies 表。
    const study = await PacsService.getStudy(studyInstanceUid);
    if (!study) return null;
    const worklist = await this.model.listWorklist({ studyInstanceUid });
    const performedSteps = await this.model.listMppsByStudy(studyInstanceUid);
    return { study, worklist, mpps: performedSteps };
  }
}

function validateMppsSet(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new MppsValidationError('MPPS 数据必须是对象', 0x0106);
  const data = pickDefined(input, [...MPPS_FIELDS]);
  if (!/^[0-9.]{1,64}$/.test(data.sopInstanceUid || '')) throw new MppsValidationError('MPPS 缺少合法 SOP Instance UID', 0x0106);
  if (!['IN PROGRESS', 'COMPLETED', 'DISCONTINUED'].includes(data.status)) {
    throw new MppsValidationError('N-SET 状态必须为 IN PROGRESS/COMPLETED/DISCONTINUED', 0x0106);
  }
  for (const field of JSON_FIELDS) {
    if (data[field] !== undefined && !Array.isArray(data[field])) throw new MppsValidationError(`${field} 必须是数组`, 0x0106);
  }
  for (const field of DATE_TIME_FIELDS) {
    if (data[field] !== undefined && !DICOM_DATETIME.test(data[field])) throw new MppsValidationError(`${field} 必须为 DICOM DT`, 0x0106);
  }
  return data;
}

const safeFilePart = (value, fallback) => String(value || fallback).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
const worklistFilename = (row) => `${safeFilePart(workflowConfig.worklistFilePrefix, 'MWL_')}${safeFilePart(row.worklistUid, 'worklist')}.wl`;
const worklistPath = (row, directory = workflowConfig.orthancWorklistDir) => path.join(directory, worklistFilename(row));

const escapeHl7 = (value) => String(value ?? '')
  .replace(/\\/g, '\\E\\')
  .replace(/\|/g, '\\F\\')
  .replace(/\^/g, '\\S\\')
  .replace(/&/g, '\\T\\')
  .replace(/\r/g, '\\R\\')
  .replace(/\n/g, '\\X0A\\');

const pad = (value, length) => String(value ?? '').padEnd(length, ' ').slice(0, length);
const trim = (value) => String(value ?? '').trim();
const segment = (name, fields = {}) => {
  const values = [];
  for (const index of Object.keys(fields).map(Number)) values[index - 1] = fields[index];
  return `${name}|${values.map((value) => escapeHl7(value)).join('|')}`;
};

export function buildWorklistMessage(row) {
  const name = trim(row.patientName).replace(/[^\^]/g, (char) => char === ' ' ? '^' : char);
  const date = trim(row.scheduledDatetime).slice(0, 8);
  const time = trim(row.scheduledDatetime).slice(8, 14);
  const scheduled = `${date}${time}`;
  const timestamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const controlId = `MWL${timestamp}${safeFilePart(row.worklistUid, 'worklist')}`.slice(0, 64);
  const segments = [
    `MSH|^~\\&|${pad(row.scheduledStationAet, 16)}|ORTHANC|HS_PACS|HS_PACS|${timestamp}||OMI^O23|${controlId}|P|2.5`,
    segment('PID', {
      3: row.patientId,
      5: name,
      7: row.patientBirthDate,
      8: row.patientSex,
    }),
    segment('PV1'),
    segment('OBR', {
      3: row.accessionNumber,
      4: row.requestedProcedureId,
      16: row.referringPhysician,
      24: row.modality,
      27: scheduled,
    }),
    segment('SCH', {
      2: row.accessionNumber,
      3: row.scheduledStationAet,
      8: scheduled,
    }),
    segment('ZDS', { 1: row.worklistUid, 2: row.studyInstanceUid }),
  ];
  return `${segments.join('\r')}\r`;
}

async function atomicWrite(filename, contents) {
  const { chmod, mkdir, writeFile, rename, rm } = await import('node:fs/promises');
  const directory = path.dirname(filename);
  await mkdir(directory, { recursive: true });
  await chmod(directory, 0o750);
  const temporary = path.join(directory, `.${path.basename(filename)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx', mode: 0o640 });
    await chmod(temporary, 0o640);
    await rename(temporary, filename);
    await chmod(filename, 0o640);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function publishWorklistFile(row, directory) {
  if (!row || row.status !== 'SCHEDULED') throw new Error('仅 SCHEDULED 工作单可发布');
  await atomicWrite(worklistPath(row, directory), buildWorklistMessage(row));
  return worklistPath(row, directory);
}

export async function removeWorklistFile(row, directory) {
  if (!row) return;
  const { rm } = await import('node:fs/promises');
  await rm(worklistPath(row, directory), { force: true });
}

const workflow = new PacsWorkflowService();
export default workflow;
