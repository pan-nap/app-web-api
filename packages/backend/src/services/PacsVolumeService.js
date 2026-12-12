import { Worker } from 'node:worker_threads';
import pacsStore from './PacsService.js';
import { SurfaceUnsupportedError } from './pacs/surfaceGeometry.js';
import { VOLUME_QUALITY, VOLUME_LIMITS } from './pacs/volumeGeometry.js';
import {
  volumeRelPath,
  volumeMetaRelPath,
  readVolume,
  writeVolume,
  removeVolume,
} from '#utils/volumeStorage';

// 体数据编排：取序列实例 → 读原始字节 → 交给 worker 解码/降采样/量化 → 落盘缓存 → 返回 PACSVOL1 包。
// 缓存键只含质量档（预设在前端 GPU 侧切换），因此同一序列切四档预设不会重复重建。

export class VolumeNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VolumeNotFoundError';
    this.status = 404;
  }
}

export { SurfaceUnsupportedError };

const WORKER_TIMEOUT_MS = 120_000;
const READ_CONCURRENCY = 6;

// 同一缓存键的并发请求共享同一次重建，避免重复占用 CPU 与内存。
const inflight = new Map();

export function resolveVolumeOptions(query = {}) {
  // 用 hasOwn 而非 in：避免 quality='toString' 之类原型链上的键通过校验后传进 worker
  const quality = Object.hasOwn(VOLUME_QUALITY, query.quality) ? query.quality : 'normal';
  const refresh = query.refresh === '1' || query.refresh === 'true';
  return { quality, refresh };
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
    const worker = new Worker(new URL('./pacs/PacsVolumeWorker.js', import.meta.url));
    let settled = false;
    const timer = setTimeout(() => {
      settle(reject)(new SurfaceUnsupportedError('体数据重建超时'));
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

    worker.once(
      'message',
      settle((message) => {
        if (message.ok) resolve({ pack: Buffer.from(message.pack), stats: message.stats });
        else if (message.name === 'SurfaceUnsupportedError') reject(new SurfaceUnsupportedError(message.message));
        else reject(new Error(message.message));
      })
    );
    worker.once('error', settle(reject));
    worker.once(
      'exit',
      settle((code) => {
        if (code !== 0) reject(new Error(`体数据重建进程异常退出（${code}）`));
      })
    );
    worker.postMessage(payload, transferList);
  });
}

async function buildVolume(studyUid, seriesUid, { quality }) {
  const study = await pacsStore.getStudy(studyUid);
  const series = study?.series?.find((item) => item.seriesInstanceUid === seriesUid);
  if (!series) throw new VolumeNotFoundError('序列不存在');
  const instances = series.instances || [];
  if (instances.length < 2) throw new SurfaceUnsupportedError('当前序列不足 2 层，无法进行三维重建');
  if (instances.length > VOLUME_LIMITS.maxSlices) {
    throw new SurfaceUnsupportedError('序列层数过多，超出三维重建上限');
  }

  const buffers = await mapLimit(instances, READ_CONCURRENCY, async (instance) => {
    const buffer = await pacsStore.getInstanceBuffer(studyUid, instance.sopInstanceUid);
    if (!buffer) throw new VolumeNotFoundError('实例不存在');
    return buffer;
  });
  const transferList = buffers.map(toTransferable);
  return runWorker({ buffers: transferList, quality }, transferList);
}

// 返回 { buffer, stats, cached }；cached 表示命中磁盘缓存
export async function renderSeriesVolume(studyUid, seriesUid, options) {
  const { quality, refresh } = resolveVolumeOptions(options);
  const packPath = volumeRelPath(studyUid, seriesUid, quality);
  const metaPath = volumeMetaRelPath(studyUid, seriesUid, quality);

  if (!refresh) {
    const cached = await readVolume(packPath);
    if (cached) {
      let stats = null;
      try {
        stats = JSON.parse((await readVolume(metaPath))?.toString('utf8') || 'null');
      } catch {
        stats = null;
      }
      return { buffer: cached, stats, cached: true };
    }
  }

  const key = `${studyUid}/${seriesUid}/${quality}`;
  if (!inflight.has(key)) {
    inflight.set(
      key,
      (async () => {
        try {
          const result = await buildVolume(studyUid, seriesUid, { quality });
          await writeVolume(packPath, result.pack);
          await writeVolume(metaPath, Buffer.from(JSON.stringify(result.stats), 'utf8'));
          return result;
        } finally {
          inflight.delete(key);
        }
      })()
    );
  }

  const result = await inflight.get(key);
  return { buffer: result.pack, stats: result.stats, cached: false };
}

// 缓存失效：影像重新归档后应调用（供后续管理接口使用）
export async function invalidateSeriesVolume(studyUid, seriesUid) {
  for (const quality of Object.keys(VOLUME_QUALITY)) {
    await removeVolume(volumeRelPath(studyUid, seriesUid, quality));
    await removeVolume(volumeMetaRelPath(studyUid, seriesUid, quality));
  }
}
