import { jest } from '@jest/globals';
import { apiClient } from './testUtils.js';
import { ensurePacsTables } from './helpers/pacsDb.js';
import { generateToken } from '#utils/jwt';
import { hashPassword } from '../src/utils/bcrypt.js';
import { wrap } from '../src/utils/response.js';
import EmployeeModel from '../src/models/EmployeeModel.js';
import DocumentModel from '../src/models/DocumentModel.js';
import PacsModel from '../src/models/PacsModel.js';
import PacsReportModel from '../src/models/PacsReportModel.js';
import PacsReportService from '../src/services/PacsReportService.js';
import PacsService from '../src/services/PacsService.js';
import {
  createReport,
  updateReport,
  reviewReport,
} from '../src/controllers/pacsController/reports.js';
import { getConnectionWithCharset, pool } from '../src/config/database.js';

const fixturePrefix = `pr${Date.now()}${Math.floor(Math.random() * 10000)}`;
const studyRoot = `2.25.${Date.now()}${Math.floor(Math.random() * 10000)}`;
const studyUids = [];
const userIds = [];
let studySequence = 0;
let users;

const doc = (text = '初始报告正文') => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const createStudy = async () => {
  const studyUid = `${studyRoot}.${++studySequence}`;
  await PacsModel.upsertStudy({
    studyInstanceUid: studyUid,
    patientName: `报告测试-${fixturePrefix}`,
    patientId: fixturePrefix,
    patientSex: 'O',
    studyDate: '20261124',
    studyTime: '120000',
    accessionNumber: studyUid,
    studyId: studyUid,
  });
  studyUids.push(studyUid);
  return studyUid;
};

const createDraft = async (author = users.radiologists[0], templateId) => {
  const studyUid = await createStudy();
  const report = await PacsReportService.create({ studyUid, content: doc(), templateId }, author);
  return { studyUid, report };
};

const mockTemplate = () => jest.spyOn(DocumentModel, 'findById').mockImplementation(async (id) => (
  id === 101 ? { id, name: '临时模板' } : null
));

beforeAll(async () => {
  await ensurePacsTables();
  const password = await hashPassword('report-test-only');
  const roles = ['admin', 'radiologist', 'radiologist', 'radiologist', 'viewer', 'technologist'];
  const created = {};
  for (const [index, role] of roles.entries()) {
    const id = await EmployeeModel.create({
      username: `${fixturePrefix}_${role}${index}`,
      password,
      name: `报告测试-${role}-${index}`,
      phone: null,
      email: '',
      role,
      status: 1,
    });
    userIds.push(id);
    if (!created[role]) created[role] = [];
    created[role].push(await EmployeeModel.findById(id));
  }
  users = {
    admin: created.admin[0],
    radiologists: created.radiologist,
    viewer: created.viewer[0],
    technologist: created.technologist[0],
  };
  expect(users.radiologists).toHaveLength(3);
  expect(users.radiologists.every((user) => user?.id > 0)).toBe(true);
});

beforeEach(() => {
  jest.spyOn(PacsService, 'getStudy').mockImplementation((studyUid) => PacsModel.findStudy(studyUid));
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await getConnectionWithCharset(async (connection) => {
    if (studyUids.length) {
      const placeholders = studyUids.map(() => '?').join(',');
      await connection.query(`DELETE FROM pacs_reports WHERE study_uid IN (${placeholders})`, studyUids);
      await connection.query(`DELETE FROM pacs_studies WHERE study_instance_uid IN (${placeholders})`, studyUids);
    }
    if (userIds.length) {
      const placeholders = userIds.map(() => '?').join(',');
      await connection.query(`DELETE FROM pacs_audit_log WHERE user_id IN (${placeholders})`, userIds);
      await connection.query(`DELETE FROM user WHERE id IN (${placeholders})`, userIds);
    }
  });
  await pool.end();
});

describe('PACS 报告 HTTP 路由与审计', () => {
  it('GET 空报告返回 data:null，状态流转经路由鉴权且只有审核人可签发', async () => {
    const studyUid = await createStudy();
    const [author, reviewer, otherReviewer] = users.radiologists;
    const tokenFor = (user) => generateToken({ id: user.id, username: user.username });
    const authorToken = tokenFor(author);
    const reviewerToken = tokenFor(reviewer);
    const otherToken = tokenFor(otherReviewer);
    const viewerToken = tokenFor(users.viewer);
    const path = `/pacs/studies/${encodeURIComponent(studyUid)}/report`;

    const empty = await apiClient.get(path).set('Authorization', `Bearer ${viewerToken}`);
    expect(empty.body).toMatchObject({ code: 1, data: null });

    const denied = await apiClient.post(path)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ content: doc() });
    expect(denied.body.code).toBe(0);

    const content = {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: '路由报告' }],
        attrs: { extensionValue: { finding: '正常' } },
      }],
    };
    const created = await apiClient.post(path)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ content });
    expect(created.body).toMatchObject({ code: 1, data: { status: 'draft', version: 1, content } });

    const reviewed = await apiClient.post(`${path}/review`)
      .set('Authorization', `Bearer ${reviewerToken}`)
      .send({ version: 1 });
    expect(reviewed.body).toMatchObject({ code: 1, data: { status: 'reviewed', version: 2 } });

    const wrongSigner = await apiClient.post(`${path}/sign`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ version: 2 });
    expect(wrongSigner.body.code).toBe(0);
    expect(wrongSigner.body.msg).toContain('只有审核人');

    const signed = await apiClient.post(`${path}/sign`)
      .set('Authorization', `Bearer ${reviewerToken}`)
      .send({ version: 2 });
    expect(signed.body).toMatchObject({ code: 1, data: { status: 'signed', version: 3 } });

    const audits = await getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        'SELECT action FROM pacs_audit_log WHERE study_uid = ?', [studyUid]
      );
      return rows.map((row) => row.action);
    });
    expect(audits).toEqual(expect.arrayContaining([
      'report.view', 'report.create', 'report.review', 'report.sign',
    ]));
  });
});

describe('PACS 报告模型与校验', () => {
  it('创建/按 studyUid 读取，返回 camelCase、JSON 正文和原始时间字段', async () => {
    const { studyUid } = await createDraft();
    const report = await PacsReportModel.findByStudyUid(studyUid);

    expect(report).toMatchObject({
      studyUid,
      templateId: null,
      status: 'draft',
      authorId: users.radiologists[0].id,
      reviewerId: null,
      version: 1,
      content: doc(),
      reviewedAt: null,
      signedAt: null,
    });
    expect(Object.keys(report)).toEqual(expect.arrayContaining([
      'studyUid', 'templateId', 'authorId', 'reviewerId', 'createdAt', 'updatedAt',
    ]));
    expect(Object.keys(report)).not.toEqual(expect.arrayContaining(['study_uid', 'author_id']));
    expect(report.createdAt).toBeInstanceOf(Date);
    expect(report.updatedAt).toBeInstanceOf(Date);
    expect(await PacsReportModel.findByStudyUid(`${studyRoot}.missing`)).toBeNull();
  });

  it('拒绝非 ProseMirror doc、非法节点和不存在的模板', async () => {
    const studyUid = await createStudy();
    await expect(PacsReportService.create({ studyUid, content: '<p>正文</p>' }, users.radiologists[0]))
      .rejects.toThrow('ProseMirror doc JSON');
    await expect(PacsReportService.create({
      studyUid,
      content: { type: 'doc', content: [{ type: 'paragraph', content: '不是节点数组' }] },
    }, users.radiologists[0])).rejects.toThrow('非法的 ProseMirror 节点');

    const templateLookup = mockTemplate();
    await expect(PacsReportService.create({ studyUid, content: doc(), templateId: 999 }, users.radiologists[0]))
      .rejects.toThrow('报告模板不存在');
    expect(templateLookup).toHaveBeenCalledWith(999);
  });

  it('templateId 可选，提供时校验 documents 存在，正文只写入 pacs_reports', async () => {
    const templateLookup = mockTemplate();
    const { studyUid, report } = await createDraft(users.radiologists[0], '101');
    expect(templateLookup).toHaveBeenCalledWith(101);
    expect(report.templateId).toBe(101);

    const rows = await getConnectionWithCharset(async (connection) => {
      const [result] = await connection.query(
        'SELECT content FROM pacs_reports WHERE study_uid = ?',
        [studyUid]
      );
      return result;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toEqual(doc());
  });
});

describe('PACS 报告状态流、权限和作者分离', () => {
  it('draft → reviewed → signed → draft，作者不能审核或签发自己的报告', async () => {
    const { studyUid, report } = await createDraft();
    const [author, reviewer] = users.radiologists;

    await expect(PacsReportService.review(studyUid, { version: 1 }, author))
      .rejects.toThrow('作者不能审核自己的报告');
    const reviewed = await PacsReportService.review(studyUid, { version: report.version }, reviewer);
    expect(reviewed).toMatchObject({ status: 'reviewed', reviewerId: reviewer.id, version: 2 });
    expect(reviewed.reviewedAt).toBeInstanceOf(Date);
    expect(reviewed.signedAt).toBeNull();

    await expect(PacsReportService.sign(studyUid, { version: 2 }, author))
      .rejects.toThrow('作者不能签发自己的报告');
    const signed = await PacsReportService.sign(report.id, { version: 2 }, reviewer);
    expect(signed).toMatchObject({ status: 'signed', version: 3 });
    expect(signed.signedAt).toBeInstanceOf(Date);

    const reopened = await PacsReportService.reopen(studyUid, { version: 3 }, users.admin);
    expect(reopened).toMatchObject({
      status: 'draft',
      reviewerId: null,
      reviewedAt: null,
      signedAt: null,
      version: 4,
    });
  });

  it('拒绝跳过状态、重复审核和重复签发，已审核报告也可重开', async () => {
    const { studyUid, report } = await createDraft();
    const reviewer = users.radiologists[1];
    await expect(PacsReportService.sign(studyUid, { version: 1 }, reviewer))
      .rejects.toThrow('只有已审核报告可以签发');

    const reviewed = await PacsReportService.review(studyUid, { version: 1 }, reviewer);
    await expect(PacsReportService.review(studyUid, { version: reviewed.version }, users.admin))
      .rejects.toThrow('只有草稿报告可以审核');
    await expect(PacsReportService.update(studyUid, { content: doc('不可修改'), version: 2 }, reviewer))
      .rejects.toThrow('只有草稿报告可以修改');

    const reopened = await PacsReportService.reopen(studyUid, { version: 2 }, reviewer);
    expect(reopened.status).toBe('draft');
    await expect(PacsReportService.reopen(studyUid, { version: 3 }, users.admin))
      .rejects.toThrow('只有已审核或已签发报告可以重开');
    expect(report.status).toBe('draft');
  });

  it('update 仅草稿且作者或 admin，其他放射科医生不能修改', async () => {
    const { studyUid, report } = await createDraft();
    const [author, other] = users.radiologists;
    await expect(PacsReportService.update(studyUid, { content: doc('越权'), version: 1 }, other))
      .rejects.toThrow('只有作者或管理员可以修改报告');

    const updated = await PacsReportService.update(studyUid, {
      content: doc('管理员修改'),
      templateId: null,
      version: report.version,
    }, users.admin);
    expect(updated).toMatchObject({ content: doc('管理员修改'), authorId: author.id, version: 2 });

    await PacsReportService.review(studyUid, { version: 2 }, other);
    await expect(PacsReportService.update(studyUid, { content: doc('审核后修改'), version: 3 }, author))
      .rejects.toThrow('只有草稿报告可以修改');
  });

  it('viewer/technologist 可读取但所有写操作均被拒绝', async () => {
    for (const readonlyUser of [users.viewer, users.technologist]) {
      const studyUid = await createStudy();
      await expect(PacsReportService.create({ studyUid, content: doc() }, readonlyUser))
        .rejects.toThrow('权限不足');
      await expect(PacsReportService.createFromHl7({ studyUid, text: 'HL7', userId: readonlyUser.id }))
        .rejects.toThrow('权限不足');

      const { report } = await createDraft();
      await expect(PacsReportService.update(report.studyUid, { content: doc(), version: 1 }, readonlyUser))
        .rejects.toThrow('权限不足');
      await expect(PacsReportService.review(report.studyUid, { version: 1 }, readonlyUser))
        .rejects.toThrow('权限不足');
      expect(await PacsReportService.getByStudyUid(report.studyUid, readonlyUser)).toMatchObject({ id: report.id });

      const reviewed = await PacsReportService.review(report.studyUid, { version: 1 }, users.radiologists[1]);
      await expect(PacsReportService.sign(report.studyUid, { version: reviewed.version }, readonlyUser))
        .rejects.toThrow('权限不足');
      const signed = await PacsReportService.sign(report.studyUid, { version: reviewed.version }, users.radiologists[1]);
      await expect(PacsReportService.reopen(report.studyUid, { version: signed.version }, readonlyUser))
        .rejects.toThrow('权限不足');
    }
  });

  it('同一检查不能重复创建报告', async () => {
    const { studyUid } = await createDraft();
    await expect(PacsReportService.create({ studyUid, content: doc('重复') }, users.radiologists[0]))
      .rejects.toThrow('该检查的报告已存在');
  });
});

describe('PACS 报告乐观锁', () => {
  it('update/review/sign/reopen 均使用 version，冲突抛出指定错误', async () => {
    const { studyUid, report } = await createDraft();
    const reviewer = users.radiologists[1];
    const conflict = '报告已被更新，请刷新后重试';

    const updated = await PacsReportService.update(studyUid, { content: doc('第一次修改'), version: 1 }, users.radiologists[0]);
    expect(updated.version).toBe(2);
    await expect(PacsReportService.update(studyUid, { content: doc('陈旧修改'), version: 1 }, users.radiologists[0]))
      .rejects.toThrow(conflict);
    await expect(PacsReportService.review(studyUid, { version: 1 }, reviewer))
      .rejects.toThrow(conflict);

    const reviewed = await PacsReportService.review(studyUid, { version: 2 }, reviewer);
    expect(reviewed.version).toBe(3);
    await expect(PacsReportService.sign(studyUid, { version: 2 }, reviewer))
      .rejects.toThrow(conflict);

    const signed = await PacsReportService.sign(studyUid, { version: 3 }, reviewer);
    expect(signed.version).toBe(4);
    await expect(PacsReportService.reopen(studyUid, { version: 3 }, users.admin))
      .rejects.toThrow(conflict);
    const reopened = await PacsReportService.reopen(studyUid, { version: 4 }, users.admin);
    expect(reopened.version).toBe(5);
    expect(report.version).toBe(1);
  });

  it('缺少或非法 version 时拒绝写入', async () => {
    const { studyUid } = await createDraft();
    await expect(PacsReportService.update(studyUid, { content: doc() }, users.radiologists[0]))
      .rejects.toThrow('version 必须是正整数');
    await expect(PacsReportService.review(studyUid, { version: 0 }, users.radiologists[1]))
      .rejects.toThrow('version 必须是正整数');
  });
});

describe('HL7 报告草稿', () => {
  it('创建简单 ProseMirror 草稿，并更新同一已存在草稿', async () => {
    const studyUid = await createStudy();
    const created = await PacsReportService.createFromHl7({
      studyUid,
      text: '第一行\n第二行',
      userId: users.radiologists[0].id,
    });
    expect(created).toMatchObject({
      studyUid,
      status: 'draft',
      authorId: users.radiologists[0].id,
      version: 1,
      content: {
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{ type: 'text', text: '第一行\n第二行' }],
        }],
      },
    });

    mockTemplate();
    const updated = await PacsReportService.createFromHl7({
      studyUid,
      templateId: 101,
      text: 'HL7 更新正文',
      userId: users.radiologists[0].id,
    });
    expect(updated).toMatchObject({
      id: created.id,
      templateId: 101,
      status: 'draft',
      version: 2,
      content: doc('HL7 更新正文'),
    });
    expect(await PacsReportModel.findByStudyUid(studyUid)).toMatchObject({ id: created.id, version: 2 });
  });

  it('已审核或签发的报告拒绝 HL7 更新', async () => {
    const { studyUid } = await createDraft();
    const reviewer = users.radiologists[1];
    const reviewed = await PacsReportService.review(studyUid, { version: 1 }, reviewer);
    await expect(PacsReportService.createFromHl7({ studyUid, text: '不可更新', userId: users.admin.id }))
      .rejects.toThrow('已审核或签发的报告不能通过 HL7 更新');

    await PacsReportService.reopen(studyUid, { version: reviewed.version }, users.admin);
    const draft = await PacsReportService.getByStudyUid(studyUid);
    await PacsReportService.review(studyUid, { version: draft.version }, reviewer);
    const reviewedAgain = await PacsReportService.getByStudyUid(studyUid);
    await PacsReportService.sign(studyUid, { version: reviewedAgain.version }, reviewer);
    await expect(PacsReportService.createFromHl7({ studyUid, text: '仍不可更新', userId: users.admin.id }))
      .rejects.toThrow('已审核或签发的报告不能通过 HL7 更新');
  });
});

describe('PACS 报告控制器', () => {
  const context = (body, user, params = {}) => ({
    params,
    request: { body },
    state: { user },
  });

  it('导出控制器使用 success/error，异常由路由 wrap 转换为错误响应', async () => {
    const studyUid = await createStudy();
    const createCtx = context({ content: doc('控制器创建') }, users.radiologists[0], { studyUid });
    await createReport(createCtx);
    expect(createCtx.body).toMatchObject({ code: 1, data: { status: 'draft', version: 1 } });

    const updateCtx = context({ content: doc('控制器修改'), expectedVersion: 1 }, users.radiologists[0], { studyUid });
    await wrap(updateReport)(updateCtx);
    expect(updateCtx.body).toMatchObject({ code: 1, data: { version: 2 } });

    jest.spyOn(console, 'error').mockImplementation(() => {});
    const staleCtx = context({ content: doc('陈旧'), version: 1 }, users.radiologists[0], { studyUid });
    await wrap(updateReport)(staleCtx);
    expect(staleCtx.body).toMatchObject({ code: 0, msg: '报告已被更新，请刷新后重试' });

    const reviewCtx = context({ version: 2 }, users.radiologists[1], { studyUid });
    await wrap(reviewReport)(reviewCtx);
    expect(reviewCtx.body).toMatchObject({ code: 1, data: { status: 'reviewed', version: 3 } });

    const missingCtx = context({}, users.radiologists[0]);
    await updateReport(missingCtx);
    expect(missingCtx.body).toMatchObject({ code: 0, msg: '缺少报告标识' });
  });
});
