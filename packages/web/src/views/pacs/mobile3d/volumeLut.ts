// 传递函数 → RGBA LUT：把桌面端 `pacsVolumePresets.ts` 的颜色/不透明度曲线解析成 256×4 查找表。
// 后端只出体素，预设与窗宽窗位都在 GPU 侧完成，因此切预设不需要重新请求。
// 曲线坐标单位是 HU；本模块保持纯函数，便于单测（不依赖 three / WebGL）。

import { VOLUME_3D_PRESET_OPTIONS } from "@/views/admin/pacs/pacsVolumePresets";
import { resolveVolumePreset, type VolumePreset } from "@/stores/pacsVolume";

export interface VolumeDomain {
  huMin: number;
  huMax: number;
}

export interface VolumeWindow {
  center: number;
  width: number;
}

export const LUT_SIZE = 256;

interface TransferStop {
  x: number;
  values: number[];
}

/**
 * 解析 Cornerstone 风格的传递函数字符串：`点数 x0 v0... x1 v1...`。
 * stride=3 为颜色（r g b），stride=1 为不透明度。
 * 首值是点数声明，控制点不足或非法时按已解析部分截断，避免整表变黑。
 */
export function parseTransferFunction(text: string, stride: number): TransferStop[] {
  const numbers = String(text ?? "")
    .trim()
    .split(/\s+/)
    .map(Number);
  const declared = Number.isFinite(numbers[0]) ? Math.floor(numbers[0] as number) : 0;
  const stops: TransferStop[] = [];

  for (let index = 0; index < declared; index++) {
    const base = 1 + index * (stride + 1);
    const x = numbers[base];
    if (!Number.isFinite(x)) break;
    const values = numbers.slice(base + 1, base + 1 + stride);
    if (values.length < stride || values.some((value) => !Number.isFinite(value))) break;
    stops.push({ x: x as number, values });
  }

  stops.sort((a, b) => a.x - b.x);
  return stops;
}

// 分段线性采样：超出首尾控制点即取端点值（与 Cornerstone 的 TF 行为一致）
function sampleStop(stops: TransferStop[], hu: number, stride: number): number[] {
  const fallback = new Array<number>(stride).fill(0);
  if (stops.length === 0) return fallback;
  const first = stops[0] as TransferStop;
  if (hu <= first.x) return first.values;
  const last = stops[stops.length - 1] as TransferStop;
  if (hu >= last.x) return last.values;

  for (let index = 1; index < stops.length; index++) {
    const right = stops[index] as TransferStop;
    const left = stops[index - 1] as TransferStop;
    if (hu <= right.x) {
      const span = right.x - left.x || 1;
      const t = (hu - left.x) / span;
      return left.values.map((value, axis) => value + ((right.values[axis] as number) - value) * t);
    }
  }
  return last.values;
}

const clamp255 = (value: number): number => {
  const scaled = Math.round(value * 255);
  if (!Number.isFinite(scaled) || scaled < 0) return 0;
  return scaled > 255 ? 255 : scaled;
};

export function normalizeDomain(domain: Partial<VolumeDomain> | undefined): VolumeDomain {
  const huMin = Number.isFinite(domain?.huMin) ? (domain?.huMin as number) : -1024;
  const rawMax = Number.isFinite(domain?.huMax) ? (domain?.huMax as number) : 1600;
  const huMax = rawMax > huMin ? rawMax : huMin + 1;
  return { huMin, huMax };
}

/**
 * 窗宽窗位收窄有效区间：中心钳制到域内，宽度不超过域宽。
 * 传入非法值（width<=0 / NaN）视为不调窗，返回 null。
 */
export function clampWindow(window: Partial<VolumeWindow> | undefined, domain: VolumeDomain): VolumeWindow | null {
  if (!window) return null;
  const width = Number(window.width);
  if (!Number.isFinite(width) || width <= 0) return null;
  const center = Number(window.center);
  if (!Number.isFinite(center)) return null;

  const domainWidth = domain.huMax - domain.huMin;
  const safeWidth = Math.min(width, domainWidth);
  const half = safeWidth / 2;
  const safeCenter = Math.min(domain.huMax - half, Math.max(domain.huMin + half, center));
  return { center: safeCenter, width: safeWidth };
}

/** 窗宽窗位滑杆的取值范围（保证窗口始终落在体数据 HU 域内）。 */
export function volumeWindowRange(domain: VolumeDomain): { minCenter: number; maxCenter: number; minWidth: number; maxWidth: number } {
  return {
    minCenter: Math.round(domain.huMin),
    maxCenter: Math.round(domain.huMax),
    minWidth: 1,
    maxWidth: Math.max(1, Math.round(domain.huMax - domain.huMin))
  };
}

export interface ScalarRange {
  lo: number;
  hi: number;
}

/**
 * 窗宽窗位 → 归一化采样区间（0..1）。
 * LUT 本身固定在体数据全域，窗口只改变 shader 取 LUT 的坐标，
 * 因此调窗不需要重建 LUT、更不需要重新请求。
 */
export function windowScalarRange(domain: Partial<VolumeDomain>, window?: Partial<VolumeWindow> | null): ScalarRange {
  const safeDomain = normalizeDomain(domain);
  const safeWindow = clampWindow(window ?? undefined, safeDomain);
  if (!safeWindow) return { lo: 0, hi: 1 };
  const span = safeDomain.huMax - safeDomain.huMin;
  const toScalar = (hu: number) => Math.max(0, Math.min(1, (hu - safeDomain.huMin) / span));
  return {
    lo: toScalar(safeWindow.center - safeWindow.width / 2),
    hi: toScalar(safeWindow.center + safeWindow.width / 2)
  };
}

/**
 * 生成 RGBA LUT：颜色与不透明度都按体数据全域 HU 采样，与窗宽窗位无关。
 * 窗宽窗位由 `windowScalarRange` 转成 shader 采样区间。
 */
export function buildVolumeLut(presetId: VolumePreset | string, domain: Partial<VolumeDomain>, size = LUT_SIZE): Uint8Array {
  const id = resolveVolumePreset(presetId);
  const option = VOLUME_3D_PRESET_OPTIONS.find((item) => item.id === id) ?? VOLUME_3D_PRESET_OPTIONS[0]!;
  const colorStops = parseTransferFunction(option.preset.colorTransfer, 3);
  const alphaStops = parseTransferFunction(option.preset.scalarOpacity, 1);

  const safeDomain = normalizeDomain(domain);
  const count = Math.max(2, Math.floor(size));
  const lut = new Uint8Array(count * 4);

  for (let index = 0; index < count; index++) {
    const t = index / (count - 1);
    const hu = safeDomain.huMin + t * (safeDomain.huMax - safeDomain.huMin);

    const rgb = sampleStop(colorStops, hu, 3);
    const alpha = sampleStop(alphaStops, hu, 1)[0] ?? 0;
    const offset = index * 4;
    lut[offset] = clamp255(rgb[0] ?? 0);
    lut[offset + 1] = clamp255(rgb[1] ?? 0);
    lut[offset + 2] = clamp255(rgb[2] ?? 0);
    lut[offset + 3] = clamp255(alpha);
  }

  return lut;
}

/**
 * MIP 的可见阈值：取不透明度曲线第一个非零点（该点以下视为空气）。
 * 归一化到 0..1，供 shader 里 `step(threshold, scalar)` 使用。
 */
export function presetMipThreshold(presetId: VolumePreset | string, domain: Partial<VolumeDomain>): number {
  const id = resolveVolumePreset(presetId);
  const option = VOLUME_3D_PRESET_OPTIONS.find((item) => item.id === id) ?? VOLUME_3D_PRESET_OPTIONS[0]!;
  const alphaStops = parseTransferFunction(option.preset.scalarOpacity, 1);
  const threshold = alphaStops.find((stop) => (stop.values[0] ?? 0) > 0)?.x;
  const safeDomain = normalizeDomain(domain);
  if (!Number.isFinite(threshold)) {
    return (0 - safeDomain.huMin) / (safeDomain.huMax - safeDomain.huMin);
  }
  const normalized = ((threshold as number) - safeDomain.huMin) / (safeDomain.huMax - safeDomain.huMin);
  return Math.min(1, Math.max(0, normalized));
}
