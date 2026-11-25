import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import DIMSE from 'dcmjs-dimse';
import { getConnectionWithCharset, pool } from '#config/database';
import { ensurePacsTables } from './helpers/pacsDb.js';
import PacsWorkflowModel from '#models/PacsWorkflowModel';
import { PacsWorkflowService } from '#services/PacsWorkflowService';
import MppsServer, { extractMppsDataset } from '#services/MppsServer';

const prefix = `MP${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
const numericPrefix = `${Date.now()}${process.pid}`;
const worklistUid = `${prefix}_WL`;
const studyUid = `1.2.826.0.1.3680043.10.999.${numericPrefix}`;
const sopUid = `1.2.826.0.1.3680043.10.999.${numericPrefix}.1`;
const seriesUid = `1.2.826.0.1.3680043.10.999.${numericPrefix}.2`;
const instanceUid = `1.2.826.0.1.3680043.10.999.${numericPrefix}.3`;
const terminalCases = ['COMPLETED', 'DISCONTINUED'].map((status, index) => ({ status, suffix: `.${index + 10}` }));
const { Client, Dataset, requests, constants } = DIMSE;
const MPPS = constants.SopClass.ModalityPerformedProcedureStep;
let server;
let port;

const dataset = (status = 'IN PROGRESS', overrides = {}) => new Dataset({
  SOPClassUID: MPPS,
  SOPInstanceUID: sopUid,
  StudyInstanceUID: studyUid,
  AccessionNumber: `${prefix}ACC`,
  PerformedProcedureStepStatus: status,
  PerformedProcedureStepStartDateTime: '20261124120000',
  PerformedProcedureStepEndDateTime: '20261124121000',
  PerformedSeriesSequence: [{
    SeriesInstanceUID: seriesUid,
    PerformingPhysicianName: 'Doctor^MPPS',
    ReferencedImageSequence: [{
      ReferencedSOPClassUID: constants.StorageClass.CtImageStorage,
      ReferencedSOPInstanceUID: instanceUid,
      InstanceNumber: 1,
    }],
  }],
  ...overrides,
});

const send = (request) => new Promise((resolve, reject) => {
  const client = new Client();
  const timeout = setTimeout(() => reject(new Error('DIMSE 请求超时')), 5000);
  request.on('response', (response) => {
    clearTimeout(timeout);
    client.abort();
    resolve(response);
  });
  client.on('networkError', (error) => { clearTimeout(timeout); reject(error); });
  client.addRequest(request);
  client.send('127.0.0.1', port, 'JEST_SCU', 'HS_MPPS', {
    connectTimeout: 2000,
    associationTimeout: 2000,
    pduTimeout: 3000,
    associationLingerTimeout: 50,
  });
});

beforeAll(async () => {
  await ensurePacsTables();
  await getConnectionWithCharset((connection) => connection.query(
    `INSERT INTO pacs_worklist
      (worklist_uid, accession_number, study_instance_uid, patient_id, patient_name, modality, status)
     VALUES (?, ?, ?, ?, 'Test^MPPS', 'CT', 'SCHEDULED')`,
    [worklistUid, `${prefix}ACC`, studyUid, `${prefix}PID`]
  ));
  server = new MppsServer({
    host: '127.0.0.1', port: 0, aeTitle: 'HS_MPPS', pduTimeoutMs: 3000,
    workflow: new PacsWorkflowService(PacsWorkflowModel, { write: async () => {}, remove: async () => {} }),
  });
  await server.start();
  port = server.port;
  expect(port).toBeGreaterThan(0);
});

afterAll(async () => {
  if (server) await server.close();
  await getConnectionWithCharset((connection) => connection.query('DELETE FROM pacs_mpps WHERE sop_instance_uid = ?', [sopUid]));
  await getConnectionWithCharset((connection) => connection.query('DELETE FROM pacs_worklist WHERE worklist_uid = ?', [worklistUid]));
  await getConnectionWithCharset((connection) => connection.query('DELETE FROM pacs_studies WHERE study_instance_uid = ?', [studyUid]));
  for (const { suffix } of terminalCases) {
    await getConnectionWithCharset((connection) => connection.query('DELETE FROM pacs_mpps WHERE sop_instance_uid = ?', [`${sopUid}${suffix}`]));
    await getConnectionWithCharset((connection) => connection.query('DELETE FROM pacs_worklist WHERE worklist_uid = ?', [`${worklistUid}${suffix}`]));
    await getConnectionWithCharset((connection) => connection.query('DELETE FROM pacs_studies WHERE study_instance_uid = ?', [`${studyUid}${suffix}`]));
  }
  await pool.end();
});

describe('MPPS DIMSE SCP', () => {
  it('Dataset 提取 PerformedSeries/Instances，N-CREATE 按 accession 关联工作单', () => {
    const request = new requests.NCreateRequest(MPPS, sopUid);
    request.setDataset(dataset());
    const extracted = extractMppsDataset(request);
    expect(extracted).toMatchObject({
      sopInstanceUid: sopUid, accessionNumber: `${prefix}ACC`, status: 'IN PROGRESS', studyInstanceUid: studyUid,
      performedSeries: [{ seriesInstanceUid: seriesUid }],
    });
    expect(extracted.performedInstances[0]).toMatchObject({ sopInstanceUid: instanceUid, instanceNumber: 1 });
  });

  it('N-CREATE/N-SET 成功更新 pacs_mpps 与工作单 mpps_status', async () => {
    const create = new requests.NCreateRequest(MPPS, sopUid);
    create.setDataset(dataset());
    const createResponse = await send(create);
    if (createResponse.getStatus() !== constants.Status.Success) console.error('MPPS create error:', createResponse.getErrorComment());
    expect(createResponse.getStatus()).toBe(constants.Status.Success);
    let row = await PacsWorkflowModel.findMpps(sopUid);
    expect(row).toMatchObject({ status: 'IN PROGRESS', worklistId: expect.any(Number), studyInstanceUid: studyUid });
    expect(row.performedInstances[0].sopInstanceUid).toBe(instanceUid);

    const retry = new requests.NSetRequest(MPPS, sopUid);
    retry.setDataset(dataset('IN PROGRESS'));
    expect((await send(retry)).getStatus()).toBe(constants.Status.Success);
    expect((await PacsWorkflowModel.findMpps(sopUid)).status).toBe('IN PROGRESS');

    const update = new requests.NSetRequest(MPPS, sopUid);
    update.setDataset(dataset('COMPLETED', { SOPInstanceUID: undefined }));
    const setResponse = await send(update);
    expect(setResponse.getStatus()).toBe(constants.Status.Success);
    row = await PacsWorkflowModel.findMpps(sopUid);
    expect(row.status).toBe('COMPLETED');
    expect((await PacsWorkflowModel.findWorklist(worklistUid)).mppsStatus).toBe('COMPLETED');
  });

  it.each(terminalCases)('同状态 $status N-SET 幂等且保留终态业务字段', async ({ status, suffix }) => {
    const caseSopUid = `${sopUid}${suffix}`;
    const caseWorklistUid = `${worklistUid}${suffix}`;
    const caseStudyUid = `${studyUid}${suffix}`;
    const caseSeriesUid = `${seriesUid}${suffix}`;
    const caseInstanceUid = `${instanceUid}${suffix}`;
    const accessionNumber = `${prefix}${suffix}ACC`;
    const originalSeries = [{
      SeriesInstanceUID: caseSeriesUid,
      PerformingPhysicianName: 'Doctor^Original',
      SeriesDescription: 'Original series',
      ReferencedImageSequence: [{
        ReferencedSOPClassUID: constants.StorageClass.CtImageStorage,
        ReferencedSOPInstanceUID: caseInstanceUid,
        InstanceNumber: 1,
      }],
    }];
    const originalFields = {
      StudyInstanceUID: caseStudyUid,
      AccessionNumber: accessionNumber,
      PerformedSeriesSequence: originalSeries,
    };

    await getConnectionWithCharset((connection) => connection.query(
      `INSERT INTO pacs_worklist
        (worklist_uid, accession_number, study_instance_uid, patient_id, patient_name, modality, status)
       VALUES (?, ?, ?, ?, 'Test^MPPS', 'CT', 'SCHEDULED')`,
      [caseWorklistUid, accessionNumber, caseStudyUid, `${prefix}${suffix}PID`]
    ));
    const create = new requests.NCreateRequest(MPPS, caseSopUid);
    create.setDataset(dataset('IN PROGRESS', { ...originalFields, SOPInstanceUID: caseSopUid }));
    expect((await send(create)).getStatus()).toBe(constants.Status.Success);

    const finish = new requests.NSetRequest(MPPS, caseSopUid);
    finish.setDataset(dataset(status, { ...originalFields, SOPInstanceUID: undefined }));
    expect((await send(finish)).getStatus()).toBe(constants.Status.Success);

    const findMppsRow = () => getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query('SELECT * FROM pacs_mpps WHERE sop_instance_uid = ?', [caseSopUid]);
      return rows[0];
    });
    const findWorklistRow = () => getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query('SELECT * FROM pacs_worklist WHERE worklist_uid = ?', [caseWorklistUid]);
      return rows[0];
    });
    await getConnectionWithCharset(async (connection) => {
      await connection.query("UPDATE pacs_mpps SET updated_at = '2020-01-01 00:00:00' WHERE sop_instance_uid = ?", [caseSopUid]);
      await connection.query("UPDATE pacs_worklist SET updated_at = '2020-01-01 00:00:00' WHERE worklist_uid = ?", [caseWorklistUid]);
    });
    const before = await findMppsRow();
    const worklistBefore = await findWorklistRow();
    const originalInstances = [{
      sopClassUid: constants.StorageClass.CtImageStorage,
      sopInstanceUid: caseInstanceUid,
      instanceNumber: 1,
    }];
    expect(before).toMatchObject({
      status,
      study_instance_uid: caseStudyUid,
      accession_number: accessionNumber,
      started_at: expect.any(Date),
      ended_at: expect.any(Date),
    });
    expect(before.performed_series).toMatchObject([{
      seriesInstanceUid: caseSeriesUid,
      seriesDescription: 'Original series',
      performedInstances: originalInstances,
    }]);
    expect(before.performed_instances).toEqual(originalInstances);
    expect(worklistBefore.mpps_status).toBe(status);

    const retry = new requests.NSetRequest(MPPS, caseSopUid);
    retry.setDataset(dataset(status, {
      SOPInstanceUID: undefined,
      StudyInstanceUID: `${caseStudyUid}.99`,
      AccessionNumber: `${prefix}TAMPERED`,
      PerformedProcedureStepStartDateTime: '20250101000000',
      PerformedProcedureStepEndDateTime: '20250101010000',
      PerformedSeriesSequence: [{
        SeriesInstanceUID: `${caseSeriesUid}.99`,
        PerformingPhysicianName: 'Doctor^Tampered',
        SeriesDescription: 'Tampered series',
        ReferencedImageSequence: [{
          ReferencedSOPClassUID: constants.StorageClass.CtImageStorage,
          ReferencedSOPInstanceUID: `${caseInstanceUid}.99`,
          InstanceNumber: 99,
        }],
      }],
    }));
    expect((await send(retry)).getStatus()).toBe(constants.Status.Success);
    expect(await findMppsRow()).toEqual(before);
    expect(await findWorklistRow()).toEqual(worklistBefore);
  });

  it('拒绝重复 N-CREATE、非法状态和终态回退', async () => {
    const duplicate = new requests.NCreateRequest(MPPS, sopUid);
    duplicate.setDataset(dataset());
    expect((await send(duplicate)).getStatus()).toBe(constants.Status.DuplicateSOPInstance);

    const otherUid = `${sopUid}.9`;
    const invalid = new requests.NCreateRequest(MPPS, otherUid);
    invalid.setDataset(dataset('COMPLETED', { SOPInstanceUID: otherUid }));
    expect((await send(invalid)).getStatus()).toBe(constants.Status.InvalidAttributeValue);

    const regress = new requests.NSetRequest(MPPS, sopUid);
    regress.setDataset(dataset('IN PROGRESS'));
    expect((await send(regress)).getStatus()).toBe(constants.Status.InvalidObjectInstance);
    expect((await PacsWorkflowModel.findMpps(sopUid)).status).toBe('COMPLETED');

    const unknown = new requests.NSetRequest(MPPS, `${sopUid}.404`);
    unknown.setDataset(dataset('DISCONTINUED', { SOPInstanceUID: `${sopUid}.404` }));
    expect((await send(unknown)).getStatus()).toBe(constants.Status.NoSuchObjectInstance);
  });
});
