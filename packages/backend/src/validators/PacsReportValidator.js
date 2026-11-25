import DocumentModel from '#models/DocumentModel';

const MANAGEMENT_ROLES = ['admin', 'radiologist'];
const READ_ROLES = [...MANAGEMENT_ROLES, 'viewer', 'technologist', 'user'];
const VERSION_CONFLICT = '报告已被更新，请刷新后重试';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const isValidNode = (node, depth = 0) => {
  if (!isObject(node) || depth > 50 || typeof node.type !== 'string' || !node.type.trim()) {
    return false;
  }
  if (node.type === 'text') {
    if (typeof node.text !== 'string') return false;
  } else if (node.content !== undefined && !Array.isArray(node.content)) {
    return false;
  }
  if (node.content !== undefined && !node.content.every((child) => isValidNode(child, depth + 1))) {
    return false;
  }
  if (node.attrs !== undefined && !isObject(node.attrs)) return false;
  if (node.marks !== undefined) {
    if (!Array.isArray(node.marks) || !node.marks.every((mark) => isObject(mark) && typeof mark.type === 'string')) {
      return false;
    }
  }
  return true;
};

const validStudyUid = (studyUid) =>
  typeof studyUid === 'string' && studyUid.trim().length > 0 && studyUid.trim().length <= 64;

const validVersion = (version) => Number.isInteger(version) && version > 0;

const normalizeTemplateId = (templateId) => {
  if (templateId === undefined || templateId === null || templateId === '') return null;
  if (typeof templateId === 'string' && /^\d+$/.test(templateId)) return Number(templateId);
  return templateId;
};

const validTemplateId = (templateId) =>
  templateId === null || (Number.isInteger(templateId) && templateId > 0);

class PacsReportValidator {
  static validateCreate(data = {}) {
    if (!validStudyUid(data.studyUid)) {
      return { valid: false, message: 'studyUid 不能为空且长度不能超过 64' };
    }
    if (!isObject(data.content) || data.content.type !== 'doc' || !Array.isArray(data.content.content)) {
      return { valid: false, message: '报告正文必须是 ProseMirror doc JSON' };
    }
    if (!data.content.content.every((node) => isValidNode(node))) {
      return { valid: false, message: '报告正文包含非法的 ProseMirror 节点' };
    }
    const templateId = normalizeTemplateId(data.templateId);
    if (!validTemplateId(templateId)) {
      return { valid: false, message: 'templateId 必须是正整数' };
    }
    return { valid: true };
  }

  static validateUpdate(data = {}) {
    if (data.content === undefined && data.templateId === undefined) {
      return { valid: false, message: '没有需要更新的报告字段' };
    }
    if (data.content !== undefined) {
      if (!isObject(data.content) || data.content.type !== 'doc' || !Array.isArray(data.content.content)) {
        return { valid: false, message: '报告正文必须是 ProseMirror doc JSON' };
      }
      if (!data.content.content.every((node) => isValidNode(node))) {
        return { valid: false, message: '报告正文包含非法的 ProseMirror 节点' };
      }
    }
    if (data.templateId !== undefined) {
      const templateId = normalizeTemplateId(data.templateId);
      if (!validTemplateId(templateId)) {
        return { valid: false, message: 'templateId 必须是正整数' };
      }
    }
    return { valid: true };
  }

  static validateVersion(version) {
    if (!validVersion(version)) {
      return { valid: false, message: 'version 必须是正整数' };
    }
    return { valid: true };
  }

  static async validateTemplate(templateId) {
    const normalized = normalizeTemplateId(templateId);
    if (normalized === null) return { valid: true, value: null };
    if (!validTemplateId(normalized)) {
      return { valid: false, message: 'templateId 必须是正整数' };
    }
    const document = await DocumentModel.findById(normalized);
    if (!document) {
      return { valid: false, message: '报告模板不存在' };
    }
    return { valid: true, value: normalized };
  }

  static canManage(role) {
    return MANAGEMENT_ROLES.includes(role);
  }

  static canRead(role) {
    return READ_ROLES.includes(role);
  }
}

export { VERSION_CONFLICT };
export default PacsReportValidator;
