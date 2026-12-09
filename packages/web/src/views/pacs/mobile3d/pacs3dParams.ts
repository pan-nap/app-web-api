// 移动 3D 阅片页的参数解析与序列选择逻辑。
// 抽出纯函数便于单测：页面本身依赖 WebGL，无法在 vitest 里实例化。
import type { PacsSeries } from "@/stores/pacs";

export interface Mobile3dQuery {
  studyUid: string;
  seriesUid: string;
}

export interface Mobile3dToken {
  token: string;
  /** 去掉 token 后的 hash，避免地址栏继续暴露凭据 */
  restHash: string;
}

function toParams(raw: string): URLSearchParams {
  const text = raw.startsWith("?") || raw.startsWith("#") ? raw.slice(1) : raw;
  return new URLSearchParams(text);
}

// studyUid 必填；seriesUid 可选，为空时由 pickDisplaySeries 自动挑选
export function parseMobile3dQuery(search: string): Mobile3dQuery {
  const params = toParams(search || "");
  return {
    studyUid: (params.get("studyUid") || "").trim(),
    seriesUid: (params.get("seriesUid") || "").trim()
  };
}

/**
 * token 走 URL fragment 传递：fragment 不会进入服务端访问日志与 Referer。
 * 解析后应调用方主动清理 hash，避免长驻地址栏。
 */
export function parseTokenFromHash(hash: string): Mobile3dToken {
  const params = toParams(hash || "");
  const token = (params.get("token") || "").trim();
  if (!token) return { token: "", restHash: hash || "" };
  params.delete("token");
  const rest = params.toString();
  return { token, restHash: rest ? `#${rest}` : "" };
}

/**
 * 序列选择：优先使用调用方指定的 UID；指定序列不可用（找不到或不足 2 层）时，
 * 回退到实例数最多的序列，与移动端预览页的默认选择保持一致。
 */
export function pickDisplaySeries(series: PacsSeries[] | null | undefined, preferredUid: string): PacsSeries | null {
  const list = series || [];
  if (list.length === 0) return null;
  if (preferredUid) {
    const preferred = list.find((item) => item.seriesInstanceUid === preferredUid);
    if (preferred && preferred.instances.length > 1) return preferred;
  }
  let selected = list[0] as PacsSeries;
  for (const item of list) {
    if (item.instances.length > selected.instances.length) selected = item;
  }
  return selected;
}

// 体积堆栈按 instanceNumber 升序，缺失或非法值排到最后；同号时用 UID 保证稳定
export function sortInstanceUids(series: PacsSeries | null): string[] {
  if (!series) return [];
  return [...series.instances]
    .sort((a, b) => {
      const left = Number(a.instanceNumber);
      const right = Number(b.instanceNumber);
      const leftValid = Number.isFinite(left);
      const rightValid = Number.isFinite(right);
      if (leftValid && rightValid && left !== right) return left - right;
      if (leftValid !== rightValid) return leftValid ? -1 : 1;
      return String(a.sopInstanceUid).localeCompare(String(b.sopInstanceUid));
    })
    .map((item) => item.sopInstanceUid)
    .filter((uid): uid is string => Boolean(uid));
}

// 流式加载进度：Cornerstone 的 callback 可能给出 0 或缺失 total，统一钳制到 0-100
export function clampProgress(framesProcessed: number | undefined, totalNumFrames: number | undefined, fallbackTotal: number): number {
  const total = Math.max(1, Number(totalNumFrames) || Number(fallbackTotal) || 1);
  const done = Math.max(0, Number(framesProcessed) || 0);
  return Math.min(100, Math.round((done / total) * 100));
}

// 序列信息展示文案：模态 + 层数，避免移动端信息条过长
export function describeSeries(series: PacsSeries | null): string {
  if (!series) return "无可用序列";
  const modality = series.modality ? String(series.modality) : "未知模态";
  return `${modality} · ${series.instances.length} 层`;
}
