import { describe, expect, it } from "vitest";
import { CT_BONE_VRT_PRESET, resolveVolumeVrtPreset } from "../pacsVolumePresets";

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
  it("CT 用骨骼预设，MR 沿用内置 MR-Default，其他模态不预设", () => {
    expect(resolveVolumeVrtPreset("CT")).toBe(CT_BONE_VRT_PRESET);
    expect(resolveVolumeVrtPreset("ct")).toBe(CT_BONE_VRT_PRESET);
    expect(resolveVolumeVrtPreset("MR")).toBe("MR-Default");
    expect(resolveVolumeVrtPreset("US")).toBeUndefined();
    expect(resolveVolumeVrtPreset("")).toBeUndefined();
  });
});
