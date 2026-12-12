import { describe, expect, it } from "vitest";
import {
  VOLUME_MAGIC,
  computeDisplayBox,
  describeVolumeDims,
  isVolumePackage,
  parseVolumePackage,
  parseVolumeQuery,
  resolveVolumePreset,
  resolveVolumeQuality
} from "../pacsVolume";

// 与后端 volumeGeometry.js 一致的元数据样板；dims 4×4×2、spacing 1/1/2 便于手算包围盒
const BASE_META = {
  version: 1,
  dtype: "u8",
  dims: [4, 4, 2],
  spacing: [1, 1, 2],
  origin: [-2, 0, 2],
  axisX: [-1, 0, 0],
  axisY: [0, 0, -1],
  axisZ: [0, 1, 0],
  huMin: -1024,
  huMax: 1600,
  slices: 2,
  steps: [1, 1, 1],
  quality: "normal",
  modality: "CT",
  aggregate: "max"
};

function encode(meta: Record<string, unknown> = BASE_META, payload = new Uint8Array(32)): ArrayBuffer {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const buffer = new ArrayBuffer(12 + metaBytes.byteLength + payload.byteLength);
  const bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode(VOLUME_MAGIC), 0);
  new DataView(buffer).setUint32(8, metaBytes.byteLength, true);
  bytes.set(metaBytes, 12);
  bytes.set(payload, 12 + metaBytes.byteLength);
  return buffer;
}

function expectMessage(action: () => unknown, message: string) {
  expect(action).toThrow(message);
}

describe("体数据包解析", () => {
  it("合法包按 magic 识别并切出 meta 与 payload", () => {
    const buffer = encode();
    expect(isVolumePackage(buffer)).toBe(true);

    const parsed = parseVolumePackage(buffer);
    expect(parsed.meta.dims).toEqual([4, 4, 2]);
    expect(parsed.meta.quality).toBe("normal");
    expect(parsed.data.byteLength).toBe(32);
    expect(parsed.metaLength).toBeGreaterThan(0);
    expect(parsed.data[0]).toBe(0);
  });

  it("非体数据包（后端 JSON 错误体）不会被误判", () => {
    const json = new TextEncoder().encode('{"code":0,"data":null,"msg":"序列层厚不均"}');
    expect(isVolumePackage(json)).toBe(false);
    expectMessage(() => parseVolumePackage(json), "接口未返回合法的体数据包");
  });

  it("长度不足 12 字节直接拒绝", () => {
    expect(isVolumePackage(new Uint8Array(8))).toBe(false);
    expectMessage(() => parseVolumePackage(new Uint8Array(8)), "体数据包长度不足");
  });

  it("元数据长度越界时报错", () => {
    const buffer = encode();
    new DataView(buffer).setUint32(8, 4096, true);
    expectMessage(() => parseVolumePackage(buffer), "体数据包元数据长度越界");
  });

  it("元数据不是 JSON 时报错", () => {
    const buffer = new ArrayBuffer(16);
    const bytes = new Uint8Array(buffer);
    bytes.set(new TextEncoder().encode(VOLUME_MAGIC), 0);
    new DataView(buffer).setUint32(8, 4, true);
    bytes.set(new TextEncoder().encode("oops"), 12);
    expectMessage(() => parseVolumePackage(buffer), "体数据包元数据不是合法 JSON");
  });

  it("版本与数据类型白名单", () => {
    expectMessage(() => parseVolumePackage(encode({ ...BASE_META, version: 2 })), "体数据包版本不受支持");
    expectMessage(() => parseVolumePackage(encode({ ...BASE_META, dtype: "u16" })), "体数据包数据类型不受支持");
  });

  it("dims 非正整数时报错", () => {
    expectMessage(() => parseVolumePackage(encode({ ...BASE_META, dims: [4, 0, 2] })), "体数据包尺寸不合法");
    expectMessage(() => parseVolumePackage(encode({ ...BASE_META, dims: [4, 4] })), "体数据包尺寸不合法");
  });

  it("payload 长度与 dims 不一致时报错", () => {
    expectMessage(() => parseVolumePackage(encode(BASE_META, new Uint8Array(31))), "体数据包长度与尺寸不一致");
  });
});

describe("显示包围盒", () => {
  it("边长取 dims×spacing，中心沿轴向量偏移半个包围盒", () => {
    const { center, size } = computeDisplayBox(BASE_META as never);
    expect(size).toEqual({ x: 4, y: 4, z: 4 });
    // origin(-2,0,2) + (axisX*4 + axisY*4 + axisZ*4)/2 = (-4,2,0)
    expect(center.x).toBeCloseTo(-4, 6);
    expect(center.y).toBeCloseTo(2, 6);
    expect(center.z).toBeCloseTo(0, 6);
  });

  it("患者左侧（LPS x 负）映射到显示 x 负，与 GLB 页面相机同向", () => {
    const { center } = computeDisplayBox(BASE_META as never);
    expect(center.x).toBeLessThan(0);
  });

  it("缺少轴向量时抛可读错误", () => {
    const meta = { ...BASE_META, axisZ: [0, 1] };
    expectMessage(() => computeDisplayBox(meta as never), "体数据包缺少 axisZ 字段");
  });
});

describe("参数白名单与文案", () => {
  it("预设与质量档未知值一律回落默认", () => {
    expect(resolveVolumePreset("vessel")).toBe("vessel");
    expect(resolveVolumePreset("toString")).toBe("bone");
    expect(resolveVolumePreset(null)).toBe("bone");
    expect(resolveVolumeQuality("high")).toBe("high");
    expect(resolveVolumeQuality("constructor")).toBe("normal");
    expect(resolveVolumeQuality(undefined)).toBe("normal");
  });

  it("解析查询参数并抹掉首尾空白", () => {
    expect(parseVolumeQuery("?studyUid=%201.2.3%20&seriesUid=4.5.6&preset=mip&quality=high")).toEqual({
      studyUid: "1.2.3",
      seriesUid: "4.5.6",
      preset: "mip",
      quality: "high"
    });
    expect(parseVolumeQuery("")).toEqual({ studyUid: "", seriesUid: "", preset: "bone", quality: "normal" });
  });

  it("维度文案带体素单位", () => {
    expect(describeVolumeDims(BASE_META as never)).toBe("4×4×2 体素");
  });
});
