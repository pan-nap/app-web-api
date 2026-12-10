/**
 * 3D 体渲染预设（传递函数 = 颜色曲线 + 不透明度曲线，x 坐标单位 HU）。
 *
 * 为什么不用内置 CT-Bone：它的 opacity 曲线在 -16.4 → 641.4 HU 之间线性上升，
 * 100 HU 的肌肉会拿到约 0.11 的不透明度、300 HU 拿到约 0.34，叠加 shade 光照后
 * 呈现"红色半透明皮肤"，骨骼反被软组织雾遮挡。这里把曲线改成近似阶跃：
 * 200 HU 以下直接压成 0，只保留骨与钙化。
 *
 * 使用约束：必须配合 applyWindow 在 3D 模式下跳过 voiRange。Cornerstone 的
 * setVOI 会对 volume actor 执行 RGBTransferFunction.setRange(lower, upper)，
 * 把下面这些 HU 坐标重新归一化到窗宽窗位范围内，骨骼曲线会被破坏。
 */

export interface VolumeVrtPreset {
  name: string;
  colorTransfer: string;
  scalarOpacity: string;
  gradientOpacity: string;
  specular: string;
  specularPower: string;
  shade: string;
  ambient: string;
  diffuse: string;
  interpolation: string;
}

/** 纯骨骼 VRT：软组织/脂肪全透明，骨皮质象牙白、松质骨偏黄，保留表面光照 */
export const CT_BONE_VRT_PRESET: VolumeVrtPreset = {
  name: "PACS-CT-Bone",
  //        点数  空气      低密度组织(不可见)     松质骨/钙化偏灰白     皮质骨            致密骨/金属     12bit 上限
  colorTransfer: "6 -3024 0 0 0 200 0.72 0.68 0.6 400 0.86 0.83 0.76 700 0.96 0.95 0.9 1200 1 1 1 3071 1 1 1",
  //            点数  空气   阈值以下全透明   起跳    皮质骨   致密骨    上限
  scalarOpacity: "6 -3024 0 260 0 300 0.1 600 0.55 1000 0.9 3071 0.95",
  // 梯度不透明度：骨内均匀区域保持 0.85，避免小骨看起来是空壳。
  // 首值的点数声明是内置预设的遗留写法（applyPreset 只取后 4 个数），保持一致以免混淆
  gradientOpacity: "4 0 0.85 255 1",
  specular: "0.12",
  specularPower: "10",
  shade: "1",
  ambient: "0.3",
  diffuse: "0.85",
  interpolation: "1"
};

/** CT 3D 默认预设：目前只有骨骼档，后续血管/软组织档从这里扩展并接到工具面板 */
export function resolveVolumeVrtPreset(modality: string): VolumeVrtPreset | string | undefined {
  const normalized = modality.toUpperCase();
  if (normalized === "CT") return CT_BONE_VRT_PRESET;
  if (normalized === "MR") return "MR-Default";
  return undefined;
}

/**
 * 把预设应用到体积视口。
 * Cornerstone 5.19 的 setPreset 运行时接受预设对象（非字符串时直接使用），
 * 但类型只声明了 string，所以在这唯一入口处断言，避免调用点各写一遍。
 */
export function applyVolumeVrtPreset(viewport: { setProperties: (properties: any) => void }, modality: string): void {
  const preset = resolveVolumeVrtPreset(modality);
  if (!preset) return;
  viewport.setProperties({ preset: preset as unknown as string });
}
