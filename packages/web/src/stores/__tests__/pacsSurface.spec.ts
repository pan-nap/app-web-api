import { describe, expect, it } from "vitest";
import {
  describeError,
  fitCameraDistance,
  formatBytes,
  isGlbBuffer,
  parseSurfaceError,
  parseSurfaceQuery,
  resolveSurfacePreset,
  resolveSurfaceQuality
} from "../pacsSurface";

// 构造一个最小合法 GLB 头：magic + 版本 + 总长度
function glbHeader(totalLength: number, version = 2): ArrayBuffer {
  const buffer = new ArrayBuffer(Math.max(12, totalLength));
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, version, true);
  view.setUint32(8, totalLength, true);
  return buffer;
}

describe("三维模型页参数解析", () => {
  it("读取 studyUid、seriesUid 与预设", () => {
    expect(parseSurfaceQuery("?studyUid=1.2.3&seriesUid=4.5.6&preset=bone&quality=high")).toEqual({
      studyUid: "1.2.3",
      seriesUid: "4.5.6",
      preset: "bone",
      quality: "high"
    });
  });

  it("缺失参数回落默认值", () => {
    expect(parseSurfaceQuery("")).toEqual({ studyUid: "", seriesUid: "", preset: "skin", quality: "normal" });
    expect(parseSurfaceQuery("?studyUid=").studyUid).toBe("");
  });

  it("非法预设回落默认值，不透传给后端", () => {
    expect(parseSurfaceQuery("?preset=toString&quality=constructor")).toEqual({
      studyUid: "",
      seriesUid: "",
      preset: "skin",
      quality: "normal"
    });
  });

  it("白名单解析与后端保持一致", () => {
    expect(resolveSurfacePreset("bone")).toBe("bone");
    expect(resolveSurfacePreset(" BONE ")).toBe("skin");
    expect(resolveSurfacePreset(null)).toBe("skin");
    expect(resolveSurfaceQuality("high")).toBe("high");
    expect(resolveSurfaceQuality(undefined)).toBe("normal");
  });
});

describe("GLB 响应校验", () => {
  it("接受合法 GLB 头", () => {
    expect(isGlbBuffer(glbHeader(12))).toBe(true);
    expect(isGlbBuffer(new Uint8Array(glbHeader(64)))).toBe(true);
  });

  it("拒绝非 GLB、版本不符与长度不符", () => {
    const json = new TextEncoder().encode('{"code":0,"data":null,"msg":"序列不存在"}');
    expect(isGlbBuffer(json)).toBe(false);
    expect(isGlbBuffer(glbHeader(12, 1))).toBe(false);
    // 声明长度大于实际长度：传输截断的响应
    const truncated = glbHeader(12);
    new DataView(truncated).setUint32(8, 999, true);
    expect(isGlbBuffer(truncated)).toBe(false);
    expect(isGlbBuffer(new ArrayBuffer(4))).toBe(false);
  });
});

describe("后端错误体解析", () => {
  it("还原统一响应里的 msg", () => {
    expect(parseSurfaceError('{"code":0,"data":null,"msg":"当前序列不足 2 层"}')).toBe("当前序列不足 2 层");
  });

  it("兼容 message 字段", () => {
    expect(parseSurfaceError('{"message":"重建超时"}')).toBe("重建超时");
  });

  it("非 JSON 截断原文，空响应回落默认文案", () => {
    expect(parseSurfaceError("<html>502 Bad Gateway</html>")).toBe("<html>502 Bad Gateway</html>");
    expect(parseSurfaceError("x".repeat(300))).toBe(`${"x".repeat(200)}…`);
    expect(parseSurfaceError("   ")).toBe("三维重建失败");
    expect(parseSurfaceError("", "自定义兜底")).toBe("自定义兜底");
  });
});

describe("请求错误文案提取", () => {
  it("优先取后端响应体里的 msg", () => {
    expect(describeError({ response: { data: { code: 0, msg: "检查不存在" } } })).toBe("检查不存在");
  });

  it("依次回退到 msg、message 与字符串", () => {
    expect(describeError({ msg: "序列不存在" })).toBe("序列不存在");
    expect(describeError(new Error("网络异常"))).toBe("网络异常");
    expect(describeError("直接抛字符串")).toBe("直接抛字符串");
  });

  it("无法识别时回落默认文案，不渲染成 [object Object]", () => {
    expect(describeError({ code: 0, data: null })).toBe("未知错误");
    expect(describeError({ message: "   " })).toBe("未知错误");
    expect(describeError(null)).toBe("未知错误");
    expect(describeError(undefined, "自定义兜底")).toBe("自定义兜底");
  });
});

describe("相机取景", () => {
  it("竖屏按较窄的水平视角取景，避免左右裁切", () => {
    const size = { x: 300, y: 400, z: 300 };
    const portrait = fitCameraDistance(size, 45, 0.5);
    const landscape = fitCameraDistance(size, 45, 2);
    // 竖屏水平视角更窄，需要更远的距离
    expect(portrait).toBeGreaterThan(landscape);
    expect(fitCameraDistance(size, 45, 1)).toBeCloseTo(landscape, 6);
  });

  it("距离与包围球半径成正比", () => {
    const base = fitCameraDistance({ x: 100, y: 100, z: 100 }, 45, 1);
    const doubled = fitCameraDistance({ x: 200, y: 200, z: 200 }, 45, 1);
    expect(doubled / base).toBeCloseTo(2, 6);
  });

  it("包围球半径为 0 或视角非法时不会返回 NaN", () => {
    expect(fitCameraDistance({ x: 0, y: 0, z: 0 }, 45, 1)).toBe(1);
    expect(fitCameraDistance({ x: 10, y: 10, z: 10 }, 0, 1)).toBeGreaterThan(0);
    expect(fitCameraDistance({ x: 10, y: 10, z: 10 }, 45, Number.NaN)).toBeGreaterThan(0);
  });
});

describe("体积文案", () => {
  it("按量级换算单位", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-1)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(4119588)).toBe("3.93 MB");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });
});
