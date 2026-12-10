import { resetGpuSettingsPreset, setGpuSettingsPreset, setLossyDownsampling } from "@cornerstonejs/core";

// Cornerstone 5.19 的体积渲染成本由两项决定：3D 纹理大小（显存与取数带宽）和每条光线的步数。
// 这两项都由渲染路径按「idle 倍率 + GPU 预算」每帧重算：
//   - 步数：由视口的 sampleDistanceMultiplier 决定（见 VolumeOrbitTool）
//   - 纹理：lossyDownsampling.final 打开后，volumeRenderStrategy 才会按 gpuSettingsPreset
//     的 maxTextureEdge / 显存预算做 box-average 降采样，产出 reduced 纹理集（世界坐标范围不变）
// 因为在 final=false 时体积策略直接返回 [1,1,1]，所以必须「先开闸门、再切预设」。
//
// 注意：MPR 的 planar 渲染路径用的是同一个 strategy provider，全局打开会把诊断用的 MPR
// 分辨率一起降掉，因此只能在 3D 模式内开、离开即恢复。
//
// low 预设 maxTextureEdge=256：512×512×226 的序列面内按整数倍抽稀 2 倍（→256×256×226），
// 是该版本内置预设里最保守的一档降采样；更激进需自定义预设，收益不确定，先不做。
const PREVIEW_GPU_PRESET = "low";

let previewing = false;

// 幂等开关：工作站在 3D / MPR 之间来回切换时重复调用不会累积状态
export function setVolumePreviewQuality(enabled: boolean): void {
  if (enabled === previewing) return;
  previewing = enabled;
  if (enabled) {
    setLossyDownsampling({ final: true });
    setGpuSettingsPreset(PREVIEW_GPU_PRESET);
    return;
  }
  resetGpuSettingsPreset();
  setLossyDownsampling({ final: false });
}

export function isVolumePreviewQualityEnabled(): boolean {
  return previewing;
}
