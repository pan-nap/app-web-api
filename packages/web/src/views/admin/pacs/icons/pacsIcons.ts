// 阅片工作站图标集：按参考图逐枚绘制的 24×24 线性 SVG（沿用 currentColor）。
// 仅用于阅片页（PacsToolPanel / PacsStudyBrowser / PacsDiagnosticWorkspace），不进入全站图标体系。
export const PACS_ICON_NAMES = [
  // 面板与视口杂项
  "menu",
  "fold",
  "expand",
  "report",
  "save",
  "upload",
  "download",
  "exit",
  "series",
  "history",
  "chevron-down",
  "chevron-right",
  // 视图操作
  "stack-scroll",
  "window-level",
  "pan",
  "zoom",
  "lens",
  "rotate",
  "volume",
  "fusion",
  "invert",
  "consult",
  "reset",
  // 电影
  "first-frame",
  "prev-frame",
  "play",
  "pause",
  "next-frame",
  "last-frame",
  // 测量
  "arrow",
  "line",
  "center-point",
  "crosshair",
  "angle",
  "cobb",
  "hu",
  "ct-value",
  "cardiac",
  "ellipse",
  "circle-center",
  "rectangle",
  "pen",
  // 图形
  "draw",
  "sphere",
  "long-rect",
  // 操作
  "capture-3d",
  "screenshot",
  "video",
  "mouse",
  "trash",
  "clear",
  "copy",
  // 设置
  "fit-window",
  "fit-image",
  "continuous",
  "sync-annotation",
  "sync-position",
  "sync-index",
  "smooth-zoom",
  "original-zoom",
  "show-annotation",
  "show-scale"
] as const;

export type PacsIconName = (typeof PACS_ICON_NAMES)[number];

export const PACS_ICONS: Record<PacsIconName, string> = {
  // ===== 面板与视口杂项 =====
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  fold: '<path d="M4 12h5M20 12h-5"/><path d="M7 9l3 3-3 3"/><path d="M17 9l-3 3 3 3"/>',
  expand: '<path d="M9 12H4M15 12h5"/><path d="M6 9l-3 3 3 3"/><path d="M18 9l3 3-3 3"/>',
  report: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="M10 12h5M10 16h5"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4"/><path d="M8 20v-6h8v6"/>',
  upload: '<path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M4 16v3h16v-3"/>',
  download: '<path d="M12 4v11"/><path d="M8 11l4 4 4-4"/><path d="M4 16v3h16v-3"/>',
  exit: '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4"/><path d="M18 12H9"/>',
  series: '<rect x="4" y="4" width="11" height="11" rx="1"/><path d="M8 20h12V8"/>',
  history: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  "chevron-down": '<path d="M7 10l5 5 5-5"/>',
  "chevron-right": '<path d="M10 7l5 5-5 5"/>',

  // ===== 视图操作 =====
  "stack-scroll": '<path d="M7 6v9"/><path d="M4 9l3-3 3 3"/><path d="M17 18V9"/><path d="M14 15l3 3 3-3"/>',
  "window-level": '<path d="M4 8h16M4 16h16"/><circle cx="9" cy="8" r="2.2"/><circle cx="15" cy="16" r="2.2"/>',
  pan: '<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/><path d="M8.5 11h5M11 8.5v5"/>',
  lens: '<circle cx="11" cy="11" r="6.5"/><circle cx="11" cy="11" r="2.6"/><path d="M16 16l4 4"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-3-6.24"/><path d="M20 4v5h-5"/>',
  volume: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  fusion: '<rect x="4" y="4" width="10" height="10" rx="1"/><rect x="10" y="10" width="10" height="10" rx="1"/>',
  invert: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 20L20 4v16z" fill="currentColor" stroke="none"/>',
  consult:
    '<circle cx="9" cy="9" r="3"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5"/><path d="M16 6a3 3 0 0 1 0 6"/><path d="M17.4 14c2.7.5 3.6 2.4 3.6 5"/>',
  reset: '<path d="M4 12a8 8 0 1 0 3-6.24"/><path d="M4 4v5h5"/>',

  // ===== 电影 =====
  "first-frame": '<path d="M6 5v14"/><path d="M19 6l-9 6 9 6z"/>',
  "prev-frame": '<path d="M17 6L7 12l10 6z"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  "next-frame": '<path d="M7 6l10 6-10 6z"/>',
  "last-frame": '<path d="M18 5v14"/><path d="M5 6l9 6-9 6z"/>',

  // ===== 测量 =====
  arrow: '<path d="M6 18L18 6"/><path d="M12 6h6v6"/>',
  line: '<path d="M6 18L18 6"/><circle cx="6" cy="18" r="1.6"/><circle cx="18" cy="6" r="1.6"/>',
  "center-point": '<circle cx="12" cy="12" r="2"/><path d="M12 4v4M12 16v4M4 12h4M16 12h4"/>',
  crosshair: '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="7.5" stroke-dasharray="2 3"/>',
  angle: '<path d="M4 19h16"/><path d="M4 19L14 6"/><path d="M10 19a6 6 0 0 0 1.9-4.3"/>',
  cobb: '<path d="M4 6l16 12"/><path d="M4 4v4M2 6h4M20 16v4M18 18h4"/><path d="M4 18h16" stroke-dasharray="2 2"/>',
  hu: '<text x="12" y="16.5" text-anchor="middle" font-size="10.5" font-family="Arial, sans-serif" fill="currentColor" stroke="none">Hu</text>',
  "ct-value": '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/><path d="M12 5v1.6M12 17.4V19"/>',
  cardiac: '<path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="5.5"/>',
  "circle-center": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.4"/><path d="M12 4v3M12 17v3M4 12h3M17 12h3"/>',
  rectangle: '<rect x="3.5" y="6.5" width="17" height="11" rx="1"/>',
  pen: '<path d="M12 3l6 6-9 9-4 1 1-4z"/><path d="M9 12l3 3"/>',

  // ===== 图形 =====
  draw: '<path d="M4 18c2 0 2-4 4-4s2.5 3 4.5 3"/><path d="M15 4l4 4-8 8-4 1 1-4z"/>',
  sphere: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3.4"/><ellipse cx="12" cy="12" rx="3.4" ry="8"/>',
  "long-rect": '<rect x="3" y="8" width="18" height="8" rx="1"/><path d="M3 12h18" stroke-dasharray="2 2"/>',

  // ===== 操作 =====
  "capture-3d":
    '<path d="M11 3l6 3.4v6.8L11 16.6 5 13.2V6.4z"/><rect x="13" y="12.5" width="8" height="6" rx="1"/><circle cx="17" cy="15.5" r="1.6"/>',
  screenshot: '<path d="M3 8h4l1.5-2h7L17 8h4v11H3z"/><circle cx="12" cy="13" r="3.2"/>',
  video: '<rect x="3" y="7" width="12" height="10" rx="1.5"/><path d="M15 11l6-3v8l-6-3z"/>',
  mouse: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 3v6"/>',
  trash: '<path d="M5 7h14"/><path d="M9 7V4h6v3"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v6M14 11v6"/>',
  clear: '<path d="M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>',

  // ===== 设置 =====
  "fit-window": '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  "fit-image": '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M8 15l3-4 2 2.5 2-3 3 4.5z"/>',
  continuous: '<path d="M4 18h4M10 18h4M16 18h4" stroke-dasharray="3 3"/><path d="M14 4l6 6-7 7-4 1 1-4z"/>',
  "sync-annotation": '<circle cx="9" cy="12" r="4.5"/><circle cx="15" cy="12" r="4.5"/>',
  "sync-position": '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="M6 6l2.2 2.2M18 18l-2.2-2.2"/>',
  "sync-index": '<rect x="3" y="4" width="8" height="6" rx="1"/><rect x="3" y="14" width="8" height="6" rx="1"/><path d="M15 7h6M15 12h6M15 17h6"/>',
  "smooth-zoom": '<path d="M3 16c3-6 6-9 9-9s6 3 9 9"/><path d="M15 15h4M17 13v4"/>',
  "original-zoom":
    '<rect x="3" y="6" width="18" height="12" rx="1"/><text x="12" y="15.4" text-anchor="middle" font-size="6.6" font-family="Arial, sans-serif" fill="currentColor" stroke="none">1:1</text>',
  "show-annotation": '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  "show-scale": '<path d="M3 9h18v6H3z"/><path d="M7 9v3M11 9v4M15 9v3M19 9v4"/>'
};
