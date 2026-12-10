import { beforeEach, describe, expect, it, vi } from "vitest";

// pacsVolumeQuality 是「先开 lossyDownsampling 闸门、再切 GPU 预设」的薄封装，
// 顺序反了不会触发降采样（final=false 时体积策略直接返回 [1,1,1]），因此用调用序列锁住。
const calls: string[] = [];

vi.mock("@cornerstonejs/core", () => ({
  setLossyDownsampling: vi.fn((change: { final?: boolean }) => {
    calls.push(`lossy:${change.final}`);
  }),
  setGpuSettingsPreset: vi.fn((id: string) => {
    calls.push(`preset:${id}`);
  }),
  resetGpuSettingsPreset: vi.fn(() => {
    calls.push("reset-preset");
  })
}));

async function loadModule() {
  vi.resetModules();
  return import("../pacsVolumeQuality");
}

describe("pacsVolumeQuality", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("开启时先放行 lossyDownsampling 再切换 low 预设", async () => {
    const { setVolumePreviewQuality, isVolumePreviewQualityEnabled } = await loadModule();
    expect(isVolumePreviewQualityEnabled()).toBe(false);

    setVolumePreviewQuality(true);

    expect(calls).toEqual(["lossy:true", "preset:low"]);
    expect(isVolumePreviewQualityEnabled()).toBe(true);
  });

  it("重复开启只生效一次，避免反复重建纹理集", async () => {
    const { setVolumePreviewQuality } = await loadModule();

    setVolumePreviewQuality(true);
    setVolumePreviewQuality(true);

    expect(calls).toEqual(["lossy:true", "preset:low"]);
  });

  it("关闭时恢复默认预设并把 final 置回 false", async () => {
    const { setVolumePreviewQuality, isVolumePreviewQualityEnabled } = await loadModule();

    setVolumePreviewQuality(true);
    calls.length = 0;
    setVolumePreviewQuality(false);

    expect(calls).toEqual(["reset-preset", "lossy:false"]);
    expect(isVolumePreviewQualityEnabled()).toBe(false);
  });

  it("关闭后可以再次开启", async () => {
    const { setVolumePreviewQuality } = await loadModule();

    setVolumePreviewQuality(true);
    setVolumePreviewQuality(false);
    calls.length = 0;
    setVolumePreviewQuality(true);

    expect(calls).toEqual(["lossy:true", "preset:low"]);
  });
});
