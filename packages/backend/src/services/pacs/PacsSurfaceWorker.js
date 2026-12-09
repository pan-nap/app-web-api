import { parentPort } from 'node:worker_threads';
import { buildSurfaceMesh, parseDataset } from './surfaceGeometry.js';
import { encodeSurfaceGlb } from './surfaceGlb.js';

// 表面重建 worker：解码 + 网格化 + GLB 编码均为 CPU 密集，放主线程会阻塞 Koa 事件循环。
// 主线程用 postMessage 的 transfer 列表零拷贝传入原始 DICOM 字节，worker 回传 GLB 字节与统计信息。

async function run({ buffers, preset, quality }) {
  const datasets = buffers.map((buffer) => parseDataset(Buffer.from(buffer)));
  const mesh = buildSurfaceMesh(datasets, { preset, quality });
  const glb = await encodeSurfaceGlb(mesh, preset);
  return { glb, stats: mesh.stats };
}

parentPort.on('message', (payload) => {
  run(payload)
    .then(({ glb, stats }) => {
      const arrayBuffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
      parentPort.postMessage({ ok: true, glb: arrayBuffer, stats }, [arrayBuffer]);
    })
    .catch((error) => {
      parentPort.postMessage({
        ok: false,
        name: error?.name || 'Error',
        message: error?.message || '三维重建失败',
      });
    });
});
