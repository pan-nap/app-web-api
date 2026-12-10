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
        <PacsIcon :name="collapsed ? 'expand' : 'menu'" :size="16" />
      </button>
      <strong v-if="!collapsed" class="panel-title">常用工具</strong>
      <span v-if="!collapsed" class="header-spacer" />
      <span v-if="!collapsed" class="dicom-badge" :title="dicomStatusTitle"> DICOM {{ dicomObjectCount }} </span>
      <button
        v-if="!collapsed"
        type="button"
        class="header-icon-button"
        title="保存批注"
        aria-label="保存批注"
        :disabled="saving"
        @click="emit('action', 'save')"
      >
        <PacsIcon name="save" :size="16" />
      </button>
      <button
        v-if="!collapsed"
        type="button"
        class="header-icon-button"
        title="打开检查报告"
        aria-label="打开检查报告"
        @click="emit('action', 'report')"
      >
        <PacsIcon name="report" :size="16" />
      </button>
    </header>

    <div v-if="!collapsed" class="panel-body">
      <section class="panel-section selector-section" aria-label="视图设置">
        <div class="selector-grid">
          <label class="selector-row">
            <span>视图模式</span>
            <el-select :model-value="mode" size="small" class="compact-select" :disabled="busy" title="选择视图模式" @change="handleModeChange">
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
          <label class="selector-row">
            <span>序列间布局</span>
            <el-select :model-value="layout" size="small" class="compact-select" :disabled="busy" title="选择多视口布局" @change="handleLayoutChange">
              <el-option v-for="item in VIEWER_LAYOUTS" :key="item.value" :label="item.label" :value="item.value" />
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
              <el-option v-for="item in MPR_ORIENTATION_OPTIONS" :key="item.value" :label="item.label" :value="item.value" />
            </el-select>
          </label>
          <label class="selector-row">
            <span>预设窗位值</span>
            <el-select
              :model-value="currentWindowIndex"
              size="small"
              class="compact-select"
              :disabled="busy || mode === '3d'"
              :title="mode === '3d' ? '3D 体渲染使用传递函数，窗宽窗位不参与；请用下方「3D 渲染」' : '选择预设窗宽窗位'"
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
          <label v-if="mode === '3d'" class="selector-row">
            <span>3D 渲染</span>
            <el-select
              :model-value="volumePreset"
              size="small"
              class="compact-select"
              :disabled="busy"
              title="选择 3D 体渲染传递函数方案"
              @change="handleVolumePresetChange"
            >
              <el-option v-for="item in VOLUME_3D_PRESET_OPTIONS" :key="item.id" :label="item.label" :value="item.id" :title="item.hint" />
            </el-select>
          </label>
          <label class="selector-row">
            <span>伪彩色方案</span>
            <el-select model-value="gray" size="small" class="compact-select" disabled title="当前版本仅支持灰阶显示，未接入伪彩方案">
              <el-option label="灰阶" value="gray" />
            </el-select>
          </label>
        </div>
      </section>

      <section class="panel-section" aria-label="视图操作">
        <div class="tool-grid icon-grid">
          <button
            v-for="item in operationButtons"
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
            <PacsIcon :name="item.icon" :size="22" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </section>

      <section class="panel-section" aria-label="电影回放">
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
              <PacsIcon :name="item.action === 'toggle-cine' && cinePlaying ? 'pause' : item.icon" :size="15" />
            </button>
          </div>
          <div class="fps-control">
            <span>速度</span>
            <el-select :model-value="cineFps" size="small" class="fps-select" :disabled="busy" title="选择播放帧率" @change="handleCineFpsChange">
              <el-option v-for="fps in cineFpsOptions" :key="fps" :label="String(fps)" :value="fps" />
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

      <section class="panel-section" aria-label="测量与图形工具">
        <div class="tool-grid icon-grid">
          <button
            v-for="item in measureButtons"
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
            <PacsIcon :name="item.icon" :size="22" />
            <span>{{ item.label }}</span>
          </button>
        </div>
        <div class="tool-grid icon-grid graphic-grid">
          <button
            v-for="item in graphicButtons"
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
            <PacsIcon :name="item.icon" :size="22" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </section>

      <section class="panel-section" aria-label="标注操作">
        <div class="tool-grid icon-grid">
          <button
            v-for="item in actionButtons"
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
            <PacsIcon :name="item.icon" :size="22" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </section>

      <section class="panel-section setting-section" aria-label="修改设置信息">
        <div class="section-heading">
          <span>修改设置信息</span>
        </div>
        <div class="setting-grid">
          <button
            v-for="item in settingButtons"
            :key="item.id"
            type="button"
            class="setting-button"
            :class="{ 'is-active': settingButtonActive(item) }"
            :disabled="Boolean(settingButtonDisabledReason(item))"
            :title="settingButtonDisabledReason(item) || item.label"
            @click="handleSettingClick(item)"
          >
            <PacsIcon :name="item.icon" :size="14" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </section>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from "vue";
import {
  VIEWPORT_LAYOUTS as VIEWER_LAYOUTS,
  VIEWER_MODES,
  MPR_ORIENTATION_OPTIONS,
  CT_WINDOW_PRESETS,
  type ViewerMode,
  type ViewerLayout,
  type MprOrientation
} from "../pacsViewer";
import PacsIcon from "../icons/PacsIcon.vue";
import type { PacsIconName } from "../icons/pacsIcons";
import { VOLUME_3D_PRESET_OPTIONS } from "../pacsVolumePresets";

type PanelAction =
  | "reset"
  | "rotate"
  | "invert"
  | "mirror"
  | "capture"
  | "copy"
  | "save"
  | "reload"
  | "clear"
  | "delete"
  | "fit-window"
  | "fit-image"
  | "annotations"
  | "scale"
  | "report"
  | "exit"
  | "toggle-cine"
  | "first-frame"
  | "previous-frame"
  | "next-frame"
  | "last-frame";

interface PanelButton {
  id: string;
  label: string;
  icon: PacsIconName;
  tool?: string;
  action?: PanelAction;
  mode?: ViewerMode;
  requiresWrite?: boolean;
  disabledReason?: string;
}

interface CineButton {
  action: "toggle-cine" | "first-frame" | "previous-frame" | "next-frame" | "last-frame";
  label: string;
  icon: PacsIconName;
}

interface SettingButton {
  id:
    | "fit-window"
    | "fit-image"
    | "continuous"
    | "sync-annotation"
    | "sync-position"
    | "sync-index"
    | "smooth"
    | "original"
    | "annotations"
    | "scale";
  label: string;
  icon: PacsIconName;
  action?: "fit-window" | "fit-image" | "annotations" | "scale";
  disabledReason?: string;
}

const props = withDefaults(
  defineProps<{
    mode: ViewerMode;
    layout: ViewerLayout;
    mprOrientation: MprOrientation;
    activeTool: string;
    windowPresets: { label: string; center: number; width: number }[];
    currentWindowIndex: string;
    volumePreset: string;
    canWrite: boolean;
    volumeAvailable: boolean;
    busy: boolean;
    saving: boolean;
    exportingDicom: boolean;
    importingDicom: boolean;
    dicomObjectCount: number;
    cinePlaying: boolean;
    cineFps: number;
    cineLoop: boolean;
    invert: boolean;
    mirror: boolean;
    annotationsVisible: boolean;
    scaleVisible: boolean;
    collapsed?: boolean;
  }>(),
  {
    collapsed: false
  }
);

const emit = defineEmits<{
  (event: "mode-change", value: ViewerMode): void;
  (event: "layout-change", value: ViewerLayout): void;
  (event: "orientation-change", value: MprOrientation): void;
  (event: "window-change", value: string): void;
  (event: "volume-preset-change", value: string): void;
  (event: "tool-change", value: string): void;
  (event: "action", value: PanelAction): void;
  (event: "cine-fps-change", value: number): void;
  (event: "cine-loop-change", value: boolean): void;
  (event: "collapse-change", value: boolean): void;
}>();

const cineFpsOptions = [5, 10, 15, 20, 30, 60];
const windowOptions = computed(() => (props.windowPresets.length ? props.windowPresets : CT_WINDOW_PRESETS));
const canChangeMprOrientation = computed(() => !props.busy && props.layout === "1x1");

const operationButtons: PanelButton[] = [
  { id: "stack-scroll", label: "翻图", icon: "stack-scroll", tool: "StackScroll" },
  { id: "window", label: "调窗", icon: "window-level", tool: "WindowLevel" },
  { id: "pan", label: "移动", icon: "pan", tool: "Pan" },
  { id: "zoom", label: "缩放", icon: "zoom", tool: "Zoom" },
  { id: "lens", label: "透镜", icon: "lens", disabledReason: "当前版本未接入透镜放大工具" },
  { id: "rotate", label: "旋转", icon: "rotate", action: "rotate" },
  { id: "volume", label: "三维", icon: "volume", mode: "3d" },
  { id: "fusion", label: "融合", icon: "fusion", disabledReason: "当前版本未接入多模态融合" },
  { id: "invert", label: "反片", icon: "invert", action: "invert" },
  { id: "consult", label: "会诊", icon: "consult", disabledReason: "当前版本未接入远程会诊" },
  { id: "reset", label: "重置", icon: "reset", action: "reset" }
];

const cineButtons: CineButton[] = [
  { action: "first-frame", label: "首帧", icon: "first-frame" },
  { action: "previous-frame", label: "上一帧", icon: "prev-frame" },
  { action: "toggle-cine", label: "播放或暂停", icon: "play" },
  { action: "next-frame", label: "下一帧", icon: "next-frame" },
  { action: "last-frame", label: "末帧", icon: "last-frame" }
];

const measureButtons: PanelButton[] = [
  { id: "arrow", label: "箭头", icon: "arrow", tool: "ArrowAnnotate", requiresWrite: true },
  { id: "length", label: "直线", icon: "line", tool: "Length", requiresWrite: true },
  { id: "probe", label: "中心点", icon: "center-point", tool: "Probe", requiresWrite: true },
  { id: "crosshair", label: "十字线", icon: "crosshair", tool: "Crosshairs" },
  { id: "angle", label: "角度", icon: "angle", tool: "Angle", requiresWrite: true },
  { id: "cobb", label: "Cobb", icon: "cobb", tool: "CobbAngle", requiresWrite: true },
  { id: "hu", label: "Hu", icon: "hu", disabledReason: "当前版本未接入 Hu 灰度快捷入口" },
  { id: "ct-value", label: "CT值", icon: "ct-value", disabledReason: "CT 值已随「中心点」测量显示" },
  { id: "cardiac", label: "心胸", icon: "cardiac", disabledReason: "当前版本未接入心胸比测量" },
  { id: "ellipse", label: "椭圆", icon: "ellipse", tool: "EllipticalROI", requiresWrite: true },
  { id: "circle", label: "圆心", icon: "circle-center", tool: "CircleROI", requiresWrite: true },
  { id: "rectangle", label: "矩形", icon: "rectangle", tool: "RectangleROI", requiresWrite: true }
];

const graphicButtons: PanelButton[] = [
  { id: "draw", label: "勾画", icon: "draw", disabledReason: "当前版本未接入自由勾画工具" },
  { id: "sphere", label: "球体", icon: "sphere", disabledReason: "当前版本未接入球体测量" },
  { id: "long-rect", label: "长方形", icon: "long-rect", disabledReason: "矩形测量已由「矩形」提供" }
];

const actionButtons: PanelButton[] = [
  { id: "capture-3d", label: "3D采", icon: "capture-3d", disabledReason: "当前版本未接入 3D 采图" },
  { id: "capture", label: "截屏", icon: "screenshot", action: "capture" },
  { id: "video", label: "视频", icon: "video", mode: "cine" },
  { id: "mouse", label: "鼠标", icon: "mouse", disabledReason: "当前版本未接入鼠标指针模式" },
  { id: "delete", label: "删除", icon: "trash", action: "delete", requiresWrite: true },
  { id: "clear", label: "清除", icon: "clear", action: "clear", requiresWrite: true },
  { id: "copy", label: "复制", icon: "copy", action: "copy" },
  { id: "collapse", label: "折叠", icon: "fold" }
];

const settingButtons: SettingButton[] = [
  { id: "fit-window", label: "适应窗口大小", icon: "fit-window", action: "fit-window" },
  { id: "fit-image", label: "适应图像大小", icon: "fit-image", action: "fit-image" },
  { id: "continuous", label: "连续标注", icon: "continuous", disabledReason: "当前版本未接入连续标注模式" },
  { id: "sync-annotation", label: "同步标注", icon: "sync-annotation", disabledReason: "当前版本未接入多视图批注同步" },
  { id: "sync-position", label: "位置同步翻图", icon: "sync-position", disabledReason: "当前版本未接入空间位置同步" },
  { id: "sync-index", label: "索引同步翻图", icon: "sync-index", disabledReason: "当前版本未接入切片索引同步" },
  { id: "smooth", label: "平滑缩放", icon: "smooth-zoom", disabledReason: "当前版本未接入平滑缩放设置" },
  { id: "original", label: "原始缩放", icon: "original-zoom", disabledReason: "当前版本未接入原始像素缩放" },
  { id: "annotations", label: "显示标注", icon: "show-annotation", action: "annotations" },
  { id: "scale", label: "显示标尺", icon: "show-scale", action: "scale" }
];

const dicomStatusTitle = computed(() => {
  if (props.importingDicom) return "正在导入 DICOM 批注对象";
  if (props.exportingDicom) return "正在导出 DICOM 批注对象";
  return `已加载 ${props.dicomObjectCount} 个 DICOM 批注对象`;
});

function modeDisabledReason(mode: ViewerMode) {
  if (props.busy) return "影像视口正在切换或加载";
  if ((mode === "mpr" || mode === "3d") && !props.volumeAvailable) {
    return mode === "mpr" ? "当前没有可用的体积数据，MPR 不可用" : "当前没有可用的体积数据，3D 不可用";
  }
  return "";
}

function buttonDisabledReason(button: PanelButton) {
  if (props.busy) return "影像视口正在切换或加载";
  if (button.disabledReason) return button.disabledReason;
  if (button.requiresWrite && !props.canWrite) return "当前用户没有批注编辑权限";
  if (button.tool && props.mode === "3d") return "3D 模式不支持此测量工具";
  if (button.mode === "3d" && !props.volumeAvailable) return "当前没有可用的体积数据，3D 不可用";
  if (button.action === "save" && props.saving) return "正在处理批注";
  return "";
}

function buttonTitle(button: PanelButton) {
  return buttonDisabledReason(button) || button.label;
}

function isButtonActive(button: PanelButton) {
  if (button.tool) return props.activeTool === button.tool;
  if (button.action === "invert") return props.invert;
  if (button.action === "mirror") return props.mirror;
  if (button.mode) return props.mode === button.mode;
  return false;
}

function handleButtonClick(button: PanelButton) {
  if (button.id === "collapse") {
    emit("collapse-change", true);
    return;
  }
  if (buttonDisabledReason(button)) return;
  if (button.tool) {
    emit("tool-change", button.tool);
    return;
  }
  if (button.action) {
    emit("action", button.action);
    return;
  }
  if (button.mode) emit("mode-change", button.mode);
}

function cineButtonDisabledReason(button: CineButton) {
  if (props.busy) return "影像视口正在切换或加载";
  if (props.mode === "3d" && button.action !== "toggle-cine") return "3D 模式不支持逐帧浏览";
  if (props.mode === "mpr" && button.action !== "toggle-cine") return "MPR 模式不支持逐帧浏览，请先切换到电影模式";
  return "";
}

function cineButtonTitle(button: CineButton) {
  if (cineButtonDisabledReason(button)) return cineButtonDisabledReason(button);
  if (button.action === "toggle-cine") return props.cinePlaying ? "暂停电影回放" : "播放电影回放";
  return button.label;
}

function handleModeChange(value: ViewerMode) {
  if (!modeDisabledReason(value)) emit("mode-change", value);
}

function handleLayoutChange(value: ViewerLayout) {
  emit("layout-change", value);
}

function handleOrientationChange(value: MprOrientation) {
  if (canChangeMprOrientation.value) emit("orientation-change", value);
}

function handleWindowChange(value: string) {
  emit("window-change", String(value));
}
function handleVolumePresetChange(value: string) {
  emit("volume-preset-change", String(value));
}

function handleCineFpsChange(value: number | string) {
  const fps = Number(value);
  if (Number.isFinite(fps) && fps > 0) emit("cine-fps-change", fps);
}

function settingButtonDisabledReason(button: SettingButton) {
  if (props.busy) return "影像视口正在切换或加载";
  return button.disabledReason ? "当前版本未接入该设置" : "";
}

function settingButtonActive(button: SettingButton) {
  if (button.id === "annotations") return props.annotationsVisible;
  if (button.id === "scale") return props.scaleVisible;
  return false;
}

function handleSettingClick(button: SettingButton) {
  if (settingButtonDisabledReason(button)) return;
  if (button.action) emit("action", button.action);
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
  color: #dfe4ea;
  background: #2f3742;
  border-left: 1px solid #46505d;
  font-size: 12px;
  line-height: 1.4;
}

.panel-header {
  display: flex;
  flex: 0 0 34px;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  background: #2a313b;
  border-bottom: 1px solid #46505d;
}

.header-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  color: #c4ccd6;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 3px;
  cursor: pointer;
}

.header-icon-button:hover:not(:disabled) {
  color: #ffffff;
  background: #3c4552;
  border-color: #526070;
}

.header-icon-button:disabled {
  color: #7e8a98;
  cursor: not-allowed;
}

.header-icon-button:focus-visible,
.tool-button:focus-visible,
.cine-button:focus-visible,
.loop-toggle:focus-visible,
.setting-button:focus-visible {
  outline: 1px solid #3f7fbf;
  outline-offset: 1px;
}

.panel-title {
  color: #eef2f6;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.header-spacer {
  flex: 1;
}

.dicom-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  color: #9fc6ec;
  background: #26405c;
  border: 1px solid #3f7fbf;
  border-radius: 9px;
  font-size: 10px;
  white-space: nowrap;
}

.panel-body {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-color: #526070 #2a313b;
  scrollbar-width: thin;
}

.panel-body::-webkit-scrollbar {
  width: 6px;
}

.panel-body::-webkit-scrollbar-thumb {
  background: #526070;
  border-radius: 3px;
}

.panel-body::-webkit-scrollbar-track {
  background: #2a313b;
}

.panel-section {
  padding: 8px;
  border-bottom: 1px solid #3d4753;
}

.panel-section:last-child {
  border-bottom: 0;
}

.selector-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.selector-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.selector-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  color: #98a3b0;
  font-size: 10px;
}

.compact-select,
.fps-select {
  width: 100%;
  min-width: 0;
}

.compact-select :deep(.el-select__wrapper),
.fps-select :deep(.el-select__wrapper) {
  min-height: 24px;
  padding: 0 6px;
  color: #dfe4ea;
  background: #343d49;
  border-radius: 3px;
  font-size: 11px;
  box-shadow: 0 0 0 1px #46505d inset;
}

.compact-select :deep(.el-select__wrapper:hover),
.fps-select :deep(.el-select__wrapper:hover) {
  box-shadow: 0 0 0 1px #5b6879 inset;
}

.compact-select :deep(.el-select__wrapper.is-focused),
.fps-select :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px #3f7fbf inset;
}

.compact-select :deep(.el-select__placeholder),
.compact-select :deep(.el-select__suffix),
.fps-select :deep(.el-select__suffix) {
  color: #c4ccd6;
}

.compact-select.is-disabled :deep(.el-select__wrapper),
.fps-select.is-disabled :deep(.el-select__wrapper) {
  color: #7e8a98;
  background: #2b333d;
  box-shadow: 0 0 0 1px #3c4552 inset;
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  color: #98a3b0;
  font-size: 11px;
  font-weight: 500;
}

.tool-grid {
  display: grid;
  gap: 4px;
}

.icon-grid {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}

.graphic-grid {
  margin-top: 4px;
}

.tool-button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  height: 52px;
  padding: 2px 0;
  color: #c4ccd6;
  background: #343d49;
  border: 1px solid #46505d;
  border-radius: 3px;
  font: inherit;
  cursor: pointer;
  transition:
    color 120ms ease,
    background 120ms ease,
    border-color 120ms ease;
}

.tool-button span {
  max-width: 100%;
  overflow: hidden;
  font-size: 10px;
  line-height: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-button:hover:not(:disabled) {
  color: #ffffff;
  background: #3e4856;
  border-color: #5b6879;
}

.tool-button.is-active {
  color: #ffffff;
  background: #26405c;
  border-color: #3f7fbf;
}

.tool-button:disabled {
  color: #7e8a98;
  background: #2b333d;
  border-color: #3c4552;
  cursor: not-allowed;
}

.cine-controls {
  display: flex;
  align-items: center;
  gap: 6px;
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
  height: 26px;
  padding: 0;
  color: #c4ccd6;
  background: #343d49;
  border: 1px solid #46505d;
  border-radius: 3px;
  cursor: pointer;
}

.cine-button:hover:not(:disabled) {
  color: #ffffff;
  border-color: #5b6879;
}

.cine-button.is-active {
  color: #ffffff;
  background: #26405c;
  border-color: #3f7fbf;
}

.cine-button:disabled {
  color: #7e8a98;
  background: #2b333d;
  border-color: #3c4552;
  cursor: not-allowed;
}

.fps-control {
  display: flex;
  flex: 0 0 72px;
  align-items: center;
  gap: 4px;
  color: #98a3b0;
  font-size: 10px;
}

.fps-select {
  flex: 1;
}

.loop-toggle {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0;
  color: #98a3b0;
  background: transparent;
  border: 0;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.loop-toggle:disabled {
  color: #7e8a98;
  cursor: not-allowed;
}

.loop-toggle.is-active {
  color: #dfe4ea;
}

.toggle-track {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 25px;
  height: 14px;
  padding: 2px;
  box-sizing: border-box;
  background: #46505d;
  border-radius: 10px;
  transition: background 120ms ease;
}

.toggle-thumb {
  width: 10px;
  height: 10px;
  background: #98a3b0;
  border-radius: 50%;
  transition:
    transform 120ms ease,
    background 120ms ease;
}

.loop-toggle.is-active .toggle-track {
  background: #2f7bd4;
}

.loop-toggle.is-active .toggle-thumb {
  background: #ffffff;
  transform: translateX(11px);
}

.setting-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}

.setting-button {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  height: 26px;
  padding: 0 6px;
  color: #c4ccd6;
  background: #343d49;
  border: 1px solid #46505d;
  border-radius: 3px;
  font: inherit;
  font-size: 10px;
  text-align: left;
  cursor: pointer;
}

.setting-button span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.setting-button:hover:not(:disabled) {
  color: #ffffff;
  background: #3e4856;
  border-color: #5b6879;
}

.setting-button.is-active {
  color: #ffffff;
  background: #26405c;
  border-color: #3f7fbf;
}

.setting-button:disabled {
  color: #7e8a98;
  background: #2b333d;
  border-color: #3c4552;
  cursor: not-allowed;
}

.is-collapsed .panel-header {
  justify-content: center;
  padding: 0;
}

.is-collapsed .header-icon-button {
  margin: 0 auto;
}

@media (max-width: 340px) {
  .panel-section {
    padding-right: 6px;
    padding-left: 6px;
  }

  .icon-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .cine-controls {
    flex-wrap: wrap;
  }

  .cine-buttons {
    flex-basis: 100%;
  }
}
</style>
