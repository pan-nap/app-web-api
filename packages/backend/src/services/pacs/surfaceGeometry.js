import dicomParser from 'dicom-parser';
import isosurface from 'isosurface';

// PACS 表面重建（等值面网格化）纯函数层：解码 → 重采样 → 连通域清理 → Marching Cubes → 焊接/法线 → 坐标系转换。
// 不做任何 I/O，全部可单测；编排与缓存见 PacsSurfaceService，CPU 密集部分在 PacsSurfaceWorker 中执行。

export class SurfaceUnsupportedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SurfaceUnsupportedError';
  }
}

// 预设：level 为 HU 等值面阈值；keepLargest 表示只保留最大连通域。
// 体表是单一闭合面，适合剔除扫描床；骨架天然多连通（四肢/肋骨互不接触），不能只留最大块。
export const SURFACE_PRESETS = {
  skin: { level: -300, keepLargest: true },
  bone: { level: 200, keepLargest: false },
};

// 质量档：体素降采样步长（原始 512×512×226 → normal 约 172×172×76）
export const SURFACE_QUALITY = {
  normal: 3,
  high: 2,
};

export const SURFACE_LIMITS = {
  maxSlices: 2000,
  maxVoxels: 400_000_000,
};

// 单层薄片阈值：某一轴仅 1 个体素厚却沿另一轴延伸 30 体素以上（床板/定位件的典型残留形态）。
const SLAB_MIN_SPAN = 30;
// 线状件阈值：长度 ≥ 60 体素但平均截面积 ≤ 3 个体素（床沿定位杆）。
const ROD_MIN_SPAN = 60;
const ROD_MAX_SECTION = 3;
// 碎屑：低于该体素数的连通块直接丢弃（腹部脏器周界噪声）。
const MIN_COMPONENT_VOXELS = 20;
// 孤立结构判定：与主体包围盒的间距超过该体素数即视为悬空异物。
const BODY_MARGIN = 5;

const SUPPORTED_TRANSFER_SYNTAXES = new Set([
  '1.2.840.10008.1.2',
  '1.2.840.10008.1.2.1',
  '1.2.840.10008.1.2.2',
]);

const toArray = (raw) => (raw ? raw.split('\\').map(Number) : []);

export function parseDataset(buffer) {
  try {
    // 零拷贝视图：Buffer 可能是共享内存池的一段，不能整体包成新 Uint8Array。
    return dicomParser.parseDicom(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
  } catch {
    throw new SurfaceUnsupportedError('无法解析 DICOM 实例');
  }
}

// 读取单层几何信息：尺寸、像素间距、层面位置与方向
export function readSliceGeometry(dataset) {
  const rows = dataset.uint16('x00280010');
  const columns = dataset.uint16('x00280011');
  if (!rows || !columns) throw new SurfaceUnsupportedError('DICOM 缺少影像尺寸');
  const spacing = toArray(dataset.string('x00280030'));
  const position = toArray(dataset.string('x00200032'));
  const orientation = toArray(dataset.string('x00200037'));
  return {
    rows,
    columns,
    spacingX: Number.isFinite(spacing[0]) && spacing[0] > 0 ? spacing[0] : 1,
    spacingY: Number.isFinite(spacing[1]) && spacing[1] > 0 ? spacing[1] : 1,
    imagePosition: position.length === 3 && position.every(Number.isFinite) ? position : null,
    imageOrientation: orientation.length === 6 && orientation.every(Number.isFinite) ? orientation : null,
    instanceNumber: Number(dataset.string('x00200013') || 0) || 0,
  };
}

// 解码为 HU 值（与 PacsPreviewService 同口径：仅未压缩 8/16 位单色灰度）
export function decodeSliceHu(dataset) {
  const rows = dataset.uint16('x00280010');
  const columns = dataset.uint16('x00280011');
  const bitsAllocated = dataset.uint16('x00280100');
  const samplesPerPixel = dataset.uint16('x00280002') || 1;
  const photometric = dataset.string('x00280004') || '';
  const transferSyntax = dataset.string('x00020010') || '';

  if (!rows || !columns) throw new SurfaceUnsupportedError('DICOM 缺少影像尺寸');
  if (samplesPerPixel !== 1 || ![8, 16].includes(bitsAllocated)) {
    throw new SurfaceUnsupportedError('三维重建仅支持 8/16 位单色灰度影像');
  }
  if (!['MONOCHROME1', 'MONOCHROME2'].includes(photometric)) {
    throw new SurfaceUnsupportedError('三维重建仅支持单色灰度影像');
  }
  if (!SUPPORTED_TRANSFER_SYNTAXES.has(transferSyntax)) {
    throw new SurfaceUnsupportedError('暂不支持该压缩或封装传输语法');
  }

  const pixelElement = dataset.elements.x7fe00010;
  if (!pixelElement) throw new SurfaceUnsupportedError('DICOM 实例不包含像素数据');
  const bytesPerPixel = bitsAllocated / 8;
  const count = rows * columns;
  if (pixelElement.length < count * bytesPerPixel) {
    throw new SurfaceUnsupportedError('DICOM 像素数据长度不完整');
  }

  const signed = dataset.uint16('x00280103') === 1;
  const bigEndian = transferSyntax === '1.2.840.10008.1.2.2';
  const slopeRaw = toArray(dataset.string('x00281053'))[0];
  const interceptRaw = toArray(dataset.string('x00281052'))[0];
  const slope = Number.isFinite(slopeRaw) ? slopeRaw : 1;
  const intercept = Number.isFinite(interceptRaw) ? interceptRaw : 0;
  const values = new Float32Array(count);
  const bytes = dataset.byteArray;
  const base = pixelElement.dataOffset;

  for (let index = 0; index < count; index++) {
    const offset = base + index * bytesPerPixel;
    let value;
    if (bitsAllocated === 8) {
      value = signed ? (bytes[offset] << 24 >> 24) : bytes[offset];
    } else if (bigEndian) {
      value = bytes[offset] * 256 + bytes[offset + 1];
      if (signed && value >= 32768) value -= 65536;
    } else {
      value = bytes[offset] + bytes[offset + 1] * 256;
      if (signed && value >= 32768) value -= 65536;
    }
    values[index] = value * slope + intercept;
  }
  return { values, rows, columns };
}

// 沿切片法向的投影值：ImageOrientationPatient 的行/列方向叉乘即法向。
function sliceProjection(geometry) {
  const [rx, ry, rz, cx, cy, cz] = geometry.imageOrientation;
  const nx = ry * cz - rz * cy;
  const ny = rz * cx - rx * cz;
  const nz = rx * cy - ry * cx;
  return geometry.imagePosition[0] * nx + geometry.imagePosition[1] * ny + geometry.imagePosition[2] * nz;
}

// 按空间位置排序：有 IPP 时沿法向投影（唯一可靠方式），否则退回 instanceNumber
export function sortSlices(geometries) {
  const withProjection = geometries.map((geometry, index) => ({
    index,
    geometry,
    projection:
      geometry.imagePosition && geometry.imageOrientation ? sliceProjection(geometry) : null,
  }));
  withProjection.sort((a, b) => {
    if (a.projection !== null && b.projection !== null && a.projection !== b.projection) {
      return a.projection - b.projection;
    }
    if (a.geometry.instanceNumber !== b.geometry.instanceNumber) {
      return a.geometry.instanceNumber - b.geometry.instanceNumber;
    }
    return a.index - b.index;
  });
  return withProjection.map((item) => item.index);
}

// 层距：相邻层 ImagePositionPatient 的平均距离。
// SliceThickness 标签常与实际层距不符（实测序列标签 5mm、实际 3.4mm），误用会把体积拉长近 50%。
export function sliceSpacing(geometries) {
  const positioned = geometries.filter((geometry) => geometry.imagePosition);
  if (positioned.length < 2) return null;
  let total = 0;
  for (let index = 1; index < positioned.length; index++) {
    const a = positioned[index - 1].imagePosition;
    const b = positioned[index].imagePosition;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  const spacing = total / (positioned.length - 1);
  return spacing > 0 ? spacing : null;
}

// 生成降采样后的等值面偏移场：field = HU - level，Marching Cubes 以 field > 0 判定实体内部
export function buildField(datasets, { step, level }) {
  if (datasets.length < 2) throw new SurfaceUnsupportedError('当前序列不足 2 层，无法进行三维重建');
  const geometries = datasets.map(readSliceGeometry);
  const order = sortSlices(geometries);
  const first = geometries[order[0]];
  const dimensions = [
    Math.ceil(first.columns / step) + 1,
    Math.ceil(first.rows / step) + 1,
    Math.floor(order.length / step) + 1,
  ];
  const [dx, dy, dz] = dimensions;
  const voxelCount = dx * dy * dz;
  if (voxelCount > SURFACE_LIMITS.maxVoxels) {
    throw new SurfaceUnsupportedError('影像体积过大，超出三维重建上限');
  }

  const field = new Float32Array(voxelCount);
  for (let z = 0; z < dz; z++) {
    const sliceIndex = Math.min(order.length - 1, z * step);
    const geometry = geometries[order[sliceIndex]];
    if (geometry.rows !== first.rows || geometry.columns !== first.columns) {
      throw new SurfaceUnsupportedError('序列内影像尺寸不一致，无法进行三维重建');
    }
    const { values } = decodeSliceHu(datasets[order[sliceIndex]]);
    for (let y = 0; y < dy; y++) {
      const sourceY = Math.min(geometry.rows - 1, y * step);
      const rowOffset = sourceY * geometry.columns;
      const targetOffset = dx * (y + dy * z);
      for (let x = 0; x < dx; x++) {
        const sourceX = Math.min(geometry.columns - 1, x * step);
        field[targetOffset + x] = values[rowOffset + sourceX] - level;
      }
    }
  }

  const ordered = order.map((index) => geometries[index]);
  const spacingZ = sliceSpacing(ordered);
  if (!spacingZ) throw new SurfaceUnsupportedError('缺少有效的层面位置信息，无法计算层距');
  const positioned = ordered.find((geometry) => geometry.imagePosition);

  return {
    dims: dimensions,
    field,
    origin: positioned.imagePosition,
    spacing: [first.spacingX * step, first.spacingY * step, spacingZ * step],
    sliceCount: order.length,
  };
}

// 连通域标记（6 邻域）：返回每个体素的标签（0 = 背景）与各连通域统计
export function labelComponents(dims, field) {
  const [dx, dy, dz] = dims;
  const total = dx * dy * dz;
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);
  const components = [];
  let nextLabel = 0;

  for (let start = 0; start < total; start++) {
    if (labels[start] || field[start] <= 0) continue;
    const label = ++nextLabel;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = label;
    let count = 0;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    while (head < tail) {
      const current = queue[head++];
      count++;
      const z = Math.floor(current / (dx * dy));
      const rest = current - z * dx * dy;
      const y = Math.floor(rest / dx);
      const x = rest - y * dx;
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
      const neighbours = [
        x > 0 ? current - 1 : -1,
        x < dx - 1 ? current + 1 : -1,
        y > 0 ? current - dx : -1,
        y < dy - 1 ? current + dx : -1,
        z > 0 ? current - dx * dy : -1,
        z < dz - 1 ? current + dx * dy : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || labels[next] || field[next] <= 0) continue;
        labels[next] = label;
        queue[tail++] = next;
      }
    }
    components.push({ label, count, min, max });
  }
  return { labels, components };
}

// 扫描床/定位件判据：单层薄片，或长度很大而截面积极小的线状件。
// 真实骨结构（肋骨、肩胛骨边缘）厚度 ≥2 体素，不会命中。
export function isForeignStructure(component) {
  const spans = [0, 1, 2].map((axis) => component.max[axis] - component.min[axis] + 1);
  const longest = Math.max(...spans);
  const thinnest = Math.min(...spans);
  if (thinnest <= 1 && longest >= SLAB_MIN_SPAN) return true;
  return longest >= ROD_MIN_SPAN && component.count / longest <= ROD_MAX_SECTION;
}

// 清理场：剔除薄片/线状件、碎屑与悬空孤立结构；keepLargest 时只保留最大连通域（体表档）
export function filterField(dims, field, { keepLargest = false } = {}) {
  const { labels, components } = labelComponents(dims, field);
  const kept = new Set();
  let slabVoxels = 0;
  let debrisVoxels = 0;

  for (const component of components) {
    if (isForeignStructure(component)) {
      slabVoxels += component.count;
      continue;
    }
    if (component.count < MIN_COMPONENT_VOXELS) {
      debrisVoxels += component.count;
      continue;
    }
    kept.add(component.label);
  }

  // 主体 = 体素数最大的连通域；与主体包围盒完全分离的结构（悬空的定位件、床上部件）一律剔除。
  // 人体各骨段虽不连通，但包围盒互相重叠，不会被误判为孤立结构。
  let body = null;
  for (const component of components) {
    if (!kept.has(component.label)) continue;
    if (!body || component.count > body.count) body = component;
  }
  let isolatedVoxels = 0;
  if (body) {
    for (const component of components) {
      if (!kept.has(component.label) || component === body) continue;
      const overlaps = [0, 1, 2].every(
        (axis) =>
          component.min[axis] <= body.max[axis] + BODY_MARGIN &&
          component.max[axis] >= body.min[axis] - BODY_MARGIN
      );
      if (!overlaps) {
        kept.delete(component.label);
        isolatedVoxels += component.count;
      }
    }
  }

  if (keepLargest && body) {
    for (const component of components) {
      if (kept.has(component.label) && component.label !== body.label) {
        kept.delete(component.label);
        isolatedVoxels += component.count;
      }
    }
  }

  const filtered = new Float32Array(field.length);
  let keptVoxels = 0;
  for (let index = 0; index < field.length; index++) {
    const label = labels[index];
    if (label && kept.has(label)) {
      filtered[index] = field[index];
      keptVoxels++;
    } else {
      filtered[index] = -1000;
    }
  }

  return {
    field: filtered,
    stats: {
      components: components.length,
      keptVoxels,
      slabVoxels,
      debrisVoxels,
      isolatedVoxels,
    },
  };
}

// Marching Cubes：返回扁平化的顶点（体素索引坐标）与三角形索引
export function polygonize(dims, field) {
  const [dx, dy] = dims;
  const mesh = isosurface.marchingCubes(dims, (x, y, z) => field[x + dx * (y + dy * z)]);
  const positions = Float32Array.from(mesh.positions.flat());
  const cells = Uint32Array.from(mesh.cells.flat());
  return { positions, cells };
}

// 顶点焊接：Marching Cubes 按格子独立生成顶点，重复率极高，焊接后体量可降一个量级
export function weldMesh(positions, cells) {
  const index = new Map();
  const welded = [];
  const weldedCells = new Uint32Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const source = cells[i] * 3;
    const key = `${positions[source].toFixed(2)},${positions[source + 1].toFixed(2)},${positions[source + 2].toFixed(2)}`;
    let target = index.get(key);
    if (target === undefined) {
      target = welded.length / 3;
      index.set(key, target);
      welded.push(positions[source], positions[source + 1], positions[source + 2]);
    }
    weldedCells[i] = target;
  }
  return { positions: Float32Array.from(welded), cells: weldedCells };
}

// 统一绕向：有符号体积为负说明三角形朝内（Marching Cubes 的默认输出），交换后两个顶点使其朝外
export function orientOutward(positions, cells) {
  let signedVolume = 0;
  for (let i = 0; i < cells.length; i += 3) {
    const a = cells[i] * 3;
    const b = cells[i + 1] * 3;
    const c = cells[i + 2] * 3;
    signedVolume +=
      positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
      positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
      positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  if (signedVolume >= 0) return false;
  for (let i = 0; i < cells.length; i += 3) {
    const temp = cells[i + 1];
    cells[i + 1] = cells[i + 2];
    cells[i + 2] = temp;
  }
  return true;
}

// 面法线累加到顶点，焊接后法线才能跨三角形平滑
export function computeNormals(positions, cells) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < cells.length; i += 3) {
    const a = cells[i] * 3;
    const b = cells[i + 1] * 3;
    const c = cells[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const offset of [a, b, c]) {
      normals[offset] += nx;
      normals[offset + 1] += ny;
      normals[offset + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

// 体素索引坐标 → glTF 右手 Y-up 坐标（毫米），即标准 LPS→RAS 映射：
// x 取反（L→R）、z→y（头侧朝上）、y 取反（前腹朝 +z）。不做 x 取反会让左右镜像。
export function toGltfPositions(positions, origin, spacing) {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const lpsX = origin[0] + positions[i] * spacing[0];
    const lpsY = origin[1] + positions[i + 1] * spacing[1];
    const lpsZ = origin[2] + positions[i + 2] * spacing[2];
    out[i] = -lpsX;
    out[i + 1] = lpsZ;
    out[i + 2] = -lpsY;
  }
  return out;
}

export function boundingBox(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[i + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return { min, max };
}

// 完整管线：datasets（已解析的 DICOM）→ glTF 坐标系下的网格
export function buildSurfaceMesh(datasets, { preset = 'skin', quality = 'normal' } = {}) {
  // 用 hasOwn 而非 in：避免 preset='toString' 之类原型链上的键通过校验
  if (!Object.hasOwn(SURFACE_PRESETS, preset) || !Object.hasOwn(SURFACE_QUALITY, quality)) {
    throw new SurfaceUnsupportedError('不支持的预设或质量档');
  }
  const presetConfig = SURFACE_PRESETS[preset];
  const step = SURFACE_QUALITY[quality];
  if (datasets.length > SURFACE_LIMITS.maxSlices) {
    throw new SurfaceUnsupportedError('序列层数过多，超出三维重建上限');
  }

  const volume = buildField(datasets, { step, level: presetConfig.level });
  const filtered = filterField(volume.dims, volume.field, { keepLargest: presetConfig.keepLargest });
  const raw = polygonize(volume.dims, filtered.field);
  if (raw.positions.length === 0) {
    throw new SurfaceUnsupportedError('该序列在当前预设下未重建出表面');
  }
  const welded = weldMesh(raw.positions, raw.cells);
  const flipped = orientOutward(welded.positions, welded.cells);
  const positions = toGltfPositions(welded.positions, volume.origin, volume.spacing);
  const normals = computeNormals(positions, welded.cells);

  return {
    positions,
    normals,
    cells: welded.cells,
    stats: {
      preset,
      quality,
      step,
      level: presetConfig.level,
      slices: volume.sliceCount,
      dims: volume.dims,
      spacing: volume.spacing,
      triangles: welded.cells.length / 3,
      vertices: positions.length / 3,
      flipped,
      ...filtered.stats,
    },
  };
}
