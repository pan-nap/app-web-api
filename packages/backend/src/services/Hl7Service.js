import HL7 from 'simple-hl7';
import PacsService from '#services/PacsService';
import PacsWorkflowModel, { payloadHash } from '#models/PacsWorkflowModel';
import { PacsWorkflowService, validateWorklist } from '#services/PacsWorkflowService';
import { workflowConfig } from '#config/workflow';
import PacsReportService from '#services/PacsReportService';

const parser = new HL7.Parser();
const DICOM_DATE = /^\d{8}$/;
const DICOM_TIME = /^\d{2}(?:\d{2})?(?:\d{2})?(?:\.\d{1,6})?$/;
const DICOM_DATETIME = /^\d{14}(?:\.\d{1,6})?$/;

const unescapeHl7 = (value) => String(value ?? '').replace(/\\([FSTREX0-9A-Fa-f])\\/g, (_, code) => {
  const escapes = { F: '|', S: '^', T: '&', R: '\r', E: '\\', X0A: '\n', X0D: '\r' };
  return escapes[code.toUpperCase()] ?? `\\${code}\\`;
});

const text = (segment, field) => segment ? unescapeHl7(segment.getField(field)).trim() : '';
const component = (segment, field, index) => segment ? unescapeHl7(segment.getComponent(field, index)).trim() : '';
const timestamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

export function parseHl7(raw) {
  const payload = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  const normalized = payload.replace(/^\u000b/, '').replace(/\u001c(?:\r)?$/, '').replace(/\r?\n/g, '\r');
  const message = parser.parse(normalized);
  const msh = message.header;
  const type = `${component(msh, 7, 1)}^${component(msh, 7, 2)}`;
  const controlId = text(msh, 8);
  const encoding = text(msh, 17);
  if (!/^[A-Z0-9]{3}\^[A-Z0-9]{3}$/.test(type)) throw new Error('HL7 MSH-9 消息类型非法');
  if (!controlId) throw new Error('HL7 MSH-10 control_id 为空');
  if (controlId.length > 64) throw new Error('HL7 MSH-10 control_id 超过 64 字符');
  if (encoding && encoding !== 'UTF-8') throw new Error(`暂不支持 HL7 字符集: ${encoding}`);
  return { message, msh, type, controlId, payload, payloadHash: payloadHash(payload) };
}

export function extractOrm(message) {
  const pid = message.getSegment('PID');
  const pv1 = message.getSegment('PV1');
  const obr = message.getSegment('OBR');
  if (!pid || !obr) throw new Error('ORM^O01 需要 PID 与 OBR 段');
  const accessionNumber = text(obr, 3) || text(pv1, 19);
  const requestedProcedureId = text(obr, 4) || text(obr, 3);
  const zds = message.getSegment('ZDS');
  const sch = message.getSegment('SCH');
  const worklistUid = text(zds, 1);
  const fields = {
    accessionNumber,
    studyInstanceUid: text(obr, 50) || text(zds, 2),
    patientId: text(pid, 3),
    patientName: text(pid, 5),
    patientSex: component(pid, 8, 1),
    patientBirthDate: component(pid, 7, 1),
    modality: component(obr, 24, 1),
    requestedProcedureId,
    scheduledStationAet: text(sch, 3) || component(obr, 21, 1),
    referringPhysician: component(obr, 16, 1),
  };
  const schedule = parseDateTime(text(obr, 27) || text(sch, 8));
  if (schedule) fields.scheduledDatetime = schedule;
  for (const key of Object.keys(fields)) if (!fields[key]) delete fields[key];
  if (!accessionNumber && !worklistUid) throw new Error('ORM 需要 accession_number 或 ZDS-1 worklist_uid');
  return validateWorklist(fields, { partial: true });
}

function parseDateTime(value) {
  if (!value) return undefined;
  if (DICOM_DATETIME.test(value)) return value;
  if (DICOM_DATE.test(value)) return `${value}000000`;
  if (DICOM_TIME.test(value)) {
    const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    return `${date}${value.padEnd(6, '0').slice(0, 6)}`;
  }
  throw new Error(`HL7 日期时间格式非法: ${value}`);
}

export function extractOru(message) {
  const pid = message.getSegment('PID');
  const obr = message.getSegments('OBR')[0];
  const obx = message.getSegments('OBX');
  if (!pid || !obr || !obx.length) throw new Error('ORU^R01 需要 PID、OBR 和 OBX 段');
  const accessionNumber = text(obr, 3) || text(message.getSegment('PV1'), 19);
  if (!accessionNumber) throw new Error('ORU^R01 缺少 accession_number');
  const observations = obx.map((segment) => ({
    setId: text(segment, 1),
    valueType: component(segment, 2, 1),
    observationIdentifier: text(segment, 3),
    observationValue: text(segment, 5),
    units: component(segment, 6, 1),
    referenceRange: text(segment, 7),
    abnormalFlags: text(segment, 8),
    status: component(segment, 11, 1),
  }));
  const impression = observations.find((item) => /IMPRESSION|CONCLUSION|结论/i.test(item.observationIdentifier));
  return {
    studyInstanceUid: text(obr, 50) || text(message.getSegment('ZDS'), 2),
    accessionNumber,
    patientId: text(pid, 3),
    patientName: component(pid, 5, 1),
    patientSex: component(pid, 8, 1),
    observations,
    impression: impression?.observationValue,
    controlId: text(message.header, 8),
  };
}

export function buildAck(incoming, ackCode = 'AA', errorMessage = '') {
  const ack = new HL7.Message(
    text(incoming.msh, 5) || 'HS_PACS',
    text(incoming.msh, 6) || 'ORTHANC',
    text(incoming.msh, 3) || 'HS_PACS',
    text(incoming.msh, 4) || 'ORTHANC',
    timestamp(),
    '',
    ['ACK', 'O01'],
    `ACK${timestamp()}${incoming.controlId}`.slice(0, 64),
    'P',
    text(incoming.msh, 11) || '2.5'
  );
  ack.addSegment('MSA', ackCode, incoming.controlId);
  if (ackCode !== 'AA' && errorMessage) ack.addSegment('ERR', '', '', String(errorMessage).slice(0, 120));
  return Buffer.from(`\u000b${ack.toString()}\u001c\r`, 'utf8');
}

const invalidMessageAck = (raw, message) => {
  const payload = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  const match = /(?:^|\r|\n)MSH\|[^\r\n]*/i.exec(payload);
  const msh = match ? parser.parse(`${match[0].replace(/^.*?MSH/i, 'MSH')}\r`).header : undefined;
  const controlId = msh ? text(msh, 8) : '';
  return buildAck({ msh, controlId }, 'AE', message);
};

export class Hl7Service {
  constructor(model = PacsWorkflowModel, workflow = new PacsWorkflowService(model), studies = PacsService) {
    this.model = model;
    this.workflow = workflow;
    this.studies = studies;
  }

  async process(raw) {
    let incoming;
    try {
      incoming = parseHl7(raw);
    } catch (error) {
      return { ack: invalidMessageAck(raw, error.message), record: null };
    }

    const existing = await this.model.findMessageByControlId(incoming.controlId);
    if (existing) {
      const conflict = existing.payloadHash !== incoming.payloadHash || existing.messageType !== incoming.type;
      return {
        ack: buildAck(incoming, conflict ? 'AE' : 'AA', conflict ? 'control_id 已用于不同消息' : ''),
        record: existing,
        duplicate: true,
        conflict,
      };
    }

    let ackCode = 'AA';
    let ackMessage = '';
    let status = 'processed';
    let result;
    try {
      if (incoming.type === 'ORM^O01') {
        result = await this.workflow.upsertFromHl7(extractOrm(incoming.message));
      } else if (incoming.type === 'ORU^R01') {
        result = await this.processOru(extractOru(incoming.message));
      } else {
        throw new Error(`不支持的消息类型: ${incoming.type}`);
      }
    } catch (error) {
      ackCode = 'AE';
      ackMessage = error.message || 'HL7 处理失败';
      status = 'error';
    }

    let record;
    try {
      record = await this.model.recordHl7Message({
        controlId: incoming.controlId,
        messageType: incoming.type,
        payloadHash: incoming.payloadHash,
        status,
        ackCode,
        ackMessage,
      });
    } catch (error) {
      if (error?.code !== 'ER_DUP_ENTRY') throw error;
      const raced = await this.model.findMessageByControlId(incoming.controlId);
      const conflict = !raced || raced.payloadHash !== incoming.payloadHash || raced.messageType !== incoming.type;
      return {
        ack: buildAck(incoming, conflict ? 'AE' : 'AA', conflict ? 'control_id 已用于不同消息' : ''),
        record: raced,
        duplicate: true,
        conflict,
      };
    }
    return { ack: buildAck(incoming, ackCode, ackMessage), record, result };
  }

  async processOru(report) {
    let study;
    if (report.studyInstanceUid) study = await this.studies.getStudy(report.studyInstanceUid);
    if (!study) {
      const studies = await this.studies.queryStudies({ patientId: report.patientId });
      study = studies.find((item) => item.accessionNumber === report.accessionNumber) || null;
    }
    if (!study) throw new Error(`找不到 accession_number 对应的检查: ${report.accessionNumber}`);

    const reportText = report.impression || report.observations
      ?.map((item) => item.observationValue)
      .filter(Boolean)
      .join('\n');
    if (!reportText) throw new Error('ORU^R01 未包含报告正文');
    const userId = Number(process.env.HL7_REPORT_USER_ID || workflowConfig.hl7.reportUserId);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new Error('启用 ORU^R01 报告流程前必须配置有效的 HL7_REPORT_USER_ID');
    }
    const templateId = Number(process.env.HL7_REPORT_TEMPLATE_ID || workflowConfig.hl7.reportTemplateId) || undefined;
    return PacsReportService.createFromHl7({
      studyUid: study.studyInstanceUid,
      templateId,
      text: reportText,
      userId,
    });
  }
}

export const hl7Service = new Hl7Service();
export default hl7Service;
