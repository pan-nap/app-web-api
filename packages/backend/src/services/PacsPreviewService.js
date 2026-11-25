import zlib from 'node:zlib';
import dicomParser from 'dicom-parser';
import pacsStore from './PacsService.js';

export class PreviewUnsupportedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PreviewUnsupportedError';
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
  }
  return value >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function encodeGrayscalePng(pixels, width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 0;

  const raw = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) {
    const source = y * width;
    raw[y * (width + 1)] = 0;
    pixels.copy(raw, y * (width + 1) + 1, source, source + width);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function firstNumber(dataset, tag) {
  const raw = dataset.string(tag);
  if (!raw) return null;
  const value = Number(raw.split('\\')[0]);
  return Number.isFinite(value) ? value : null;
}

function normalizePixels(dataset) {
  const rows = dataset.uint16('x00280010');
  const columns = dataset.uint16('x00280011');
  const bitsAllocated = dataset.uint16('x00280100');
  const samplesPerPixel = dataset.uint16('x00280002') || 1;
  const photometric = dataset.string('x00280004') || '';
  const transferSyntax = dataset.string('x00020010') || '';
  const supportedSyntaxes = new Set([
    '1.2.840.10008.1.2',
    '1.2.840.10008.1.2.1',
    '1.2.840.10008.1.2.2',
  ]);

  if (!rows || !columns || rows * columns > 25_000_000) throw new PreviewUnsupportedError('影像尺寸不受支持');
  if (samplesPerPixel !== 1 || ![8, 16].includes(bitsAllocated)) throw new PreviewUnsupportedError('预览仅支持 8/16 位单色灰度影像');
  if (!['MONOCHROME1', 'MONOCHROME2'].includes(photometric)) throw new PreviewUnsupportedError('预览仅支持单色灰度影像');
  if (!supportedSyntaxes.has(transferSyntax)) throw new PreviewUnsupportedError('暂不支持该压缩或封装传输语法');

  const pixelElement = dataset.elements.x7fe00010;
  if (!pixelElement) throw new PreviewUnsupportedError('DICOM 实例不包含像素数据');
  const bytesPerPixel = bitsAllocated / 8;
  const count = rows * columns;
  if (pixelElement.length < count * bytesPerPixel) throw new PreviewUnsupportedError('DICOM 像素数据长度不完整');

  const signed = dataset.uint16('x00280103') === 1;
  const bigEndian = transferSyntax === '1.2.840.10008.1.2.2';
  const slope = firstNumber(dataset, 'x00281053') ?? 1;
  const intercept = firstNumber(dataset, 'x00281052') ?? 0;
  const values = new Float64Array(count);
  let minimum = Infinity;
  let maximum = -Infinity;

  for (let index = 0; index < count; index++) {
    const offset = pixelElement.dataOffset + index * bytesPerPixel;
    let value;
    if (bitsAllocated === 8) {
      value = signed ? (dataset.byteArray[offset] << 24 >> 24) : dataset.byteArray[offset];
    } else if (bigEndian) {
      value = dataset.byteArray[offset] * 256 + dataset.byteArray[offset + 1];
      if (signed && value >= 32768) value -= 65536;
    } else {
      value = dataset.byteArray[offset] + dataset.byteArray[offset + 1] * 256;
      if (signed && value >= 32768) value -= 65536;
    }
    value = value * slope + intercept;
    values[index] = value;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }

  const center = firstNumber(dataset, 'x00281050');
  const width = firstNumber(dataset, 'x00281051');
  const hasWindow = center != null && width != null && width > 0;
  const lower = hasWindow ? center - width / 2 : minimum;
  const upper = hasWindow ? center + width / 2 : maximum;
  const range = upper - lower || 1;
  const invert = photometric === 'MONOCHROME1';
  const pixels = Buffer.alloc(count);

  for (let index = 0; index < count; index++) {
    const normalized = Math.max(0, Math.min(1, (values[index] - lower) / range));
    pixels[index] = Math.round((invert ? 1 - normalized : normalized) * 255);
  }
  return { pixels, rows, columns };
}

export async function renderInstancePreview(studyUid, sopUid, maxSize = 512) {
  const buffer = await pacsStore.getInstanceBuffer(studyUid, sopUid);
  if (!buffer) return null;

  let dataset;
  try {
    dataset = dicomParser.parseDicom(new Uint8Array(buffer));
  } catch {
    throw new PreviewUnsupportedError('无法解析 DICOM 预览');
  }
  const source = normalizePixels(dataset);
  const limit = Math.max(64, Math.min(1024, Number(maxSize) || 512));
  const scale = Math.min(1, limit / Math.max(source.rows, source.columns));
  const width = Math.max(1, Math.round(source.columns * scale));
  const height = Math.max(1, Math.round(source.rows * scale));
  const pixels = Buffer.alloc(width * height);

  for (let y = 0; y < height; y++) {
    const sourceY = Math.min(source.rows - 1, Math.floor((y * source.rows) / height));
    for (let x = 0; x < width; x++) {
      const sourceX = Math.min(source.columns - 1, Math.floor((x * source.columns) / width));
      pixels[y * width + x] = source.pixels[sourceY * source.columns + sourceX];
    }
  }

  return { buffer: encodeGrayscalePng(pixels, width, height), width, height };
}
