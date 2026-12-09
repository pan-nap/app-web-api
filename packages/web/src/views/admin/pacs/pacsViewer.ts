export type ViewerMode = 'stack' | 'mpr' | '3d' | 'cine'
export type MprOrientation = 'axial' | 'coronal' | 'sagittal'
export type ViewerLayout = '1x1' | '1x2' | '2x1' | '2x2'

export interface ViewportLayoutOption {
  value: ViewerLayout
  label: string
  columns: number
  rows: number
  count: number
}

export const VIEWPORT_LAYOUTS: ViewportLayoutOption[] = [
  { value: '1x1', label: '1 × 1', columns: 1, rows: 1, count: 1 },
  { value: '1x2', label: '1 × 2', columns: 2, rows: 1, count: 2 },
  { value: '2x1', label: '2 × 1', columns: 1, rows: 2, count: 2 },
  { value: '2x2', label: '2 × 2', columns: 2, rows: 2, count: 4 },
]

export const VIEWER_MODES: { value: ViewerMode; label: string }[] = [
  { value: 'stack', label: '序列' },
  { value: 'mpr', label: 'MPR' },
  { value: '3d', label: '3D' },
  { value: 'cine', label: '电影' },
]

export const MPR_ORIENTATION_OPTIONS: { value: MprOrientation; label: string }[] = [
  { value: 'axial', label: '轴位' },
  { value: 'coronal', label: '冠状位' },
  { value: 'sagittal', label: '矢状位' },
]

export const MPR_ORIENTATION_LABELS: Record<MprOrientation, string> = {
  axial: '轴位 [A]',
  coronal: '冠状位 [H]',
  sagittal: '矢状位 [S]',
}

export const CT_WINDOW_PRESETS = [
  { label: '腹窗', center: 40, width: 400 },
  { label: '肺窗', center: -600, width: 1500 },
  { label: '骨窗', center: 400, width: 1800 },
  { label: '脑窗', center: 40, width: 80 },
  { label: '软组织', center: 50, width: 350 },
]

export const getViewportLayout = (layout: ViewerLayout) =>
  VIEWPORT_LAYOUTS.find((item) => item.value === layout) || VIEWPORT_LAYOUTS[0]!

export const getViewportCount = (mode: ViewerMode, layout: ViewerLayout) =>
  mode === 'mpr' ? getViewportLayout(layout).count : 1

export const getMprOrientations = (
  layout: ViewerLayout,
  selected: MprOrientation,
): MprOrientation[] => {
  const count = getViewportCount('mpr', layout)
  if (count === 1) return [selected]
  if (count === 2) return ['coronal', 'axial']
  return ['coronal', 'axial', 'sagittal', 'axial']
}

export const formatStudyDate = (value?: string | null) => {
  if (!value) return '-'
  const compact = value.replaceAll('-', '')
  if (!/^\d{8}/.test(compact)) return value
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`
}
