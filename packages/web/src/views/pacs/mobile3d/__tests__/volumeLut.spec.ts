import { describe, expect, it } from "vitest";
import { LUT_SIZE, buildVolumeLut, clampWindow, normalizeDomain, presetMipThreshold, volumeWindowRange, windowScalarRange } from "../volumeLut";

const DOMAIN = { huMin: -1024, huMax: 1600 };

// HU → LUT 下标（线性量化），用于按 HU 断言颜色/不透明度
function indexAt(hu: number, size = LUT_SIZE, domain = DOMAIN): number {
  const t = (hu - domain.huMin) / (domain.huMax - domain.huMin);
  return Math.round(Math.min(1, Math.max(0, t)) * (size - 1));
}

function alphaAt(lut: Uint8Array, hu: number, size = LUT_SIZE): number {
  return (lut[indexAt(hu, size) * 4 + 3] as number) / 255;
}

function rgbAt(lut: Uint8Array, hu: number): number[] {
  const offset = indexAt(hu) * 4;
  return [lut[offset] as number, lut[offset + 1] as number, lut[offset + 2] as number];
}

describe("传递函数 → LUT", () => {
  it("每档都是 256×4 的 RGBA 表，尺寸参数可覆盖", () => {
    expect(buildVolumeLut("bone", DOMAIN).byteLength).toBe(LUT_SIZE * 4);
    expect(buildVolumeLut("vessel", DOMAIN, 64).byteLength).toBe(64 * 4);
  });

  it("骨骼档：260HU 以下全透明，600HU 起跳、1000HU 接近 0.9", () => {
    const lut = buildVolumeLut("bone", DOMAIN);
    expect(alphaAt(lut, -1000)).toBe(0);
    expect(alphaAt(lut, 200)).toBe(0);
    expect(alphaAt(lut, 600)).toBeCloseTo(0.55, 1);
    expect(alphaAt(lut, 1000)).toBeCloseTo(0.9, 1);
  });

  it("骨骼档：致密骨接近白色", () => {
    const lut = buildVolumeLut("bone", DOMAIN);
    for (const channel of rgbAt(lut, 1200)) expect(channel).toBeGreaterThan(240);
  });

  it("血管档是带通：400HU 显影，460HU 以上归零避免叠成实心骨架", () => {
    const lut = buildVolumeLut("vessel", DOMAIN);
    expect(alphaAt(lut, 400)).toBeCloseTo(0.9, 1);
    expect(alphaAt(lut, 700)).toBe(0);
    expect(alphaAt(lut, 1200)).toBe(0);
  });

  it("软组织档：-100HU 起跳，空气仍全透明", () => {
    const lut = buildVolumeLut("soft", DOMAIN);
    expect(alphaAt(lut, -1000)).toBe(0);
    expect(alphaAt(lut, 60)).toBeCloseTo(0.32, 1);
  });

  it("MIP 复用骨骼档的传递函数", () => {
    expect(buildVolumeLut("mip", DOMAIN)).toEqual(buildVolumeLut("bone", DOMAIN));
  });

  it("未知预设回落骨骼档，不会整表变黑", () => {
    expect(buildVolumeLut("unknown-preset", DOMAIN)).toEqual(buildVolumeLut("bone", DOMAIN));
  });
});

describe("窗宽窗位", () => {
  it("未调窗时采样区间覆盖全域", () => {
    expect(windowScalarRange(DOMAIN, null)).toEqual({ lo: 0, hi: 1 });
    expect(windowScalarRange(DOMAIN, undefined)).toEqual({ lo: 0, hi: 1 });
    expect(windowScalarRange(DOMAIN, { center: 300, width: 0 })).toEqual({ lo: 0, hi: 1 });
  });

  it("收窄窗口后有效区间变窄，且落在全域内", () => {
    const range = windowScalarRange(DOMAIN, { center: 300, width: 400 });
    // (-1024 → 0) ~ (-1024 → 1) 线性映射：100HU ≈ 0.4284，500HU ≈ 0.5809
    expect(range.lo).toBeCloseTo(100 / 2624 + 1024 / 2624, 4);
    expect(range.hi).toBeCloseTo((500 + 1024) / 2624, 4);
    expect(range.hi - range.lo).toBeLessThan(0.2);
    expect(range.lo).toBeGreaterThanOrEqual(0);
    expect(range.hi).toBeLessThanOrEqual(1);
  });

  it("窗口超出 HU 域时被钳制到域内", () => {
    const range = windowScalarRange(DOMAIN, { center: 9000, width: 100 });
    expect(range.lo).toBeGreaterThan(0.9);
    expect(range.hi).toBeLessThanOrEqual(1);
  });

  it("clampWindow 收紧宽度与中心，非法宽度视为不调窗", () => {
    expect(clampWindow({ center: 5000, width: 99999 }, DOMAIN)).toEqual({ center: 288, width: 2624 });
    expect(clampWindow({ center: 0, width: -1 }, DOMAIN)).toBeNull();
    expect(clampWindow({ center: Number.NaN, width: 100 }, DOMAIN)).toBeNull();
    expect(clampWindow(undefined, DOMAIN)).toBeNull();
  });

  it("滑杆范围与 HU 域一致", () => {
    expect(volumeWindowRange(DOMAIN)).toEqual({ minCenter: -1024, maxCenter: 1600, minWidth: 1, maxWidth: 2624 });
  });
});

describe("域与 MIP 阈值", () => {
  it("非法域回落默认 HU 范围，倒置域自动修正", () => {
    expect(normalizeDomain(undefined)).toEqual(DOMAIN);
    expect(normalizeDomain({ huMin: 100, huMax: 50 })).toEqual({ huMin: 100, huMax: 101 });
    expect(normalizeDomain({ huMin: Number.NaN, huMax: 800 })).toEqual({ huMin: -1024, huMax: 800 });
  });

  it("MIP 阈值取不透明度曲线第一个非零点并归一化", () => {
    // 骨骼曲线首个非零点 300HU → (300 + 1024) / 2624
    expect(presetMipThreshold("bone", DOMAIN)).toBeCloseTo(1324 / 2624, 4);
    // 血管曲线首个非零点 240HU
    expect(presetMipThreshold("vessel", DOMAIN)).toBeCloseTo(1264 / 2624, 4);
  });
});
