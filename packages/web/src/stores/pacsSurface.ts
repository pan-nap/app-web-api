// 后端 GLB 表面重建接口的契约与纯函数：参数白名单、响应校验、错误文本解析、相机取景。
// Store 层与页面层共用，避免页面直接拼接口参数或自行解析后端错误体。

export type SurfacePreset = "skin" | "bone";
export type SurfaceQuality = "normal" | "high";

export const SURFACE_PRESET_OPTIONS: { value: SurfacePreset; label: string }[] = [
  { value: "skin", label: "体表" },
  { value: "bone", label: "骨窗" }
];

export const SURFACE_QUALITY_OPTIONS: { value: SurfaceQuality; label: string }[] = [
  { value: "normal", label: "标准" },
  { value: "high", label: "精细" }
];

const PRESET_VALUES = new Set<string>(SURFACE_PRESET_OPTIONS.map((item) => item.value));
const QUALITY_VALUES = new Set<string>(SURFACE_QUALITY_OPTIONS.map((item) => item.value));

// 未知取值一律回落默认值：与后端 resolveSurfaceOptions 保持一致，避免两端各猜一套
export function resolveSurfacePreset(value: string | null | undefined): SurfacePreset {
  const text = String(value ?? "").trim();
  return PRESET_VALUES.has(text) ? (text as SurfacePreset) : "skin";
}

export function resolveSurfaceQuality(value: string | null | undefined): SurfaceQuality {
  const text = String(value ?? "").trim();
  return QUALITY_VALUES.has(text) ? (text as SurfaceQuality) : "normal";
}

export interface SurfaceQuery {
  studyUid: string;
  seriesUid: string;
  preset: SurfacePreset;
  quality: SurfaceQuality;
}

export function parseSurfaceQuery(search: string): SurfaceQuery {
  const text = search.startsWith("?") ? search.slice(1) : search;
  const params = new URLSearchParams(text || "");
  return {
    studyUid: (params.get("studyUid") || "").trim(),
    seriesUid: (params.get("seriesUid") || "").trim(),
    preset: resolveSurfacePreset(params.get("preset")),
    quality: resolveSurfaceQuality(params.get("quality"))
  };
}

const GLB_MAGIC = 0x46546c67; // 'glTF'

/**
 * GLB 文件头校验：magic + 版本 2 + 声明长度与实际长度一致。
 * 后端返回 JSON 错误体时 responseType=blob 不会解析，这里靠文件头把两者区分开。
 */
export function isGlbBuffer(input: ArrayBuffer | Uint8Array): boolean {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 12) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) return false;
  if (view.getUint32(4, true) !== 2) return false;
  return view.getUint32(8, true) === bytes.byteLength;
}

// 后端统一错误体 { code, data, msg }；非 JSON（网关 HTML 等）截断原文
export function parseSurfaceError(text: string, fallback = "三维重建失败"): string {
  const raw = String(text ?? "").trim();
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { msg?: unknown; message?: unknown };
    const message = parsed?.msg ?? parsed?.message;
    if (typeof message === "string" && message.trim()) return message.trim();
  } catch {
    // 落到下方截断原文
  }
  return raw.length > 200 ? `${raw.slice(0, 200)}…` : raw;
}

export interface Size3 {
  x: number;
  y: number;
  z: number;
}
/**
 * 从请求层抛出的任意值里取出可读文案。
 * hs-admin-ui / axios 抛的是包装对象（可能是 { msg }、{ response: { data: { msg } } } 或 Error），
 * 直接 `error?.message || error` 会渲染成 “[object Object]”。
 */
export function describeError(error: unknown, fallback = "未知错误"): string {
  if (!error) return fallback;
  if (typeof error === "string") return error.trim() || fallback;
  const candidate = error as {
    msg?: unknown;
    message?: unknown;
    response?: { data?: unknown };
  };
  const responseData = candidate.response?.data as { msg?: unknown } | undefined;
  const candidates = [responseData?.msg, candidate.msg, candidate.message];
  for (const item of candidates) {
    if (typeof item === "string" && item.trim()) return item.trim();
  }
  return fallback;
}

/**
 * 让包围球完整落在视锥内所需的相机距离。
 * 竖屏下水平视角比垂直视角窄，必须取两者较小者，否则模型左右会被裁掉。
 */
export function fitCameraDistance(size: Size3, verticalFovDeg: number, aspect: number): number {
  const radius = Math.hypot(size.x, size.y, size.z) / 2;
  if (!Number.isFinite(radius) || radius <= 0) return 1;
  const vertical = (Math.max(1, Math.min(179, verticalFovDeg)) * Math.PI) / 180;
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * safeAspect);
  const half = Math.min(vertical, horizontal) / 2;
  const sin = Math.sin(half);
  if (sin <= 0) return radius;
  return radius / sin;
}

export function formatBytes(bytes: number): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}
