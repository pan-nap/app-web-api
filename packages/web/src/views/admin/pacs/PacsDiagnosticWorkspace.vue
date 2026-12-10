<template>
  <div class="pacs-workspace" :class="{ 'tools-collapsed': toolsCollapsed }">
    <aside class="study-sidebar">
      <PacsStudyBrowser
        :studies="studies"
        :current-study="currentStudy"
        :series-list="seriesList"
        :current-study-uid="currentStudyUid"
        :current-series-uid="currentSeriesUid"
        :thumbnails="thumbnails"
        :loading="browserLoading"
        @select-study="openStudy"
        @select-series="selectSeries"
        @query="queryStudies"
      />
    </aside>

    <main class="viewer-column">
      <section ref="viewportAreaRef" class="viewport-area" aria-label="影像视口">
        <div class="floating-tools" aria-label="阅片操作">
          <button
            type="button"
            class="float-button"
            title="导入 DICOM 批注对象，最大 32MB"
            aria-label="导入 DICOM 批注对象"
            :disabled="!canIngest || !currentStudyUid || importingDicom"
            @click="dicomImportInputRef?.click()"
          >
            <PacsIcon name="upload" :size="16" />
          </button>
          <el-dropdown trigger="click" :disabled="!canWrite || exportingDicom" @command="exportDicom">
            <button
              type="button"
              class="float-button"
              title="导出 DICOM 批注对象"
              aria-label="导出 DICOM 批注对象"
              :disabled="!canWrite || exportingDicom"
            >
              <PacsIcon name="download" :size="16" />
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="gsps:study">GSPS · 整个检查</el-dropdown-item>
                <el-dropdown-item command="gsps:instance">GSPS · 指定实例</el-dropdown-item>
                <el-dropdown-item command="sr:study">SR · 整个检查</el-dropdown-item>
                <el-dropdown-item command="sr:instance">SR · 指定实例</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <button type="button" class="float-button" title="打开检查报告" aria-label="打开检查报告" @click="handleToolAction('report')">
            <PacsIcon name="report" :size="16" />
          </button>
          <button type="button" class="float-button" title="保存批注" aria-label="保存批注" :disabled="saving" @click="handleToolAction('save')">
            <PacsIcon name="save" :size="16" />
          </button>
          <span class="float-divider" />
          <button type="button" class="float-button" title="退出阅片" aria-label="退出阅片" @click="exitViewer">
            <PacsIcon name="exit" :size="16" />
          </button>
          <input ref="dicomImportInputRef" class="dicom-file-input" type="file" accept=".dcm,.dicom,application/dicom" @change="onDicomFileChange" />
        </div>

        <div v-if="modeNotice" class="mode-notice">
          <span>{{ modeNotice }}</span>
        </div>

        <!-- 图像展示区域 -->
        <div v-if="imageIds.length" class="viewport-grid" :style="{ '--columns': effectiveColumns, '--rows': effectiveRows }">
          <div
            v-for="slot in viewportSlots"
            :key="slot.id"
            class="viewport-slot"
            :class="{ active: activeViewportId === slot.id }"
            @pointerdown.capture="selectViewport(slot.id)"
          >
            <div :ref="(element) => registerViewportElement(slot.id, element as Element | null)" class="viewport-canvas" />
            <div class="vp-corner vp-top-left">
              <span>图像: {{ activeViewportId === slot.id ? activeSliceReadout : "-- / --" }}</span>
              <span>序列: {{ currentSeries?.seriesNumber ?? "--" }}</span>
            </div>
            <div class="vp-axis vp-axis-top">{{ orientationLetters[slot.orientation] }}</div>
            <div class="vp-axis vp-axis-left">R</div>
            <div class="vp-axis vp-axis-right">L</div>
            <div class="vp-corner vp-bottom-left">
              <span>{{ currentStudy?.patientName || "-" }}</span>
              <span>{{ windowLabel }}</span>
            </div>
            <div class="vp-corner vp-bottom-right">
              <span>层厚 {{ currentSeries?.sliceThickness ?? "--" }} mm</span>
              <span>缩放 {{ activeViewportId === slot.id ? zoomPercent : "--" }}%</span>
              <span>{{ slotLabel(slot) }}</span>
            </div>
            <div v-if="activeViewportId === slot.id" class="active-frame" />
          </div>
        </div>
        <div v-if="!imageIds.length" v-loading="loading" class="viewer-empty">
          <PacsIcon name="series" :size="34" />
          <strong>{{ loading ? "正在加载影像" : "暂无影像" }}</strong>
          <span>请选择检查中的序列开始阅片</span>
        </div>
      </section>
    </main>

    <aside class="tool-sidebar">
      <PacsToolPanel
        :mode="viewerMode"
        :layout="layout"
        :mpr-orientation="mprOrientation"
        :active-tool="activeTool"
        :window-presets="windowPresets"
        :current-window-index="currentWindowIndex"
        :volume-preset="volumePresetId"
        :can-write="canWrite"
        :volume-available="!volumeModesUnavailableReason && !volumeBuilding"
        :busy="loading || switchingMode || volumeBuilding || saving"
        :saving="saving"
        :exporting-dicom="exportingDicom"
        :importing-dicom="importingDicom"
        :dicom-object-count="dicomAnnotationObjects.length"
        :cine-playing="cinePlaying"
        :cine-fps="cineFps"
        :cine-loop="cineLoop"
        :invert="invert"
        :mirror="mirror"
        :annotations-visible="annotationsVisible"
        :scale-visible="scaleVisible"
        :collapsed="toolsCollapsed"
        @mode-change="switchViewerMode"
        @layout-change="changeLayout"
        @orientation-change="changeMprOrientation"
        @window-change="applyWindow"
        @volume-preset-change="applyVolumePreset"
        @tool-change="setActiveTool"
        @action="handleToolAction"
        @cine-fps-change="changeCineFps"
        @cine-loop-change="changeCineLoop"
        @collapse-change="toolsCollapsed = $event"
      />
    </aside>

    <footer
      class="statusbar"
      :title="`${patientInfo} · ${totalSlices} / ${currentStudy?.numberOfInstances ?? totalSlices} 图像 · 工具 ${activeToolLabel} · 批注 ${annotationCount} · DICOM ${dicomAnnotationObjects.length}`"
    >
      <span class="status-dot" :class="{ busy: loading || switchingMode || volumeBuilding }" />
      <span class="status-text">{{ statusText }}</span>
      <span class="status-trail">{{ activeToolLabel }}</span>
    </footer>

    <el-drawer v-model="showReport" title="检查报告" :size="500" direction="rtl" :z-index="2200" destroy-on-close>
      <PacsReportPanel
        v-if="showReport && reportStudyUid"
        :key="reportStudyUid"
        :study-uid="reportStudyUid"
        :can-manage="canManageReport"
        :current-user-id="currentUserId"
        :current-user-role="userRole"
      />
    </el-drawer>
  </div>
</template>

<script lang="ts">
let pacsViewerInstanceGeneration = 0;
</script>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { HsMessage, HsMessageBox, Utils } from "hs-admin-ui";
import {
  init as coreInit,
  RenderingEngine,
  Enums as csEnums,
  Types as csTypes,
  metaData,
  volumeLoader,
  getRenderingCapabilities,
  eventTarget as csEventTarget
} from "@cornerstonejs/core";
import {
  init as toolsInit,
  addTool,
  ToolGroupManager,
  Enums as csToolsEnums,
  annotation,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  VolumeRotateTool,
  LengthTool,
  AngleTool,
  EllipticalROITool,
  RectangleROITool,
  ArrowAnnotateTool,
  BidirectionalTool,
  CobbAngleTool,
  CircleROITool,
  CrosshairsTool,
  ProbeTool,
  ScaleOverlayTool
} from "@cornerstonejs/tools";
import dicomImageLoader from "@cornerstonejs/dicom-image-loader";
import { usePacsStore, buildImageId, type DicomAnnotationFormat, type DicomAnnotationObject, type PacsSeries, type PacsStudy } from "@/stores/pacs";
import PacsReportPanel from "./components/PacsReportPanel.vue";
import PacsStudyBrowser from "./components/PacsStudyBrowser.vue";
import PacsToolPanel from "./components/PacsToolPanel.vue";
import VolumeOrbitTool from "./pacsVolumeOrbitTool";
import { setVolumePreviewQuality } from "./pacsVolumeQuality";
import { applyVolumeVrtPreset, DEFAULT_VOLUME_3D_PRESET_ID, resolveVolume3DPreset, type Volume3DPresetId } from "./pacsVolumePresets";
import {
  CT_WINDOW_PRESETS,
  MPR_ORIENTATION_LABELS,
  getMprOrientations,
  getViewportCount,
  getViewportLayout,
  type MprOrientation,
  type ViewerLayout,
  type ViewerMode
} from "./pacsViewer";
import PacsIcon from "./icons/PacsIcon.vue";

type PacsViewport = csTypes.IStackViewport | csTypes.IBaseVolumeViewport;
type PacsVolume = csTypes.IImageVolume;
type ToolPanelAction =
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
interface ViewportSlot {
  id: string;
  orientation: MprOrientation;
}
interface WindowPreset {
  label: string;
  center: number;
  width: number;
}

const router = useRouter();
const pacsStore = usePacsStore();
const RENDERING_ENGINE_ID = "pacsEngine";
const VIEWPORT_ID_PREFIX = "pacsViewport";
const TOOL_GROUP_ID = "pacsToolGroup";
const ALL_TOOLS = [
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  VolumeOrbitTool,
  VolumeRotateTool,
  LengthTool,
  AngleTool,
  EllipticalROITool,
  RectangleROITool,
  ArrowAnnotateTool,
  BidirectionalTool,
  CobbAngleTool,
  CircleROITool,
  CrosshairsTool,
  ProbeTool,
  ScaleOverlayTool
];
const ANNOTATION_TOOLS = [
  LengthTool,
  AngleTool,
  EllipticalROITool,
  RectangleROITool,
  ArrowAnnotateTool,
  BidirectionalTool,
  CobbAngleTool,
  CircleROITool
];
const ANNOTATION_TOOL_NAMES = new Set(ANNOTATION_TOOLS.map((tool) => tool.toolName));
const ANNOTATION_CHANGE_EVENTS = [
  csToolsEnums.Events.ANNOTATION_ADDED,
  csToolsEnums.Events.ANNOTATION_COMPLETED,
  csToolsEnums.Events.ANNOTATION_MODIFIED,
  csToolsEnums.Events.ANNOTATION_REMOVED
];
const mprOrientationMap: Record<MprOrientation, csEnums.OrientationAxis> = {
  axial: csEnums.OrientationAxis.AXIAL,
  coronal: csEnums.OrientationAxis.CORONAL,
  sagittal: csEnums.OrientationAxis.SAGITTAL
};
const orientationLetters: Record<MprOrientation, string> = { axial: "A", coronal: "H", sagittal: "S" };
const viewerInstanceId = ++pacsViewerInstanceGeneration;
const studies = ref<PacsStudy[]>([]);
const currentStudy = ref<PacsStudy | null>(null);
const seriesList = ref<PacsSeries[]>([]);
const thumbnails = ref<Record<string, string>>({});
const currentStudyUid = ref("");
const currentSeriesUid = ref("");
const reportStudyUid = ref("");
const patientInfo = ref("");
const browserLoading = ref(false);
const loading = ref(true);
const saving = ref(false);
const statusText = ref("初始化中...");
const currentSlice = ref(1);
const activeSliceCount = ref(0);
const totalSlices = ref(0);
const annotationCount = ref(0);
const zoomPercent = ref(100);
const activeViewportId = ref("");
const viewerMode = ref<ViewerMode>("stack");
const switchingMode = ref(false);
const mprOrientation = ref<MprOrientation>("axial");
const layout = ref<ViewerLayout>("1x1");
const toolsCollapsed = ref(false);
const windowPresets = ref<WindowPreset[]>([]);
const currentWindowIndex = ref("0");
// 3D 体渲染档位：跨模式保持，切去 MPR/STACK 后再回到 3D 仍用上次所选
const volumePresetId = ref<Volume3DPresetId>(DEFAULT_VOLUME_3D_PRESET_ID);
const activeTool = ref(WindowLevelTool.toolName);
const invert = ref(false);
const mirror = ref(false);
const annotationsVisible = ref(true);
const scaleVisible = ref(true);
const showReport = ref(false);
const volumeCapabilitySupported = ref(false);
const volumeCapabilityReason = ref("");
const volumeFailureReason = ref("");
const volumeBuilding = ref(false);
const volumeStreaming = ref(false);
const volumeLoadProgress = ref(0);
const cinePlaying = ref(false);
const cineLoop = ref(true);
const cineFps = ref(15);
const dicomAnnotationObjects = ref<DicomAnnotationObject[]>([]);
const dicomExportSopUid = ref("");
const exportingDicom = ref(false);
const importingDicom = ref(false);
const dicomImportInputRef = ref<HTMLInputElement>();
const userRole = ref("");
const currentUserId = ref<number | string | null>(null);
const canWrite = computed(() => ["admin", "radiologist", "technologist"].includes(userRole.value));
const canIngest = computed(() => ["admin", "technologist"].includes(userRole.value));
const canManageReport = computed(() => ["admin", "radiologist"].includes(userRole.value));
const availableTools = computed(() =>
  canWrite.value
    ? ALL_TOOLS
    : [WindowLevelTool, PanTool, ZoomTool, StackScrollTool, VolumeOrbitTool, VolumeRotateTool, CrosshairsTool, ScaleOverlayTool]
);
const currentSeries = computed(() => seriesList.value.find((series) => series.seriesInstanceUid === currentSeriesUid.value));
const volumeModesUnavailableReason = computed(() => {
  if (!volumeCapabilitySupported.value) return volumeCapabilityReason.value || "当前环境不支持体积渲染";
  if (!totalSlices.value) return "当前检查无可用序列";
  if (totalSlices.value < 2) return "当前序列不足 2 幅，MPR/3D 已禁用";
  return volumeFailureReason.value;
});
const modeNotice = computed(() => {
  if (volumeModesUnavailableReason.value) return volumeModesUnavailableReason.value;
  if (volumeStreaming.value) return `正在加载体积数据 ${volumeLoadProgress.value}%，完成后自动刷新视图`;
  return "";
});
const effectiveLayout = computed<ViewerLayout>(() => (viewerMode.value === "mpr" ? layout.value : "1x1"));
const effectiveColumns = computed(() => getViewportLayout(effectiveLayout.value).columns);
const effectiveRows = computed(() => getViewportLayout(effectiveLayout.value).rows);
const viewportSlots = computed<ViewportSlot[]>(() => {
  const orientations = getMprOrientations(effectiveLayout.value, mprOrientation.value);
  return Array.from({ length: getViewportCount(viewerMode.value, effectiveLayout.value) }, (_, index) => ({
    id: `${VIEWPORT_ID_PREFIX}${index}`,
    orientation: orientations[index] || "axial"
  }));
});
const windowLabel = computed(() => {
  const preset = windowPresets.value[Number(currentWindowIndex.value)];
  return preset ? `WW ${preset.width} / WL ${preset.center}` : "WW -- / WL --";
});
const activeSliceReadout = computed(() => (viewerMode.value === "3d" ? "-- / --" : `${currentSlice.value} / ${activeSliceCount.value}`));
const activeToolLabel = computed(() => {
  const labels: Record<string, string> = {
    [WindowLevelTool.toolName]: "窗宽窗位",
    [PanTool.toolName]: "平移",
    [ZoomTool.toolName]: "缩放",
    [LengthTool.toolName]: "长度",
    [AngleTool.toolName]: "角度",
    [EllipticalROITool.toolName]: "椭圆 ROI",
    [RectangleROITool.toolName]: "矩形 ROI",
    [ArrowAnnotateTool.toolName]: "箭头标注",
    [BidirectionalTool.toolName]: "双向径线",
    [CobbAngleTool.toolName]: "Cobb 角",
    [CircleROITool.toolName]: "圆形 ROI",
    [CrosshairsTool.toolName]: "十字定位",
    [ProbeTool.toolName]: "CT 值",
    [VolumeOrbitTool.toolName]: "3D 旋转",
    [VolumeRotateTool.toolName]: "3D 旋转",
    [ScaleOverlayTool.toolName]: "标尺"
  };
  return labels[activeTool.value] || activeTool.value;
});
const dicomInstanceOptions = computed(() =>
  seriesList.value.flatMap((series) =>
    (series.instances || []).map((instance) => ({
      sopInstanceUid: instance.sopInstanceUid,
      label: `序列 ${series.seriesNumber ?? "-"} · #${instance.instanceNumber || "-"}`
    }))
  )
);
const viewportElements = new Map<string, HTMLDivElement>();
const viewportMap = new Map<string, PacsViewport>();
let viewports: PacsViewport[] = [];
let renderingEngine: RenderingEngine | null = null;
let toolGroup: ReturnType<typeof ToolGroupManager.createToolGroup> | null = null;
let imageIds: string[] = [];
let imageIdToSop: Record<string, string> = {};
let volume: PacsVolume | null = null;
let volumeBuildPromise: Promise<PacsVolume | null> | null = null;
let volumeGeneration = 0;
let cineTimer: number | null = null;
let cineFrameBusy = false;
let cineGeneration = 0;
let viewportGeneration = 0;
let currentActivationToken = 0;
let seriesGeneration = 0;
let studyRequestGeneration = 0;
let studyListRequestGeneration = 0;
let annotationRequestGeneration = 0;
let dicomObjectsRequestGeneration = 0;
let annotationsDirty = false;
let annotationMutationGeneration = 0;
let suppressAnnotationEvents = false;
let csReady = false;
let unmounted = false;
let previousBodyOverflow = "";

function registerViewportElement(id: string, element: Element | null) {
  if (element instanceof HTMLDivElement) viewportElements.set(id, element);
  else viewportElements.delete(id);
}
function slotLabel(slot: ViewportSlot) {
  if (viewerMode.value === "mpr") return MPR_ORIENTATION_LABELS[slot.orientation];
  if (viewerMode.value === "3d") return "三维重建 [3D]";
  if (viewerMode.value === "cine") return "电影回放 [CINE]";
  return "原始序列 [STACK]";
}
async function ensureInit() {
  if (csReady) return;
  // 3D 预览常态启用体积级降采样（见 pacsVolumeQuality），画质指示器会恒亮 "Low Fidelity"
  // 并压在视口右上角的导入/导出/保存/退出按钮上，与移动端 3D 页保持一致直接关闭；
  // 它只影响提示叠层，不影响降采样与渲染性能。debug 是该版本配置类型的必填项。
  await coreInit({ dangerouslyDisableFidelityIndicator: true, debug: {} });
  await toolsInit();
  dicomImageLoader.init({ maxWebWorkers: 1, useLegacyMetadataProvider: true });
  dicomImageLoader.internal.setOptions({
    beforeSend: async (): Promise<Record<string, string>> => {
      const userInfo = await Utils.systemStore.get("userInfo");
      const token = userInfo?.access_token;
      return token ? { Authorization: `Bearer ${token}` } : {};
    }
  });
  ALL_TOOLS.forEach((tool) => addTool(tool));
  csReady = true;
}
function probeVolumeCapabilities() {
  try {
    const capabilities = getRenderingCapabilities();
    const hasLinear = capabilities.norm16Linear || capabilities.floatLinear || capabilities.halfFloatLinear;
    if (!capabilities.webgl) volumeCapabilityReason.value = "当前环境不支持 WebGL，MPR/3D 已禁用";
    else if (!hasLinear) volumeCapabilityReason.value = "当前 GPU 缺少体积渲染所需线性纹理格式，MPR/3D 已禁用";
    else {
      volumeCapabilitySupported.value = true;
      volumeCapabilityReason.value = "";
    }
  } catch (error: any) {
    volumeCapabilityReason.value = `体积渲染能力检测失败：${error?.message || error}`;
  }
}
function getViewportType(mode: ViewerMode) {
  if (mode === "mpr") return csEnums.ViewportType.ORTHOGRAPHIC;
  if (mode === "3d") return csEnums.ViewportType.VOLUME_3D;
  return csEnums.ViewportType.STACK;
}
function getActiveViewport() {
  return viewportMap.get(activeViewportId.value) || viewports[0] || null;
}
function selectViewport(id: string) {
  activeViewportId.value = id;
  const viewport = getActiveViewport();
  if (viewport) {
    currentSlice.value =
      viewerMode.value === "stack" || viewerMode.value === "cine"
        ? (viewport as csTypes.IStackViewport).getCurrentImageIdIndex() + 1
        : viewerMode.value === "mpr"
          ? (viewport as csTypes.IVolumeViewport).getSliceIndex() + 1
          : 0;
  }
  updateViewportReadout();
}
function updateViewportReadout() {
  const viewport = getActiveViewport();
  if (!viewport) {
    activeSliceCount.value = 0;
    return;
  }
  zoomPercent.value = Math.round((viewport.getCamera()?.scale || 1) * 100);
  activeSliceCount.value = viewerMode.value === "3d" ? 0 : viewport.getNumberOfSlices();
}
function setActiveTool(toolName: string, mode: ViewerMode = viewerMode.value) {
  const group = toolGroup;
  if (!group || mode === "3d" || !availableTools.value.some((tool) => tool.toolName === toolName)) return;
  if (!canWrite.value && ANNOTATION_TOOLS.some((tool) => tool.toolName === toolName)) return;
  availableTools.value.forEach((tool) => group.setToolPassive(tool.toolName, { removeAllBindings: true }));
  group.setToolActive(PanTool.toolName, { bindings: [{ mouseButton: csToolsEnums.MouseBindings.Auxiliary }] });
  group.setToolActive(ZoomTool.toolName, { bindings: [{ mouseButton: csToolsEnums.MouseBindings.Secondary }] });
  group.setToolActive(StackScrollTool.toolName, { bindings: [{ mouseButton: csToolsEnums.MouseBindings.Wheel }] });
  group.setToolActive(toolName, { bindings: [{ mouseButton: csToolsEnums.MouseBindings.Primary }] });
  if (scaleVisible.value) group.setToolPassive(ScaleOverlayTool.toolName);
  else group.setToolDisabled(ScaleOverlayTool.toolName);
  activeTool.value = toolName;
}
function configureToolGroup(mode: ViewerMode) {
  const group = toolGroup;
  if (!group) return;
  availableTools.value.forEach((tool) => group.setToolPassive(tool.toolName, { removeAllBindings: true }));
  if (scaleVisible.value) group.setToolPassive(ScaleOverlayTool.toolName);
  else group.setToolDisabled(ScaleOverlayTool.toolName);
  if (mode === "3d") {
    // 主键自由轨道旋转（上下左右均可），滚轮沿视线拉近/推远做缩放
    group.setToolActive(VolumeOrbitTool.toolName, {
      bindings: [{ mouseButton: csToolsEnums.MouseBindings.Primary }, { mouseButton: csToolsEnums.MouseBindings.Wheel }]
    });
    activeTool.value = VolumeOrbitTool.toolName;
    return;
  }
  setActiveTool(
    activeTool.value === VolumeOrbitTool.toolName || activeTool.value === VolumeRotateTool.toolName ? WindowLevelTool.toolName : activeTool.value,
    mode
  );
}
function isActiveViewportEvent(event: Event) {
  return viewportElements.get(activeViewportId.value) === event.currentTarget;
}
function onStackNewImage(event: Event) {
  if (isActiveViewportEvent(event)) {
    currentSlice.value = ((event as CustomEvent).detail?.imageIdIndex ?? 0) + 1;
    activeSliceCount.value = imageIds.length;
  }
}
function onVolumeNewImage(event: Event) {
  if (!isActiveViewportEvent(event) || viewerMode.value !== "mpr") return;
  const viewport = getActiveViewport() as csTypes.IVolumeViewport | null;
  if (!viewport) return;
  currentSlice.value = viewport.getSliceIndex() + 1;
  activeSliceCount.value = viewport.getNumberOfSlices();
}
function onCameraModified(event: Event) {
  if (isActiveViewportEvent(event)) updateViewportReadout();
}
function onAnnotationChanged(event: Event) {
  if (suppressAnnotationEvents || unmounted) return;
  if (loading.value || switchingMode.value || saving.value) {
    refreshAnnotationCount();
    return;
  }
  const detail = (event as CustomEvent).detail;
  const changedAnnotation = detail?.annotation;
  if (changedAnnotation?.metadata?.toolName && !ANNOTATION_TOOL_NAMES.has(changedAnnotation.metadata.toolName)) return;
  const viewportId = detail?.viewportId || changedAnnotation?.metadata?.viewportId;
  if (detail?.renderingEngineId && detail.renderingEngineId !== RENDERING_ENGINE_ID) return;
  if (viewportId && !viewportMap.has(viewportId)) return;
  const referencedImageId = changedAnnotation?.metadata?.referencedImageId;
  if (!viewportId && referencedImageId && !imageIdToSop[referencedImageId]) return;
  if (
    !viewportId &&
    !referencedImageId &&
    changedAnnotation?.annotationUID &&
    event.type !== csToolsEnums.Events.ANNOTATION_REMOVED &&
    !annotation.state.getAllAnnotations().some((item) => item.annotationUID === changedAnnotation.annotationUID)
  )
    return;
  annotationsDirty = true;
  annotationMutationGeneration++;
  refreshAnnotationCount();
}
function addAnnotationListeners() {
  ANNOTATION_CHANGE_EVENTS.forEach((eventName) => csEventTarget.addEventListener(eventName, onAnnotationChanged));
}
function removeAnnotationListeners() {
  ANNOTATION_CHANGE_EVENTS.forEach((eventName) => csEventTarget.removeEventListener(eventName, onAnnotationChanged));
}
function addViewportListeners() {
  viewportElements.forEach((element) => {
    element.addEventListener(csEnums.Events.STACK_NEW_IMAGE, onStackNewImage);
    element.addEventListener(csEnums.Events.VOLUME_NEW_IMAGE, onVolumeNewImage);
    element.addEventListener(csEnums.Events.CAMERA_MODIFIED, onCameraModified);
  });
}
function removeViewportListeners() {
  viewportElements.forEach((element) => {
    element.removeEventListener(csEnums.Events.STACK_NEW_IMAGE, onStackNewImage);
    element.removeEventListener(csEnums.Events.VOLUME_NEW_IMAGE, onVolumeNewImage);
    element.removeEventListener(csEnums.Events.CAMERA_MODIFIED, onCameraModified);
  });
}
function disposeViewport() {
  viewportGeneration++;
  removeViewportListeners();
  toolGroup?.removeViewports(RENDERING_ENGINE_ID);
  viewportMap.forEach((_, id) => renderingEngine?.disableElement(id));
  viewportMap.clear();
  viewports = [];
  activeViewportId.value = "";
  suppressAnnotationEvents = true;
  try {
    annotation.state.removeAllAnnotations();
  } finally {
    suppressAnnotationEvents = false;
  }
  annotationCount.value = 0;
}
function destroyVolume(target: PacsVolume) {
  try {
    target.destroy();
  } catch (error) {
    console.warn("[PACS] volume 释放失败:", error);
  }
  try {
    target.removeFromCache();
  } catch (error) {
    console.warn("[PACS] volume 已从缓存移除:", error);
  }
}
function releaseVolume() {
  volumeGeneration++;
  volumeStreamToken++;
  volumeStreamCleanup?.();
  if (volumeRenderFrame) cancelAnimationFrame(volumeRenderFrame);
  volumeRenderFrame = 0;
  volumeStreaming.value = false;
  volumeLoadProgress.value = 0;
  const target = volume;
  volume = null;
  volumeBuildPromise = null;
  volumeBuilding.value = false;
  volumeFailureReason.value = "";
  if (target) destroyVolume(target);
}
function currentVolumeId() {
  return `pacs-volume:${viewerInstanceId}:${volumeGeneration}:${currentStudyUid.value}:${currentSeriesUid.value}`;
}
async function ensureVolume(seriesToken: number): Promise<PacsVolume | null> {
  if (seriesToken !== seriesGeneration || unmounted || !volumeCapabilitySupported.value || imageIds.length < 2) return null;
  if (volume?.volumeId === currentVolumeId()) return volume;
  if (volumeBuildPromise) return volumeBuildPromise;
  const desiredId = currentVolumeId();
  const buildGeneration = volumeGeneration;
  const promise = (async () => {
    volumeBuilding.value = true;
    try {
      const created = await volumeLoader.createAndCacheVolumeFromImages(desiredId, imageIds);
      if (seriesToken !== seriesGeneration || unmounted || buildGeneration !== volumeGeneration || desiredId !== currentVolumeId()) {
        destroyVolume(created);
        return null;
      }
      volume = created;
      // Cornerstone 5.19 的 setVolumes 不再自动触发 volume.load()，只预取首/中/末三帧，
      // 不显式拉全量会导致体素长期为 0：MPR 呈均匀灰、3D 只剩透明空场
      streamVolume(created);
      return created;
    } catch (error: any) {
      if (seriesToken === seriesGeneration && buildGeneration === volumeGeneration && !unmounted)
        volumeFailureReason.value = `体积构建失败：${error?.message || error}`;
      throw error;
    } finally {
      if (buildGeneration === volumeGeneration && !unmounted) volumeBuilding.value = false;
    }
  })();
  volumeBuildPromise = promise;
  try {
    return await promise;
  } finally {
    if (volumeBuildPromise === promise) volumeBuildPromise = null;
  }
}
let volumeStreamToken = 0;
let volumeRenderFrame = 0;
let volumeStreamCleanup: (() => void) | null = null;
function scheduleVolumeRender() {
  if (volumeRenderFrame) return;
  volumeRenderFrame = requestAnimationFrame(() => {
    volumeRenderFrame = 0;
    if (unmounted) return;
    renderViewports();
  });
}
// 流式加载剩余帧，边加载边增量刷新视图，避免长时间停留在空白体积上。
// 注意：Cornerstone 5.19 的 load 回调只在全部帧完成时触发一次，且当预取阶段已把
// loadStatus.loading 置为 true 时 load() 会直接 return 而不注册回调，无法用于逐帧刷新进度；
// 进度改由 IMAGE_VOLUME_MODIFIED 事件驱动，load() 仅用于触发全量流式加载。
function streamVolume(target: PacsVolume) {
  const token = ++volumeStreamToken;
  volumeStreamCleanup?.();
  const volumeId = target.volumeId;
  volumeStreaming.value = true;
  volumeLoadProgress.value = 0;
  const finish = () => {
    if (token !== volumeStreamToken || unmounted) return;
    volumeLoadProgress.value = 100;
    volumeStreaming.value = false;
    scheduleVolumeRender();
    volumeStreamCleanup?.();
  };
  const onModified = (event: any) => {
    if (token !== volumeStreamToken || unmounted) return;
    if (event?.detail?.volumeId !== volumeId) return;
    const processed = event.detail.framesProcessed || 0;
    const total = event.detail.numberOfFrames || imageIds.length || 1;
    const percent = Math.min(100, Math.round((processed / total) * 100));
    if (percent !== volumeLoadProgress.value) volumeLoadProgress.value = percent;
    scheduleVolumeRender();
  };
  const onCompleted = (event: any) => {
    if (event?.detail?.volumeId !== volumeId) return;
    finish();
  };
  csEventTarget.addEventListener(csEnums.Events.IMAGE_VOLUME_MODIFIED, onModified);
  csEventTarget.addEventListener(csEnums.Events.IMAGE_VOLUME_LOADING_COMPLETED, onCompleted);
  volumeStreamCleanup = () => {
    csEventTarget.removeEventListener(csEnums.Events.IMAGE_VOLUME_MODIFIED, onModified);
    csEventTarget.removeEventListener(csEnums.Events.IMAGE_VOLUME_LOADING_COMPLETED, onCompleted);
    volumeStreamCleanup = null;
  };
  // 体积若已完全加载，load 会同步回调一次（此时不再有事件派发），据此收尾
  target.load(finish);
}
const VOLUME_3D_VIEW_DIRECTION: [number, number, number] = [0.85, -0.75, 0.6];
function applyVolumeObliqueCamera(viewport: csTypes.IVolumeViewport) {
  viewport.resetCamera();
  const camera = viewport.getCamera();
  const focalPoint: [number, number, number] = [camera.focalPoint?.[0] ?? 0, camera.focalPoint?.[1] ?? 0, camera.focalPoint?.[2] ?? 0];
  const origin: [number, number, number] = [
    camera.position?.[0] ?? focalPoint[0],
    camera.position?.[1] ?? focalPoint[1],
    camera.position?.[2] ?? focalPoint[2]
  ];
  const distance = Math.hypot(origin[0] - focalPoint[0], origin[1] - focalPoint[1], origin[2] - focalPoint[2]) || 400;
  const [dx, dy, dz] = VOLUME_3D_VIEW_DIRECTION;
  const length = Math.hypot(dx, dy, dz) || 1;
  const position: [number, number, number] = [
    focalPoint[0] + (dx / length) * distance,
    focalPoint[1] + (dy / length) * distance,
    focalPoint[2] + (dz / length) * distance
  ];
  // 视线方向（由相机指向中心），viewUp 必须与其正交，否则视图矩阵会退化导致全黑
  const nx = -dx / length;
  const ny = -dy / length;
  const nz = -dz / length;
  let ux = 0;
  let uy = 0;
  let uz = 1;
  if (Math.abs(nz) > 0.98) {
    ux = 0;
    uy = 1;
    uz = 0;
  }
  const projection = ux * nx + uy * ny + uz * nz;
  let vx = ux - projection * nx;
  let vy = uy - projection * ny;
  let vz = uz - projection * nz;
  const viewUpLength = Math.hypot(vx, vy, vz) || 1;
  vx /= viewUpLength;
  vy /= viewUpLength;
  vz /= viewUpLength;
  // 轴位 resetCamera 的取景高度盖不住长轴，斜视后会被裁切，按体积包围球重新计算正交取景高度
  const dimensions = (volume?.dimensions || []) as number[];
  const volumeSpacing = (volume?.spacing || []) as number[];
  const radius = Math.hypot(
    ((dimensions[0] || 0) * (volumeSpacing[0] || 1)) / 2,
    ((dimensions[1] || 0) * (volumeSpacing[1] || 1)) / 2,
    ((dimensions[2] || 0) * (volumeSpacing[2] || 1)) / 2
  );
  const parallelScale = radius > 0 ? radius * 1.15 : camera.parallelScale;
  viewport.setCamera({ position, focalPoint, viewUp: [vx, vy, vz], parallelScale });
  viewport.render();
}
async function activateViewport(mode: ViewerMode): Promise<boolean> {
  const engine = renderingEngine;
  if (!engine || !imageIds.length) return false;
  const seriesToken = seriesGeneration;
  stopCine();
  disposeViewport();
  // 3D 预览启用体积级降采样换流畅度；MPR 保持全量分辨率供诊断，因此按模式开关
  setVolumePreviewQuality(mode === "3d");
  const activationToken = viewportGeneration;
  currentActivationToken = activationToken;
  viewerMode.value = mode;
  await nextTick();
  if (unmounted || activationToken !== viewportGeneration) return false;
  const slots = viewportSlots.value;
  slots.forEach((slot) => {
    const element = viewportElements.get(slot.id);
    if (!element) throw new Error(`视口 ${slot.id} 尚未挂载`);
    engine.enableElement({
      viewportId: slot.id,
      type: getViewportType(mode),
      element,
      defaultOptions: { background: [0, 0, 0], invert: invert.value } as csTypes.ViewportInputOptions
    });
    const created = engine.getViewport<PacsViewport>(slot.id);
    viewportMap.set(slot.id, created);
    viewports.push(created);
    toolGroup?.addViewport(slot.id, RENDERING_ENGINE_ID);
  });
  activeViewportId.value = slots[0]?.id || "";
  configureToolGroup(mode);
  addViewportListeners();
  if (mode === "mpr" || mode === "3d") {
    const currentVolume = await ensureVolume(seriesToken);
    if (activationToken !== viewportGeneration || seriesToken !== seriesGeneration || unmounted || !currentVolume) return false;
    await Promise.all(
      viewports.map(async (created, index) => {
        const volumeViewport = created as csTypes.IBaseVolumeViewport;
        await volumeViewport.setVolumes([{ volumeId: currentVolume.volumeId }], true, true);
        if (mode === "mpr") (volumeViewport as csTypes.IVolumeViewport).setOrientation(mprOrientationMap[slots[index]!.orientation]);
        else {
          // 骨骼预设优先：内置 CT-Bone 的低值段有半透明残留，会糊成"红色皮肤"，改用去雾的骨骼曲线
          // 静止画面用默认采样精度保证清晰度，拖拽期间由 VolumeOrbitTool 临时降采样换流畅
          applyVolumePresetTo(volumeViewport, volumePresetId.value);
        }
      })
    );
    if (activationToken !== viewportGeneration || unmounted) return false;
    viewports.forEach((created) => {
      if (mode === "3d") applyVolumeObliqueCamera(created as csTypes.IVolumeViewport);
      else (created as csTypes.IBaseVolumeViewport).resetCamera();
    });
    totalSlices.value = imageIds.length;
    activeSliceCount.value = mode === "3d" ? 0 : (viewports[0] as csTypes.IVolumeViewport).getNumberOfSlices();
  } else {
    const initialIndex = Math.max(0, Math.min(currentSlice.value - 1, imageIds.length - 1));
    await (viewports[0] as csTypes.IStackViewport).setStack(imageIds, initialIndex);
    totalSlices.value = imageIds.length;
    currentSlice.value = initialIndex + 1;
  }
  if (activationToken !== viewportGeneration || seriesToken !== seriesGeneration || unmounted) return false;
  currentSlice.value = Math.min(currentSlice.value, totalSlices.value);
  readWindowPresets();
  applyWindow(0, mode);
  renderViewports();
  updateViewportReadout();
  return true;
}
let resizeFrame = 0;
const viewportAreaRef = ref<HTMLElement | null>(null);
let viewportResizeObserver: ResizeObserver | null = null;
function scheduleEngineResize() {
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    if (unmounted || !renderingEngine) return;
    try {
      renderingEngine.resize(true, true);
    } catch (error) {
      console.warn("[PACS] 视口尺寸更新失败:", error);
    }
  });
}
function setupViewerResizeObserver() {
  if (viewportResizeObserver || !viewportAreaRef.value) return;
  viewportResizeObserver = new ResizeObserver(scheduleEngineResize);
  viewportResizeObserver.observe(viewportAreaRef.value);
}
function teardownViewerResizeObserver() {
  viewportResizeObserver?.disconnect();
  viewportResizeObserver = null;
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  resizeFrame = 0;
}
async function setupViewer() {
  await ensureInit();
  probeVolumeCapabilities();
  if (unmounted) return;
  renderingEngine = new RenderingEngine(RENDERING_ENGINE_ID);
  toolGroup = ToolGroupManager.createToolGroup(TOOL_GROUP_ID);
  if (!toolGroup) throw new Error("无法创建 PACS 工具组");
  availableTools.value.forEach((tool) => toolGroup!.addTool(tool.toolName));
  addAnnotationListeners();
  setupViewerResizeObserver();
}
function isModeDisabled(mode: ViewerMode) {
  if (switchingMode.value || loading.value || volumeBuilding.value || !imageIds.length) return true;
  return (mode === "mpr" || mode === "3d") && Boolean(volumeModesUnavailableReason.value);
}
async function confirmDiscardAnnotations() {
  if (!annotationsDirty) return true;
  try {
    await HsMessageBox.confirm("当前检查存在未保存的批注，继续操作将放弃这些修改。是否继续？", "未保存批注", {
      type: "warning",
      confirmButtonText: "放弃并继续",
      cancelButtonText: "取消"
    });
    annotationsDirty = false;
    return true;
  } catch {
    return false;
  }
}
async function switchViewerMode(mode: ViewerMode, internal = false): Promise<boolean> {
  if (mode === viewerMode.value || switchingMode.value || volumeBuilding.value || !imageIds.length || (!internal && loading.value)) return false;
  if ((mode === "mpr" || mode === "3d") && volumeModesUnavailableReason.value) return false;
  if (!(await confirmDiscardAnnotations())) return false;
  if (mode === viewerMode.value || switchingMode.value || volumeBuilding.value || !imageIds.length || (!internal && loading.value)) return false;
  const seriesToken = seriesGeneration;
  switchingMode.value = true;
  try {
    if (!(await activateViewport(mode)) || unmounted) return false;
    if (mode === "stack" || mode === "cine") await reloadAnnotations();
    statusText.value = mode === "mpr" ? "MPR 多平面重建" : mode === "3d" ? "3D 体积渲染" : mode === "cine" ? "电影回放就绪" : "就绪";
    return true;
  } catch (error: any) {
    if (unmounted || seriesToken !== seriesGeneration || currentActivationToken !== viewportGeneration) return false;
    viewportGeneration++;
    const message = error?.message || String(error);
    if (mode === "mpr" || mode === "3d") volumeFailureReason.value = message;
    if (mode !== "stack") {
      try {
        await activateViewport("stack");
        await reloadAnnotations();
      } catch (fallbackError) {
        console.error("[PACS] STACK 回退失败:", fallbackError);
      }
    }
    HsMessage.error(mode === "stack" ? `序列模式不可用：${message}` : `${mode.toUpperCase()} 模式不可用，已尝试回退 STACK：${message}`);
    statusText.value = "模式切换失败";
    return false;
  } finally {
    if (!unmounted) switchingMode.value = false;
  }
}
async function changeLayout(value: ViewerLayout) {
  if (switchingMode.value || loading.value || volumeBuilding.value || value === layout.value) return;
  if (!(await confirmDiscardAnnotations())) return;
  if (switchingMode.value || loading.value || volumeBuilding.value || value === layout.value) return;
  const previousLayout = layout.value;
  const seriesToken = seriesGeneration;
  layout.value = value;
  if (viewerMode.value !== "mpr") return;
  switchingMode.value = true;
  try {
    if (!(await activateViewport("mpr"))) throw new Error(volumeFailureReason.value || "视口布局切换失败");
    statusText.value = `MPR · ${getViewportLayout(value).count} 视口`;
  } catch (error: any) {
    if (seriesToken !== seriesGeneration || unmounted) return;
    layout.value = previousLayout;
    try {
      await activateViewport("mpr");
    } catch (rollbackError) {
      console.error("[PACS] 布局回滚失败:", rollbackError);
    }
    HsMessage.error("布局切换失败：" + (error?.message || error));
  } finally {
    if (!unmounted) switchingMode.value = false;
  }
}
function changeMprOrientation(value: MprOrientation) {
  if (switchingMode.value || loading.value || volumeBuilding.value || viewerMode.value !== "mpr" || layout.value !== "1x1") return;
  mprOrientation.value = value;
  const viewport = viewports[0] as csTypes.IVolumeViewport | undefined;
  if (!viewport) return;
  viewport.setOrientation(mprOrientationMap[value]);
  viewport.resetCamera();
  currentSlice.value = viewport.getSliceIndex() + 1;
  activeSliceCount.value = viewport.getNumberOfSlices();
  viewport.render();
}
function stopCineTimer() {
  if (cineTimer !== null) window.clearInterval(cineTimer);
  cineTimer = null;
}
function pauseCine() {
  cinePlaying.value = false;
  cineGeneration++;
  stopCineTimer();
}
function stopCine() {
  pauseCine();
  cineFrameBusy = false;
}
function changeCineFps(value: number) {
  cineFps.value = value;
  restartCineTimer();
}
function changeCineLoop(value: boolean) {
  cineLoop.value = value;
}
function restartCineTimer() {
  stopCineTimer();
  if (!cinePlaying.value || viewerMode.value !== "cine") return;
  const generation = cineGeneration;
  const fps = Math.min(60, Math.max(1, Number(cineFps.value) || 15));
  cineTimer = window.setInterval(
    () => {
      if (generation === cineGeneration && cinePlaying.value) void advanceCineFrame();
    },
    Math.max(16, Math.round(1000 / fps))
  );
}
async function setStackSlice(index: number) {
  const viewport = getActiveViewport();
  if (!viewport || (viewerMode.value !== "stack" && viewerMode.value !== "cine")) return;
  const target = Math.max(0, Math.min(index, imageIds.length - 1));
  const seriesToken = seriesGeneration;
  const viewportToken = viewportGeneration;
  await (viewport as csTypes.IStackViewport).setImageIdIndex(target);
  if (seriesToken === seriesGeneration && viewportToken === viewportGeneration && !unmounted) currentSlice.value = target + 1;
}
async function advanceCineFrame() {
  if (cineFrameBusy || !cinePlaying.value || !getActiveViewport() || viewerMode.value !== "cine") return;
  cineFrameBusy = true;
  try {
    if (!cineLoop.value && currentSlice.value >= totalSlices.value) {
      pauseCine();
      return;
    }
    const lastIndex = imageIds.length - 1;
    await setStackSlice(currentSlice.value > lastIndex ? 0 : currentSlice.value);
  } catch (error: any) {
    pauseCine();
    HsMessage.error("电影回放失败：" + (error?.message || error));
  } finally {
    cineFrameBusy = false;
  }
}
async function toggleCine() {
  if (viewerMode.value !== "cine" && !(await switchViewerMode("cine"))) return;
  if (cinePlaying.value) {
    pauseCine();
    return;
  }
  const seriesToken = seriesGeneration;
  const viewportToken = viewportGeneration;
  const playbackToken = cineGeneration;
  try {
    await setStackSlice(0);
    if (
      unmounted ||
      viewerMode.value !== "cine" ||
      seriesToken !== seriesGeneration ||
      viewportToken !== viewportGeneration ||
      playbackToken !== cineGeneration
    )
      return;
    cinePlaying.value = true;
    cineGeneration++;
    restartCineTimer();
  } catch (error: any) {
    HsMessage.error("无法开始电影回放：" + (error?.message || error));
  }
}
async function stepCine(delta: number) {
  pauseCine();
  try {
    await setStackSlice(currentSlice.value - 1 + delta);
  } catch (error: any) {
    HsMessage.error("逐帧浏览失败：" + (error?.message || error));
  }
}
async function goToSlice(index: number) {
  pauseCine();
  try {
    await setStackSlice(index);
  } catch (error: any) {
    HsMessage.error("切片跳转失败：" + (error?.message || error));
  }
}
function updatePatientInfo(study: PacsStudy) {
  patientInfo.value = [study.patientSex, study.patientId, study.accessionNumber].filter(Boolean).join(" · ");
}
function clearViewerData() {
  stopCine();
  releaseVolume();
  disposeViewport();
  currentSeriesUid.value = "";
  viewerMode.value = "stack";
  layout.value = "1x1";
  mprOrientation.value = "axial";
  imageIds = [];
  imageIdToSop = {};
  currentSlice.value = 1;
  activeSliceCount.value = 0;
  totalSlices.value = 0;
  zoomPercent.value = 100;
  dicomExportSopUid.value = "";
  dicomAnnotationObjects.value = [];
  annotationsDirty = false;
  annotationMutationGeneration++;
  readWindowPresets();
}
// 非影像对象（PR/SR/SEG 等）不含像素，预览接口会返回 415 Unsupported Media Type，渲染也无法出图，
// 因此直接从序列列表中排除，不参与缩略图请求与视口加载。
const NON_IMAGE_MODALITIES = new Set(["PR", "SR", "SEG", "KO", "REG", "RTPLAN", "RTSTRUCT", "FID"]);

function isRenderableSeries(series: PacsSeries): boolean {
  return !NON_IMAGE_MODALITIES.has(
    String(series.modality || "")
      .trim()
      .toUpperCase()
  );
}

async function loadThumbnails(studyUid: string, series: PacsSeries[]) {
  series.forEach((item) => {
    const first = [...(item.instances || [])].sort((a, b) => Number(a.instanceNumber || 0) - Number(b.instanceNumber || 0))[0];
    if (!first?.sopInstanceUid) return;
    void pacsStore
      .getInstancePreview(studyUid, first.sopInstanceUid)
      .then((url) => {
        if (!unmounted && currentStudyUid.value === studyUid) thumbnails.value[item.seriesInstanceUid] = url;
      })
      .catch((error) => console.warn("[PACS] 序列缩略图加载失败:", error));
  });
}
async function loadStudy(studyUid?: string) {
  if (saving.value) return;
  const requestToken = ++studyRequestGeneration;
  seriesGeneration++;
  annotationRequestGeneration++;
  dicomObjectsRequestGeneration++;
  loading.value = true;
  statusText.value = "加载检查中...";
  try {
    const targetUid = studyUid || studies.value[0]?.studyInstanceUid || "";
    const study = targetUid ? await pacsStore.getStudy(targetUid) : null;
    if (requestToken !== studyRequestGeneration || unmounted || !study) return;
    const visibleSeries = (study.series || []).filter(isRenderableSeries);
    currentStudy.value = {
      ...study,
      // 顶部 modality 徽标同步只反映可渲染序列，避免出现 PR 而序列列表里找不到对应项
      modalities: [...new Set(visibleSeries.map((item) => item.modality).filter((item): item is string => Boolean(item)))]
    };
    currentStudyUid.value = study.studyInstanceUid;
    reportStudyUid.value = study.studyInstanceUid;
    seriesList.value = visibleSeries;
    thumbnails.value = {};
    updatePatientInfo(study);
    void loadThumbnails(study.studyInstanceUid, seriesList.value);
    const primary = [...seriesList.value].sort((a, b) => (b.numberOfInstances || 0) - (a.numberOfInstances || 0))[0];
    if (!primary) {
      clearViewerData();
      statusText.value = "无可用序列";
      return;
    }
    const activated = await selectSeries(primary.seriesInstanceUid, requestToken, true);
    if (requestToken !== studyRequestGeneration || unmounted || !activated) return;
    await Promise.all([reloadAnnotations(), refreshDicomObjects()]);
    if (requestToken !== studyRequestGeneration || unmounted) return;
    statusText.value = viewerMode.value === "mpr" ? "MPR · 冠状位 / 轴位" : "就绪";
  } catch (error: any) {
    if (requestToken !== studyRequestGeneration || unmounted) return;
    statusText.value = "加载失败";
    HsMessage.error("影像加载失败：" + (error?.message || error));
    console.error("[PACS] loadStudy error:", error);
  } finally {
    if (requestToken === studyRequestGeneration && !unmounted) loading.value = false;
  }
}
async function loadInitialStudy() {
  const requestToken = ++studyListRequestGeneration;
  browserLoading.value = true;
  try {
    const result = await pacsStore.getStudies();
    if (requestToken !== studyListRequestGeneration || unmounted) return;
    if (!result.length && canIngest.value) {
      const seed = await pacsStore.seedDemo();
      if (requestToken !== studyListRequestGeneration || unmounted) return;
      studies.value = [
        {
          studyInstanceUid: seed.studyInstanceUid,
          patientName: "Demo^Patient",
          patientId: "DEMO-0001",
          modalities: ["CT"],
          numberOfSeries: 1,
          numberOfInstances: seed.instances.length
        }
      ];
    } else studies.value = result;
    await loadStudy();
  } catch (error: any) {
    if (requestToken === studyListRequestGeneration && !unmounted) HsMessage.error("检查列表加载失败：" + (error?.message || error));
  } finally {
    if (requestToken === studyListRequestGeneration && !unmounted) browserLoading.value = false;
  }
}
async function queryStudies(payload: { patientId?: string; studyDate?: string }) {
  const requestToken = ++studyListRequestGeneration;
  browserLoading.value = true;
  try {
    const result = await pacsStore.getStudies(payload);
    if (requestToken !== studyListRequestGeneration || unmounted) return;
    studies.value = result;
    if (result.length && !result.some((study) => study.studyInstanceUid === currentStudyUid.value)) await loadStudy(result[0]!.studyInstanceUid);
  } catch (error: any) {
    if (requestToken === studyListRequestGeneration && !unmounted) HsMessage.error("检查查询失败：" + (error?.message || error));
  } finally {
    if (requestToken === studyListRequestGeneration && !unmounted) browserLoading.value = false;
  }
}
async function openStudy(studyUid: string) {
  if (studyUid !== currentStudyUid.value && !loading.value && !saving.value) await loadStudy(studyUid);
}
async function selectSeries(seriesUid: string, studyToken = studyRequestGeneration, internal = false): Promise<boolean> {
  const series = seriesList.value.find((item) => item.seriesInstanceUid === seriesUid);
  if (!series || !renderingEngine || switchingMode.value || saving.value || seriesUid === currentSeriesUid.value || (!internal && loading.value))
    return false;
  if (!(await confirmDiscardAnnotations())) return false;
  if (studyToken !== studyRequestGeneration || switchingMode.value || saving.value || (!internal && loading.value) || unmounted) return false;
  const seriesToken = ++seriesGeneration;
  stopCine();
  loading.value = true;
  statusText.value = "加载序列中...";
  try {
    clearViewerData();
    currentSeriesUid.value = seriesUid;
    viewerMode.value = "stack";
    layout.value = "1x1";
    mprOrientation.value = "axial";
    currentSlice.value = 1;
    dicomExportSopUid.value = "";
    const instances = [...(series.instances || [])].sort((a, b) => Number(a.instanceNumber || 0) - Number(b.instanceNumber || 0));
    const sopUids = instances.map((instance) => instance.sopInstanceUid).filter((uid): uid is string => Boolean(uid));
    imageIds = sopUids.map((sop) => buildImageId(currentStudyUid.value, sop));
    imageIdToSop = Object.fromEntries(imageIds.map((id, index) => [id, sopUids[index]!]));
    totalSlices.value = imageIds.length;
    if (!(await activateViewport("stack")) || seriesToken !== seriesGeneration || studyToken !== studyRequestGeneration || unmounted) return false;
    statusText.value = "就绪";
    if (imageIds.length > 1 && !volumeModesUnavailableReason.value) {
      layout.value = "1x2";
      if (await switchViewerMode("mpr", true)) statusText.value = "MPR · 冠状位 / 轴位";
    }
    return seriesToken === seriesGeneration && studyToken === studyRequestGeneration && !unmounted;
  } catch (error: any) {
    if (seriesToken !== seriesGeneration || unmounted) return false;
    disposeViewport();
    statusText.value = "序列加载失败";
    HsMessage.error("序列加载失败：" + (error?.message || error));
    console.error("[PACS] selectSeries error:", error);
    return false;
  } finally {
    if (seriesToken === seriesGeneration && !unmounted) loading.value = false;
  }
}
const toArray = (value: any) => (Array.isArray(value) ? value : value == null ? [] : [value]);
function readWindowPresets() {
  windowPresets.value = [];
  const firstImageId = imageIds[0];
  if (!firstImageId) {
    windowPresets.value = [...CT_WINDOW_PRESETS];
    currentWindowIndex.value = "0";
    return;
  }
  const voi = metaData.get("voiLutModule", firstImageId) as any;
  const centers = toArray(voi?.windowCenter);
  const widths = toArray(voi?.windowWidth);
  const count = Math.min(centers.length, widths.length);
  for (let index = 0; index < count; index++) {
    const center = Number(centers[index]);
    const width = Number(widths[index]);
    if (Number.isFinite(center) && Number.isFinite(width) && width > 0)
      windowPresets.value.push({ label: `WL ${center} / WW ${width}`, center, width });
  }
  if (!windowPresets.value.length) windowPresets.value = [...CT_WINDOW_PRESETS];
  currentWindowIndex.value = "0";
}
function setVolumeBlendMode(viewport: csTypes.IBaseVolumeViewport, mip: boolean) {
  // 5.19 的 VolumeViewport3D.setBlendMode 是空实现（直接 return null），只能落到 vtk mapper 上改；
  // 切回 VRT 必须显式还原 COMPOSITE，否则画面会一直像 MIP
  const actor = (viewport as any).getDefaultActor?.()?.actor;
  const mapper = actor?.getMapper?.();
  if (typeof mapper?.setBlendMode !== "function") return;
  mapper.setBlendMode(mip ? csEnums.BlendModes.MAXIMUM_INTENSITY_BLEND : csEnums.BlendModes.COMPOSITE);
}
function applyVolumePresetTo(viewport: csTypes.IBaseVolumeViewport, id: string) {
  const option = resolveVolume3DPreset(id);
  const modality = String(currentSeries.value?.modality || "");
  // MIP 先设混合模式再换传递函数
  if (modality.toUpperCase() === "CT") setVolumeBlendMode(viewport, option.blendMode === "mip");
  applyVolumeVrtPreset(viewport, modality, id);
  viewport.render();
}
function applyVolumePreset(id: string) {
  const next = resolveVolume3DPreset(id).id;
  volumePresetId.value = next;
  // 只在 3D 模式下生效；MPR/STACK 视口不持有体渲染传递函数
  if (viewerMode.value !== "3d") return;
  viewports.forEach((viewport) => applyVolumePresetTo(viewport as csTypes.IBaseVolumeViewport, next));
  updateViewportReadout();
}
function applyWindow(index: number | string, mode: ViewerMode = viewerMode.value) {
  const preset = windowPresets.value[Number(index)];
  currentWindowIndex.value = String(index);
  if (!preset) return;
  const voiRange = { lower: preset.center - preset.width / 2, upper: preset.center + preset.width / 2 };
  // 3D 视口的传递函数以 HU 为坐标（见 pacsVolumePresets），再设 voiRange 会被
  // RGBTransferFunction.setRange() 重新归一化、把骨骼曲线压扁，因此 3D 下暂不参与窗宽窗位；
  // 切回 STACK/MPR 时 activateViewport 会重建视口并在此重新应用所选窗值。
  if (mode === "3d") return;
  viewports.forEach((viewport) => {
    if (mode === "stack" || mode === "cine") (viewport as csTypes.IStackViewport).setProperties({ voiRange });
    else (viewport as csTypes.IBaseVolumeViewport).setProperties({ voiRange });
    viewport.render();
  });
}
function refreshAnnotationCount() {
  annotationCount.value = annotation.state.getAllAnnotations().filter((item) => ANNOTATION_TOOL_NAMES.has(item.metadata?.toolName || "")).length;
}
function setAnnotationToolsBusy(busy: boolean) {
  if (!toolGroup) return;
  if (busy) availableTools.value.forEach((tool) => toolGroup!.setToolPassive(tool.toolName, { removeAllBindings: true }));
  else configureToolGroup(viewerMode.value);
}
async function reloadAnnotations() {
  const requestToken = ++annotationRequestGeneration;
  const studyUid = currentStudyUid.value;
  const seriesToken = seriesGeneration;
  const viewportToken = viewportGeneration;
  if (!studyUid || (viewerMode.value !== "stack" && viewerMode.value !== "cine")) return;
  try {
    const records = await pacsStore.getAnnotations(studyUid);
    if (
      requestToken !== annotationRequestGeneration ||
      studyUid !== currentStudyUid.value ||
      seriesToken !== seriesGeneration ||
      viewportToken !== viewportGeneration ||
      unmounted
    )
      return;
    const element = viewportElements.get(activeViewportId.value);
    if (!element) return;
    const payloads: any[] = [];
    records.forEach((record, index) => {
      if (!record.sopUid || !record.payload || typeof record.payload !== "object") {
        console.warn("[PACS] 跳过无效批注记录:", index);
        return;
      }
      try {
        const payload = JSON.parse(JSON.stringify(record.payload));
        payload.metadata = { ...(payload.metadata || {}), referencedImageId: buildImageId(studyUid, record.sopUid) };
        payloads.push(payload);
      } catch (error) {
        console.warn("[PACS] 跳过无法解析的批注记录:", index, error);
      }
    });
    suppressAnnotationEvents = true;
    try {
      annotation.state.removeAllAnnotations();
      payloads.forEach((payload) => {
        try {
          annotation.state.addAnnotation(payload, element);
        } catch (error) {
          console.warn("[PACS] 恢复批注失败:", error);
        }
      });
    } finally {
      suppressAnnotationEvents = false;
    }
    annotationsDirty = false;
    annotation.state.getAllAnnotations().forEach((item) => {
      if (item.annotationUID) annotation.visibility.setAnnotationVisibility(item.annotationUID, annotationsVisible.value);
    });
    refreshAnnotationCount();
    renderViewports();
  } catch (error: any) {
    if (requestToken === annotationRequestGeneration) console.warn("[PACS] 加载批注失败:", error);
  }
}
async function saveAnnotations() {
  if (!canWrite.value || saving.value) return;
  if (viewerMode.value !== "stack" && viewerMode.value !== "cine") {
    HsMessage.info("请切换到 STACK 模式保存与具体影像关联的批注");
    return;
  }
  const studyUid = currentStudyUid.value;
  const seriesToken = seriesGeneration;
  const viewportToken = viewportGeneration;
  const mutationToken = annotationMutationGeneration;
  saving.value = true;
  setAnnotationToolsBusy(true);
  try {
    const records = ((annotation.state.getAllAnnotations() || []) as any[])
      .map((item) => ({
        annotationUID: item.annotationUID,
        studyUid,
        sopUid: (item.metadata?.referencedImageId ? imageIdToSop[item.metadata.referencedImageId] : "") || "",
        toolName: item.metadata?.toolName,
        payload: JSON.parse(JSON.stringify(item))
      }))
      .filter((record) => record.sopUid && record.annotationUID);
    if (!records.length) {
      HsMessage.info("当前没有可保存到影像的批注");
      return;
    }
    await pacsStore.saveAnnotations(records);
    if (studyUid !== currentStudyUid.value || seriesToken !== seriesGeneration || viewportToken !== viewportGeneration || unmounted) return;
    if (mutationToken === annotationMutationGeneration) annotationsDirty = false;
    refreshAnnotationCount();
    HsMessage.success(`已保存 ${records.length} 条批注`);
  } catch (error: any) {
    HsMessage.error("保存失败：" + (error?.message || error));
  } finally {
    saving.value = false;
    if (!unmounted) setAnnotationToolsBusy(false);
  }
}
async function clearAnnotations() {
  if (!canWrite.value || saving.value || !currentStudyUid.value) return;
  const studyUid = currentStudyUid.value;
  const seriesToken = seriesGeneration;
  const viewportToken = viewportGeneration;
  const mutationToken = annotationMutationGeneration;
  try {
    await HsMessageBox.confirm("确定清空当前检查的全部批注？此操作不可撤销。", "清空批注", { type: "warning" });
    if (studyUid !== currentStudyUid.value || seriesToken !== seriesGeneration || viewportToken !== viewportGeneration) return;
    saving.value = true;
    setAnnotationToolsBusy(true);
    await pacsStore.clearAnnotations(studyUid);
    if (studyUid !== currentStudyUid.value || seriesToken !== seriesGeneration || viewportToken !== viewportGeneration || unmounted) return;
    suppressAnnotationEvents = true;
    try {
      annotation.state.removeAllAnnotations();
    } finally {
      suppressAnnotationEvents = false;
    }
    if (mutationToken === annotationMutationGeneration) annotationsDirty = false;
    refreshAnnotationCount();
    renderViewports();
    HsMessage.success("批注已清空");
  } catch (error: any) {
    if (error !== "cancel") HsMessage.error("清空批注失败：" + (error?.message || error));
  } finally {
    saving.value = false;
    if (!unmounted) setAnnotationToolsBusy(false);
  }
}
async function deleteSelectedAnnotation() {
  if (!canWrite.value || saving.value) return;
  const selected = annotation.selection.getAnnotationsSelected();
  if (!selected.length) {
    HsMessage.info("请先选择要删除的批注");
    return;
  }
  const studyUid = currentStudyUid.value;
  const seriesToken = seriesGeneration;
  const viewportToken = viewportGeneration;
  saving.value = true;
  setAnnotationToolsBusy(true);
  try {
    const results = await Promise.allSettled(selected.map((uid) => pacsStore.deleteAnnotation(uid)));
    if (studyUid !== currentStudyUid.value || seriesToken !== seriesGeneration || viewportToken !== viewportGeneration || unmounted) return;
    const removed = results.flatMap((result, index) => (result.status === "fulfilled" ? [selected[index]!] : []));
    suppressAnnotationEvents = true;
    try {
      removed.forEach((uid) => annotation.state.removeAnnotation(uid));
    } finally {
      suppressAnnotationEvents = false;
    }
    refreshAnnotationCount();
    renderViewports();
    const failed = results.length - removed.length;
    if (failed) HsMessage.warning(`已删除 ${removed.length} 条批注，${failed} 条删除失败`);
    else HsMessage.success(`已删除 ${removed.length} 条批注`);
  } catch (error: any) {
    HsMessage.error("删除批注失败：" + (error?.message || error));
  } finally {
    saving.value = false;
    if (!unmounted) setAnnotationToolsBusy(false);
  }
}
function renderViewports() {
  viewports.forEach((viewport) => viewport.render());
}
function resetView() {
  viewports.forEach((viewport) => {
    if (viewerMode.value === "3d") {
      applyVolumeObliqueCamera(viewport as csTypes.IVolumeViewport);
      return;
    }
    viewport.resetCamera();
    viewport.setCamera({ flipHorizontal: false });
  });
  mirror.value = false;
  applyWindow(0);
  renderViewports();
  updateViewportReadout();
}
// 绕 viewUp 轴旋转相机位置：罗德里格公式，用于 3D 下按钮式换角度观察
function rotateVolumeCamera(viewport: csTypes.IVolumeViewport, angle: number) {
  const camera = viewport.getCamera();
  const focalPoint: [number, number, number] = [camera.focalPoint?.[0] ?? 0, camera.focalPoint?.[1] ?? 0, camera.focalPoint?.[2] ?? 0];
  const position: [number, number, number] = [
    camera.position?.[0] ?? focalPoint[0],
    camera.position?.[1] ?? focalPoint[1],
    camera.position?.[2] ?? focalPoint[2]
  ];
  const [ux, uy, uz] = camera.viewUp ?? [0, 0, 1];
  const vx = position[0] - focalPoint[0];
  const vy = position[1] - focalPoint[1];
  const vz = position[2] - focalPoint[2];
  const cosAngle = Math.cos(angle);
  const sinAngle = Math.sin(angle);
  const dot = vx * ux + vy * uy + vz * uz;
  const crossX = uy * vz - uz * vy;
  const crossY = uz * vx - ux * vz;
  const crossZ = ux * vy - uy * vx;
  const rotated: [number, number, number] = [
    focalPoint[0] + vx * cosAngle + crossX * sinAngle + ux * dot * (1 - cosAngle),
    focalPoint[1] + vy * cosAngle + crossY * sinAngle + uy * dot * (1 - cosAngle),
    focalPoint[2] + vz * cosAngle + crossZ * sinAngle + uz * dot * (1 - cosAngle)
  ];
  viewport.setCamera({ position: rotated, focalPoint, viewUp: [ux, uy, uz], parallelScale: camera.parallelScale });
  viewport.render();
}
function rotateView() {
  const viewport = getActiveViewport();
  if (!viewport) return;
  if (viewerMode.value === "3d") {
    rotateVolumeCamera(viewport as csTypes.IVolumeViewport, Math.PI / 8);
    return;
  }
  viewport.setCamera({ rotation: ((viewport.getCamera()?.rotation || 0) + Math.PI / 2) % (Math.PI * 2) });
  viewport.render();
}
function toggleInvert() {
  invert.value = !invert.value;
  viewports.forEach((viewport) => {
    viewport.setProperties({ invert: invert.value });
    viewport.render();
  });
}
function toggleMirror() {
  mirror.value = !mirror.value;
  viewports.forEach((viewport) => {
    viewport.setCamera({ flipHorizontal: mirror.value });
    viewport.render();
  });
  updateViewportReadout();
}
function toggleAnnotations() {
  annotationsVisible.value = !annotationsVisible.value;
  annotation.state.getAllAnnotations().forEach((item) => {
    if (item.annotationUID) annotation.visibility.setAnnotationVisibility(item.annotationUID, annotationsVisible.value);
  });
  renderViewports();
}
function toggleScale() {
  scaleVisible.value = !scaleVisible.value;
  if (scaleVisible.value) toolGroup?.setToolPassive(ScaleOverlayTool.toolName);
  else toolGroup?.setToolDisabled(ScaleOverlayTool.toolName);
  renderViewports();
}
function captureViewport() {
  const viewport = getActiveViewport();
  if (!viewport) return;
  viewport.canvas.toBlob((blob) => {
    if (!blob) {
      HsMessage.error("影像截图生成失败");
      return;
    }
    Utils.downloadFile(blob, `pacs-${currentStudyUid.value}-${currentSeriesUid.value}-${currentSlice.value}.png`);
    HsMessage.success("影像截图已保存");
  }, "image/png");
}
async function copyViewport() {
  const viewport = getActiveViewport();
  if (!viewport || !navigator.clipboard || typeof ClipboardItem === "undefined") {
    HsMessage.warning("当前浏览器不支持复制影像到剪贴板");
    return;
  }
  try {
    const blob = await new Promise<Blob | null>((resolve) => viewport.canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("影像截图生成失败");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    HsMessage.success("当前影像已复制");
  } catch (error: any) {
    HsMessage.error("复制影像失败：" + (error?.message || error));
  }
}
async function handleToolAction(action: ToolPanelAction) {
  const actions: Partial<Record<ToolPanelAction, () => void | Promise<void>>> = {
    reset: resetView,
    rotate: rotateView,
    invert: toggleInvert,
    mirror: toggleMirror,
    capture: captureViewport,
    copy: copyViewport,
    save: saveAnnotations,
    reload: reloadAnnotations,
    clear: clearAnnotations,
    delete: deleteSelectedAnnotation,
    "fit-window": () => {
      viewports.forEach((viewport) => viewport.resetCamera());
      updateViewportReadout();
    },
    "fit-image": () => {
      const viewport = getActiveViewport();
      if (viewport) viewport.setCamera({ scale: (viewport.getCamera()?.scale || 1) * 1.25 });
      updateViewportReadout();
    },
    annotations: toggleAnnotations,
    scale: toggleScale,
    report: () => {
      reportStudyUid.value = currentStudyUid.value;
      showReport.value = true;
    },
    exit: () => {
      void router.push("/admin/student");
    },
    "toggle-cine": toggleCine,
    "first-frame": () => goToSlice(0),
    "previous-frame": () => stepCine(-1),
    "next-frame": () => stepCine(1),
    "last-frame": () => goToSlice(totalSlices.value - 1)
  };
  await actions[action]?.();
}
async function refreshDicomObjects() {
  if (!currentStudyUid.value) return;
  const requestToken = ++dicomObjectsRequestGeneration;
  const studyUid = currentStudyUid.value;
  try {
    const objects = await pacsStore.getDicomAnnotationObjects(studyUid);
    if (requestToken !== dicomObjectsRequestGeneration || studyUid !== currentStudyUid.value || unmounted) return;
    dicomAnnotationObjects.value = objects;
  } catch (error: any) {
    if (requestToken !== dicomObjectsRequestGeneration || studyUid !== currentStudyUid.value || unmounted) return;
    dicomAnnotationObjects.value = [];
    console.warn("[PACS] 加载 DICOM 标准对象失败:", error);
  }
}
async function exportDicom(command: string) {
  if (!canWrite.value || !currentStudyUid.value || exportingDicom.value) return;
  const [format, scope] = command.split(":") as [DicomAnnotationFormat, "study" | "instance"];
  if (scope === "instance" && !dicomExportSopUid.value) dicomExportSopUid.value = dicomInstanceOptions.value[0]?.sopInstanceUid || "";
  if (scope === "instance" && !dicomExportSopUid.value) {
    HsMessage.warning("当前检查没有可导出的实例");
    return;
  }
  exportingDicom.value = true;
  const studyUid = currentStudyUid.value;
  try {
    await pacsStore.exportDicomAnnotations(studyUid, { format, sopUid: scope === "instance" ? dicomExportSopUid.value : undefined });
    HsMessage.success("DICOM 批注已导出");
    if (studyUid === currentStudyUid.value) await refreshDicomObjects();
  } catch (error: any) {
    HsMessage.error("DICOM 导出失败：" + (error?.message || error));
  } finally {
    exportingDicom.value = false;
  }
}
async function onDicomFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !canIngest.value || !currentStudyUid.value || importingDicom.value) return;
  importingDicom.value = true;
  const studyUid = currentStudyUid.value;
  try {
    await pacsStore.importDicomAnnotations(studyUid, file);
    HsMessage.success("DICOM 批注导入成功");
    if (studyUid === currentStudyUid.value) await Promise.all([reloadAnnotations(), refreshDicomObjects()]);
  } catch (error: any) {
    HsMessage.error("DICOM 导入失败：" + (error?.message || error));
  } finally {
    importingDicom.value = false;
  }
}
function exitViewer() {
  void router.push("/admin/student");
}
onMounted(async () => {
  previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  try {
    const userInfo = await Utils.systemStore.get("userInfo");
    if (unmounted) return;
    userRole.value = userInfo?.role || "";
    currentUserId.value = userInfo?.id ?? null;
    await setupViewer();
    await loadInitialStudy();
  } catch (error: any) {
    if (unmounted) return;
    loading.value = false;
    statusText.value = "初始化失败";
    HsMessage.error("阅片器初始化失败：" + (error?.message || error));
    console.error("[PACS] setup error:", error);
  }
});
onBeforeUnmount(() => {
  unmounted = true;
  studyRequestGeneration++;
  studyListRequestGeneration++;
  seriesGeneration++;
  viewportGeneration++;
  annotationRequestGeneration++;
  dicomObjectsRequestGeneration++;
  removeAnnotationListeners();
  teardownViewerResizeObserver();
  stopCine();
  releaseVolume();
  disposeViewport();
  setVolumePreviewQuality(false);
  ToolGroupManager.destroyToolGroup(TOOL_GROUP_ID);
  toolGroup = null;
  renderingEngine?.destroy();
  renderingEngine = null;
  suppressAnnotationEvents = true;
  try {
    annotation.state.removeAllAnnotations();
  } finally {
    suppressAnnotationEvents = false;
  }
  pacsStore.clearPreviewCache();
  document.body.style.overflow = previousBodyOverflow;
});
</script>

<style scoped>
.pacs-workspace {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: grid;
  grid-template-columns: 236px minmax(0, 1fr) 360px;
  grid-template-rows: minmax(0, 1fr) 20px;
  grid-template-areas:
    "study viewer tools"
    "status viewer tools";
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  color: #dfe4ea;
  background: #1b2027;
  font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
  font-size: 12px;
}

.pacs-workspace.tools-collapsed {
  grid-template-columns: 236px minmax(0, 1fr) 40px;
}

.study-sidebar {
  grid-area: study;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.tool-sidebar {
  grid-area: tools;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.viewer-column {
  grid-area: viewer;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #000;
}

.viewport-area {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #05070a;
}

.floating-tools {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 4px;
  background: rgb(24 30 38 / 82%);
  backdrop-filter: blur(3px);
}

.float-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #cfd8e2;
  cursor: pointer;
}

.float-button:hover:not(:disabled) {
  background: #2f7bd4;
  color: #ffffff;
}

.float-button:disabled {
  color: #64707d;
  cursor: not-allowed;
}

.float-button:focus-visible {
  outline: 1px solid #ff9f1a;
  outline-offset: 1px;
}

.float-divider {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: rgb(255 255 255 / 16%);
}

.dicom-file-input {
  display: none;
}

.mode-notice {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 5;
  max-width: calc(100% - 220px);
  padding: 3px 8px;
  border: 1px solid #6b5423;
  border-radius: 3px;
  background: rgb(41 34 23 / 92%);
  color: #e2b66d;
  font-size: 10px;
  pointer-events: none;
}

.viewport-grid {
  display: grid;
  grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
  width: 100%;
  height: 100%;
  gap: 1px;
  background: #2a323c;
}

.viewport-slot {
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #000;
}

.viewport-canvas {
  position: absolute;
  inset: 0;
}

.viewport-canvas canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.active-frame {
  position: absolute;
  inset: 0;
  border: 1px dashed #ff9f1a;
  pointer-events: none;
}

.active-frame::before {
  position: absolute;
  top: 0;
  left: 0;
  width: 10px;
  height: 10px;
  background: #ff9f1a;
  content: "";
}

.vp-corner {
  position: absolute;
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: #b9c4cf;
  font-size: 10px;
  line-height: 1.4;
  pointer-events: none;
  text-shadow:
    0 1px 2px #000,
    0 0 3px #000;
}

.vp-top-left {
  top: 14px;
  left: 8px;
}

.vp-bottom-left {
  bottom: 6px;
  left: 8px;
}

.vp-bottom-right {
  right: 8px;
  bottom: 6px;
  align-items: flex-end;
}

.vp-axis {
  position: absolute;
  color: #d7e0e8;
  font-size: 10px;
  font-weight: 600;
  pointer-events: none;
  text-shadow: 0 1px 2px #000;
}

.vp-axis-top {
  top: 4px;
  left: 50%;
  transform: translateX(-50%);
}

.vp-axis-left {
  top: 50%;
  left: 2px;
  transform: translateY(-50%);
}

.vp-axis-right {
  top: 50%;
  right: 2px;
  transform: translateY(-50%);
}

.viewer-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: #5f6c7a;
}

.viewer-empty strong {
  color: #aeb6c0;
  font-size: 14px;
}

.statusbar {
  grid-area: status;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 8px;
  border-top: 1px solid #46505d;
  background: #2a313b;
  color: #7e8a98;
  font-size: 9px;
}

.status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-trail {
  flex: 0 0 auto;
  margin-left: auto;
  color: #98a3b0;
}

.status-dot {
  flex: 0 0 auto;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #57ab5a;
}

.status-dot.busy {
  background: #e6a23c;
  animation: pulse 1s infinite;
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

@media (max-width: 1360px) {
  .pacs-workspace {
    grid-template-columns: 210px minmax(0, 1fr) 300px;
  }

  .pacs-workspace.tools-collapsed {
    grid-template-columns: 210px minmax(0, 1fr) 40px;
  }
}

@media (max-width: 1080px) {
  .pacs-workspace {
    grid-template-columns: 186px minmax(0, 1fr) 260px;
  }

  .pacs-workspace.tools-collapsed {
    grid-template-columns: 186px minmax(0, 1fr) 40px;
  }

  .status-trail {
    display: none;
  }
}
</style>
