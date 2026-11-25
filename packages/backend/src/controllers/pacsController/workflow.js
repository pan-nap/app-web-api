import { PacsWorkflowService } from '#services/PacsWorkflowService';
import { WorklistNotFoundError } from '#models/PacsWorkflowModel';
import PacsWorklistValidator from '#validators/PacsWorklistValidator';
import { error, pageSuccess, success, wrap } from '#utils/response';

const service = new PacsWorkflowService();

const notFound = (ctx, err) => {
  if (!(err instanceof WorklistNotFoundError)) throw err;
  ctx.status = 404;
  error(ctx, err.message);
};

export const listWorklist = wrap(async (ctx) => {
  const { page = '1', limit = '20', ...filters } = ctx.query;
  const current = Number(page);
  const size = Number(limit);
  if (!Number.isInteger(current) || current < 1 || !Number.isInteger(size) || size < 1 || size > 200) {
    error(ctx, 'page/limit 分页参数非法');
    return;
  }
  const rows = await service.listWorklist(filters);
  const start = (current - 1) * size;
  pageSuccess(ctx, rows.slice(start, start + size), rows.length, '查询成功');
});

export const createWorklist = wrap(async (ctx) => {
  success(ctx, await service.createWorklist(PacsWorklistValidator.create(ctx.request.body)), '创建成功');
});

export const updateWorklist = wrap(async (ctx) => {
  try {
    const row = await service.updateWorklist(
      ctx.params.worklistUid,
      PacsWorklistValidator.update(ctx.request.body)
    );
    success(ctx, row, '更新成功');
  } catch (err) {
    notFound(ctx, err);
  }
});

export const updateWorklistStatus = wrap(async (ctx) => {
  try {
    const { status } = PacsWorklistValidator.status(ctx.request.body);
    success(ctx, await service.updateWorklistStatus(ctx.params.worklistUid, status), '状态更新成功');
  } catch (err) {
    notFound(ctx, err);
  }
});

export const getStudyWorkflow = wrap(async (ctx) => {
  const result = await service.getStudyWorkflow(ctx.params.studyUid);
  if (!result) {
    ctx.status = 404;
    error(ctx, '检查不存在');
    return;
  }
  success(ctx, result, '查询成功');
});
