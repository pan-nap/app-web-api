import 'dotenv/config';

// Orthanc 内核连接配置。
// PACS 数据统一由 Orthanc 承担，mini-PACS 后端开关（PACS_BACKEND）已移除。
export const orthancConfig = {
  baseUrl: (process.env.ORTHANC_URL || 'http://localhost:8042').replace(/\/+$/, ''),
  username: process.env.ORTHANC_USER || '',
  password: process.env.ORTHANC_PASSWORD || '',
  dicomAet: process.env.ORTHANC_AET || 'HS_PACS',
  dicomPort: Number(process.env.ORTHANC_DICOM_PORT || 4242),
  dicomwebRoot: (process.env.ORTHANC_DICOMWEB_ROOT || '/dicom-web').replace(/\/+$/, ''),
  timeoutMs: Number(process.env.ORTHANC_TIMEOUT_MS || 30000),
};