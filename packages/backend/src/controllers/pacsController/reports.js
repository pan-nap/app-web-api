import PacsReportService from '#services/PacsReportService';
import { success, error } from '#utils/response';

const reportReference = (ctx, body = ctx.request.body) =>
  ctx.params.id || ctx.params.studyUid || ctx.params.uid || body?.studyUid;

export async function getReport(ctx) {
  const report = await PacsReportService.getByStudyUid(ctx.params.studyUid, ctx.state.user);
  success(ctx, report, '查询成功');
}

export async function createReport(ctx) {
  const report = await PacsReportService.create({ ...ctx.request.body, studyUid: ctx.params.studyUid }, ctx.state.user);
  success(ctx, report, '报告创建成功');
}

export async function updateReport(ctx) {
  const reference = reportReference(ctx);
  if (!reference) {
    error(ctx, '缺少报告标识');
    return;
  }
  const report = await PacsReportService.update(reference, ctx.request.body, ctx.state.user);
  success(ctx, report, '报告修改成功');
}

export async function reviewReport(ctx) {
  const reference = reportReference(ctx);
  if (!reference) {
    error(ctx, '缺少报告标识');
    return;
  }
  const report = await PacsReportService.review(reference, ctx.request.body, ctx.state.user);
  success(ctx, report, '报告审核成功');
}

export async function signReport(ctx) {
  const reference = reportReference(ctx);
  if (!reference) {
    error(ctx, '缺少报告标识');
    return;
  }
  const report = await PacsReportService.sign(reference, ctx.request.body, ctx.state.user);
  success(ctx, report, '报告签发成功');
}

export async function reopenReport(ctx) {
  const reference = reportReference(ctx);
  if (!reference) {
    error(ctx, '缺少报告标识');
    return;
  }
  const report = await PacsReportService.reopen(reference, ctx.request.body, ctx.state.user);
  success(ctx, report, '报告重开成功');
}
