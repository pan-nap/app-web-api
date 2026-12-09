import { Worker } from 'node:worker_threads';
import pacsStore from './PacsService.js';
import { SurfaceUnsupportedError, SURFACE_PRESETS, SURFACE_QUALITY, SURFACE_LIMITS } from './pacs/surfaceGeometry.js';
import {
  surfaceRelPath,
  surfaceMetaRelPath,
  readSurface,
  writeSurface,
  removeSurface,
} from '#utils/surfaceStorage';

// 三维表面重建编排：取序列实例 → 读原始字节 → 交给 worker 网格化 → 落盘缓存 → 返回 GLB。
// 重建耗时随层数增长（实测 226 层约 3 秒），因此走 worker + 缓存，避免阻塞事件循环与重复计算。

export class SurfaceNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SurfaceNotFoundError';
    this.status = 404;
  }
}

export { SurfaceUnsupportedError };

const WORKER_TIMEOUT_MS = 180_000;
const READ_CONCURRENCY = 6;

// 同一缓存键的并发请求共享同一次重建，避免重复占用 CPU 与内存。
const inflight = new Map();

export function resolveSurfaceOptions(query = {}) {
  // 用 hasOwn 而非 in：避免 preset='toString' 之类原型链上的键通过校验后传进 worker
  const preset = Object.hasOwn(SURFACE_PRESETS, query.preset) ? query.preset : 'skin';
  const quality = Object.hasOwn(SURFACE_QUALITY, query.quality) ? query.quality : 'normal';
  const refresh = query.refresh === '1' || query.refresh === 'true';
  return { preset, quality, refresh };
}

// 把 Buffer 变成可 transfer 的独立 ArrayBuffer（共享内存池的 Buffer 不能直接 transfer）
function toTransferable(buffer) {
  const { byteOffset, byteLength } = buffer;
  if (byteOffset === 0 && byteLength === buffer.buffer.byteLength) return buffer.buffer;
  return buffer.buffer.slice(byteOffset, byteOffset + byteLength);
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function runWorker(payload, transferList) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pacs/PacsSurfaceWorker.js', import.meta.url));
    let settled = false;
    const timer = setTimeout(() => {
      settle(reject)(new SurfaceUnsupportedError('三维重建超时'));
    }, WORKER_TIMEOUT_MS);

    // 无论成功、失败还是超时，都只结算一次并回收 worker
    function settle(handler) {
      return (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.terminate();
        handler(value);
      };
    }

    worker.once('message', settle((message) => {
      if (message.ok) resolve({ glb: Buffer.from(message.glb), stats: message.stats });
      else reject(message.name === 'SurfaceUnsupportedError'
        ? new SurfaceUnsupportedError(message.message)
        : new Error(message.message));
    }));
    worker.once('error', settle(reject));
    worker.once('exit', settle((code) => {
      if (code !== 0) reject(new Error(`三维重建进程异常退出（${code}）`));
    }));
    worker.postMessage(payload, transferList);
  });
}

async function buildSurface(studyUid, seriesUid, { preset, quality }) {
  const study = await pacsStore.getStudy(studyUid);
  const series = study?.series?.find((item) => item.seriesInstanceUid === seriesUid);
  if (!series) throw new SurfaceNotFoundError('序列不存在');
  const instances = series.instances || [];
  if (instances.length < 2) throw new SurfaceUnsupportedError('当前序列不足 2 层，无法进行三维重建');
  if (instances.length > SURFACE_LIMITS.maxSlices) {
    throw new SurfaceUnsupportedError('序列层数过多，超出三维重建上限');
  }

  const buffers = await mapLimit(instances, READ_CONCURRENCY, async (instance) => {
    const buffer = await pacsStore.getInstanceBuffer(studyUid, instance.sopInstanceUid);
    if (!buffer) throw new SurfaceNotFoundError('实例不存在');
    return buffer;
  });
  const transferList = buffers.map(toTransferable);
  return runWorker({ buffers: transferList, preset, quality }, transferList);
}

// 返回 { buffer, stats, cached }；cached 表示命中磁盘缓存
export async function renderSeriesSurface(studyUid, seriesUid, options) {
  const { preset, quality, refresh } = resolveSurfaceOptions(options);
  const glbPath = surfaceRelPath(studyUid, seriesUid, preset, quality);
  const metaPath = surfaceMetaRelPath(studyUid, seriesUid, preset, quality);

  if (!refresh) {
    const cached = await readSurface(glbPath);
    if (cached) {
      let stats = null;
      try {
        stats = JSON.parse((await readSurface(metaPath))?.toString('utf8') || 'null');
      } catch {
        stats = null;
      }
      return { buffer: cached, stats, cached: true };
    }
  }

  const key = `${studyUid}/${seriesUid}/${preset}/${quality}`;
  if (!inflight.has(key)) {
    inflight.set(
      key,
      (async () => {
        try {
          const result = await buildSurface(studyUid, seriesUid, { preset, quality });
          await writeSurface(glbPath, result.glb);
          await writeSurface(metaPath, Buffer.from(JSON.stringify(result.stats), 'utf8'));
          return result;
        } finally {
          inflight.delete(key);
        }
      })()
    );
  }

  const result = await inflight.get(key);
  return { buffer: result.glb, stats: result.stats, cached: false };
}

// 缓存失效：影像重新归档后应调用（供后续管理接口使用）
export async function invalidateSeriesSurface(studyUid, seriesUid) {
  for (const preset of Object.keys(SURFACE_PRESETS)) {
    for (const quality of Object.keys(SURFACE_QUALITY)) {
      await removeSurface(surfaceRelPath(studyUid, seriesUid, preset, quality));
      await removeSurface(surfaceMetaRelPath(studyUid, seriesUid, preset, quality));
    }
  }
}
