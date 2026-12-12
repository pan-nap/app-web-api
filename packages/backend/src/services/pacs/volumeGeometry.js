import { SurfaceUnsupportedError, decodeSliceHu, sortSlices, sliceSpacing } from './surfaceGeometry.js';

// PACS 体数据（体积渲染）纯函数层：布局规划 → max-pooling 降采样 → 8bit 量化 → PACSVOL1 编码/解码。
// 不做任何 I/O，全部可单测；编排与缓存在 PacsVolumeService，CPU 密集部分在 PacsVolumeWorker。
// 坐标系与表面重建保持一致：LPS (x,y,z) → 显示 (-x, z, -y)（+Y 头侧、+Z 腹侧），但间距按 PixelSpacing 的行/列语义读取。

export class VolumeFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VolumeFormatError';
  }
}

export const VOLUME_MAGIC = 'PACSVOL1';
export const VOLUME_VERSION = 1;

// 质量档：targetMm 为输出体素的物理边长目标，maxVoxels 为该档的体素总量上限。
export const VOLUME_QUALITY = {
  normal: { targetMm: 3, maxVoxels: 6_000_000 },
  high: { targetMm: 2, maxVoxels: 12_000_000 },
};

// 3D 纹理边长上限取 WebGL2 规范最小保证值 256，超限在移动端会直接创建失败。
export const VOLUME_LIMITS = {
  maxSlices: 2000,
  maxEdge: 256,
  huMin: -1024,
  huMax: 1600,
};

const toArray = (raw) => (raw ? raw.split('\\').map(Number) : []);
const round = (value, digits) => Number(value.toFixed(digits));

// 读取单层体数据所需的几何信息。
// 注意 PixelSpacing[0] 是行间距（y 索引方向）、[1] 是列间距（x 索引方向），
// 与 surfaceGeometry.readSliceGeometry 的 spacingX/spacingY 命名相反，这里不复用后者。
export function readVolumeGeometry(dataset) {
  const rows = dataset.uint16('x00280010');
  const columns = dataset.uint16('x00280011');
  if (!rows || !columns) throw new SurfaceUnsupportedError('DICOM 缺少影像尺寸');
  const spacing = toArray(dataset.string('x00280030'));
  const position = toArray(dataset.string('x00200032'));
  const orientation = toArray(dataset.string('x00200037'));
  const rowSpacing = Number.isFinite(spacing[0]) && spacing[0] > 0 ? spacing[0] : 1;
  const columnSpacing = Number.isFinite(spacing[1]) && spacing[1] > 0 ? spacing[1] : rowSpacing;
  return {
    rows,
    columns,
    rowSpacing,
    columnSpacing,
    imagePosition: position.length === 3 && position.every(Number.isFinite) ? position : null,
    imageOrientation: orientation.length === 6 && orientation.every(Number.isFinite) ? orientation : null,
    instanceNumber: Number(dataset.string('x00200013') || 0) || 0,
  };
}

// 规划输出网格：逐轴按 targetMm 取整数步长（不 z 上采样），超出边长/体素上限时整体步长翻倍。
export function planVolumeLayout(datasets, quality = 'normal') {
  if (!Object.hasOwn(VOLUME_QUALITY, quality)) {
    throw new SurfaceUnsupportedError('不支持的体数据质量档');
  }
  if (datasets.length < 2) throw new SurfaceUnsupportedError('当前序列不足 2 层，无法进行三维重建');
  if (datasets.length > VOLUME_LIMITS.maxSlices) {
    throw new SurfaceUnsupportedError('序列层数过多，超出三维重建上限');
  }

  const geometries = datasets.map(readVolumeGeometry);
  const first = geometries[0];
  for (const geometry of geometries) {
    if (geometry.rows !== first.rows || geometry.columns !== first.columns) {
      throw new SurfaceUnsupportedError('序列内影像尺寸不一致，无法进行三维重建');
    }
  }

  const order = sortSlices(geometries);
  const ordered = order.map((index) => geometries[index]);
  const spacingZ = sliceSpacing(ordered);
  if (!spacingZ) throw new SurfaceUnsupportedError('缺少有效的层面位置信息，无法计算层距');

  const { targetMm, maxVoxels } = VOLUME_QUALITY[quality];
  const source = { rows: first.rows, columns: first.columns, slices: ordered.length };
  const sourceSpacing = [first.columnSpacing, first.rowSpacing, spacingZ];
  const sourceSize = [source.columns, source.rows, source.slices];
  const dimsOf = (steps) => [
    Math.max(1, Math.ceil(sourceSize[0] / steps[0])),
    Math.max(1, Math.ceil(sourceSize[1] / steps[1])),
    Math.max(1, Math.ceil(sourceSize[2] / steps[2])),
  ];

  // 目标物理边长 → 整数步长；同时保证单边不超过 WebGL2 纹理上限
  const steps = sourceSpacing.map((mm, axis) =>
    Math.max(1, Math.round(targetMm / mm), Math.ceil(sourceSize[axis] / VOLUME_LIMITS.maxEdge))
  );

  // 体素超限时逐格加大步长，按原始物理间距从粗到细轮流牺牲。
  // 不能整体 ×2：high 档初始步长更小，翻倍后反而比 normal 更粗（实测 198 层序列上
  // normal 171×171×99、high 128×128×99），「精细」档必须严格不劣于 standard。
  const sacrificeOrder = [0, 1, 2].sort((a, b) => sourceSpacing[b] - sourceSpacing[a] || a - b);
  let dims = dimsOf(steps);
  let voxels = dims[0] * dims[1] * dims[2];
  for (let attempt = 0; voxels > maxVoxels && attempt < 96; attempt++) {
    steps[sacrificeOrder[attempt % 3]] += 1;
    dims = dimsOf(steps);
    voxels = dims[0] * dims[1] * dims[2];
  }
  if (voxels > maxVoxels) {
    throw new SurfaceUnsupportedError('影像体积过大，超出三维重建上限');
  }

  const oriented = ordered.find((geometry) => geometry.imageOrientation) || first;
  const positioned = ordered.find((geometry) => geometry.imagePosition) || null;

  return {
    quality,
    order,
    source,
    steps,
    dims,
    voxels,
    spacing: [
      round(sourceSpacing[0] * steps[0], 4),
      round(sourceSpacing[1] * steps[1], 4),
      round(sourceSpacing[2] * steps[2], 4),
    ],
    sourceSpacing,
    originLps: positioned ? positioned.imagePosition : null,
    rowDirection: oriented.imageOrientation ? oriented.imageOrientation.slice(0, 3) : [1, 0, 0],
    columnDirection: oriented.imageOrientation ? oriented.imageOrientation.slice(3, 6) : [0, 1, 0],
  };
}

// HU → 8bit：线性映射到 [huMin, huMax]，越界钳制。
export function quantizeHu(value) {
  const { huMin, huMax } = VOLUME_LIMITS;
  const quantized = Math.round(((value - huMin) / (huMax - huMin)) * 255);
  if (!Number.isFinite(quantized) || quantized < 0) return 0;
  return quantized > 255 ? 255 : quantized;
}

// max-pooling 降采样：每个输出体素取覆盖的源体素最大值，避免 step≥3 时抽没骨小梁/薄血管。
// z 轴只取最近层（steps[2] 通常为 1，厚层序列不叠层平均，保持锐利）。
export function buildVolumeSamples(datasets, layout) {
  const { dims, steps, order, source } = layout;
  const [dx, dy, dz] = dims;
  const data = new Uint8Array(dx * dy * dz);
  const { rows, columns } = source;

  for (let z = 0; z < dz; z++) {
    const sliceIndex = Math.min(order.length - 1, z * steps[2]);
    const { values } = decodeSliceHu(datasets[order[sliceIndex]]);
    const zOffset = dx * dy * z;
    for (let y = 0; y < dy; y++) {
      const y0 = Math.min(rows - 1, y * steps[1]);
      const y1 = Math.min(rows - 1, y0 + steps[1] - 1);
      const targetOffset = zOffset + dx * y;
      for (let x = 0; x < dx; x++) {
        const x0 = Math.min(columns - 1, x * steps[0]);
        const x1 = Math.min(columns - 1, x0 + steps[0] - 1);
        let max = -Infinity;
        for (let sy = y0; sy <= y1; sy++) {
          const rowOffset = sy * columns;
          for (let sx = x0; sx <= x1; sx++) {
            const value = values[rowOffset + sx];
            if (value > max) max = value;
          }
        }
        data[targetOffset + x] = quantizeHu(max);
      }
    }
  }
  return data;
}

const normalize = (vector) => {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
};

const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// 生成 PACSVOL1 元数据：给出 tex(0,0,0) 角点、体素轴单位向量与物理间距，前端据此组 worldFromTex 矩阵。
export function buildVolumeMeta(datasets, layout, { modality = 'CT' } = {}) {
  const { dims, spacing, steps, quality, order, originLps, rowDirection, columnDirection } = layout;
  if (!originLps) throw new SurfaceUnsupportedError('缺少层面位置信息，无法计算体数据原点');
  // 与 toGltfPositions 同一显示变换：LPS (x,y,z) → (-x, z, -y)。对方向向量同样适用。
  const toDisplay = (vector) => [-vector[0], vector[2], -vector[1]];
  const axisX = normalize(toDisplay(rowDirection));
  const axisY = normalize(toDisplay(columnDirection));
  const axisZ = normalize(toDisplay(cross(rowDirection, columnDirection)));
  const center = toDisplay(originLps);
  // IPP 是首体素中心，减去半个体素即得包围盒角点
  const origin = [0, 1, 2].map((axis) =>
    center[axis] - (axisX[axis] * spacing[0] + axisY[axis] * spacing[1] + axisZ[axis] * spacing[2]) / 2
  );

  return {
    version: VOLUME_VERSION,
    dtype: 'u8',
    dims: [...dims],
    spacing: [...spacing],
    origin: origin.map((value) => round(value, 3)),
    axisX: axisX.map((value) => round(value, 6)),
    axisY: axisY.map((value) => round(value, 6)),
    axisZ: axisZ.map((value) => round(value, 6)),
    huMin: VOLUME_LIMITS.huMin,
    huMax: VOLUME_LIMITS.huMax,
    slices: order.length,
    steps: [...steps],
    quality,
    modality,
    aggregate: 'max',
    generatedAt: new Date().toISOString(),
  };
}

// 元数据校验：编码与解码共用，保证两端对契约的理解不会漂移。
export function assertVolumeMeta(meta, { payloadLength } = {}) {
  if (!meta || typeof meta !== 'object') throw new VolumeFormatError('体数据包缺少元数据');
  if (meta.version !== VOLUME_VERSION) throw new VolumeFormatError('体数据包版本不受支持');
  if (meta.dtype !== 'u8') throw new VolumeFormatError('体数据包数据类型不受支持');
  if (!Array.isArray(meta.dims) || meta.dims.length !== 3) {
    throw new VolumeFormatError('体数据包尺寸不合法');
  }
  if (!meta.dims.every((value) => Number.isInteger(value) && value > 0)) {
    throw new VolumeFormatError('体数据包尺寸不合法');
  }
  const expected = meta.dims[0] * meta.dims[1] * meta.dims[2];
  if (payloadLength !== undefined && payloadLength !== expected) {
    throw new VolumeFormatError('体数据包长度与尺寸不一致');
  }
  return expected;
}

// 编码：[0..7] magic、[8..11] metaLength、[12..] JSON meta、其后 uint8 体素（x 最快）。
export function encodeVolumePackage(meta, data) {
  const payloadLength = assertVolumeMeta(meta, { payloadLength: data.length });
  const metaBuffer = Buffer.from(JSON.stringify(meta), 'utf8');
  const out = Buffer.allocUnsafe(12 + metaBuffer.length + payloadLength);
  out.write(VOLUME_MAGIC, 0, 'ascii');
  out.writeUInt32LE(metaBuffer.length, 8);
  metaBuffer.copy(out, 12);
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(out, 12 + metaBuffer.length);
  return out;
}

// 解码：返回 { meta, data }，data 是 payload 的只读视图（不复制）。
export function decodeVolumePackage(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) throw new VolumeFormatError('体数据包长度不足');
  const magic = Buffer.from(bytes.subarray(0, 8)).toString('ascii');
  if (magic !== VOLUME_MAGIC) throw new VolumeFormatError('体数据包标识不符');
  const metaLength = Buffer.from(bytes.subarray(8, 12)).readUInt32LE(0);
  const metaEnd = 12 + metaLength;
  if (metaEnd > bytes.length) throw new VolumeFormatError('体数据包元数据长度越界');
  let meta;
  try {
    meta = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset + 12, metaLength).toString('utf8'));
  } catch {
    throw new VolumeFormatError('体数据包元数据不是合法 JSON');
  }
  const payload = bytes.subarray(metaEnd);
  assertVolumeMeta(meta, { payloadLength: payload.length });
  return { meta, data: payload };
}
