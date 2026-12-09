<template>
  <aside class="pacs-tool-panel" :class="{ 'is-collapsed': collapsed }" aria-label="PACS 常用工具">
    <header class="panel-header">
      <button
        type="button"
        class="header-icon-button"
        :aria-label="collapsed ? '展开工具面板' : '收起工具面板'"
        :title="collapsed ? '展开工具面板' : '收起工具面板'"
        @click="emit('collapse-change', !collapsed)"
      >
        <bc-icon :name="collapsed ? 'el-Expand' : 'el-Fold'" size="17" />
      </button>
      <strong v-if="!collapsed" class="panel-title">常用工具</strong>
      <span v-if="!collapsed" class="header-spacer" />
      <button
        v-if="!collapsed"
        type="button"
        class="report-button"
        title="打开检查报告"
        aria-label="打开检查报告"
        @click="emit('action', 'report')"
      >
        <bc-icon name="el-Document" size="14" />
        <span>报告</span>
      </button>
    </header>

    <div v-if="!collapsed" class="panel-body">
      <section class="panel-section selector-section" aria-label="视图设置">
        <label class="selector-row">
          <span>视图模式</span>
          <el-select
            :model-value="mode"
            size="small"
            class="compact-select"
            :disabled="busy"
            title="选择视图模式"
            @change="handleModeChange"
          >
            <el-option
              v-for="item in VIEWER_MODES"
              :key="item.value"
              :label="item.label"
              :value="item.value"
              :disabled="Boolean(modeDisabledReason(item.value))"
              :title="modeDisabledReason(item.value) || item.label"
            />
          </el-select>
        </label>
        <label v-if="mode === 'mpr'" class="selector-row">
          <span>重建方向</span>
          <el-select
            :model-value="mprOrientation"
            size="small"
            class="compact-select"
            :disabled="!canChangeMprOrientation"
            :title="canChangeMprOrientation ? '选择 MPR 重建方向' : '多视口布局已固定方向，请切换为 1 × 1 后调整'"
            @change="handleOrientationChange"
          >
            <el-option
              v-for="item in MPR_ORIENTATION_OPTIONS"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </label>
        <label class="selector-row">
          <span>序列内布局</span>
          <el-select
            :model-value="layout"
            size="small"
            class="compact-select"
            :disabled="busy"
            title="选择序列内布局"
            @change="handleLayoutChange"
          >
            <el-option
              v-for="item in VIEWER_LAYOUTS"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </label>
        <label class="selector-row">
          <span>预设窗位</span>
          <el-select
            :model-value="currentWindowIndex"
            size="small"
            class="compact-select"
            :disabled="busy"
            title="选择预设窗宽窗位"
            @change="handleWindowChange"
          >
            <el-option
              v-for="(item, index) in windowOptions"
              :key="`${item.label}-${index}`"
              :label="item.label"
              :value="String(index)"
              :title="`中心 ${item.center} / 窗宽 ${item.width}`"
            />
          </el-select>
        </label>
        <label class="selector-row">
          <span>伪彩方案</span>
          <el-select
            model-value="gray"
            size="small"
            class="compact-select"
            disabled
            title="当前版本仅支持灰阶显示，未接入伪彩方案"
          >
            <el-option label="灰阶" value="gray" />
          </el-select>
        </label>
      </section>

      <section class="panel-section" aria-label="视图操作">
        <div class="section-heading">
          <span>视图操作</span>
          <span class="section-hint">左键工具</span>
        </div>
        <div class="tool-grid common-grid">
          <button
            v-for="item in commonButtons"
            :key="item.id"
            type="button"
            class="tool-button"
            :class="{ 'is-active': isButtonActive(item) }"
            :disabled="Boolean(buttonDisabledReason(item))"
            :title="buttonTitle(item)"
            :aria-label="item.label"
            :aria-pressed="isButtonActive(item)"
            @click="handleButtonClick(item)"
          >
            <bc-icon :name="item.icon" size="18" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </section>

      <section class="panel-section" aria-label="电影回放">
        <div class="section-heading">
          <span>电影回放</span>
          <span class="section-hint">Cine</span>
        </div>
        <div class="cine-controls">
          <div class="cine-buttons">
            <button
              v-for="item in cineButtons"
              :key="item.action"
              type="button"
              class="cine-button"
              :class="{ 'is-active': item.action === 'toggle-cine' && cinePlaying }"
              :disabled="Boolean(cineButtonDisabledReason(item))"
              :title="cineButtonTitle(item)"
              :aria-label="item.label"
              @click="emit('action', item.action)"
            >
              <bc-icon
                :name="item.action === 'toggle-cine' && cinePlaying ? 'el-VideoPause' : item.icon"
                size="16"
              />
            </button>
          </div>
          <div class="fps-control">
            <span>FPS</span>
            <el-select
              :model-value="cineFps"
              size="small"
              class="fps-select"
              :disabled="busy"
              title="选择播放帧率"
              @change="handleCineFpsChange"
            >
              <el-option
                v-for="fps in cineFpsOptions"
                :key="fps"
                :label="String(fps)"
                :value="fps"
              />
            </el-select>
          </div>
          <button
            type="button"
            class="loop-toggle"
            :class="{ 'is-active': cineLoop }"
            role="switch"
            :aria-checked="cineLoop"
            :disabled="busy"
            title="切换循环播放"
            @click="emit('cine-loop-change', !cineLoop)"
          >
            <span class="toggle-track"><span class="toggle-thumb" /></span>
            <span>循环</span>
          </button>
        </div>
      </section>

      <section class="panel-section tools-section" aria-label="测量与标注工具">
        <div class="section-heading tool-tab-heading">
          <span>工具</span>
          <div class="tool-tabs" aria-label="工具分类">
            <button
              type="button"
              :class="{ 'is-active': toolTab === 'measure' }"
              :aria-pressed="toolTab === 'measure'"
              @click="toolTab = 'measure'"
            >
              测量
            </button>
            <button
              type="button"
              :class="{ 'is-active': toolTab === 'annotate' }"
              :aria-pressed="toolTab === 'annotate'"
              @click="toolTab = 'annotate'"
            >
              标注
            </button>
          </div>
        </div>
        <div class="tool-stack" :data-active-tab="toolTab">
          <div class="tool-group" :class="{ 'is-muted': toolTab !== 'measure' }">
            <div class="group-heading">
              <span>测量工具</span>
              <span>{{ measurementButtons.length }}</span>
            </div>
            <div class="tool-grid measurement-grid">
              <button
                v-for="item in measurementButtons"
                :key="item.id"
                type="button"
                class="tool-button"
                :class="{ 'is-active': isButtonActive(item) }"
                :disabled="Boolean(buttonDisabledReason(item))"
                :title="buttonTitle(item)"
                :aria-label="item.label"
                :aria-pressed="isButtonActive(item)"
                @click="handleButtonClick(item)"
              >
                <bc-icon :name="item.icon" size="17" />
                <span>{{ item.label }}</span>
              </button>
            </div>
          </div>

          <div class="tool-group" :class="{ 'is-muted': toolTab !== 'annotate' }">
            <div class="group-heading">
              <span>标注与动作</span>
              <span>{{ annotationButtons.length }}</span>
            </div>
            <div class="tool-grid annotation-grid">
              <button
                v-for="item in annotationButtons"
                :key="item.id"
                type="button"
                class="tool-button"
                :class="{
                  'is-active': isButtonActive(item),
                  'is-loading': saving && item.action === 'save',
                }"
                :disabled="Boolean(buttonDisabledReason(item))"
                :title="buttonTitle(item)"
                :aria-label="item.label"
                :aria-pressed="isButtonActive(item)"
                :aria-busy="saving && item.action === 'save'"
                @click="handleButtonClick(item)"
              >
                <bc-icon
                  :name="saving && item.action === 'save' ? 'el-Loading' : item.icon"
                  size="17"
                  :class="{ spin: saving && item.action === 'save' }"
                />
                <span>{{ item.label }}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="panel-section" aria-label="参考与动作">
        <div class="reference-actions">
          <button
            type="button"
            class="reference-button"
            title="复制当前影像"
            aria-label="复制当前影像"
            @click="emit('action', 'copy')"
          >
            <bc-icon name="el-CopyDocument" size="15" />
            <span>复制</span>
          </button>
          <button
            type="button"
            class="reference-button"
            disabled
            title="当前版本未接入插图功能"
            aria-label="插图，当前版本不可用"
          >
            <bc-icon name="el-Picture" size="15" />
            <span>插图</span>
          </button>
          <span class="dicom-status" :title="dicomStatusTitle">
            <span class="status-dot" :class="{ 'is-busy': exportingDicom || importingDicom }" />
            DICOM {{ dicomObjectCount }}
          </span>
        </div>
      </section>

      <section class="panel-section display-section" aria-label="显示设置">
        <div class="section-heading">
          <span>显示设置</span>
          <span class="section-hint">显示</span>
        </div>
        <div class="display-grid">
          <button
            v-for="item in displayFitButtons"
            :key="item.id"
            type="button"
            class="display-action"
            :title="item.label"
            :aria-label="item.label"
            @click="emit('action', item.action)"
          >
            <bc-icon :name="item.icon" size="14" />
            <span>{{ item.label }}</span>
          </button>
          <button
            v-for="item in displayOptions"
            :key="item.id"
            type="button"
            class="display-option"
            :class="{ 'is-active': displayOptionChecked(item) }"
            :disabled="Boolean(item.disabledReason)"
            role="switch"
            :aria-checked="displayOptionChecked(item)"
            :title="item.disabledReason || item.label"
            @click="handleDisplayOption(item)"
          >
            <bc-icon :name="item.icon" size="14" />
            <span class="display-option-label">{{ item.label }}</span>
            <span class="option-indicator">
              <bc-icon v-if="displayOptionChecked(item)" name="el-Check" size="11" />
            </span>
          </button>
        </div>
      </section>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  VIEWPORT_LAYOUTS as VIEWER_LAYOUTS,
  VIEWER_MODES,
  MPR_ORIENTATION_OPTIONS,
  CT_WINDOW_PRESETS,
  type ViewerMode,
  type ViewerLayout,
  type MprOrientation,
} from '../pacsViewer'

type PanelAction =
  | 'reset'
  | 'rotate'
  | 'invert'
  | 'mirror'
  | 'capture'
  | 'copy'
  | 'save'
  | 'reload'
  | 'clear'
  | 'delete'
  | 'fit-window'
  | 'fit-image'
  | 'annotations'
  | 'scale'
  | 'report'
  | 'exit'
  | 'toggle-cine'
  | 'first-frame'
  | 'previous-frame'
  | 'next-frame'
  | 'last-frame'

interface PanelButton {
  id: string
  label: string
  icon: string
  tool?: string
  action?: PanelAction
  mode?: ViewerMode
  requiresWrite?: boolean
  disabledReason?: string
}

interface CineButton {
  action: 'toggle-cine' | 'first-frame' | 'previous-frame' | 'next-frame' | 'last-frame'
  label: string
  icon: string
}

interface DisplayOption {
  id:
    | 'annotations'
    | 'scale'
    | 'continuous'
    | 'sync-annotation'
    | 'sync-position'
    | 'sync-index'
    | 'smooth'
    | 'original'
  label: string
  icon: string
  action?: 'annotations' | 'scale'
  disabledReason?: string
}

const props = withDefaults(
  defineProps<{
    mode: ViewerMode
    layout: ViewerLayout
    mprOrientation: MprOrientation
    activeTool: string
    windowPresets: { label: string; center: number; width: number }[]
    currentWindowIndex: string
    canWrite: boolean
    volumeAvailable: boolean
    busy: boolean
    saving: boolean
    exportingDicom: boolean
    importingDicom: boolean
    dicomObjectCount: number
    cinePlaying: boolean
    cineFps: number
    cineLoop: boolean
    invert: boolean
    mirror: boolean
    annotationsVisible: boolean
    scaleVisible: boolean
    collapsed?: boolean
  }>(),
  {
    collapsed: false,
  },
)

const emit = defineEmits<{
  (event: 'mode-change', value: ViewerMode): void
  (event: 'layout-change', value: ViewerLayout): void
  (event: 'orientation-change', value: MprOrientation): void
  (event: 'window-change', value: string): void
  (event: 'tool-change', value: string): void
  (event: 'action', value: PanelAction): void
  (event: 'cine-fps-change', value: number): void
  (event: 'cine-loop-change', value: boolean): void
  (event: 'collapse-change', value: boolean): void
}>()

const toolTab = ref<'measure' | 'annotate'>('measure')
const cineFpsOptions = [5, 10, 15, 20, 30, 60]
const windowOptions = computed(() =>
  props.windowPresets.length ? props.windowPresets : CT_WINDOW_PRESETS,
)
const canChangeMprOrientation = computed(() => !props.busy && props.layout === '1x1')

const commonButtons: PanelButton[] = [
  { id: 'rotate', label: '旋转', icon: 'el-RefreshRight', action: 'rotate' },
  { id: 'window', label: '调窗', icon: 'el-Setting', tool: 'WindowLevel' },
  { id: 'pan', label: '移动', icon: 'el-Rank', tool: 'Pan' },
  { id: 'zoom', label: '缩放', icon: 'el-ZoomIn', tool: 'Zoom' },
  {
    id: 'perspective',
    label: '透视',
    icon: 'el-View',
    disabledReason: '当前版本未接入透视工具',
  },
  { id: 'invert', label: '反色', icon: 'el-Picture', action: 'invert' },
  { id: 'mirror', label: '镜像', icon: 'el-Refresh', action: 'mirror' },
  {
    id: 'meeting',
    label: '会议',
    icon: 'el-VideoCamera',
    disabledReason: '当前版本未接入远程会议',
  },
  { id: 'reset', label: '重置', icon: 'el-RefreshLeft', action: 'reset' },
]

const cineButtons: CineButton[] = [
  { action: 'first-frame', label: '首帧', icon: 'el-DArrowLeft' },
  { action: 'previous-frame', label: '上一帧', icon: 'el-ArrowLeft' },
  { action: 'toggle-cine', label: '播放或暂停', icon: 'el-VideoPlay' },
  { action: 'next-frame', label: '下一帧', icon: 'el-ArrowRight' },
  { action: 'last-frame', label: '末帧', icon: 'el-DArrowRight' },
]

const measurementButtons: PanelButton[] = [
  { id: 'length', label: '直线', icon: 'el-Minus', tool: 'Length', requiresWrite: true },
  { id: 'probe', label: '中心点', icon: 'el-Aim', tool: 'Probe', requiresWrite: true },
  { id: 'crosshair', label: '十字', icon: 'el-Plus', tool: 'Crosshairs' },
  { id: 'angle', label: '角度', icon: 'el-Sort', tool: 'Angle', requiresWrite: true },
  { id: 'cobb', label: 'Cobb', icon: 'el-Connection', tool: 'CobbAngle', requiresWrite: true },
  { id: 'ct-value', label: 'CT值', icon: 'el-Info', tool: 'Probe', requiresWrite: true },
  {
    id: 'cardiac-window',
    label: '心窗',
    icon: 'el-View',
    disabledReason: '当前版本未接入心脏短轴切面工具',
  },
  {
    id: 'ellipse',
    label: '椭圆',
    icon: 'el-Circle',
    tool: 'EllipticalROI',
    requiresWrite: true,
  },
  { id: 'circle', label: '圆形', icon: 'el-CircleCheck', tool: 'CircleROI', requiresWrite: true },
  {
    id: 'rectangle',
    label: '矩形',
    icon: 'el-Rank',
    tool: 'RectangleROI',
    requiresWrite: true,
  },
  {
    id: 'pen',
    label: '钢笔',
    icon: 'el-EditPen',
    disabledReason: '当前版本未接入自由绘制工具',
  },
  {
    id: 'eyedropper',
    label: '吸管',
    icon: 'el-TakeawayBox',
    disabledReason: '当前版本未接入像素取色工具',
  },
  { id: 'ruler', label: '标尺', icon: 'el-Document', tool: 'Bidirectional', requiresWrite: true },
  {
    id: 'measure-sync',
    label: '同步',
    icon: 'el-Connection',
    disabledReason: '当前版本未接入测量同步',
  },
  {
    id: 'curved-surface',
    label: '曲面',
    icon: 'el-DataLine',
    disabledReason: '当前版本未接入曲面重建测量',
  },
  {
    id: 'cylinder',
    label: '圆柱',
    icon: 'el-Odometer',
    disabledReason: '当前版本未接入圆柱体积测量',
  },
]

const annotationButtons: PanelButton[] = [
  {
    id: 'continuous',
    label: '连续标注',
    icon: 'el-EditPen',
    disabledReason: '当前版本未接入连续标注模式',
  },
  { id: 'save', label: '保存', icon: 'el-DocumentChecked', action: 'save', requiresWrite: true },
  { id: '3d', label: '3D', icon: 'el-Cpu', mode: '3d' },
  {
    id: 'deep-copy',
    label: '深拷贝',
    icon: 'el-CopyDocument',
    disabledReason: '当前版本未接入批注深拷贝',
  },
  { id: 'capture', label: '截屏', icon: 'el-Camera', action: 'capture' },
  { id: 'video', label: '视频', icon: 'el-VideoCamera', mode: 'cine' },
  { id: 'mirror', label: '镜像', icon: 'el-Refresh', action: 'mirror' },
  { id: 'delete', label: '删除', icon: 'el-Delete', action: 'delete', requiresWrite: true },
  { id: 'clear', label: '清除', icon: 'el-Remove', action: 'clear', requiresWrite: true },
  {
    id: 'arrow',
    label: '箭头',
    icon: 'el-TopRight',
    tool: 'ArrowAnnotate',
    requiresWrite: true,
  },
]

const displayFitButtons: {
  id: string
  label: string
  icon: string
  action: 'fit-window' | 'fit-image'
}[] = [
  { id: 'fit-window', label: '适应窗口', icon: 'el-FullScreen', action: 'fit-window' },
  { id: 'fit-image', label: '适应图像', icon: 'el-Crop', action: 'fit-image' },
]

const displayOptions: DisplayOption[] = [
  { id: 'annotations', label: '显示标注', icon: 'el-EditPen', action: 'annotations' },
  { id: 'scale', label: '显示标尺', icon: 'el-Document', action: 'scale' },
  {
    id: 'continuous',
    label: '连续标注',
    icon: 'el-EditPen',
    disabledReason: '当前版本未接入连续标注模式',
  },
  {
    id: 'sync-annotation',
    label: '同步标注',
    icon: 'el-Connection',
    disabledReason: '当前版本未接入多视图批注同步',
  },
  {
    id: 'sync-position',
    label: '位置同步切片',
    icon: 'el-Position',
    disabledReason: '当前版本未接入空间位置同步',
  },
  {
    id: 'sync-index',
    label: '索引同步切片',
    icon: 'el-Sort',
    disabledReason: '当前版本未接入切片索引同步',
  },
  {
    id: 'smooth',
    label: '平滑缩放',
    icon: 'el-ZoomIn',
    disabledReason: '当前版本未接入平滑缩放设置',
  },
  {
    id: 'original',
    label: '原始缩放',
    icon: 'el-ScaleToOriginal',
    disabledReason: '当前版本未接入原始像素缩放',
  },
]

const dicomStatusTitle = computed(() => {
  if (props.importingDicom) return '正在导入 DICOM 批注对象'
  if (props.exportingDicom) return '正在导出 DICOM 批注对象'
  return `已加载 ${props.dicomObjectCount} 个 DICOM 批注对象`
})

function modeDisabledReason(mode: ViewerMode) {
  if (props.busy) return '影像视口正在切换或加载'
  if ((mode === 'mpr' || mode === '3d') && !props.volumeAvailable) {
    return mode === 'mpr'
      ? '当前没有可用的体积数据，MPR 不可用'
      : '当前没有可用的体积数据，3D 不可用'
  }
  return ''
}

function buttonDisabledReason(button: PanelButton) {
  if (props.busy) return '影像视口正在切换或加载'
  if (button.disabledReason) return button.disabledReason
  if (button.requiresWrite && !props.canWrite) return '当前用户没有批注编辑权限'
  if (button.tool && props.mode === '3d') return '3D 模式不支持此测量工具'
  if (button.mode === '3d' && !props.volumeAvailable) return '当前没有可用的体积数据，3D 不可用'
  if (button.action === 'save' && props.saving) return '正在处理批注'
  return ''
}

function buttonTitle(button: PanelButton) {
  return buttonDisabledReason(button) || button.label
}

function isButtonActive(button: PanelButton) {
  if (button.tool) return props.activeTool === button.tool
  if (button.action === 'invert') return props.invert
  if (button.action === 'mirror') return props.mirror
  if (button.mode) return props.mode === button.mode
  return false
}

function handleButtonClick(button: PanelButton) {
  if (buttonDisabledReason(button)) return
  if (button.tool) {
    emit('tool-change', button.tool)
    return
  }
  if (button.action) {
    emit('action', button.action)
    return
  }
  if (button.mode) emit('mode-change', button.mode)
}

function cineButtonDisabledReason(button: CineButton) {
  if (props.busy) return '影像视口正在切换或加载'
  if (props.mode === '3d' && button.action !== 'toggle-cine') return '3D 模式不支持逐帧浏览'
  if (props.mode === 'mpr' && button.action !== 'toggle-cine') return 'MPR 模式不支持逐帧浏览，请先切换到电影模式'
  return ''
}

function cineButtonTitle(button: CineButton) {
  if (cineButtonDisabledReason(button)) return cineButtonDisabledReason(button)
  if (button.action === 'toggle-cine') return props.cinePlaying ? '暂停电影回放' : '播放电影回放'
  return button.label
}

function handleModeChange(value: ViewerMode) {
  if (!modeDisabledReason(value)) emit('mode-change', value)
}

function handleLayoutChange(value: ViewerLayout) {
  emit('layout-change', value)
}

function handleOrientationChange(value: MprOrientation) {
  if (canChangeMprOrientation.value) emit('orientation-change', value)
}

function handleWindowChange(value: string) {
  emit('window-change', String(value))
}

function handleCineFpsChange(value: number | string) {
  const fps = Number(value)
  if (Number.isFinite(fps) && fps > 0) emit('cine-fps-change', fps)
}

function displayOptionChecked(option: DisplayOption) {
  if (option.id === 'annotations') return props.annotationsVisible
  if (option.id === 'scale') return props.scaleVisible
  return false
}

function handleDisplayOption(option: DisplayOption) {
  if (option.disabledReason || !option.action) return
  emit('action', option.action)
}
</script>

<style scoped>
.pacs-tool-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  color: #d5d9df;
  background: #111418;
  border: 1px solid #2a3038;
  border-radius: 4px;
  font-size: 12px;
  line-height: 1.4;
}

.panel-header {
  display: flex;
  flex: 0 0 40px;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  background: #181c22;
  border-bottom: 1px solid #2a3038;
}

.header-icon-button,
.report-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  color: #d5d9df;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 3px;
  cursor: pointer;
}

.header-icon-button {
  width: 28px;
  padding: 0;
}

.header-icon-button:hover,
.report-button:hover {
  color: #e6a23c;
  background: #222832;
  border-color: #3a424d;
}

.header-icon-button:focus-visible,
.report-button:focus-visible,
.tool-button:focus-visible,
.cine-button:focus-visible,
.loop-toggle:focus-visible,
.reference-button:focus-visible,
.display-action:focus-visible,
.display-option:focus-visible,
.tool-tabs button:focus-visible {
  outline: 1px solid #e6a23c;
  outline-offset: 1px;
}

.panel-title {
  color: #eef1f5;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.header-spacer {
  flex: 1;
}

.report-button {
  gap: 5px;
  padding: 0 9px;
  color: #e6a23c;
  border-color: #51422e;
  background: #2a241c;
}

.panel-body {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-color: #3a424d #181c22;
  scrollbar-width: thin;
}

.panel-body::-webkit-scrollbar {
  width: 5px;
}

.panel-body::-webkit-scrollbar-thumb {
  background: #3a424d;
  border-radius: 4px;
}

.panel-body::-webkit-scrollbar-track {
  background: #181c22;
}

.panel-section {
  padding: 9px 10px 10px;
  border-bottom: 1px solid #2a3038;
}

.panel-section:last-child {
  border-bottom: 0;
}

.selector-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 10px;
  padding-bottom: 10px;
}

.selector-row {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 28px;
  color: #8b949f;
}

.compact-select,
.fps-select {
  width: 100%;
  min-width: 0;
}

.compact-select :deep(.el-select__wrapper),
.fps-select :deep(.el-select__wrapper) {
  min-height: 28px;
  padding: 0 8px;
  color: #d5d9df;
  background: #181c22;
  border-radius: 3px;
  box-shadow: 0 0 0 1px #2a3038 inset;
}

.compact-select :deep(.el-select__wrapper:hover),
.fps-select :deep(.el-select__wrapper:hover) {
  box-shadow: 0 0 0 1px #454e59 inset;
}

.compact-select :deep(.el-select__wrapper.is-focused),
.fps-select :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px #e6a23c inset;
}

.compact-select :deep(.el-select__placeholder),
.compact-select :deep(.el-select__suffix),
.fps-select :deep(.el-select__suffix) {
  color: #8b949f;
}

.compact-select.is-disabled :deep(.el-select__wrapper),
.fps-select.is-disabled :deep(.el-select__wrapper) {
  background: #15191e;
  box-shadow: 0 0 0 1px #242a31 inset;
}

.section-heading,
.group-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
  color: #aeb6c0;
  font-size: 12px;
  font-weight: 500;
}

.section-hint,
.group-heading > span:last-child {
  color: #65707d;
  font-size: 11px;
  font-weight: 400;
}

.tool-grid {
  display: grid;
  gap: 4px;
}

.common-grid,
.annotation-grid {
  grid-template-columns: repeat(5, minmax(0, 1fr));
}

.measurement-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.tool-button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  height: 46px;
  padding: 3px 1px;
  color: #aeb6c0;
  background: #181c22;
  border: 1px solid #2a3038;
  border-radius: 3px;
  font: inherit;
  cursor: pointer;
  transition:
    color 120ms ease,
    background 120ms ease,
    border-color 120ms ease;
}

.tool-button :deep(.bc-icon) {
  flex: 0 0 auto;
}

.tool-button span {
  max-width: 100%;
  overflow: hidden;
  font-size: 11px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-button:hover:not(:disabled) {
  color: #eef1f5;
  background: #222832;
  border-color: #454e59;
}

.tool-button.is-active {
  color: #e6a23c;
  background: #2a241c;
  border-color: #8a642f;
}

.tool-button:disabled,
.cine-button:disabled,
.reference-button:disabled,
.display-option:disabled {
  color: #545e69;
  background: #15191e;
  border-color: #242a31;
  cursor: not-allowed;
}

.cine-controls {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.cine-buttons {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.cine-button {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-width: 0;
  height: 28px;
  padding: 0;
  color: #aeb6c0;
  background: #181c22;
  border: 1px solid #2a3038;
  border-radius: 3px;
  cursor: pointer;
}

.cine-button:hover:not(:disabled) {
  color: #eef1f5;
  border-color: #454e59;
}

.cine-button.is-active {
  color: #e6a23c;
  background: #2a241c;
  border-color: #8a642f;
}

.fps-control {
  display: flex;
  flex: 0 0 76px;
  align-items: center;
  gap: 5px;
  color: #8b949f;
}

.fps-select {
  flex: 1;
}

.loop-toggle {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0;
  color: #8b949f;
  background: transparent;
  border: 0;
  font: inherit;
  cursor: pointer;
}

.loop-toggle.is-active {
  color: #d5d9df;
}

.toggle-track {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 25px;
  height: 14px;
  padding: 2px;
  box-sizing: border-box;
  background: #343c46;
  border-radius: 10px;
  transition: background 120ms ease;
}

.toggle-thumb {
  width: 10px;
  height: 10px;
  background: #aeb6c0;
  border-radius: 50%;
  transition:
    transform 120ms ease,
    background 120ms ease;
}

.loop-toggle.is-active .toggle-track {
  background: #715329;
}

.loop-toggle.is-active .toggle-thumb {
  background: #e6a23c;
  transform: translateX(11px);
}

.tool-tab-heading {
  margin-bottom: 6px;
}

.tool-tabs {
  display: inline-flex;
  padding: 2px;
  background: #181c22;
  border: 1px solid #2a3038;
  border-radius: 3px;
}

.tool-tabs button {
  height: 21px;
  padding: 0 10px;
  color: #8b949f;
  background: transparent;
  border: 0;
  border-radius: 2px;
  font: inherit;
  cursor: pointer;
}

.tool-tabs button.is-active {
  color: #e6a23c;
  background: #2a241c;
}

.tool-stack {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.tool-stack[data-active-tab='annotate'] .tool-group:first-child {
  order: 2;
}

.tool-stack[data-active-tab='annotate'] .tool-group:last-child {
  order: 1;
}

.tool-group {
  transition: opacity 120ms ease;
}

.tool-group.is-muted {
  opacity: 0.68;
}

.group-heading {
  margin-bottom: 5px;
  color: #8b949f;
  font-size: 11px;
}

.reference-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.reference-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  color: #aeb6c0;
  background: #181c22;
  border: 1px solid #2a3038;
  border-radius: 3px;
  font: inherit;
  cursor: pointer;
}

.reference-button:hover:not(:disabled) {
  color: #eef1f5;
  border-color: #454e59;
}

.dicom-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  color: #65707d;
  font-size: 11px;
  white-space: nowrap;
}

.status-dot {
  width: 5px;
  height: 5px;
  background: #6f9e58;
  border-radius: 50%;
}

.status-dot.is-busy {
  background: #e6a23c;
}

.display-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}

.display-action,
.display-option {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 28px;
  padding: 0 7px;
  color: #aeb6c0;
  background: #181c22;
  border: 1px solid #2a3038;
  border-radius: 3px;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.display-action:hover,
.display-option:hover:not(:disabled) {
  color: #eef1f5;
  border-color: #454e59;
}

.display-option.is-active {
  color: #e6a23c;
  background: #2a241c;
  border-color: #8a642f;
}

.display-option-label {
  min-width: 0;
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.option-indicator {
  display: inline-flex;
  flex: 0 0 14px;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  margin-left: auto;
  color: #e6a23c;
  background: #111418;
  border: 1px solid #3a424d;
  border-radius: 2px;
}

.display-option.is-active .option-indicator {
  border-color: #8a642f;
}

.display-option:disabled .option-indicator {
  color: #545e69;
  border-color: #2a3038;
}

.is-collapsed .panel-header {
  justify-content: center;
  padding: 0;
}

.spin {
  animation: pacs-tool-spin 900ms linear infinite;
}

@keyframes pacs-tool-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 320px) {
  .panel-section {
    padding-right: 8px;
    padding-left: 8px;
  }

  .selector-row {
    grid-template-columns: 64px minmax(0, 1fr);
    gap: 6px;
  }

  .cine-controls {
    flex-wrap: wrap;
  }

  .cine-buttons {
    flex-basis: 100%;
  }
}
</style>
