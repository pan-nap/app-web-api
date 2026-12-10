import { describe, expect, it, vi } from "vitest";

// 只测纯函数：工具类本身依赖 cornerstone 的 BaseTool / getEnabledElement，与倍率解析无关
vi.mock("@cornerstonejs/tools", () => ({ BaseTool: class {} }));
vi.mock("@cornerstonejs/core", () => ({ getEnabledElement: () => undefined }));

const { DEFAULT_INTERACTIVE_SAMPLE_FACTOR, resolveInteractiveSampleFactor } = await import("../pacsVolumeOrbitTool");

describe("resolveInteractiveSampleFactor", () => {
  it("未配置时使用桌面端默认倍率", () => {
    expect(resolveInteractiveSampleFactor()).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
    expect(resolveInteractiveSampleFactor({})).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
  });

  it("读取实例级配置，支持两端使用不同倍率", () => {
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: 12 })).toBe(12);
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: 4 })).toBe(4);
  });

  it("接受数字字符串（配置可能来自 setToolConfiguration 的远端数据）", () => {
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: "10" })).toBe(10);
  });

  it("显式传 1 表示关闭交互期降采样", () => {
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: 1 })).toBe(1);
  });

  it("非法值回落到默认倍率，避免 0 或负数把采样间距算坏", () => {
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: 0 })).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: -3 })).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: Number.NaN })).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: "abc" })).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
    expect(resolveInteractiveSampleFactor({ interactiveSampleFactor: null })).toBe(DEFAULT_INTERACTIVE_SAMPLE_FACTOR);
  });
});
