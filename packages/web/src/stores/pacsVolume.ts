// 后端体数据接口（PACSVOL1）的契约与纯函数：参数白名单、容器解析、显示包围盒。
// 与后端 services/pacs/volumeGeometry.js 一一对应；只做数据加工，不依赖 three，便于单测。

import { DEFAULT_VOLUME_3D_PRESET_ID, VOLUME_3D_PRESET_OPTIONS, type Volume3DPresetId } from "@/views/admin/pacs/pacsVolumePresets";
import type { Size3 } from "./pacsSurface";

export type VolumePreset = Volume3DPresetId;
export type VolumeQuality = "normal" | "high";

export interface VolumePresetOption {
  value: VolumePreset;
  label: string;
  hint: string;
  /** true 表示走最大密度投影，忽略不透明度 */
  mip: boolean;
}

// 预设标签与提示直接取桌面端四档定义，避免两处维护同一套文案
export const VOLUME_PRESET_OPTIONS: VolumePresetOption[] = VOLUME_3D_PRESET_OPTIONS.map((option) => ({
  value: option.id,
  label: option.label,
  hint: option.hint,
  mip: option.blendMode === "mip"
}));

export const VOLUME_QUALITY_OPTIONS: { value: VolumeQuality; label: string }[] = [
  { value: "normal", label: "标准" },
  { value: "high", label: "精细" }
];

const PRESET_VALUES = new Set<string>(VOLUME_PRESET_OPTIONS.map((item) => item.value));
const QUALITY_VALUES = new Set<string>(VOLUME_QUALITY_OPTIONS.map((item) => item.value));

// 未知取值一律回落默认值：与后端 resolveVolumeOptions 保持一致
export function resolveVolumePreset(value: string | null | undefined): VolumePreset {
  const text = String(value ?? "").trim();
  return PRESET_VALUES.has(text) ? (text as VolumePreset) : DEFAULT_VOLUME_3D_PRESET_ID;
}

export function resolveVolumeQuality(value: string | null | undefined): VolumeQuality {
  const text = String(value ?? "").trim();
  return QUALITY_VALUES.has(text) ? (text as VolumeQuality) : "normal";
}

export interface VolumeQuery {
  studyUid: string;
  seriesUid: string;
  preset: VolumePreset;
  quality: VolumeQuality;
}

export function parseVolumeQuery(search: string): VolumeQuery {
  const text = search.startsWith("?") ? search.slice(1) : search;
  const params = new URLSearchParams(text || "");
  return {
    studyUid: (params.get("studyUid") || "").trim(),
    seriesUid: (params.get("seriesUid") || "").trim(),
    preset: resolveVolumePreset(params.get("preset")),
    quality: resolveVolumeQuality(params.get("quality"))
  };
}

export interface VolumeMeta {
  version: number;
  dtype: string;
  dims: number[];
  spacing: number[];
  origin: number[];
  axisX: number[];
  axisY: number[];
  axisZ: number[];
  huMin: number;
  huMax: number;
  slices: number;
  steps: number[];
  quality: string;
  modality: string;
  aggregate: string;
  generatedAt?: string;
}

export interface VolumePackage {
  meta: VolumeMeta;
  data: Uint8Array;
  metaLength: number;
}

export const VOLUME_MAGIC = "PACSVOL1";

function asBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function ascii(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index++) text += String.fromCharCode(bytes[index] as number);
  return text;
}

/** 靠 magic 把体数据包与后端 JSON 错误体区分开（responseType=blob 不会解析错误体）。 */
export function isVolumePackage(input: ArrayBuffer | Uint8Array): boolean {
  const bytes = asBytes(input);
  if (bytes.byteLength < 12) return false;
  return ascii(bytes.subarray(0, 8)) === VOLUME_MAGIC;
}

function readVector(meta: VolumeMeta, key: "spacing" | "origin" | "axisX" | "axisY" | "axisZ"): number[] {
  const value = meta[key];
  if (!Array.isArray(value) || value.length !== 3 || !value.every((item) => Number.isFinite(item))) {
    throw new Error(`体数据包缺少 ${key} 字段`);
  }
  return value;
}

/** 解析并校验 PACSVOL1 容器；任何不一致都抛出可读文案，由页面统一展示。 */
export function parseVolumePackage(input: ArrayBuffer | Uint8Array): VolumePackage {
  const bytes = asBytes(input);
  if (bytes.byteLength < 12) throw new Error("体数据包长度不足");
  if (ascii(bytes.subarray(0, 8)) !== VOLUME_MAGIC) throw new Error("接口未返回合法的体数据包");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metaLength = view.getUint32(8, true);
  const metaEnd = 12 + metaLength;
  if (metaLength === 0 || metaEnd > bytes.byteLength) throw new Error("体数据包元数据长度越界");

  let meta: VolumeMeta;
  try {
    meta = JSON.parse(new TextDecoder().decode(bytes.subarray(12, metaEnd))) as VolumeMeta;
  } catch {
    throw new Error("体数据包元数据不是合法 JSON");
  }

  if (!meta || typeof meta !== "object") throw new Error("体数据包缺少元数据");
  if (meta.version !== 1) throw new Error("体数据包版本不受支持");
  if (meta.dtype !== "u8") throw new Error("体数据包数据类型不受支持");
  if (!Array.isArray(meta.dims) || meta.dims.length !== 3 || !meta.dims.every((item) => Number.isInteger(item) && item > 0)) {
    throw new Error("体数据包尺寸不合法");
  }

  const data = bytes.subarray(metaEnd);
  const [dimsX, dimsY, dimsZ] = meta.dims as [number, number, number];
  if (data.byteLength !== dimsX * dimsY * dimsZ) throw new Error("体数据包长度与尺寸不一致");

  return { meta, data, metaLength };
}

/**
 * 显示包围盒：origin 是 tex(0,0,0) 角点，三个轴向量是显示坐标系下的单位向量，
 * 所以盒中心 = origin + Σ(axis × 边长) / 2，边长 = dims × spacing。
 */
export function computeDisplayBox(meta: VolumeMeta): { center: Size3; size: Size3 } {
  const spacing = readVector(meta, "spacing") as [number, number, number];
  const origin = readVector(meta, "origin") as [number, number, number];
  const axisX = readVector(meta, "axisX") as [number, number, number];
  const axisY = readVector(meta, "axisY") as [number, number, number];
  const axisZ = readVector(meta, "axisZ") as [number, number, number];
  const dims = meta.dims as [number, number, number];

  const extent: [number, number, number] = [dims[0] * spacing[0], dims[1] * spacing[1], dims[2] * spacing[2]];
  const center: [number, number, number] = [0, 1, 2].map(
    (axis) => origin[axis]! + (axisX[axis]! * extent[0] + axisY[axis]! * extent[1] + axisZ[axis]! * extent[2]) / 2
  ) as [number, number, number];

  return {
    center: { x: center[0], y: center[1], z: center[2] },
    size: { x: extent[0], y: extent[1], z: extent[2] }
  };
}

/** 体数据信息文案：`128×128×226 体素`。 */
export function describeVolumeDims(meta: VolumeMeta): string {
  return `${meta.dims.join("×")} 体素`;
}
