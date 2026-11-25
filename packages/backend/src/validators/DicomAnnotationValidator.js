const UID_PATTERN = /^[0-9]+(?:\.[0-9]+)*$/;
const MAX_DICOM_BYTES = 32 * 1024 * 1024;

const validUid = (value) =>
  typeof value === 'string' && value.length <= 64 && UID_PATTERN.test(value);

class DicomAnnotationValidator {
  static validateStudyUid(studyUid) {
    if (!validUid(studyUid)) {
      return { valid: false, message: '无效的 studyUid（需为不超过 64 位的 DICOM UID）' };
    }
    return { valid: true };
  }

  static validateSopUid(sopUid) {
    if (sopUid == null || sopUid === '') return { valid: true };
    if (!validUid(sopUid)) {
      return { valid: false, message: '无效的 sopUid（需为不超过 64 位的 DICOM UID）' };
    }
    return { valid: true };
  }

  static validateExport({ studyUid, format = 'GSPS', sopUid } = {}) {
    const studyResult = this.validateStudyUid(studyUid);
    if (!studyResult.valid) return studyResult;

    const sopResult = this.validateSopUid(sopUid);
    if (!sopResult.valid) return sopResult;

    if (!['GSPS', 'SR'].includes(String(format).toUpperCase())) {
      return { valid: false, message: 'format 仅支持 GSPS 或 SR' };
    }
    return { valid: true, format: String(format).toUpperCase() };
  }

  static validateImport(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { valid: false, message: '请求体为空，需上传 application/dicom 文件' };
    }
    if (buffer.length > MAX_DICOM_BYTES) {
      return { valid: false, message: 'DICOM 文件超过 32MB 限制' };
    }
    if (buffer.length < 132 || buffer.subarray(128, 132).toString('ascii') !== 'DICM') {
      return { valid: false, message: '不是有效的 DICOM Part 10 文件' };
    }
    return { valid: true };
  }
}

export default DicomAnnotationValidator;
