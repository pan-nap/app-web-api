/**
 * 3D 体渲染预设（传递函数 = 颜色曲线 + 不透明度曲线，x 坐标单位 HU）。
 *
 * 为什么不用内置 CT-Bone：它的 opacity 曲线在 -16.4 → 641.4 HU 之间线性上升，
 * 100 HU 的肌肉会拿到约 0.11 的不透明度、300 HU 拿到约 0.34，叠加 shade 光照后
 * 呈现"红色半透明皮肤"，骨骼反被软组织雾遮挡。这里的骨骼曲线改成近似阶跃：
 * 260 HU 以下直接压成 0，只保留骨与钙化。
 *
 * 使用约束：必须配合 applyWindow 在 3D 模式下跳过 voiRange。Cornerstone 的
 * setVOI 会对 volume actor 执行 RGBTransferFunction.setRange(lower, upper)，
 * 把下面这些 HU 坐标重新归一化到窗宽窗位范围内，曲线会被破坏。
 *
 * 本模块保持纯数据 + 纯函数（不 import cornerstone），便于单测；blendMode 用字符串
 * 标识，由调用方映射成 Enums.BlendModes。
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

export type Volume3DPresetId = "bone" | "soft" | "vessel" | "mip";

export interface Volume3DPresetOption {
  id: Volume3DPresetId;
  label: string;
  hint: string;
  /** mip 走最大密度投影：只剩颜色传递函数，基本忽略 opacity */
  blendMode: "composite" | "mip";
  preset: VolumeVrtPreset;
}

/** 纯骨骼 VRT：软组织/脂肪全透明，骨皮质象牙白，保留表面光照 */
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

/** 软组织 VRT：-100HU 起跳显示皮肤/脏器，骨骼只保留较暗轮廓作为定位参考 */
export const CT_SOFT_TISSUE_VRT_PRESET: VolumeVrtPreset = {
  name: "PACS-CT-Soft",
  //        点数  空气      皮肤/肌肉          脂肪偏黄           骨偏灰白           致密骨
  colorTransfer: "5 -3024 0 0 0 -100 0.86 0.7 0.58 60 0.92 0.74 0.62 500 0.9 0.87 0.8 3071 1 1 1",
  //            点数  空气   阈值以下   起跳    软组织   骨压低   上限
  scalarOpacity: "6 -3024 0 -200 0 -100 0.06 60 0.32 600 0.45 3071 0.45",
  gradientOpacity: "4 0 0.9 255 1",
  specular: "0.15",
  specularPower: "8",
  shade: "1",
  ambient: "0.35",
  diffuse: "0.8",
  interpolation: "1"
};

/**
 * 血管 VRT：只放行 200-450HU 的造影剂密度带（带通，不是高通）。
 *
 * 两个必须记住的细节：
 * 1. 骨必须**归零**而不是"压低"。opacity 是逐采样点值，沿射线会累积成 α=1-(1-a)^n，
 *    给 0.05 穿过 3cm 骨仍有几十个采样点，累积后照样是实心骨架（实测占屏比反而高于骨骼档）。
 * 2. 只有增强 CT（CTA）的造影剂落在 200-450HU 才能真显影。平扫序列血液约 40-50HU，
 *    与肌肉同密度，选此档只剩部分松质骨/钙化/层间伪影——只能靠分割（骨剔除、血管分割），
 *    调传递函数做不到。
 */
export const CT_VESSEL_VRT_PRESET: VolumeVrtPreset = {
  name: "PACS-CT-Vessel",
  //        点数  空气        低密度不可见      造影剂偏红          造影剂高浓度       骨质(不可见)      上限
  colorTransfer: "6 -3024 0 0 0 200 0.75 0.15 0.1 280 0.9 0.18 0.1 400 1 0.3 0.15 460 1 0.85 0.75 3071 1 1 1",
  //            点数  空气   阈值以下   造影剂起跳     峰值     骨归零(关键)   上限
  scalarOpacity: "7 -3024 0 200 0 240 0.35 300 0.9 400 0.9 460 0 3071 0",
  gradientOpacity: "4 0 0.6 255 1",
  specular: "0.25",
  specularPower: "12",
  shade: "1",
  ambient: "0.25",
  diffuse: "0.9",
  interpolation: "1"
};

/** MIP：最大密度投影，复用骨骼颜色；无半透明雾、边缘最锐利，但失去立体遮挡 */
export const CT_MIP_VRT_PRESET: VolumeVrtPreset = {
  ...CT_BONE_VRT_PRESET,
  name: "PACS-CT-MIP"
};

export const VOLUME_3D_PRESET_OPTIONS: Volume3DPresetOption[] = [
  { id: "bone", label: "骨骼", hint: "软组织全透明，只显示骨与钙化（默认）", blendMode: "composite", preset: CT_BONE_VRT_PRESET },
  { id: "soft", label: "软组织", hint: "显示皮肤/脏器轮廓，骨骼变暗作定位参考", blendMode: "composite", preset: CT_SOFT_TISSUE_VRT_PRESET },
  {
    id: "vessel",
    label: "血管",
    hint: "仅增强 CT（CTA）有效：只放行 200-450HU 造影剂；平扫序列血液与肌肉同密度，无血管可看",
    blendMode: "composite",
    preset: CT_VESSEL_VRT_PRESET
  },
  { id: "mip", label: "MIP 最大密度", hint: "最大密度投影，骨骼边缘最锐利但无立体遮挡", blendMode: "mip", preset: CT_MIP_VRT_PRESET }
];

export const DEFAULT_VOLUME_3D_PRESET_ID: Volume3DPresetId = "bone";

/** 取预设档位，未知 id 回落到骨骼档，避免非法值让 3D 变空白 */
export function resolveVolume3DPreset(id: string | undefined): Volume3DPresetOption {
  const matched = VOLUME_3D_PRESET_OPTIONS.find((option) => option.id === id);
  return matched || VOLUME_3D_PRESET_OPTIONS[0]!;
}

/**
 * CT 走四档预设，MR 沿用内置 MR-Default，其他模态不预设。
 * 返回字符串时调用方按普通 preset 下发即可。
 */
export function resolveVolumeVrtPreset(modality: string, id?: string): VolumeVrtPreset | string | undefined {
  const normalized = modality.toUpperCase();
  if (normalized === "CT") return resolveVolume3DPreset(id).preset;
  if (normalized === "MR") return "MR-Default";
  return undefined;
}

/**
 * 把预设应用到体积视口。
 * Cornerstone 5.19 的 setPreset 运行时接受预设对象（非字符串时直接使用），
 * 但类型只声明了 string，所以在这唯一入口处断言，避免调用点各写一遍。
 */
export function applyVolumeVrtPreset(viewport: { setProperties: (properties: any) => void }, modality: string, id?: string): void {
  const preset = resolveVolumeVrtPreset(modality, id);
  if (!preset) return;
  viewport.setProperties({ preset: preset as unknown as string });
}
