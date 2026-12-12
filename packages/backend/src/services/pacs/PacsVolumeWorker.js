import { parentPort } from 'node:worker_threads';
import { parseDataset } from './surfaceGeometry.js';
import {
  planVolumeLayout,
  buildVolumeSamples,
  buildVolumeMeta,
  encodeVolumePackage,
} from './volumeGeometry.js';

// 体数据 worker：解码 + 降采样 + 量化 + 封装都是 CPU 密集操作，放主线程会阻塞 Koa 事件循环。
// 主线程用 transfer 列表零拷贝传入原始 DICOM 字节，worker 回传 PACSVOL1 字节与统计信息。

async function run({ buffers, quality }) {
  const startedAt = Date.now();
  const datasets = buffers.map((buffer) => parseDataset(Buffer.from(buffer)));
  const layout = planVolumeLayout(datasets, quality);
  const samples = buildVolumeSamples(datasets, layout);
  const modality = datasets[0].string('x00080060') || 'CT';
  const meta = buildVolumeMeta(datasets, layout, { modality });
  const pack = encodeVolumePackage(meta, samples);
  return {
    pack,
    stats: {
      quality: layout.quality,
      dims: layout.dims,
      spacing: layout.spacing,
      steps: layout.steps,
      slices: layout.order.length,
      voxels: layout.voxels,
      bytes: pack.length,
      modality,
      buildMs: Date.now() - startedAt,
    },
  };
}

parentPort.on('message', (payload) => {
  run(payload)
    .then(({ pack, stats }) => {
      const arrayBuffer = pack.buffer.slice(pack.byteOffset, pack.byteOffset + pack.byteLength);
      parentPort.postMessage({ ok: true, pack: arrayBuffer, stats }, [arrayBuffer]);
    })
    .catch((error) => {
      parentPort.postMessage({
        ok: false,
        name: error?.name || 'Error',
        message: error?.message || '体数据重建失败',
      });
    });
});
