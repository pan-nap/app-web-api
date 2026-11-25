import { PreviewUnsupportedError, renderInstancePreview } from '#services/PacsPreviewService';
import { error } from '#utils/response';

export async function preview(ctx) {
  try {
    const result = await renderInstancePreview(ctx.params.studyUid, ctx.params.sopUid);
    if (!result) {
      ctx.status = 404;
      error(ctx, '实例不存在');
      return;
    }
    ctx.type = 'image/png';
    ctx.set('Content-Length', String(result.buffer.length));
    ctx.body = result.buffer;
  } catch (err) {
    ctx.status = err instanceof PreviewUnsupportedError ? 415 : 500;
    error(ctx, err.message || '无法生成影像预览');
  }
}
