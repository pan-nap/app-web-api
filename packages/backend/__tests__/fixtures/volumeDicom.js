// 生成带层面位置（IPP）、层面方向（IOP）与 Rescale 斜率/截距的 16 位合成体模 DICOM，仅用于测试。
// 相比 fixtures/dicom.js，这里需要可控的 HU 值与空间几何，才能验证三维重建的坐标与层距处理。

const LONG_VRS = new Set(['OB', 'OW', 'OF', 'OD', 'OL', 'OV', 'SQ', 'UT', 'UN', 'SV', 'UV']);

const padEven = (buf, vr) => {
  if (buf.length % 2 === 0) return buf;
  return Buffer.concat([buf, Buffer.from([vr === 'UI' ? 0x00 : 0x20])]);
};

const us = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n, 0);
  return b;
};

const ul = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
};

const elem = (group, element, vr, value) => {
  const tag = Buffer.alloc(4);
  tag.writeUInt16LE(group, 0);
  tag.writeUInt16LE(element, 2);
  let val = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  val = padEven(val, vr);
  const vrBuf = Buffer.from(vr, 'ascii');
  let header;
  if (LONG_VRS.has(vr)) {
    header = Buffer.alloc(8);
    vrBuf.copy(header, 0);
    header.writeUInt16LE(0, 2);
    header.writeUInt32LE(val.length, 4);
  } else {
    header = Buffer.alloc(4);
    vrBuf.copy(header, 0);
    header.writeUInt16LE(val.length, 2);
  }
  return Buffer.concat([tag, header, val]);
};

let uidCounter = 0;
export const makeUid = (root = '1.2.826.0.1.3680043.10.543') => `${root}.${Date.now()}.${++uidCounter}`;

const DEFAULT_ORIENTATION = [1, 0, 0, 0, 1, 0];

// values 为已换算好的 HU 值（Float32Array / number[]），内部按 slope/intercept 反算存储值
export function buildVolumeDicom({
  studyInstanceUid,
  seriesInstanceUid,
  sopInstanceUid,
  instanceNumber = 1,
  rows,
  cols,
  values,
  imagePosition = [0, 0, 0],
  imageOrientation = DEFAULT_ORIENTATION,
  pixelSpacing = [1, 1],
  rescaleSlope = 1,
  rescaleIntercept = 0,
  modality = 'CT',
}) {
  const sopClassUid = '1.2.840.10008.5.1.4.1.1.2'; // CT Image Storage
  const stored = Buffer.alloc(rows * cols * 2);
  for (let index = 0; index < rows * cols; index++) {
    const value = Math.round((values[index] - rescaleIntercept) / rescaleSlope);
    stored.writeInt16LE(Math.max(-32768, Math.min(32767, value)), index * 2);
  }

  const metaElements = [
    elem(0x0002, 0x0001, 'OB', Buffer.from([0x00, 0x01])),
    elem(0x0002, 0x0002, 'UI', sopClassUid),
    elem(0x0002, 0x0003, 'UI', sopInstanceUid),
    elem(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1'),
  ];
  const groupLength = metaElements.reduce((sum, b) => sum + b.length, 0);
  const meta = Buffer.concat([elem(0x0002, 0x0000, 'UL', ul(groupLength)), ...metaElements]);

  const dataset = Buffer.concat([
    elem(0x0008, 0x0016, 'UI', sopClassUid),
    elem(0x0008, 0x0018, 'UI', sopInstanceUid),
    elem(0x0008, 0x0060, 'CS', modality),
    elem(0x0010, 0x0010, 'PN', 'Surface^Phantom'),
    elem(0x0010, 0x0020, 'LO', 'SURFACE-0001'),
    elem(0x0020, 0x000d, 'UI', studyInstanceUid),
    elem(0x0020, 0x000e, 'UI', seriesInstanceUid),
    elem(0x0020, 0x0013, 'IS', String(instanceNumber)),
    elem(0x0020, 0x0032, 'DS', imagePosition.join('\\')),
    elem(0x0020, 0x0037, 'DS', imageOrientation.join('\\')),
    elem(0x0018, 0x0050, 'DS', '5'), // Slice Thickness 故意与实际层距不一致，用于验证层距取值
    elem(0x0028, 0x0002, 'US', us(1)),
    elem(0x0028, 0x0004, 'CS', 'MONOCHROME2'),
    elem(0x0028, 0x0010, 'US', us(rows)),
    elem(0x0028, 0x0011, 'US', us(cols)),
    elem(0x0028, 0x0030, 'DS', pixelSpacing.join('\\')),
    elem(0x0028, 0x0100, 'US', us(16)),
    elem(0x0028, 0x0101, 'US', us(16)),
    elem(0x0028, 0x0102, 'US', us(15)),
    elem(0x0028, 0x0103, 'US', us(1)), // 有符号
    elem(0x0028, 0x1052, 'DS', String(rescaleIntercept)),
    elem(0x0028, 0x1053, 'DS', String(rescaleSlope)),
    elem(0x7fe0, 0x0010, 'OW', stored),
  ]);

  return Buffer.concat([Buffer.alloc(128, 0), Buffer.from('DICM', 'ascii'), meta, dataset]);
}

// 球形体模：球内 HU 1000（骨密度），球外 -1000（空气）
export function sphereValues(rows, cols, { centerX, centerY, radius, z, centerZ }) {
  const values = new Float32Array(rows * cols);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const distance = Math.hypot(x - centerX, y - centerY, z - centerZ);
      values[y * cols + x] = distance <= radius ? 1000 : -1000;
    }
  }
  return values;
}
