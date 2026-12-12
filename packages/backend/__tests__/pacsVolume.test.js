import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import Koa from 'koa';
import request from 'supertest';
import { bodyParser } from '@koa/bodyparser';
import pacsRouter from '../src/routes/pacs.js';
import { ensurePacsTables, cleanupPacsTestData, closePacsPool } from './helpers/pacsDb.js';
import EmployeeModel from '#models/EmployeeModel';
import { hashPassword } from '#utils/bcrypt';
import { generateToken } from '#utils/jwt';
import PacsService from '#services/PacsService';
import { volumeRoot } from '#utils/volumeStorage';
import { resolveVolumeOptions } from '#services/PacsVolumeService';
import { buildVolumeDicom, sphereValues } from './fixtures/volumeDicom.js';
import { parseDataset, SurfaceUnsupportedError } from '#services/pacs/surfaceGeometry.js';
import {
  readVolumeGeometry,
  planVolumeLayout,
  buildVolumeSamples,
  buildVolumeMeta,
  quantizeHu,
  encodeVolumePackage,
  decodeVolumePackage,
  VolumeFormatError,
} from '#services/pacs/volumeGeometry.js';

const app = new Koa();
app.use(bodyParser());
app.use(pacsRouter.routes()).use(pacsRouter.allowedMethods());
const client = request(app.callback());

// supertest 不会把 application/octet-stream 解析成二进制 body，需要显式指定解析器
const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const runId = `${Date.now()}.${process.pid}`;
const uidRoot = `1.2.826.0.1.3680043.10.543.${runId}`;
const username = `__pacs_volume_${runId.replaceAll('.', '_')}`;
let uidCounter = 0;
let testUserId = null;
let token = null;
const studyUids = new Set();

const nextUid = () => `${uidRoot}.${++uidCounter}`;
const authorized = (req) => req.set('Authorization', `Bearer ${token}`);

const AXIAL = [1, 0, 0, 0, 1, 0];
const SLICE_SPACING = 3.4;

// 球形体模：球心偏向患者左侧（lps +x），用于验证显示坐标不镜像
function buildPhantomSeries({ slices = 8, rows = 32, cols = 32 } = {}) {
  const studyInstanceUid = nextUid();
  const seriesInstanceUid = nextUid();
  const buffers = [];
  for (let index = 0; index < slices; index++) {
    const values = sphereValues(rows, cols, {
      centerX: Math.round(cols * 0.7),
      centerY: rows / 2,
      centerZ: (slices - 1) / 2,
      radius: 6,
      z: index,
    });
    buffers.push(
      buildVolumeDicom({
        studyInstanceUid,
        seriesInstanceUid,
        sopInstanceUid: nextUid(),
        instanceNumber: index + 1,
        rows,
        cols,
        values,
        imagePosition: [0, 0, index * SLICE_SPACING],
        imageOrientation: AXIAL,
        pixelSpacing: [1, 1],
      })
    );
  }
  return { studyInstanceUid, seriesInstanceUid, buffers };
}

const datasetsOf = (phantom) => phantom.buffers.map(parseDataset);

beforeAll(async () => {
  await ensurePacsTables();
  testUserId = await EmployeeModel.create({
    username,
    name: 'PACS 体数据测试账号',
    password: await hashPassword('123456'),
    role: 'admin',
    status: 1,
  });
  token = generateToken({ id: testUserId, username });
});

afterAll(async () => {
  await cleanupPacsTestData({ userId: testUserId });
  if (testUserId) await EmployeeModel.delete(testUserId);
  for (const uid of studyUids) {
    // 测试体模写入了真实 Orthanc，不删除会在检查列表里留下 Surface^Phantom 残留
    await PacsService.deleteStudy(uid).catch((error) => {
      console.warn(`[pacsVolume.test] Orthanc 测试数据清理失败 ${uid}:`, error.message);
    });
    await fs.rm(path.join(volumeRoot, uid), { recursive: true, force: true });
  }
  await closePacsPool();
});

describe('体数据纯函数', () => {
  it('按 PixelSpacing 行列语义读取间距，不被 spacingX/spacingY 命名误导', () => {
    const buffer = buildVolumeDicom({
      studyInstanceUid: nextUid(),
      seriesInstanceUid: nextUid(),
      sopInstanceUid: nextUid(),
      rows: 4,
      cols: 6,
      values: new Float32Array(24).fill(0),
      pixelSpacing: [0.5, 0.75],
    });
    const geometry = readVolumeGeometry(parseDataset(buffer));
    expect(geometry.rows).toBe(4);
    expect(geometry.columns).toBe(6);
    // PixelSpacing[0] 是行间距（y 方向），[1] 是列间距（x 方向）
    expect(geometry.rowSpacing).toBeCloseTo(0.5, 5);
    expect(geometry.columnSpacing).toBeCloseTo(0.75, 5);
  });

  it('按物理体素目标规划网格：不 z 上采样，质量档只影响 xy 步长', () => {
    const phantom = buildPhantomSeries({ slices: 8, rows: 32, cols: 32 });
    const datasets = datasetsOf(phantom);

    const normal = planVolumeLayout(datasets, 'normal');
    expect(normal.steps).toEqual([3, 3, 1]);
    expect(normal.dims).toEqual([11, 11, 8]);
    expect(normal.spacing[0]).toBeCloseTo(3, 5);
    expect(normal.spacing[2]).toBeCloseTo(SLICE_SPACING, 5);
    expect(normal.voxels).toBe(11 * 11 * 8);
    // 层距来自 IPP（3.4mm）而非 SliceThickness 标签（5mm）
    expect(normal.sourceSpacing[2]).toBeCloseTo(SLICE_SPACING, 5);

    const high = planVolumeLayout(datasets, 'high');
    expect(high.steps).toEqual([2, 2, 1]);
    expect(high.dims).toEqual([16, 16, 8]);
    expect(high.voxels).toBe(16 * 16 * 8);
  });

  it('边长超过 256 时自动加大步长，而不是截断尺寸', () => {
    const phantom = buildPhantomSeries({ slices: 2, rows: 800, cols: 800 });
    const layout = planVolumeLayout(datasetsOf(phantom), 'normal');
    expect(Math.max(...layout.dims)).toBeLessThanOrEqual(256);
    // 只把超限轴的步长抬到刚好合规（ceil(800/256)=4），不再整体 ×2 浪费分辨率
    expect(layout.steps[0]).toBe(4);
    expect(layout.dims[0]).toBe(200);
  });

  it('high 档在任何情况下都不比 normal 档更粗', () => {
    const compact = buildPhantomSeries({ slices: 8, rows: 32, cols: 32 });
    const small = datasetsOf(compact);
    expect(planVolumeLayout(small, 'high').voxels).toBeGreaterThan(
      planVolumeLayout(small, 'normal').voxels
    );

    // 超大 in-plane 场景两档都会顶到 maxEdge，此时精细档不能因步长翻倍反而更糊
    const wide = buildPhantomSeries({ slices: 2, rows: 800, cols: 800 });
    const datasets = datasetsOf(wide);
    expect(planVolumeLayout(datasets, 'high').voxels).toBeGreaterThanOrEqual(
      planVolumeLayout(datasets, 'normal').voxels
    );
  });

  it('层数不足、尺寸不一致或质量档非法时抛出可识别错误', () => {
    const single = buildPhantomSeries({ slices: 1, rows: 8, cols: 8 });
    expect(() => planVolumeLayout(datasetsOf(single), 'normal')).toThrow(SurfaceUnsupportedError);

    const mixed = buildPhantomSeries({ slices: 2, rows: 8, cols: 8 });
    const bigger = buildVolumeDicom({
      studyInstanceUid: mixed.studyInstanceUid,
      seriesInstanceUid: mixed.seriesInstanceUid,
      sopInstanceUid: nextUid(),
      instanceNumber: 3,
      rows: 16,
      cols: 16,
      values: new Float32Array(256).fill(0),
    });
    const datasets = [...datasetsOf(mixed), parseDataset(bigger)];
    expect(() => planVolumeLayout(datasets, 'normal')).toThrow(SurfaceUnsupportedError);

    const ok = datasetsOf(buildPhantomSeries({ slices: 4, rows: 8, cols: 8 }));
    expect(() => planVolumeLayout(ok, 'toString')).toThrow(SurfaceUnsupportedError);
    expect(() => planVolumeLayout(ok, 'valueOf')).toThrow(SurfaceUnsupportedError);
  });

  it('max-pooling 降采样保留 1 体素结构，量化端点与钳制正确', () => {
    const values = new Float32Array(6 * 6).fill(-1000);
    values[0] = 1000; // 左上角单个亮体素
    const studyInstanceUid = nextUid();
    const seriesInstanceUid = nextUid();
    const buffers = [0, 1].map((index) =>
      buildVolumeDicom({
        studyInstanceUid,
        seriesInstanceUid,
        sopInstanceUid: nextUid(),
        instanceNumber: index + 1,
        rows: 6,
        cols: 6,
        // 只有第一层带亮体素，用来区分 z 轴取层是否正确
        values: index === 0 ? values : new Float32Array(6 * 6).fill(-1000),
        imagePosition: [0, 0, index * SLICE_SPACING],
        imageOrientation: AXIAL,
      })
    );
    const datasets = buffers.map(parseDataset);
    const layout = planVolumeLayout(datasets, 'normal');
    expect(layout.dims).toEqual([2, 2, 2]);
    const samples = buildVolumeSamples(datasets, layout);
    expect(samples.length).toBe(8);
    expect(samples[0]).toBe(quantizeHu(1000));
    expect(samples[1]).toBe(quantizeHu(-1000));
    expect(samples[4]).toBe(quantizeHu(-1000));

    expect(quantizeHu(-1024)).toBe(0);
    expect(quantizeHu(1600)).toBe(255);
    expect(quantizeHu(5000)).toBe(255);
    expect(quantizeHu(-5000)).toBe(0);
    expect(quantizeHu(Number.NaN)).toBe(0);
  });

  it('元数据给出显示坐标轴与角点，球心在患者左侧时整块体积落在 -x 一侧', () => {
    const phantom = buildPhantomSeries({ slices: 8, rows: 32, cols: 32 });
    const datasets = datasetsOf(phantom);
    const layout = planVolumeLayout(datasets, 'normal');
    const meta = buildVolumeMeta(datasets, layout, { modality: 'CT' });

    // LPS (x,y,z) → 显示 (-x, z, -y)
    const expectVector = (actual, expected) =>
      expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 6));
    expectVector(meta.axisX, [-1, 0, 0]);
    expectVector(meta.axisY, [0, 0, -1]);
    expectVector(meta.axisZ, [0, 1, 0]);
    expect(meta.dtype).toBe('u8');
    expect(meta.aggregate).toBe('max');
    expect(meta.slices).toBe(8);

    // 角点 + 半个体素 = 首层体素中心，即 toDisplay(IPP)
    const samples = buildVolumeSamples(datasets, layout);
    let brightest = 0;
    let brightestX = 0;
    for (let index = 0; index < samples.length; index++) {
      if (samples[index] > brightest) {
        brightest = samples[index];
        brightestX = index % meta.dims[0];
      }
    }
    const worldX =
      meta.origin[0] + meta.axisX[0] * (brightestX + 0.5) * meta.spacing[0];
    expect(brightest).toBe(quantizeHu(1000));
    expect(worldX).toBeLessThan(0);

    // 体积盒中心：x/z 归零、y 为头侧（LPS z → 显示 +y）
    const center = [0, 1, 2].map(
      (axis) =>
        meta.origin[axis] +
        (meta.axisX[axis] * meta.spacing[0] * meta.dims[0] +
          meta.axisY[axis] * meta.spacing[1] * meta.dims[1] +
          meta.axisZ[axis] * meta.spacing[2] * meta.dims[2]) /
          2
    );
    // 包围盒中心应接近真实图像中心（ceil 取整会在末端多出 <1 个源体素的外扩）
    const expectedCenter = [
      -((32 - 1) / 2), // 列索引沿 lps +x，显示后取反
      ((8 - 1) / 2) * SLICE_SPACING, // 头侧朝 +y
      -((32 - 1) / 2), // 行索引沿 lps +y，显示后取反到 -z
    ];
    expectedCenter.forEach((value, axis) => {
      expect(Math.abs(center[axis] - value)).toBeLessThan(1);
    });
  });

  it('PACSVOL1 编码/解码往返，篡改任一环节必抛', () => {
    const phantom = buildPhantomSeries({ slices: 4, rows: 16, cols: 16 });
    const datasets = datasetsOf(phantom);
    const layout = planVolumeLayout(datasets, 'normal');
    const meta = buildVolumeMeta(datasets, layout, { modality: 'CT' });
    const samples = buildVolumeSamples(datasets, layout);
    const pack = encodeVolumePackage(meta, samples);

    expect(pack.subarray(0, 8).toString('ascii')).toBe('PACSVOL1');
    expect(pack.readUInt32LE(8)).toBeGreaterThan(0);
    expect(pack.length).toBe(12 + pack.readUInt32LE(8) + samples.length);

    const decoded = decodeVolumePackage(pack);
    expect(decoded.meta.dims).toEqual(meta.dims);
    expect(decoded.data.length).toBe(samples.length);
    expect(Buffer.compare(Buffer.from(decoded.data), Buffer.from(samples))).toBe(0);

    // magic 篡改
    const badMagic = Buffer.from(pack);
    badMagic.write('PACSVOL2', 0, 'ascii');
    expect(() => decodeVolumePackage(badMagic)).toThrow(VolumeFormatError);

    // payload 截断
    expect(() => decodeVolumePackage(pack.subarray(0, pack.length - 4))).toThrow(VolumeFormatError);

    // 长度不足
    expect(() => decodeVolumePackage(pack.subarray(0, 8))).toThrow(VolumeFormatError);

    // 版本不符
    expect(() => encodeVolumePackage({ ...meta, version: 2 }, samples)).toThrow(VolumeFormatError);
    // 体素数据长度与 dims 不符
    expect(() => encodeVolumePackage(meta, samples.subarray(1))).toThrow(VolumeFormatError);
    // dims 非正
    expect(() => encodeVolumePackage({ ...meta, dims: [0, 1, 1] }, samples)).toThrow(VolumeFormatError);
    // 非法 JSON 元数据
    const brokenJson = Buffer.from(pack);
    brokenJson.write('{oops', 12, 'utf8');
    expect(() => decodeVolumePackage(brokenJson)).toThrow(VolumeFormatError);
  });

  it('质量档只接受白名单，原型链上的键回落 normal', () => {
    expect(resolveVolumeOptions({})).toEqual({ quality: 'normal', refresh: false });
    expect(resolveVolumeOptions({ quality: 'high', refresh: '1' })).toEqual({
      quality: 'high',
      refresh: true,
    });
    expect(resolveVolumeOptions({ quality: 'toString', refresh: 'false' })).toEqual({
      quality: 'normal',
      refresh: false,
    });
  });
});

describe('体数据接口（端到端）', () => {
  let studyUid = null;
  let seriesUid = null;
  let singleSliceSeriesUid = null;

  beforeAll(async () => {
    const phantom = buildPhantomSeries({ slices: 8, rows: 32, cols: 32 });
    studyUid = phantom.studyInstanceUid;
    seriesUid = phantom.seriesInstanceUid;
    studyUids.add(studyUid);
    for (const buffer of phantom.buffers) await PacsService.store(buffer);

    // 单层序列：用于验证层数不足的 415
    singleSliceSeriesUid = nextUid();
    const single = buildVolumeDicom({
      studyInstanceUid: studyUid,
      seriesInstanceUid: singleSliceSeriesUid,
      sopInstanceUid: nextUid(),
      rows: 8,
      cols: 8,
      values: new Float32Array(64).fill(0),
    });
    await PacsService.store(single);
  });

  const fetchVolume = (sid, query) =>
    authorized(client.get(`/pacs/studies/${studyUid}/series/${sid}/volume`))
      .query(query)
      .buffer(true)
      .parse(binaryParser);

  it('未登录请求被拒绝', async () => {
    const response = await client.get(`/pacs/studies/${studyUid}/series/${seriesUid}/volume`);
    expect(response.body.code).toBe(0);
  });

  it('返回合法 PACSVOL1 包并在二次请求命中缓存', async () => {
    const first = await fetchVolume(seriesUid, { quality: 'normal' });
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toContain('application/octet-stream');
    expect(first.headers['x-volume-cache']).toBe('MISS');

    const pack = first.body;
    expect(Buffer.isBuffer(pack)).toBe(true);
    expect(pack.length).toBe(Number(first.headers['content-length']));
    expect(pack.subarray(0, 8).toString('ascii')).toBe('PACSVOL1');

    const metaLength = pack.readUInt32LE(8);
    const meta = JSON.parse(pack.subarray(12, 12 + metaLength).toString('utf8'));
    expect(meta.version).toBe(1);
    expect(meta.dtype).toBe('u8');
    expect(meta.quality).toBe('normal');
    expect(meta.dims).toEqual([11, 11, 8]);
    expect(pack.length).toBe(12 + metaLength + meta.dims[0] * meta.dims[1] * meta.dims[2]);
    expect(first.headers['x-volume-dims']).toBe('11x11x8');
    expect(first.headers['x-volume-quality']).toBe('normal');

    const second = await fetchVolume(seriesUid, { quality: 'normal' });
    expect(second.status).toBe(200);
    expect(second.headers['x-volume-cache']).toBe('HIT');
    expect(second.body.length).toBe(pack.length);
    expect(Buffer.compare(second.body, pack)).toBe(0);
  });

  it('不同质量档各自独立缓存，refresh 强制重建', async () => {
    const high = await fetchVolume(seriesUid, { quality: 'high' });
    expect(high.status).toBe(200);
    expect(high.headers['x-volume-cache']).toBe('MISS');
    expect(high.headers['x-volume-dims']).toBe('16x16x8');

    const refreshed = await fetchVolume(seriesUid, { quality: 'normal', refresh: '1' });
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers['x-volume-cache']).toBe('MISS');
  });

  it('quality 非法时回落 normal，不返回 4xx', async () => {
    const response = await fetchVolume(seriesUid, { quality: 'toString' });
    expect(response.status).toBe(200);
    expect(response.headers['x-volume-quality']).toBe('normal');
    expect(response.headers['x-volume-cache']).toBe('HIT');
  });

  it('序列不存在返回 404，层数不足返回 415', async () => {
    const missing = await authorized(
      client.get(`/pacs/studies/${studyUid}/series/${nextUid()}/volume`)
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe(0);

    const single = await fetchVolume(singleSliceSeriesUid, {});
    expect(single.status).toBe(415);
  });
});
