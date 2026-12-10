import { describe, expect, it } from "vitest";
import {
  CT_BONE_VRT_PRESET,
  DEFAULT_VOLUME_3D_PRESET_ID,
  VOLUME_3D_PRESET_OPTIONS,
  resolveVolume3DPreset,
  resolveVolumeVrtPreset
} from "../pacsVolumePresets";

// Cornerstone 把这些字段写成 "点数 x1 y1 [y2 y3] x2 ..." 的字符串，点数写错整条曲线会静默错位，
// 因此这里按它 applyPreset 的解析方式校验格式与关键阈值。
function assertWellFormed(raw: string, stride: number) {
  const values = raw.split(" ").map(Number);
  const count = values[0]!;
  const body = values.slice(1);
  expect(Number.isInteger(count)).toBe(true);
  expect(body.length).toBe(count * stride);
  expect(body.some(Number.isNaN)).toBe(false);
  const xs = body.filter((_, index) => index % stride === 0);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  expect(new Set(xs).size).toBe(xs.length);
}

describe("CT_BONE_VRT_PRESET", () => {
  it("符合 Cornerstone 预设字段格式", () => {
    assertWellFormed(CT_BONE_VRT_PRESET.colorTransfer, 4);
    assertWellFormed(CT_BONE_VRT_PRESET.scalarOpacity, 2);
    // gradientOpacity 是例外：applyPreset 只取声明值后的 4 个数（最小/最大梯度值与不透明度）
    const gradient = CT_BONE_VRT_PRESET.gradientOpacity.split(" ").map(Number);
    expect(gradient).toHaveLength(5);
    expect(gradient.slice(1).every((value) => Number.isFinite(value))).toBe(true);
    expect(CT_BONE_VRT_PRESET.name).toBeTruthy();
  });

  it("阈值以下（软组织/脂肪/空气）不透明度为 0，保证看不到红雾", () => {
    const values = CT_BONE_VRT_PRESET.scalarOpacity.split(" ").map(Number).slice(1);
    const points: Array<[number, number]> = [];
    for (let index = 0; index < values.length; index += 2) points.push([values[index]!, values[index + 1]!]);
    const belowThreshold = points.filter(([hu]) => hu <= 200);
    expect(belowThreshold.length).toBeGreaterThan(0);
    belowThreshold.forEach(([, opacity]) => expect(opacity).toBe(0));
    // 骨皮质（500HU 以上）必须够实，否则仍会被看穿
    const cortical = points.find(([hu]) => hu >= 500)?.[1] ?? 0;
    expect(cortical).toBeGreaterThanOrEqual(0.5);
  });

  it("不透明度取值在 [0,1] 区间", () => {
    const values = CT_BONE_VRT_PRESET.scalarOpacity.split(" ").map(Number).slice(1);
    values
      .filter((_, index) => index % 2 === 1)
      .forEach((opacity) => {
        expect(opacity).toBeGreaterThanOrEqual(0);
        expect(opacity).toBeLessThanOrEqual(1);
      });
  });
});

describe("resolveVolumeVrtPreset", () => {
  it("CT 走所选档位，缺省为骨骼预设", () => {
    expect(resolveVolumeVrtPreset("CT")).toBe(CT_BONE_VRT_PRESET);
    expect(resolveVolumeVrtPreset("ct", "bone")).toBe(CT_BONE_VRT_PRESET);
    expect(resolveVolumeVrtPreset("CT", "soft")).not.toBe(CT_BONE_VRT_PRESET);
  });

  it("MR 沿用内置 MR-Default，其他模态不预设", () => {
    expect(resolveVolumeVrtPreset("MR")).toBe("MR-Default");
    expect(resolveVolumeVrtPreset("US")).toBeUndefined();
    expect(resolveVolumeVrtPreset("")).toBeUndefined();
  });

  it("未知档位回落到骨骼，避免非法值让 3D 变空白", () => {
    expect(resolveVolumeVrtPreset("CT", "nope")).toBe(CT_BONE_VRT_PRESET);
  });
});

describe("VOLUME_3D_PRESET_OPTIONS", () => {
  it("四档齐全且 id 唯一、文案非空", () => {
    expect(VOLUME_3D_PRESET_OPTIONS.map((option) => option.id)).toEqual(["bone", "soft", "vessel", "mip"]);
    expect(new Set(VOLUME_3D_PRESET_OPTIONS.map((option) => option.preset.name)).size).toBe(VOLUME_3D_PRESET_OPTIONS.length);
    VOLUME_3D_PRESET_OPTIONS.forEach((option) => {
      expect(option.label).toBeTruthy();
      expect(option.hint).toBeTruthy();
    });
  });

  it("只有 MIP 档走最大密度投影（其余必须显式 composite 才能切回来）", () => {
    expect(VOLUME_3D_PRESET_OPTIONS.filter((option) => option.blendMode === "mip").map((option) => option.id)).toEqual(["mip"]);
  });

  it("每档曲线格式合法，且不透明度在区间内、存在足够实心的峰值", () => {
    VOLUME_3D_PRESET_OPTIONS.forEach((option) => {
      assertWellFormed(option.preset.colorTransfer, 4);
      assertWellFormed(option.preset.scalarOpacity, 2);
      // 血管档故意让骨质部分降温，所以不要求全程单调，只校验取值范围与峰值高度
      const values = option.preset.scalarOpacity.split(" ").map(Number).slice(1);
      const opacities = values.filter((_, index) => index % 2 === 1);
      opacities.forEach((opacity) => {
        expect(opacity).toBeGreaterThanOrEqual(0);
        expect(opacity).toBeLessThanOrEqual(1);
      });
      expect(Math.max(...opacities)).toBeGreaterThanOrEqual(0.4);
    });
  });
});

describe("resolveVolume3DPreset", () => {
  it("识别合法 id，未知/空值回落默认骨骼档", () => {
    expect(resolveVolume3DPreset("mip").id).toBe("mip");
    expect(resolveVolume3DPreset("vessel").id).toBe("vessel");
    expect(resolveVolume3DPreset(undefined).id).toBe(DEFAULT_VOLUME_3D_PRESET_ID);
    expect(resolveVolume3DPreset("bad").id).toBe(DEFAULT_VOLUME_3D_PRESET_ID);
  });
});
