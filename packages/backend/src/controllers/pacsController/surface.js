import {
  renderSeriesSurface,
  SurfaceNotFoundError,
  SurfaceUnsupportedError,
} from '#services/PacsSurfaceService';
import { error } from '#utils/response';

// 三维表面重建：返回 GLB（glTF 2.0 二进制），供移动端/Web 直接加载旋转。
export async function seriesSurface(ctx) {
  try {
    const result = await renderSeriesSurface(ctx.params.studyUid, ctx.params.seriesUid, ctx.query);
    ctx.type = 'model/gltf-binary';
    ctx.set('Content-Length', String(result.buffer.length));
    ctx.set('X-Surface-Cache', result.cached ? 'HIT' : 'MISS');
    if (result.stats) {
      ctx.set('X-Surface-Triangles', String(result.stats.triangles));
      ctx.set('X-Surface-Preset', String(result.stats.preset));
      ctx.set('X-Surface-Quality', String(result.stats.quality));
    }
    ctx.body = result.buffer;
  } catch (err) {
    if (err instanceof SurfaceNotFoundError) {
      ctx.status = 404;
      error(ctx, err.message);
      return;
    }
    ctx.status = err instanceof SurfaceUnsupportedError ? 415 : 500;
    error(ctx, err.message || '无法生成三维表面');
  }
}
