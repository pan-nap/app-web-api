import Koa from 'koa';
import { jest } from '@jest/globals';
import fs from 'node:fs/promises';
import request from 'supertest';
import { bodyParser } from '@koa/bodyparser';
import dicomParser from 'dicom-parser';
import pacsRouter from '../src/routes/pacs.js';
import { buildDicomFile } from './fixtures/dicom.js';
import { ensurePacsTables, cleanupPacsTestData, closePacsPool } from './helpers/pacsDb.js';
import EmployeeModel from '#models/EmployeeModel';
import { hashPassword } from '#utils/bcrypt';
import { generateToken } from '#utils/jwt';
import PacsService from '#services/PacsService';
import { pool } from '#config/database';
import { instanceRelPath, writeInstance, readInstance } from '#utils/pacsStorage';

const app = new Koa();
app.use(bodyParser());
app.use(pacsRouter.routes()).use(pacsRouter.allowedMethods());
const client = request(app.callback());

const runId = `${Date.now()}.${process.pid}`;
const uidRoot = `1.2.826.0.1.3680043.10.543.${runId}`;
const patientPrefix = `PACS-TEST-${runId}`;
const username = `__pacs_flow_${runId.replaceAll('.', '_')}`;
let uidCounter = 0;
let testUserId = null;
let token = null;
const studyUids = new Set();
const annotationUids = new Set();

const nextUid = () => `${uidRoot}.${++uidCounter}`;
const authorized = (req) => req.set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  await ensurePacsTables();
  testUserId = await EmployeeModel.create({
    username,
    name: 'PACS 流程测试账号',
    password: await hashPassword('123456'),
    role: 'admin',
    status: 1,
  });
  token = generateToken({ id: testUserId, username });
});

beforeEach(() => {
  studyUids.clear();
  annotationUids.clear();
});

afterEach(async () => {
  await cleanupPacsTestData({ studyUids: [...studyUids], annotationUids: [...annotationUids], userId: testUserId });
});

afterAll(async () => {
  await cleanupPacsTestData({ studyUids: [...studyUids], annotationUids: [...annotationUids], userId: testUserId });
  if (testUserId) await EmployeeModel.delete(testUserId);
  await closePacsPool();
});

// 让 supertest 以 Buffer 接收 application/dicom 二进制响应
const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(Buffer.from(c)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const makeFile = (overrides = {}) => {
  const file = buildDicomFile({ patientId: patientPrefix, ...overrides });
  studyUids.add(file.studyInstanceUid);
  return file;
};

const upload = (file) =>
  authorized(client.post('/pacs/studies').set('Content-Type', 'application/dicom')).send(file.buffer);

const listStudies = (query = {}) =>
  authorized(client.get('/pacs/studies').query({ patientId: patientPrefix, ...query }));

describe('Mini-PACS DICOMweb 工作流', () => {
  it('GET /pacs/echo - C-ECHO 连通性验证', async () => {
    const res = await authorized(client.get('/pacs/echo'));
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(1);
    expect(res.body.data.aeTitle).toBe('HS_PACS_DEMO');
    expect(res.body.data.studies).toBeGreaterThanOrEqual(0);
    expect(res.body.data.series).toBeGreaterThanOrEqual(0);
    expect(res.body.data.instances).toBeGreaterThanOrEqual(0);
  });

  it('POST /pacs/studies - STOW-RS 接收并解析影像', async () => {
    const file = makeFile({ patientName: 'Zhang^San', modality: 'CT' });
    const res = await upload(file);
    expect(res.status).toBe(200);
    expect(res.body.code).toBe(1);
    expect(res.body.data).toMatchObject({
      patientName: 'Zhang^San',
      patientId: patientPrefix,
      modality: 'CT',
      studyInstanceUid: file.studyInstanceUid,
      seriesInstanceUid: file.seriesInstanceUid,
      sopInstanceUid: file.sopInstanceUid,
      rows: 4,
      cols: 4,
      hasPixelData: true,
      pixelDataLength: 16,
    });
    expect(res.body.data.stats.instances).toBeGreaterThanOrEqual(1);
  });

  it('GET /pacs/studies - QIDO-RS 查询检查列表', async () => {
    const file = makeFile({ modality: 'MR' });
    await upload(file);
    const res = await listStudies();
    expect(res.body.code).toBe(1);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      patientId: patientPrefix,
      modalities: ['MR'],
      numberOfSeries: 1,
      numberOfInstances: 1,
    });
  });

  it('GET /pacs/studies - 按 patientId/modality 过滤', async () => {
    const patientA = `${patientPrefix}-A`;
    const patientB = `${patientPrefix}-B`;
    await upload(makeFile({ patientId: patientA, modality: 'CT' }));
    await upload(makeFile({ patientId: patientB, modality: 'MR' }));

    const byPatient = await listStudies({ patientId: patientA });
    expect(byPatient.body.data).toHaveLength(1);
    expect(byPatient.body.data[0].patientId).toBe(patientA);

    const byModality = await listStudies({ patientId: patientB, modality: 'MR' });
    expect(byModality.body.data).toHaveLength(1);
    expect(byModality.body.data[0].modalities).toEqual(['MR']);

    const none = await listStudies({ patientId: `${patientPrefix}-NONE` });
    expect(none.body.data).toHaveLength(0);
  });

  it('同一 Study/Series 下多实例自动聚合', async () => {
    const studyUid = nextUid();
    const seriesUid = nextUid();
    await upload(makeFile({ studyInstanceUid: studyUid, seriesInstanceUid: seriesUid, instanceNumber: '1' }));
    await upload(makeFile({ studyInstanceUid: studyUid, seriesInstanceUid: seriesUid, instanceNumber: '2' }));

    const res = await listStudies();
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ numberOfSeries: 1, numberOfInstances: 2 });
  });

  it('GET /pacs/studies/:uid - 检查详情含序列与实例', async () => {
    const file = makeFile();
    await upload(file);
    const res = await authorized(client.get(`/pacs/studies/${file.studyInstanceUid}`));
    expect(res.body.code).toBe(1);
    expect(res.body.data.studyInstanceUid).toBe(file.studyInstanceUid);
    expect(res.body.data.series).toHaveLength(1);
    expect(res.body.data.series[0].instances).toHaveLength(1);
    expect(res.body.data.series[0].instances[0].sopInstanceUid).toBe(file.sopInstanceUid);
  });

  it('GET .../instances/:sopUid - WADO-RS 调阅原始字节并可回环解析', async () => {
    const file = makeFile({ patientName: 'Li^Si' });
    await upload(file);

    const res = await authorized(
      client
        .get(`/pacs/studies/${file.studyInstanceUid}/instances/${file.sopInstanceUid}`)
        .buffer(true)
        .parse(binaryParser)
    );

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/dicom');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(Buffer.compare(res.body, file.buffer)).toBe(0);
    const ds = dicomParser.parseDicom(new Uint8Array(res.body));
    expect(ds.string('x00100010')).toBe('Li^Si');
    expect(ds.string('x00100020')).toBe(patientPrefix);
  });

  it('GET .../preview - 生成带认证的 PNG 影像预览', async () => {
    const file = makeFile();
    await upload(file);
    const path = `/pacs/studies/${file.studyInstanceUid}/instances/${file.sopInstanceUid}/preview`;
    const res = await authorized(client.get(path).buffer(true).parse(binaryParser));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.body.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(res.body.readUInt32BE(16)).toBe(4);
    expect(res.body.readUInt32BE(20)).toBe(4);

    const denied = await client.get(path);
    expect(denied.body.code).toBe(0);
  });

  it('WADO-RS 调阅不存在的实例返回 404', async () => {
    const res = await authorized(client.get('/pacs/studies/no-such-study/instances/no-such-sop'));
    expect(res.status).toBe(404);
    expect(res.body.code).toBe(0);
  });

  it('POST /pacs/studies - 非法 DICOM 被拒绝', async () => {
    const res = await authorized(
      client.post('/pacs/studies').set('Content-Type', 'application/dicom').send(Buffer.from('this is not a dicom file'))
    );
    expect(res.body.code).toBe(0);
    expect(res.body.msg).toBeTruthy();
  });

  it('POST /pacs/studies - 空请求体被拒绝', async () => {
    const res = await authorized(client.post('/pacs/studies').set('Content-Type', 'application/dicom'));
    expect(res.body.code).toBe(0);
    expect(res.body.msg).toContain('为空');
  });

  it('no-overwrite 并发归档同一 SOP UID 只能成功一次', async () => {
    const sopInstanceUid = nextUid();
    const first = makeFile({
      sopInstanceUid, studyInstanceUid: nextUid(), seriesInstanceUid: nextUid(), patientName: 'First^Winner',
    });
    const second = makeFile({
      sopInstanceUid, studyInstanceUid: nextUid(), seriesInstanceUid: nextUid(), patientName: 'Second^Loser',
    });
    const results = await Promise.allSettled([
      PacsService.store(first.buffer, { overwrite: false }),
      PacsService.store(second.buffer, { overwrite: false }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason.code).toBe('DUPLICATE_DICOM_INSTANCE');
    expect(await PacsService.hasInstance(sopInstanceUid)).toBe(true);

    const winner = fulfilled[0].value.studyInstanceUid === first.studyInstanceUid ? first : second;
    const stored = await PacsService.getInstanceBuffer(winner.studyInstanceUid, sopInstanceUid);
    expect(stored.equals(winner.buffer)).toBe(true);
  });

  it('no-overwrite 写入失败后即使回滚失败也清理本次文件并保留原始错误', async () => {
    const file = makeFile();
    const relPath = instanceRelPath(file.studyInstanceUid, file.seriesInstanceUid, file.sopInstanceUid);
    const writeError = new Error('注入文件写入失败');
    const rollbackError = new Error('注入回滚失败');
    const realOpen = fs.open.bind(fs);
    const realGetConnection = pool.getConnection.bind(pool);
    const openSpy = jest.spyOn(fs, 'open').mockImplementationOnce(async (...args) => {
      const handle = await realOpen(...args);
      const realWriteFile = handle.writeFile.bind(handle);
      jest.spyOn(handle, 'writeFile').mockImplementationOnce(async (buffer) => {
        await realWriteFile(buffer.subarray(0, Math.min(16, buffer.length)));
        throw writeError;
      });
      return handle;
    });
    const connectionSpy = jest.spyOn(pool, 'getConnection').mockImplementationOnce(async () => {
      const connection = await realGetConnection();
      const realRollback = connection.rollback.bind(connection);
      jest.spyOn(connection, 'rollback').mockImplementationOnce(async () => {
        await realRollback();
        throw rollbackError;
      });
      return connection;
    });

    try {
      await expect(PacsService.store(file.buffer, { overwrite: false })).rejects.toBe(writeError);
    } finally {
      openSpy.mockRestore();
      connectionSpy.mockRestore();
    }

    expect(await readInstance(relPath)).toBeNull();
    expect(await PacsService.hasInstance(file.sopInstanceUid)).toBe(false);
  });

  it('no-overwrite 关闭失败时清理本次文件并保留原始错误', async () => {
    const file = makeFile();
    const relPath = instanceRelPath(file.studyInstanceUid, file.seriesInstanceUid, file.sopInstanceUid);
    const closeError = new Error('注入文件关闭失败');
    const realOpen = fs.open.bind(fs);
    const openSpy = jest.spyOn(fs, 'open').mockImplementationOnce(async (...args) => {
      const handle = await realOpen(...args);
      const realClose = handle.close.bind(handle);
      jest.spyOn(handle, 'close').mockImplementationOnce(async () => {
        await realClose();
        throw closeError;
      });
      return handle;
    });

    try {
      await expect(PacsService.store(file.buffer, { overwrite: false })).rejects.toBe(closeError);
    } finally {
      openSpy.mockRestore();
    }

    expect(await readInstance(relPath)).toBeNull();
    expect(await PacsService.hasInstance(file.sopInstanceUid)).toBe(false);
  });

  it('no-overwrite commit 失败时清理本次文件并保留原始错误', async () => {
    const file = makeFile();
    const relPath = instanceRelPath(file.studyInstanceUid, file.seriesInstanceUid, file.sopInstanceUid);
    const commitError = new Error('注入事务提交失败');
    const realGetConnection = pool.getConnection.bind(pool);
    const connectionSpy = jest.spyOn(pool, 'getConnection').mockImplementationOnce(async () => {
      const connection = await realGetConnection();
      jest.spyOn(connection, 'commit').mockRejectedValueOnce(commitError);
      return connection;
    });

    try {
      await expect(PacsService.store(file.buffer, { overwrite: false })).rejects.toBe(commitError);
    } finally {
      connectionSpy.mockRestore();
    }

    expect(await readInstance(relPath)).toBeNull();
    expect(await PacsService.hasInstance(file.sopInstanceUid)).toBe(false);
  });

  it('no-overwrite 遇到已有同名文件时拒绝覆盖且不删除该文件', async () => {
    const file = makeFile();
    const relPath = instanceRelPath(file.studyInstanceUid, file.seriesInstanceUid, file.sopInstanceUid);
    const existing = Buffer.from('已有的重复实例');
    await writeInstance(relPath, existing);

    await expect(PacsService.store(file.buffer, { overwrite: false })).rejects.toMatchObject({
      code: 'DUPLICATE_DICOM_INSTANCE',
      status: 409,
    });
    expect((await readInstance(relPath)).equals(existing)).toBe(true);
    expect(await PacsService.hasInstance(file.sopInstanceUid)).toBe(false);
  });
});

describe('演示检查 seed', () => {
  it('POST /pacs/demo/seed - 生成含 3 切片的可解析检查', async () => {
    const res = await authorized(client.post('/pacs/demo/seed'));
    expect(res.body.code).toBe(1);
    expect(res.body.data.instances).toHaveLength(3);
    const { studyInstanceUid, instances } = res.body.data;
    studyUids.add(studyInstanceUid);

    const detail = await authorized(client.get(`/pacs/studies/${studyInstanceUid}`));
    expect(detail.body.data.series[0].instances).toHaveLength(3);

    const wado = await authorized(
      client
        .get(`/pacs/studies/${studyInstanceUid}/instances/${instances[0].sopInstanceUid}`)
        .buffer(true)
        .parse(binaryParser)
    );
    const ds = dicomParser.parseDicom(new Uint8Array(wado.body));
    expect(ds.uint16('x00280010')).toBe(256);
    expect(ds.uint16('x00280011')).toBe(256);
    expect(ds.elements.x7fe00010.length).toBe(256 * 256);
  });
});

describe('批注 JSON 持久化', () => {
  const sample = () => {
    const annotation = {
      annotationUID: nextUid(),
      studyUid: nextUid(),
      sopUid: nextUid(),
      toolName: 'Length',
      payload: { handles: { points: [[1, 2, 3], [4, 5, 6]] }, cachedStats: { length: 12.5 } },
    };
    annotationUids.add(annotation.annotationUID);
    return annotation;
  };

  it('POST /pacs/annotations - 保存单个批注', async () => {
    const annotation = sample();
    const res = await authorized(client.post('/pacs/annotations').send(annotation));
    expect(res.body.code).toBe(1);
    expect(res.body.data.annotationUID).toBe(annotation.annotationUID);
  });

  it('GET /pacs/annotations - 按 studyUid/sopUid 过滤', async () => {
    const first = sample();
    const second = { ...sample(), studyUid: first.studyUid };
    const third = sample();
    await authorized(client.post('/pacs/annotations').send(first));
    await authorized(client.post('/pacs/annotations').send(second));
    await authorized(client.post('/pacs/annotations').send(third));

    const byStudy = await authorized(client.get('/pacs/annotations').query({ studyUid: first.studyUid }));
    expect(byStudy.body.data).toHaveLength(2);

    const bySop = await authorized(
      client.get('/pacs/annotations').query({ studyUid: first.studyUid, sopUid: first.sopUid })
    );
    expect(bySop.body.data).toHaveLength(1);
    expect(bySop.body.data[0].payload.cachedStats.length).toBe(12.5);
  });

  it('POST /pacs/annotations - 批量保存', async () => {
    const first = sample();
    const second = { ...sample(), studyUid: first.studyUid };
    const res = await authorized(client.post('/pacs/annotations').send({ annotations: [first, second] }));
    expect(res.body.code).toBe(1);
    expect(res.body.data).toHaveLength(2);
  });

  it('POST /pacs/annotations - 缺少 annotationUID 被拒绝', async () => {
    const res = await authorized(client.post('/pacs/annotations').send({ studyUid: nextUid() }));
    expect(res.body.code).toBe(0);
  });

  it('DELETE /pacs/annotations/:uid - 删除批注', async () => {
    const annotation = sample();
    await authorized(client.post('/pacs/annotations').send(annotation));
    const del = await authorized(client.delete(`/pacs/annotations/${annotation.annotationUID}`));
    expect(del.body.code).toBe(1);
    const list = await authorized(client.get('/pacs/annotations').query({ studyUid: annotation.studyUid }));
    expect(list.body.data).toHaveLength(0);
  });

  it('DELETE /pacs/annotations?studyUid - 清空检查批注', async () => {
    const first = sample();
    const second = { ...sample(), studyUid: first.studyUid };
    await authorized(client.post('/pacs/annotations').send(first));
    await authorized(client.post('/pacs/annotations').send(second));
    const clear = await authorized(client.delete('/pacs/annotations').query({ studyUid: first.studyUid }));
    expect(clear.body.data.count).toBe(2);
  });
});