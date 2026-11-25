import EmployeeModel from '#models/EmployeeModel';
import PacsReportModel from '#models/PacsReportModel';
import PacsService from '#services/PacsService';
import PacsReportValidator, { VERSION_CONFLICT } from '#validators/PacsReportValidator';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const reportError = (message, status = 400) => Object.assign(new Error(message), { expose: true, status });

const assertValidation = (validation) => {
  if (!validation.valid) throw reportError(validation.message);
};

const expectedVersionOf = (data) => (
  typeof data === 'number' ? data : data?.version ?? data?.expectedVersion
);

const simpleDocument = (text) => ({
  type: 'doc',
  content: [{
    type: 'paragraph',
    content: text ? [{ type: 'text', text }] : [],
  }],
});

export class PacsReportService {
  static async resolveUser(user) {
    if (isObject(user)) return user;
    const id = Number(user);
    if (!Number.isInteger(id) || id <= 0) throw reportError('未登录，请先登录');
    const found = await EmployeeModel.findById(id);
    if (!found || Number(found.status) !== 1) throw reportError('账号不存在或已禁用');
    return found;
  }

  static async requireManager(user) {
    const resolved = await PacsReportService.resolveUser(user);
    if (!resolved.id || !PacsReportValidator.canManage(resolved.role)) {
      throw reportError('权限不足，无法执行该操作');
    }
    return resolved;
  }

  static async requireReader(user) {
    if (user === undefined || user === null) return null;
    const resolved = await PacsReportService.resolveUser(user);
    if (!PacsReportValidator.canRead(resolved.role)) {
      throw reportError('权限不足，无法执行该操作');
    }
    return resolved;
  }

  static async requireStudy(studyUid) {
    const study = await PacsService.getStudy(studyUid);
    if (!study) throw reportError('检查不存在');
    return study;
  }

  static async requireTemplate(templateId) {
    const validation = await PacsReportValidator.validateTemplate(templateId);
    assertValidation(validation);
    return validation.value;
  }

  static async resolveReport(reference) {
    if (isObject(reference)) reference = reference.id ?? reference.studyUid;
    if (reference === undefined || reference === null || reference === '') return null;
    const studyUid = String(reference);
    const byStudy = await PacsReportModel.findByStudyUid(studyUid);
    if (byStudy) return byStudy;
    if (/^\d+$/.test(studyUid)) return PacsReportModel.findById(Number(studyUid));
    return null;
  }

  static async getReport(reference) {
    const report = await PacsReportService.resolveReport(reference);
    if (!report) throw reportError('报告不存在');
    return report;
  }

  static assertDraftAuthor(report, user) {
    if (report.status !== 'draft') throw reportError('只有草稿报告可以修改');
    if (user.role !== 'admin' && Number(report.authorId) !== Number(user.id)) {
      throw reportError('只有作者或管理员可以修改报告');
    }
  }

  static async getByStudyUid(studyUid, user) {
    await PacsReportService.requireReader(user);
    return PacsReportModel.findByStudyUid(studyUid);
  }

  static async create(data = {}, user) {
    const author = await PacsReportService.requireManager(user);
    assertValidation(PacsReportValidator.validateCreate(data));
    await PacsReportService.requireStudy(data.studyUid);
    const templateId = await PacsReportService.requireTemplate(data.templateId);
    const existing = await PacsReportModel.findByStudyUid(data.studyUid);
    if (existing) throw reportError('该检查的报告已存在');

    try {
      return await PacsReportModel.create({
        studyUid: data.studyUid,
        templateId,
        content: data.content,
        authorId: author.id,
      });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw reportError('该检查的报告已存在');
      throw err;
    }
  }

  static async update(reference, data = {}, user) {
    const operator = await PacsReportService.requireManager(user);
    assertValidation(PacsReportValidator.validateUpdate(data));
    const version = expectedVersionOf(data);
    assertValidation(PacsReportValidator.validateVersion(version));
    const report = await PacsReportService.getReport(reference);
    PacsReportService.assertDraftAuthor(report, operator);

    const changes = {};
    if (data.content !== undefined) changes.content = data.content;
    if (data.templateId !== undefined) {
      changes.templateId = await PacsReportService.requireTemplate(data.templateId);
    }
    const updated = await PacsReportModel.update(report.id, changes, version);
    if (!updated) throw reportError(VERSION_CONFLICT, 409);
    return PacsReportModel.findById(report.id);
  }

  static async review(reference, data = {}, user) {
    const reviewer = await PacsReportService.requireManager(user);
    const report = await PacsReportService.getReport(reference);
    const version = expectedVersionOf(data);
    assertValidation(PacsReportValidator.validateVersion(version));
    if (report.status !== 'draft') throw reportError('只有草稿报告可以审核');
    if (Number(report.authorId) === Number(reviewer.id)) {
      throw reportError('作者不能审核自己的报告');
    }

    const reviewed = await PacsReportModel.review(report.id, reviewer.id, version);
    if (!reviewed) throw reportError(VERSION_CONFLICT, 409);
    return PacsReportModel.findById(report.id);
  }

  static async sign(reference, data = {}, user) {
    const signer = await PacsReportService.requireManager(user);
    const report = await PacsReportService.getReport(reference);
    const version = expectedVersionOf(data);
    assertValidation(PacsReportValidator.validateVersion(version));
    if (report.status !== 'reviewed') throw reportError('只有已审核报告可以签发');
    if (Number(report.authorId) === Number(signer.id)) {
      throw reportError('作者不能签发自己的报告');
    }
    if (Number(report.reviewerId) !== Number(signer.id)) {
      throw reportError('只有审核人可以签发报告');
    }

    const signed = await PacsReportModel.sign(report.id, signer.id, version);
    if (!signed) throw reportError(VERSION_CONFLICT, 409);
    return PacsReportModel.findById(report.id);
  }

  static async reopen(reference, data = {}, user) {
    await PacsReportService.requireManager(user);
    const report = await PacsReportService.getReport(reference);
    const version = expectedVersionOf(data);
    assertValidation(PacsReportValidator.validateVersion(version));
    if (!['reviewed', 'signed'].includes(report.status)) {
      throw reportError('只有已审核或已签发报告可以重开');
    }

    const reopened = await PacsReportModel.reopen(report.id, version);
    if (!reopened) throw reportError(VERSION_CONFLICT, 409);
    return PacsReportModel.findById(report.id);
  }

  static async createFromHl7({ studyUid, templateId, text = '', userId } = {}) {
    const author = await PacsReportService.requireManager(userId);
    if (typeof text !== 'string') throw reportError('HL7 报告正文必须是字符串');
    const content = simpleDocument(text);
    assertValidation(PacsReportValidator.validateCreate({ studyUid, templateId, content }));
    await PacsReportService.requireStudy(studyUid);
    const normalizedTemplateId = await PacsReportService.requireTemplate(templateId);

    const existing = await PacsReportModel.findByStudyUid(studyUid);
    if (!existing) {
      return PacsReportService.create({ studyUid, templateId: normalizedTemplateId, content }, author);
    }
    if (existing.status !== 'draft') {
      throw reportError('已审核或签发的报告不能通过 HL7 更新');
    }
    PacsReportService.assertDraftAuthor(existing, author);

    const changes = { content };
    if (templateId !== undefined) changes.templateId = normalizedTemplateId;
    const updated = await PacsReportModel.update(existing.id, changes, existing.version);
    if (!updated) throw reportError(VERSION_CONFLICT, 409);
    return PacsReportModel.findById(existing.id);
  }

  async getByStudyUid(studyUid, user) {
    return PacsReportService.getByStudyUid(studyUid, user);
  }

  async create(data, user) {
    return PacsReportService.create(data, user);
  }

  async update(reference, data, user) {
    return PacsReportService.update(reference, data, user);
  }

  async review(reference, data, user) {
    return PacsReportService.review(reference, data, user);
  }

  async sign(reference, data, user) {
    return PacsReportService.sign(reference, data, user);
  }

  async reopen(reference, data, user) {
    return PacsReportService.reopen(reference, data, user);
  }

  async createFromHl7(data) {
    return PacsReportService.createFromHl7(data);
  }
}

export default new PacsReportService();
