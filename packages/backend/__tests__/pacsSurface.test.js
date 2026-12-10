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
import { surfaceRoot } from '#utils/surfaceStorage';
import { resolveSurfaceOptions } from '#services/PacsSurfaceService';
import { buildVolumeDicom, sphereValues, makeUid } from './fixtures/volumeDicom.js';
import {
  parseDataset,
  readSliceGeometry,
  decodeSliceHu,
  sortSlices,
  sliceSpacing,
  toGltfPositions,
  boundingBox,
  isForeignStructure,
  filterField,
  weldMesh,
  orientOutward,
  computeNormals,
  buildSurfaceMesh,
  SurfaceUnsupportedError,
} from '#services/pacs/surfaceGeometry.js';

const app = new Koa();
app.use(bodyParser());
app.use(pacsRouter.routes()).use(pacsRouter.allowedMethods());
const client = request(app.callback());

// supertest 不会把 model/gltf-binary 解析成二进制 body，需要显式指定解析器
const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const runId = `${Date.now()}.${process.pid}`;
const uidRoot = `1.2.826.0.1.3680043.10.543.${runId}`;
const username = `__pacs_surface_${runId.replaceAll('.', '_')}`;
let uidCounter = 0;
let testUserId = null;
let token = null;
const studyUids = new Set();

const nextUid = () => `${uidRoot}.${++uidCounter}`;
const authorized = (req) => req.set('Authorization', `Bearer ${token}`);

const AXIAL = [1, 0, 0, 0, 1, 0];
const SLICE_SPACING = 3.4;

// 生成一个球形体模序列：球心偏向患者左侧（lps +x），用于验证左右不镜像
function buildPhantomSeries({ slices = 8, rows = 32, cols = 32 } = {}) {
  const studyInstanceUid = nextUid();
  const seriesInstanceUid = nextUid();
  const buffers = [];
  for (let index = 0; index < slices; index++) {
    const values = sphereValues(rows, cols, {
      centerX: 22,
      centerY: 16,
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

beforeAll(async () => {
  await ensurePacsTables();
  testUserId = await EmployeeModel.create({
    username,
    name: 'PACS 表面重建测试账号',
    password: await hashPassword('123456'),
    role: 'admin',
    status: 1,
  });
  token = generateToken({ id: testUserId, username });
});

afterAll(async () => {
  await cleanupPacsTestData({ studyUids: [...studyUids], userId: testUserId });
  if (testUserId) await EmployeeModel.delete(testUserId);
  for (const uid of studyUids) {
    // 测试体模同样写入了真实 Orthanc，不删除会在检查列表里留下 Surface^Phantom 残留
    await PacsService.deleteStudy(uid).catch((error) => {
      console.warn(`[pacsSurface.test] Orthanc 测试数据清理失败 ${uid}:`, error.message);
    });
    await fs.rm(path.join(surfaceRoot, uid), { recursive: true, force: true });
  }
  await closePacsPool();
});

describe('表面重建纯函数', () => {
  it('按层面位置沿法向排序，缺失位置时退回 instanceNumber', () => {
    const geometries = [
      { imagePosition: [0, 0, 30], imageOrientation: AXIAL, instanceNumber: 3 },
      { imagePosition: [0, 0, 10], imageOrientation: AXIAL, instanceNumber: 1 },
      { imagePosition: [0, 0, 20], imageOrientation: AXIAL, instanceNumber: 2 },
    ];
    expect(sortSlices(geometries)).toEqual([1, 2, 0]);

    const withoutPosition = [
      { imagePosition: null, imageOrientation: null, instanceNumber: 3 },
      { imagePosition: null, imageOrientation: null, instanceNumber: 1 },
    ];
    expect(sortSlices(withoutPosition)).toEqual([1, 0]);
  });

  it('层距取相邻层 IPP 距离，而不是 SliceThickness 标签', () => {
    const geometries = [0, 1, 2].map((index) => ({
      imagePosition: [0, 0, index * SLICE_SPACING],
      imageOrientation: AXIAL,
    }));
    expect(sliceSpacing(geometries)).toBeCloseTo(SLICE_SPACING, 5);
    expect(sliceSpacing([{ imagePosition: [0, 0, 0], imageOrientation: AXIAL }])).toBeNull();
  });

  it('LPS → glTF 采用 x 取反、z→y、y 取反，避免左右镜像', () => {
    const positions = Float32Array.from([1, 2, 3]);
    const gltf = toGltfPositions(positions, [10, 20, 30], [2, 2, 5]);
    // lps = (10 + 1×2, 20 + 2×2, 30 + 3×5) = (12, 24, 45)
    expect(Array.from(gltf)).toEqual([-12, 45, -24]);
  });

  it('识别扫描床薄片与线状件，但不误伤正常骨块', () => {
    expect(isForeignStructure({ count: 100, min: [0, 0, 0], max: [1, 50, 0] })).toBe(true);
    expect(isForeignStructure({ count: 150, min: [0, 0, 0], max: [1, 1, 70] })).toBe(true);
    expect(isForeignStructure({ count: 5000, min: [0, 0, 0], max: [20, 20, 20] })).toBe(false);
  });

  it('清理场时剔除薄片、碎屑与悬空孤立结构，保留主体', () => {
    const dims = [40, 12, 12];
    const at = (x, y, z) => x + 40 * (y + 12 * z);
    const field = new Float32Array(40 * 12 * 12).fill(-1000);
    // 主体：中心 6×6×6 实心块
    for (let z = 3; z < 9; z++) {
      for (let y = 3; y < 9; y++) {
        for (let x = 17; x < 23; x++) field[at(x, y, z)] = 500;
      }
    }
    // 薄片：贴在 y=0 的单层板（长 40 体素，命中薄片判据）
    for (let z = 0; z < 12; z++) {
      for (let x = 0; x < 40; x++) field[at(x, 0, z)] = 500;
    }
    // 碎屑：单个体素
    field[at(39, 11, 11)] = 500;
    // 孤立块：与主体包围盒间距超过 5 个体素
    for (let z = 0; z < 3; z++) {
      for (let y = 9; y < 12; y++) {
        for (let x = 0; x < 3; x++) field[at(x, y, z)] = 500;
      }
    }

    const result = filterField(dims, field, { keepLargest: false });
    expect(result.stats.slabVoxels).toBe(480);
    expect(result.stats.debrisVoxels).toBe(1);
    expect(result.stats.isolatedVoxels).toBe(27);
    expect(result.field[at(20, 5, 5)]).toBe(500);
    expect(result.field[at(0, 0, 0)]).toBe(-1000);
    expect(result.field[at(1, 10, 1)]).toBe(-1000);
    expect(result.field[at(39, 11, 11)]).toBe(-1000);
  });

  it('keepLargest 只保留最大连通域（体表档剔除扫描床）', () => {
    const dims = [40, 12, 12];
    const at = (x, y, z) => x + 40 * (y + 12 * z);
    const field = new Float32Array(40 * 12 * 12).fill(-1000);
    // 主体：8×8×8 实心块（512 体素）
    for (let z = 2; z < 10; z++) {
      for (let y = 2; y < 10; y++) {
        for (let x = 16; x < 24; x++) field[at(x, y, z)] = 300;
      }
    }
    // 次块：4×4×4（64 体素），包围盒与主体重叠但 6 邻域不连通
    for (let z = 0; z < 4; z++) {
      for (let y = 8; y < 12; y++) {
        for (let x = 11; x < 15; x++) field[at(x, y, z)] = 300;
      }
    }

    const keepAll = filterField(dims, field, { keepLargest: false });
    expect(keepAll.field[at(12, 9, 1)]).toBe(300);

    const result = filterField(dims, field, { keepLargest: true });
    expect(result.field[at(20, 5, 5)]).toBe(300);
    expect(result.field[at(12, 9, 1)]).toBe(-1000);
    expect(result.stats.isolatedVoxels).toBe(64);
  });

  it('焊接重复顶点并保持三角形拓扑', () => {
    const positions = Float32Array.from([
      0, 0, 0, 1, 0, 0, 0, 1, 0,
      0, 0, 0, 1, 0, 0, 0, 1, 0,
    ]);
    const cells = Uint32Array.from([0, 1, 2, 3, 4, 5]);
    const welded = weldMesh(positions, cells);
    expect(welded.positions.length / 3).toBe(3);
    expect(Array.from(welded.cells)).toEqual([0, 1, 2, 0, 1, 2]);
  });

  it('按有符号体积统一三角形绕向', () => {
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const outward = Uint32Array.from([0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3]);
    const inward = Uint32Array.from([0, 2, 1, 0, 3, 1, 0, 3, 2, 1, 3, 2]);
    expect(orientOutward(positions, Uint32Array.from(outward))).toBe(false);
    expect(orientOutward(positions, Uint32Array.from(inward))).toBe(true);
    // 翻转后两个三角形应回到外向
    const flipped = Uint32Array.from(inward);
    orientOutward(positions, flipped);
    expect(flipped[1]).toBe(1);
  });

  it('面法线累加到顶点并归一化', () => {
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const normals = computeNormals(positions, Uint32Array.from([0, 1, 2]));
    expect(normals[2]).toBeCloseTo(1, 5);
    expect(normals[0]).toBeCloseTo(0, 5);
  });

  it('解码 HU 并读取层面几何', () => {
    const rows = 4;
    const cols = 4;
    const values = Float32Array.from({ length: 16 }, (_, index) => index * 10 - 1000);
    const buffer = buildVolumeDicom({
      studyInstanceUid: nextUid(),
      seriesInstanceUid: nextUid(),
      sopInstanceUid: nextUid(),
      rows,
      cols,
      values,
      imagePosition: [-12.5, 40, 7.5],
      imageOrientation: AXIAL,
      pixelSpacing: [0.5, 0.75],
      rescaleSlope: 2,
      rescaleIntercept: -1024,
    });
    const dataset = parseDataset(buffer);
    const geometry = readSliceGeometry(dataset);
    expect(geometry.rows).toBe(rows);
    expect(geometry.columns).toBe(cols);
    expect(geometry.spacingX).toBeCloseTo(0.5, 5);
    expect(geometry.spacingY).toBeCloseTo(0.75, 5);
    expect(geometry.imagePosition).toEqual([-12.5, 40, 7.5]);
    expect(geometry.imageOrientation).toEqual(AXIAL);

    const decoded = decodeSliceHu(dataset);
    for (let index = 0; index < 16; index++) {
      expect(decoded.values[index]).toBeCloseTo(values[index], 3);
    }
  });

  it('对合成体模重建出网格，且左右不镜像', () => {
    const phantom = buildPhantomSeries({ slices: 8, rows: 32, cols: 32 });
    const datasets = phantom.buffers.map(parseDataset);

    const skin = buildSurfaceMesh(datasets, { preset: 'skin', quality: 'high' });
    expect(skin.stats.triangles).toBeGreaterThan(0);
    expect(skin.stats.slices).toBe(8);
    expect(skin.stats.step).toBe(2);
    // 层距来自 IPP（3.4mm）而非 SliceThickness 标签（5mm）
    expect(skin.stats.spacing[2]).toBeCloseTo(SLICE_SPACING * 2, 3);

    const box = boundingBox(skin.positions);
    // 球心在 lps +x（患者左侧），转换后应整体落在 -x 一侧
    expect(box.max[0]).toBeLessThan(0);

    const bone = buildSurfaceMesh(datasets, { preset: 'bone', quality: 'normal' });
    expect(bone.stats.triangles).toBeGreaterThan(0);
    expect(bone.stats.level).toBe(200);
  });

  it('层数不足或预设非法时抛出可识别错误', () => {
    const phantom = buildPhantomSeries({ slices: 1, rows: 8, cols: 8 });
    const datasets = phantom.buffers.map(parseDataset);
    expect(() => buildSurfaceMesh(datasets, { preset: 'skin' })).toThrow(SurfaceUnsupportedError);
    const valid = buildPhantomSeries({ slices: 4, rows: 16, cols: 16 });
    expect(() => buildSurfaceMesh(valid.buffers.map(parseDataset), { preset: 'unknown' })).toThrow(
      SurfaceUnsupportedError
    );
  });

  it('预设与质量只接受白名单，原型链上的键不通过校验', () => {
    expect(resolveSurfaceOptions({})).toEqual({ preset: 'skin', quality: 'normal', refresh: false });
    expect(resolveSurfaceOptions({ preset: 'bone', quality: 'high', refresh: '1' })).toEqual({
      preset: 'bone',
      quality: 'high',
      refresh: true,
    });
    // 'toString' 存在于 Object.prototype，用 in 判断会误通过
    expect(resolveSurfaceOptions({ preset: 'toString', quality: 'constructor' })).toEqual({
      preset: 'skin',
      quality: 'normal',
      refresh: false,
    });

    const phantom = buildPhantomSeries({ slices: 4, rows: 16, cols: 16 });
    const datasets = phantom.buffers.map(parseDataset);
    expect(() => buildSurfaceMesh(datasets, { preset: 'toString' })).toThrow(SurfaceUnsupportedError);
    expect(() => buildSurfaceMesh(datasets, { quality: 'valueOf' })).toThrow(SurfaceUnsupportedError);
  });
});

describe('三维表面接口（端到端）', () => {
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

  it('未登录请求被拒绝', async () => {
    const response = await client.get(`/pacs/studies/${studyUid}/series/${seriesUid}/surface`);
    expect(response.body.code).toBe(0);
  });

  it('返回合法 GLB 并在二次请求命中缓存', async () => {
    const first = await authorized(client.get(`/pacs/studies/${studyUid}/series/${seriesUid}/surface`))
      .query({ preset: 'skin', quality: 'high' })
      .buffer(true)
      .parse(binaryParser);
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toContain('model/gltf-binary');
    expect(first.headers['x-surface-cache']).toBe('MISS');
    expect(first.headers['x-surface-triangles']).toBeDefined();
    const glb = first.body;
    expect(Buffer.isBuffer(glb)).toBe(true);
    expect(glb.length).toBe(Number(first.headers['content-length']));
    expect(glb.subarray(0, 4).toString('ascii')).toBe('glTF');
    expect(glb.readUInt32LE(4)).toBe(2); // glTF 版本
    expect(glb.readUInt32LE(8)).toBe(glb.length);

    const second = await authorized(client.get(`/pacs/studies/${studyUid}/series/${seriesUid}/surface`))
      .query({ preset: 'skin', quality: 'high' })
      .buffer(true)
      .parse(binaryParser);
    expect(second.status).toBe(200);
    expect(second.headers['x-surface-cache']).toBe('HIT');
    expect(second.body.length).toBe(glb.length);
  });

  it('骨窗预设返回独立缓存结果', async () => {
    const response = await authorized(client.get(`/pacs/studies/${studyUid}/series/${seriesUid}/surface`))
      .query({ preset: 'bone' });
    expect(response.status).toBe(200);
    expect(response.headers['x-surface-preset']).toBe('bone');
    expect(response.headers['x-surface-cache']).toBe('MISS');
  });

  it('序列不存在返回 404，层数不足返回 415', async () => {
    const missing = await authorized(client.get(`/pacs/studies/${studyUid}/series/${nextUid()}/surface`));
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe(0);

    const single = await authorized(client.get(`/pacs/studies/${studyUid}/series/${singleSliceSeriesUid}/surface`));
    expect(single.status).toBe(415);
    expect(single.body.code).toBe(0);
  });
});
