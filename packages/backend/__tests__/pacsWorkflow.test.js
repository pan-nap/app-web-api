import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { getConnectionWithCharset, pool } from '#config/database';
import { ensurePacsTables } from './helpers/pacsDb.js';
import PacsWorkflowModel from '#models/PacsWorkflowModel';
import { PacsWorkflowService } from '#services/PacsWorkflowService';
import { publishWorklistFile, removeWorklistFile } from '#services/PacsWorkflowService';

const mockCreateFromHl7 = jest.fn(async (payload) => ({ id: 1, ...payload }));
jest.unstable_mockModule(new URL('../src/services/PacsReportService.js', import.meta.url).href, () => ({
  PacsReportService: { createFromHl7: mockCreateFromHl7 },
  default: { createFromHl7: mockCreateFromHl7 },
}));
const { Hl7Service, extractOrm, parseHl7 } = await import('#services/Hl7Service');
const { default: MllpServer } = await import('#services/MllpServer');

// 所有行使用唯一前缀，结束时只删除本测试创建的行；绝不调用全表清理或 initAdmin。
const prefix = `WF${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
const accession = `${prefix}A1`;
const controlIds = [];
const worklistUids = [];
const studyUids = [];
let directory;
let originalDir;
let originalReportUserId;

const makeService = () => new PacsWorkflowService(PacsWorkflowModel, {
  write: async (row) => publishWorklistFile(row, directory),
  remove: async (row) => removeWorklistFile(row, directory),
});

const segment = (name, fields = {}) => {
  const values = [];
  for (const index of Object.keys(fields).map(Number)) values[index - 1] = fields[index];
  return `${name}|${values.join('|')}`;
};

const orm = (controlId, overrides = {}) => {
  const f = {
    accession: accession,
    patientId: `${prefix}P1`,
    name: 'Test^Workflow',
    sex: 'O',
    birth: '19900101',
    studyUid: `1.2.826.0.1.3680043.10.999.${prefix}`,
    procedure: `${prefix}PROC`,
    modality: 'CT',
    station: 'HS_MPPS',
    physician: 'Doctor^Test',
    schedule: '20261124120000',
    worklistUid: '',
    ...overrides,
  };
  return [
    `MSH|^~\\&|RIS|HOSPITAL|HS_PACS|HS_PACS|20261124100000||ORM^O01|${controlId}|P|2.5|||UTF-8`,
    segment('PID', { 3: f.patientId, 5: f.name, 7: f.birth, 8: f.sex }),
    segment('PV1'),
    segment('OBR', {
      3: f.accession,
      4: f.procedure,
      16: f.physician,
      24: f.modality,
      27: f.schedule,
    }),
    segment('SCH', { 2: f.accession, 3: f.station, 8: f.schedule }),
    segment('ZDS', { 1: f.worklistUid, 2: f.studyUid }),
  ].join('\r') + '\r';
};

const oru = (controlId, overrides = {}) => {
  const f = {
    accession,
    patientId: `${prefix}P1`,
    studyUid: `1.2.826.0.1.3680043.10.999.${prefix}`,
    ...overrides,
  };
  return [
    `MSH|^~\\&|RIS|HOSPITAL|HS_PACS|HS_PACS|20261124110000||ORU^R01|${controlId}|P|2.5`,
    segment('PID', { 3: f.patientId, 5: 'Test^Workflow', 8: 'O' }),
    segment('OBR', { 3: f.accession }),
    'OBX|1|TX|FINDING^发现||No acute finding||||||F',
    segment('ZDS', { 2: f.studyUid }),
  ].join('\r') + '\r';
};

const connect = (port) => new Promise((resolve, reject) => {
  const socket = net.createConnection({ host: '127.0.0.1', port }, () => resolve(socket));
  socket.once('error', reject);
});
const frame = (message) => Buffer.from(`\u000b${message}\u001c\r`, 'utf8');
const waitFor = async (predicate, timeout = 4000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = predicate();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('等待 ACK 超时');
};
const readAcks = (socket, expected) => new Promise((resolve, reject) => {
  let buffer = Buffer.alloc(0);
  const acks = [];
  const timeout = setTimeout(() => reject(new Error(`ACK 超时: ${buffer.toString()}`)), 4000);
  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    const parts = buffer.toString('utf8').split('\u001c\r');
    buffer = Buffer.from(parts.pop());
    acks.push(...parts.map((part) => part.replace(/^\u000b/, '')));
    if (acks.length >= expected) {
      cleanup();
      resolve(acks.slice(0, expected));
    }
  };
  const cleanup = () => { clearTimeout(timeout); socket.off('data', onData); socket.off('error', onError); };
  const onError = (error) => { cleanup(); reject(error); };
  socket.on('data', onData);
  socket.once('error', onError);
});

beforeAll(async () => {
  originalReportUserId = process.env.HL7_REPORT_USER_ID;
  process.env.HL7_REPORT_USER_ID = '1';
  originalDir = process.env.ORTHANC_WORKLIST_DIR;
  directory = await mkdtemp(path.join(tmpdir(), `pacs-workflow-${prefix}-`));
  process.env.ORTHANC_WORKLIST_DIR = directory;
  // config 在模块加载时读取环境，测试直接使用自定义 storage，不触碰默认 Orthanc 目录。
  await ensurePacsTables();
});

afterAll(async () => {
  if (controlIds.length) {
    await getConnectionWithCharset((connection) => connection.query(
      `DELETE FROM pacs_hl7_messages WHERE control_id IN (${controlIds.map(() => '?').join(',')})`, controlIds
    ));
  }
  if (worklistUids.length) {
    await getConnectionWithCharset((connection) => connection.query(
      `DELETE FROM pacs_worklist WHERE worklist_uid IN (${worklistUids.map(() => '?').join(',')})`, worklistUids
    ));
  }
  if (studyUids.length) {
    await getConnectionWithCharset((connection) => connection.query(
      `DELETE FROM pacs_reports WHERE study_uid IN (${studyUids.map(() => '?').join(',')})`, studyUids
    ));
    await getConnectionWithCharset((connection) => connection.query(
      `DELETE FROM pacs_studies WHERE study_instance_uid IN (${studyUids.map(() => '?').join(',')})`, studyUids
    ));
  }
  if (originalReportUserId === undefined) delete process.env.HL7_REPORT_USER_ID;
  else process.env.HL7_REPORT_USER_ID = originalReportUserId;
  if (originalDir === undefined) delete process.env.ORTHANC_WORKLIST_DIR;
  else process.env.ORTHANC_WORKLIST_DIR = originalDir;
  if (directory) await rm(directory, { recursive: true, force: true });
  await pool.end();
});

describe('PACS 工作单 CRUD 与 .wl 原子发布', () => {
  it('创建、查询、更新、状态变更、删除并清理 .wl', async () => {
    const service = makeService();
    const uid = `${prefix}_${Date.now()}`;
    worklistUids.push(uid);
    const row = await service.createWorklist({
      worklistUid: uid, accessionNumber: accession, patientId: `${prefix}P1`,
      patientName: 'Test^Workflow', patientSex: 'O', patientBirthDate: '19900101',
      modality: 'CT', requestedProcedureId: `${prefix}PROC`, scheduledStationAet: 'HS_MPPS',
      scheduledDatetime: '20261124120000', referringPhysician: 'Doctor^Test',
    });
    expect(row).toMatchObject({ status: 'SCHEDULED', mppsStatus: null });
    const filename = path.join(directory, `MWL_${uid}.wl`);
    const contents = await readFile(filename, 'utf8');
    expect(contents).toContain('OMI^O23');
    expect(contents).toContain(`PID|||${prefix}P1||Test\\S\\Workflow||19900101|O`);
    expect(contents).toContain(`OBR|||${accession}|${prefix}PROC`);

    const listed = await service.listWorklist({ patientId: `${prefix}P1`, status: 'SCHEDULED' });
    expect(listed.some((item) => item.worklistUid === uid)).toBe(true);
    const updated = await service.updateWorklist(uid, { modality: 'MR', referringPhysician: 'Updated^Doctor' });
    expect(updated.modality).toBe('MR');
    expect(await readFile(filename, 'utf8')).toContain('|MR|');
    const completed = await service.updateWorklistStatus(uid, 'COMPLETED');
    expect(completed.status).toBe('COMPLETED');
    await expect(readFile(filename)).rejects.toMatchObject({ code: 'ENOENT' });
    await service.deleteWorklist(uid);
    expect(await service.listWorklist({ patientId: `${prefix}P1` })).toHaveLength(0);
  });

  it('外部创建/更新 payload 不能修改内部 MPPS 状态', async () => {
    const service = makeService();
    const uid = `${prefix}_MPPS_STATUS`;
    worklistUids.push(uid);
    const created = await service.createWorklist({
      worklistUid: uid, patientId: `${prefix}P3`, patientName: 'Internal^MPPS', modality: 'CT',
      mppsStatus: 'COMPLETED',
    });
    expect(created.mppsStatus).toBeNull();
    expect((await PacsWorkflowModel.findWorklist(uid)).mppsStatus).toBeNull();

    await PacsWorkflowModel.updateWorklistMppsStatus(created.id, 'IN PROGRESS');
    const updated = await service.updateWorklist(uid, {
      referringPhysician: 'Updated^Doctor', mppsStatus: 'DISCONTINUED',
    });
    expect(updated).toMatchObject({ referringPhysician: 'Updated^Doctor', mppsStatus: 'IN PROGRESS' });
    expect((await PacsWorkflowModel.findWorklist(uid)).mppsStatus).toBe('IN PROGRESS');
  });

  (process.platform === 'win32' ? it.skip : it)('非 Windows 工作单目录为 0750、.wl 文件为 0640', async () => {
    const uid = `${prefix}_PERMISSIONS`;
    worklistUids.push(uid);
    await makeService().createWorklist({
      worklistUid: uid, patientId: `${prefix}P4`, patientName: 'File^Permissions', modality: 'CT',
    });
    expect((await stat(directory)).mode & 0o777).toBe(0o750);
    expect((await stat(path.join(directory, `MWL_${uid}.wl`))).mode & 0o777).toBe(0o640);
  });

  it('非 SCHEDULED 不生成 .wl', async () => {
    const uid = `${prefix}_NOSCHEDULE`;
    worklistUids.push(uid);
    const row = await makeService().createWorklist({
      worklistUid: uid, patientId: `${prefix}P2`, patientName: 'No^Schedule', modality: 'DX', status: 'CANCELLED',
    });
    expect(row.status).toBe('CANCELLED');
    await expect(readFile(path.join(directory, `MWL_${uid}.wl`))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('数据库与 .wl 文件失败补偿', () => {
  const inputFor = (uid) => ({
    worklistUid: uid, accessionNumber: `${uid}_A`, patientId: `${uid}_P`,
    patientName: 'Compensation^Test', modality: 'CT',
  });
  const storageWithFailure = (method, error, { once = false } = {}) => {
    let failed = false;
    const fail = () => {
      if (failed && once) return;
      failed = true;
      throw error;
    };
    return {
      write: method === 'write'
        ? jest.fn(async () => fail())
        : jest.fn(async (row) => publishWorklistFile(row, directory)),
      remove: method === 'remove'
        ? jest.fn(async () => fail())
        : jest.fn(async (row) => removeWorklistFile(row, directory)),
    };
  };
  const rejection = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error('预期操作失败，但操作成功了');
  };

  it('create 文件写入失败时删除本次新建行', async () => {
    const uid = `${prefix}_COMP_CREATE`;
    worklistUids.push(uid);
    const fileError = new Error('fake create write failure');
    const service = new PacsWorkflowService(PacsWorkflowModel, storageWithFailure('write', fileError));

    await expect(service.createWorklist(inputFor(uid))).rejects.toBe(fileError);
    expect(await PacsWorkflowModel.findWorklist(uid)).toBeNull();
  });

  it('update 文件写入失败时精确恢复旧行（含 NULL 与时间戳）', async () => {
    const uid = `${prefix}_COMP_UPDATE`;
    worklistUids.push(uid);
    await makeService().createWorklist(inputFor(uid));
    const before = await PacsWorkflowModel.findWorklist(uid);
    const fileError = new Error('fake update write failure');
    const service = new PacsWorkflowService(PacsWorkflowModel, storageWithFailure('write', fileError, { once: true }));

    await expect(service.updateWorklist(uid, {
      patientName: 'Changed^Name', referringPhysician: 'Added^Doctor', scheduledDatetime: '20261124120000',
    })).rejects.toBe(fileError);
    expect(await PacsWorkflowModel.findWorklist(uid)).toEqual(before);
  });

  it('status 文件删除失败时恢复旧状态与 MPPS 状态', async () => {
    const uid = `${prefix}_COMP_STATUS`;
    worklistUids.push(uid);
    const created = await makeService().createWorklist(inputFor(uid));
    await PacsWorkflowModel.updateWorklistMppsStatus(created.id, 'IN PROGRESS');
    const before = await PacsWorkflowModel.findWorklist(uid);
    const fileError = new Error('fake status remove failure');
    const service = new PacsWorkflowService(PacsWorkflowModel, storageWithFailure('remove', fileError));

    await expect(service.updateWorklistStatus(uid, 'COMPLETED', { mppsStatus: 'COMPLETED' })).rejects.toBe(fileError);
    expect(await PacsWorkflowModel.findWorklist(uid)).toEqual(before);
  });

  it('HL7 新建文件写入失败时删除本次新建行', async () => {
    const uid = `${prefix}_COMP_HL7_CREATE`;
    worklistUids.push(uid);
    const fileError = new Error('fake HL7 create write failure');
    const service = new PacsWorkflowService(PacsWorkflowModel, storageWithFailure('write', fileError));

    await expect(service.upsertFromHl7(inputFor(uid))).rejects.toBe(fileError);
    expect(await PacsWorkflowModel.findWorklist(uid)).toBeNull();
  });

  it('HL7 更新文件写入失败时恢复旧行', async () => {
    const uid = `${prefix}_COMP_HL7_UPDATE`;
    worklistUids.push(uid);
    const input = inputFor(uid);
    await makeService().createWorklist(input);
    const before = await PacsWorkflowModel.findWorklist(uid);
    const fileError = new Error('fake HL7 update write failure');
    const service = new PacsWorkflowService(PacsWorkflowModel, storageWithFailure('write', fileError, { once: true }));

    await expect(service.upsertFromHl7({ accessionNumber: input.accessionNumber, modality: 'MR' })).rejects.toBe(fileError);
    expect(await PacsWorkflowModel.findWorklist(uid)).toEqual(before);
  });

  it('delete 文件删除失败时不删除数据库', async () => {
    const uid = `${prefix}_COMP_DELETE_FILE`;
    worklistUids.push(uid);
    await makeService().createWorklist(inputFor(uid));
    const before = await PacsWorkflowModel.findWorklist(uid);
    const fileError = new Error('fake delete remove failure');
    const model = Object.create(PacsWorkflowModel);
    model.deleteWorklist = jest.fn();
    const service = new PacsWorkflowService(model, storageWithFailure('remove', fileError));

    await expect(service.deleteWorklist(uid)).rejects.toBe(fileError);
    expect(model.deleteWorklist).not.toHaveBeenCalled();
    expect(await PacsWorkflowModel.findWorklist(uid)).toEqual(before);
  });

  it('delete 数据库失败时按先文件后数据库顺序重建原文件', async () => {
    const uid = `${prefix}_COMP_DELETE_DB`;
    worklistUids.push(uid);
    await makeService().createWorklist(inputFor(uid));
    const before = await PacsWorkflowModel.findWorklist(uid);
    const databaseError = new Error('fake database delete failure');
    const events = [];
    const model = Object.create(PacsWorkflowModel);
    model.deleteWorklist = jest.fn(async () => { events.push('delete'); throw databaseError; });
    const service = new PacsWorkflowService(model, {
      remove: async (row) => { events.push('remove'); return removeWorklistFile(row, directory); },
      write: async (row) => { events.push('write'); return publishWorklistFile(row, directory); },
    });

    await expect(service.deleteWorklist(uid)).rejects.toBe(databaseError);
    expect(events).toEqual(['remove', 'delete', 'write']);
    expect(await PacsWorkflowModel.findWorklist(uid)).toEqual(before);
    const contents = await readFile(path.join(directory, `MWL_${uid}.wl`), 'utf8');
    expect(contents).toContain('OMI^O23');
    expect(contents).toContain(`ZDS|${uid}|`);
  });

  it('delete 数据库与文件重建均失败时保留并记录两类错误', async () => {
    const uid = `${prefix}_COMP_DELETE_ERRORS`;
    worklistUids.push(uid);
    await makeService().createWorklist(inputFor(uid));
    const databaseError = new Error('fake database delete failure');
    const fileError = new Error('fake file rebuild failure');
    const model = Object.create(PacsWorkflowModel);
    model.deleteWorklist = jest.fn(async () => { throw databaseError; });
    const service = new PacsWorkflowService(model, {
      remove: async (row) => removeWorklistFile(row, directory),
      write: async () => { throw fileError; },
    });
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const error = await rejection(service.deleteWorklist(uid));
      expect(error).toBeInstanceOf(AggregateError);
      expect(error.errors).toEqual([databaseError, fileError]);
      expect(error.cause).toBe(databaseError);
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('补偿失败'), fileError);
      expect(await PacsWorkflowModel.findWorklist(uid)).not.toBeNull();
    } finally {
      errorLog.mockRestore();
    }
  });
});

describe('HL7 ORM/ORU、ACK 与幂等', () => {
  it('ORM 提取 PID/PV1/OBR 并创建再更新工作单', async () => {
    const service = makeService();
    const controlId = `${prefix}ORM1`;
    controlIds.push(controlId);
    const hl7 = new Hl7Service(PacsWorkflowModel, service);
    const raw = orm(controlId);
    const fields = extractOrm(parseHl7(raw).message);
    expect(fields).toMatchObject({
      accessionNumber: accession, patientId: `${prefix}P1`, patientName: 'Test^Workflow',
      patientBirthDate: '19900101', modality: 'CT', scheduledStationAet: 'HS_MPPS',
      scheduledDatetime: '20261124120000',
    });
    const first = await hl7.process(raw);
    expect(first.record.status).toBe('processed');
    expect(first.ack.toString()).toContain('MSA|AA|');
    const row = await service.listWorklist({ accessionNumber: accession });
    expect(row).toHaveLength(1);
    worklistUids.push(row[0].worklistUid);
    studyUids.push(fields.studyInstanceUid);
    expect(await readdir(directory)).toContain(`MWL_${row[0].worklistUid}.wl`);

    const updateControl = `${prefix}ORM2`;
    controlIds.push(updateControl);
    await hl7.process(orm(updateControl, { modality: 'MR', procedure: `${prefix}PROC2` }));
    const updated = await service.listWorklist({ accessionNumber: accession });
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({ modality: 'MR', requestedProcedureId: `${prefix}PROC2` });
  });

  it('同 control_id 同 payload 幂等，不同 payload 返回 AE', async () => {
    const service = makeService();
    const controlId = `${prefix}IDEMP`;
    controlIds.push(controlId);
    const raw = orm(controlId, { accession: `${prefix}IDEMP`, worklistUid: `${prefix}_IDEMP` });
    const hl7 = new Hl7Service(PacsWorkflowModel, service);
    const first = await hl7.process(raw);
    worklistUids.push(first.result.worklistUid);
    const second = await hl7.process(raw);
    expect(second.duplicate).toBe(true);
    expect(second.conflict).toBe(false);
    expect(second.ack.toString()).toContain('MSA|AA|');
    const conflict = await hl7.process(orm(controlId, { accession: `${prefix}IDEMP`, modality: 'MR', worklistUid: `${prefix}_IDEMP` }));
    expect(conflict.conflict).toBe(true);
    expect(conflict.ack.toString()).toContain('MSA|AE|');
    expect(await service.listWorklist({ accessionNumber: `${prefix}IDEMP` })).toHaveLength(1);
    expect(first.record.payloadHash).toBe(createHash('sha256').update(raw).digest('hex'));
  });

  it('ORU 按 accession 关联 study 并调用 createFromHl7，重复不重复创建', async () => {
    const service = makeService();
    const studyUid = `1.2.826.0.1.3680043.10.999.${prefix}ORU`;
    const oruAccession = `${prefix}ORU`;
    studyUids.push(studyUid);
    await getConnectionWithCharset((connection) => connection.query(
      `INSERT INTO pacs_studies (study_instance_uid, patient_name, patient_id, patient_sex, accession_number)
       VALUES (?, 'Test^Workflow', ?, 'O', ?)`, [studyUid, `${prefix}P1`, oruAccession]
    ));
    const createFromHl7 = mockCreateFromHl7;
    createFromHl7.mockClear();
    const { Hl7Service } = await import('#services/Hl7Service');
    const hl7 = new Hl7Service(PacsWorkflowModel, service, {
      findStudy: async (uid) => uid === studyUid ? { studyInstanceUid: uid, accessionNumber: oruAccession } : null,
      findStudies: async () => [{ studyInstanceUid: studyUid, accessionNumber: oruAccession }],
    });
    const controlId = `${prefix}ORU1`;
    controlIds.push(controlId);
    const raw = oru(controlId, { accession: oruAccession, studyUid: '' });
    const result = await hl7.process(raw);
    expect(result.ack.toString()).toContain('MSA|AA|');
    expect(createFromHl7).toHaveBeenCalledTimes(1);
    expect(createFromHl7.mock.calls[0][0]).toMatchObject({
      studyUid, userId: 1, text: 'No acute finding',
    });
    expect(createFromHl7.mock.calls[0][0].templateId).toBeUndefined();
    const duplicate = await hl7.process(raw);
    expect(duplicate.duplicate).toBe(true);
    expect(createFromHl7).toHaveBeenCalledTimes(1);
  });

  it('不支持的消息返回 AE 并记录 payload_hash', async () => {
    const controlId = `${prefix}ADT`;
    controlIds.push(controlId);
    const raw = `MSH|^~\\&|RIS|HOSPITAL|HS_PACS|HS_PACS|20261124100000||ADT^A01|${controlId}|P|2.5\rPID|||P1`;
    const result = await new Hl7Service().process(raw);
    expect(result.ack.toString()).toContain('MSA|AE|');
    expect(result.record).toMatchObject({ status: 'error', ackCode: 'AE' });
  });
});

describe('MLLP loopback 多消息分帧', () => {
  it('一连接多消息、拆包/合包、FS+CR、AA/AE 与空闲超时', async () => {
    const service = makeService();
    const ids = [`${prefix}MLLP1`, `${prefix}MLLP2`];
    controlIds.push(...ids);
    const messages = ids.map((id, index) => orm(id, { accession: `${prefix}MLLP${index}`, worklistUid: `${prefix}_MLLP${index}` }));
    const server = new MllpServer({ host: '127.0.0.1', port: 0, timeoutMs: 150, service: new Hl7Service(PacsWorkflowModel, service) });
    await server.start();
    try {
      const socket = await connect(server.port);
      const ackPromise = readAcks(socket, 2);
      const joined = Buffer.concat([frame(messages[0]), frame(messages[1])]);
      socket.write(joined.subarray(0, 7));
      await new Promise((resolve) => setTimeout(resolve, 15));
      socket.write(joined.subarray(7));
      const acks = await ackPromise;
      expect(acks.every((ack) => ack.includes('MSA|AA|'))).toBe(true);
      const rows = await service.listWorklist({ patientId: `${prefix}P1` });
      worklistUids.push(...rows.map((row) => row.worklistUid));

      const invalid = `MSH|^~\\&|RIS|HOSPITAL|HS_PACS|HS_PACS|20261124100000||ADT^A01|${prefix}BAD|P|2.5\r`;
      const invalidAck = readAcks(socket, 1);
      socket.write(frame(invalid));
      expect((await invalidAck)[0]).toContain('MSA|AE|');

      const closed = new Promise((resolve) => socket.once('close', resolve));
      await waitFor(() => socket.destroyed);
      await closed;
    } finally {
      await server.close();
    }
  });

  it('按帧实际字节暂停/恢复，处理期间禁用空闲超时', async () => {
    const messages = [80, 160, 40].map((size, index) => `${index}:${'x'.repeat(size)}`);
    const frames = messages.map(frame);
    const maxBufferedBytes = frames[0].length + frames[1].length;
    const releases = [];
    const process = jest.fn(() => new Promise((resolve) => releases.push(resolve)));
    const server = new MllpServer({ maxBufferedBytes, timeoutMs: 150, service: { process } });
    const socket = new EventEmitter();
    socket.destroyed = false;
    socket.setNoDelay = jest.fn();
    socket.setTimeout = jest.fn();
    socket.pause = jest.fn();
    socket.resume = jest.fn();
    socket.write = jest.fn();
    socket.destroy = jest.fn(() => { socket.destroyed = true; socket.emit('close'); });
    server.handleConnection(socket);

    socket.emit('data', Buffer.concat(frames));
    await waitFor(() => process.mock.calls.length === 1);
    expect(socket.pause).toHaveBeenCalledTimes(1);
    expect(socket.resume).not.toHaveBeenCalled();
    expect(socket.setTimeout).toHaveBeenLastCalledWith(0);

    releases[0]({ ack: Buffer.from('ACK1') });
    await waitFor(() => process.mock.calls.length === 2);
    expect(socket.resume).toHaveBeenCalledTimes(1);
    expect(socket.setTimeout).toHaveBeenLastCalledWith(0);
    releases[1]({ ack: Buffer.from('ACK2') });
    await waitFor(() => process.mock.calls.length === 3);
    releases[2]({ ack: Buffer.from('ACK3') });
    await waitFor(() => socket.write.mock.calls.length === 3);
    expect(socket.setTimeout).toHaveBeenLastCalledWith(150);
  });

  it('队列超过字节上限才暂停，关闭后不再处理剩余帧', async () => {
    const frames = [0, 1, 2, 3].map((index) => frame(`${index}:${'x'.repeat(100)}`));
    const maxBufferedBytes = frames[0].length + frames[1].length;
    let release;
    const process = jest.fn(() => new Promise((resolve) => { release = resolve; }));
    const server = new MllpServer({ maxBufferedBytes, timeoutMs: 150, service: { process } });
    const socket = new EventEmitter();
    socket.destroyed = false;
    socket.setNoDelay = jest.fn();
    socket.setTimeout = jest.fn();
    socket.pause = jest.fn();
    socket.resume = jest.fn();
    socket.write = jest.fn();
    socket.destroy = jest.fn(() => { socket.destroyed = true; socket.emit('close'); });
    server.handleConnection(socket);

    socket.emit('data', Buffer.concat(frames.slice(0, 2)));
    await waitFor(() => process.mock.calls.length === 1);
    expect(socket.pause).not.toHaveBeenCalled();
    socket.emit('data', frames[2]);
    expect(socket.pause).not.toHaveBeenCalled();
    socket.emit('data', frames[3]);
    expect(socket.pause).toHaveBeenCalledTimes(1);

    socket.destroy();
    release({ ack: Buffer.from('ACK') });
    await new Promise((resolve) => setImmediate(resolve));
    expect(process).toHaveBeenCalledTimes(1);
    expect(socket.write).not.toHaveBeenCalled();
    expect(server.sockets.size).toBe(0);
  });
});
