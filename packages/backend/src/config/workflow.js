import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultWorklistDir = path.join(backendDir, 'orthanc', 'worklists');

const bool = (value, fallback = false) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

const integer = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const workflowConfig = {
  orthancWorklistDir: path.resolve(process.env.ORTHANC_WORKLIST_DIR || defaultWorklistDir),
  worklistFilePrefix: process.env.WORKLIST_FILE_PREFIX || 'MWL_',

  hl7: {
    enabled: bool(process.env.HL7_ENABLED),
    port: integer(process.env.HL7_PORT, 2575),
    host: process.env.HL7_HOST || '127.0.0.1',
    aet: process.env.HL7_AET || 'HS_PACS',
    timeoutMs: integer(process.env.HL7_TIMEOUT_MS, 60000),
    maxMessageBytes: integer(process.env.HL7_MAX_MESSAGE_BYTES, 4 * 1024 * 1024),
    maxBufferedBytes: integer(process.env.HL7_MAX_BUFFERED_BYTES, 8 * 1024 * 1024),
    reportUserId: integer(process.env.HL7_REPORT_USER_ID, null),
    reportTemplateId: integer(process.env.HL7_REPORT_TEMPLATE_ID, null),
  },

  mpps: {
    enabled: bool(process.env.MPPS_ENABLED),
    port: integer(process.env.MPPS_PORT, 11112),
    host: process.env.MPPS_HOST || '127.0.0.1',
    aeTitle: process.env.MPPS_AE_TITLE || 'HS_MPPS',
    pduTimeoutMs: integer(process.env.MPPS_PDU_TIMEOUT_MS, 30000),
  },
};

export default workflowConfig;
