import {
  renderSeriesVolume,
  VolumeNotFoundError,
  SurfaceUnsupportedError,
} from '#services/PacsVolumeService';
import { error } from '#utils/response';

// 体数据（真体渲染）：返回 PACSVOL1 容器（JSON 元数据 + uint8 体素），供移动端/Web 光线投射渲染。
export async function seriesVolume(ctx) {
  try {
    const result = await renderSeriesVolume(ctx.params.studyUid, ctx.params.seriesUid, ctx.query);
    ctx.type = 'application/octet-stream';
    ctx.set('Cache-Control', 'private, no-store');
    ctx.set('Content-Length', String(result.buffer.length));
    ctx.set('X-Volume-Cache', result.cached ? 'HIT' : 'MISS');
    ctx.set('X-Volume-Bytes', String(result.buffer.length));
    if (result.stats) {
      ctx.set('X-Volume-Dims', (result.stats.dims || []).join('x'));
      ctx.set('X-Volume-Quality', String(result.stats.quality));
      if (Number.isFinite(result.stats.buildMs)) {
        ctx.set('X-Volume-Build-Ms', String(result.stats.buildMs));
      }
    }
    ctx.body = result.buffer;
  } catch (err) {
    if (err instanceof VolumeNotFoundError) {
      ctx.status = 404;
      error(ctx, err.message);
      return;
    }
    ctx.status = err instanceof SurfaceUnsupportedError ? 415 : 500;
    error(ctx, err.message || '无法生成体数据');
  }
}
