<template>
  <div class="mobile3d">
    <div ref="viewportRef" class="mobile3d__viewport" />

    <header class="mobile3d__bar">
      <div class="mobile3d__title">
        <span class="mobile3d__patient">{{ patientName || "未知患者" }}</span>
        <span class="mobile3d__series">{{ seriesLabel }}</span>
      </div>
      <button type="button" class="mobile3d__action" :disabled="!volumeReady" @click="resetCamera">重置</button>
    </header>

    <div v-if="seriesOptions.length > 1" class="mobile3d__series-picker">
      <select :value="currentSeriesUid" @change="onSeriesChange">
        <option v-for="option in seriesOptions" :key="option.uid" :value="option.uid">{{ option.label }}</option>
      </select>
    </div>

    <div v-if="streaming" class="mobile3d__progress" role="status">
      <div class="mobile3d__progress-track">
        <div class="mobile3d__progress-fill" :style="{ width: `${progress}%` }" />
      </div>
      <span class="mobile3d__progress-text">体积加载 {{ progress }}%</span>
    </div>

    <div v-if="errorText" class="mobile3d__error">
      <p>{{ errorText }}</p>
      <button type="button" class="mobile3d__retry" @click="bootstrap">重新加载</button>
    </div>

    <p v-if="!errorText" class="mobile3d__hint">单指拖动旋转 · 双指捏合缩放</p>
  </div>
</template>

<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import { Utils } from "hs-admin-ui";
import {
  init as coreInit,
  RenderingEngine,
  Enums as csEnums,
  Types as csTypes,
  volumeLoader,
  getRenderingCapabilities,
  eventTarget as csEventTarget
} from "@cornerstonejs/core";
import { init as toolsInit, addTool, ToolGroupManager, Enums as csToolsEnums } from "@cornerstonejs/tools";
import dicomImageLoader from "@cornerstonejs/dicom-image-loader";
import { usePacsStore, buildImageId, type PacsSeries, type PacsStudy } from "@/stores/pacs";
import { describeError } from "@/stores/pacsSurface";
import VolumeOrbitTool from "@/views/admin/pacs/pacsVolumeOrbitTool";
import { setVolumePreviewQuality } from "@/views/admin/pacs/pacsVolumeQuality";
import { applyObliqueCamera } from "./volumeCamera";
import { clampProgress, describeSeries, parseMobile3dQuery, parseTokenFromHash, pickDisplaySeries, sortInstanceUids } from "./pacs3dParams";

type Volume = csTypes.IImageVolume;

// 手机 GPU 比桌面端弱、屏幕小且画质损失感知低，交互期用更激进的降采样换手感。
// 桌面端保留工具默认值（DEFAULT_INTERACTIVE_SAMPLE_FACTOR）。
const MOBILE_INTERACTIVE_SAMPLE_FACTOR = 12;

const pacsStore = usePacsStore();
const viewportRef = ref<HTMLDivElement | null>(null);
const patientName = ref("");
const seriesLabel = ref("");
const seriesOptions = ref<{ uid: string; label: string }[]>([]);
const currentSeriesUid = ref("");
const currentStudy = ref<PacsStudy | null>(null);
const progress = ref(0);
const streaming = ref(false);
const volumeReady = ref(false);
const errorText = ref("");

// 页面级实例号，保证 KeepAlive 重建时引擎/工具组/体积 ID 不冲突
let instanceSeq = 0;
let instanceId = 0;
let volumeSeq = 0;
let renderingEngine: RenderingEngine | null = null;
let toolGroup: ReturnType<typeof ToolGroupManager.createToolGroup> | null = null;
let viewport: csTypes.IVolumeViewport | null = null;
let volume: Volume | null = null;
let resizeObserver: ResizeObserver | null = null;
let renderFrame = 0;
let streamToken = 0;
let streamCleanup: (() => void) | null = null;
let disposed = true;
let studyUid = "";
let preferredSeriesUid = "";
let pinchStartDistance = 0;
let pinchStartScale = 0;
let pinchTarget: HTMLDivElement | null = null;
let pinchStartHandler: ((event: TouchEvent) => void) | null = null;
let pinchMoveHandler: ((event: TouchEvent) => void) | null = null;

// Cornerstone 全局只能初始化一次；HMR 或页面重建时复用同一标志
let cornerstoneReady = false;
async function ensureCornerstone() {
  if (cornerstoneReady) return;
  // 移动页顶部有操作按钮，Cornerstone 5.19 的画质指示器会压在按钮上，直接关掉；
  // 它只影响提示叠层，不影响交互期降采样与渲染性能。debug 是该版本配置类型的必填项，
  // init 内部走 deepMerge(defaultConfig, configuration)，传空对象不会覆盖默认子键。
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
  addTool(VolumeOrbitTool);
  cornerstoneReady = true;
}

function checkVolumeCapability(): string {
  try {
    const capabilities = getRenderingCapabilities();
    if (!capabilities.webgl) return "当前浏览器不支持 WebGL，无法进行 3D 渲染";
    const hasLinear = capabilities.norm16Linear || capabilities.floatLinear || capabilities.halfFloatLinear;
    if (!hasLinear) return "当前 GPU 缺少体积渲染所需的线性纹理格式，无法进行 3D 渲染";
    return "";
  } catch (error: any) {
    return `体积渲染能力检测失败：${describeError(error)}`;
  }
}

function scheduleRender() {
  if (renderFrame || disposed) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    if (disposed) return;
    try {
      viewport?.render();
    } catch (error) {
      console.warn("[PACS-3D] 渲染失败:", error);
    }
  });
}

function destroyVolume() {
  streamToken++;
  streamCleanup?.();
  streaming.value = false;
  progress.value = 0;
  const target = volume;
  volume = null;
  if (!target) return;
  try {
    target.destroy();
  } catch (error) {
    console.warn("[PACS-3D] 体积释放失败:", error);
  }
  try {
    target.removeFromCache();
  } catch (error) {
    console.warn("[PACS-3D] 体积移除缓存失败:", error);
  }
}

function teardown() {
  disposed = true;
  setVolumePreviewQuality(false);
  if (renderFrame) cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  resizeObserver?.disconnect();
  resizeObserver = null;
  unbindPinchZoom();
  destroyVolume();
  viewport = null;
  try {
    renderingEngine?.destroy();
  } catch (error) {
    console.warn("[PACS-3D] 渲染引擎释放失败:", error);
  }
  renderingEngine = null;
  if (toolGroup) {
    try {
      ToolGroupManager.destroyToolGroup(toolGroup.id);
    } catch (error) {
      console.warn("[PACS-3D] 工具组释放失败:", error);
    }
  }
  toolGroup = null;
  volumeReady.value = false;
}

function onSeriesChange(event: Event) {
  const target = event.target as HTMLSelectElement | null;
  const uid = target?.value || "";
  if (!uid || uid === currentSeriesUid.value) return;
  const next = currentStudy.value?.series?.find((item) => item.seriesInstanceUid === uid);
  if (!next) return;
  currentSeriesUid.value = uid;
  void loadSeries(next);
}

async function loadSeries(series: PacsSeries) {
  if (!viewport || disposed) return;
  errorText.value = "";
  volumeReady.value = false;
  seriesLabel.value = describeSeries(series);
  destroyVolume();
  const sopUids = sortInstanceUids(series);
  if (sopUids.length < 2) {
    errorText.value = "当前序列不足 2 层，无法进行 3D 重建";
    return;
  }
  const imageIds = sopUids.map((sop) => buildImageId(studyUid, sop));
  const volumeId = `mobile3d-volume-${instanceId}-${++volumeSeq}`;
  try {
    const created = await volumeLoader.createAndCacheVolumeFromImages(volumeId, imageIds);
    if (disposed) {
      created.destroy();
      created.removeFromCache();
      return;
    }
    volume = created;
    await viewport.setVolumes([{ volumeId: created.volumeId }], true, true);
    const modality = String(series.modality || "").toUpperCase();
    const preset = modality === "CT" ? "CT-Bone" : modality === "MR" ? "MR-Default" : undefined;
    if (preset) viewport.setProperties({ preset });
    applyObliqueCamera(viewport, created.dimensions as number[], created.spacing as number[]);
    volumeReady.value = true;
    streamVolume(created, imageIds.length);
  } catch (error) {
    errorText.value = `3D 重建失败：${describeError(error)}`;
  }
}

// Cornerstone 5.19 的 setVolumes 不再自动 load，仅预取首/中/末三帧，必须显式拉全量。
// load 的回调只在全部帧完成时触发一次，且预取阶段已把 loadStatus.loading 置 true 时
// load() 会直接 return 不注册回调，无法逐帧刷进度；进度改由 IMAGE_VOLUME_MODIFIED 事件驱动，
// load() 仅用于触发全量流式加载。
function streamVolume(target: Volume, totalFrames: number) {
  const token = ++streamToken;
  streamCleanup?.();
  const volumeId = target.volumeId;
  streaming.value = true;
  progress.value = 0;
  const finish = () => {
    if (token !== streamToken || disposed) return;
    progress.value = 100;
    streaming.value = false;
    scheduleRender();
    streamCleanup?.();
  };
  const onModified = (event: any) => {
    if (token !== streamToken || disposed) return;
    if (event?.detail?.volumeId !== volumeId) return;
    progress.value = clampProgress(event.detail.framesProcessed, event.detail.numberOfFrames, totalFrames);
    scheduleRender();
  };
  const onCompleted = (event: any) => {
    if (event?.detail?.volumeId !== volumeId) return;
    finish();
  };
  csEventTarget.addEventListener(csEnums.Events.IMAGE_VOLUME_MODIFIED, onModified);
  csEventTarget.addEventListener(csEnums.Events.IMAGE_VOLUME_LOADING_COMPLETED, onCompleted);
  streamCleanup = () => {
    csEventTarget.removeEventListener(csEnums.Events.IMAGE_VOLUME_MODIFIED, onModified);
    csEventTarget.removeEventListener(csEnums.Events.IMAGE_VOLUME_LOADING_COMPLETED, onCompleted);
    streamCleanup = null;
  };
  // 体积若已完全加载，load 会同步回调一次（此时不再有事件派发），据此收尾
  target.load(finish);
}

function resetCamera() {
  if (!viewport || !volume) return;
  applyObliqueCamera(viewport, volume.dimensions as number[], volume.spacing as number[]);
}

async function bootstrap() {
  teardown();
  disposed = false;
  errorText.value = "";
  volumeReady.value = false;

  const query = parseMobile3dQuery(window.location.search);
  studyUid = query.studyUid;
  preferredSeriesUid = query.seriesUid;
  const { token, restHash } = parseTokenFromHash(window.location.hash);
  if (token) {
    // token 由 App 以 fragment 传入；写入 systemStore 后立即从地址栏抹掉
    await Utils.systemStore.set("userInfo", { access_token: token });
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${restHash}`);
  }
  if (!studyUid) {
    errorText.value = "缺少 studyUid 参数，无法打开 3D 视图";
    return;
  }

  const capabilityError = checkVolumeCapability();
  if (capabilityError) {
    errorText.value = capabilityError;
    return;
  }

  try {
    await ensureCornerstone();
    const study = await pacsStore.getStudy(studyUid);
    if (disposed) return;
    currentStudy.value = study;
    patientName.value = String(study?.patientName || "");
    const series = pickDisplaySeries(study?.series, preferredSeriesUid);
    if (!series) {
      errorText.value = "当前检查没有可用于 3D 重建的序列";
      return;
    }
    const options = (study?.series || [])
      .filter((item) => item.instances.length > 1)
      .map((item) => ({
        uid: item.seriesInstanceUid,
        label: `序列 ${item.seriesNumber ?? "-"} · ${describeSeries(item)}`
      }));
    seriesOptions.value = options;
    currentSeriesUid.value = series.seriesInstanceUid;

    const element = viewportRef.value;
    if (!element) {
      errorText.value = "3D 视口挂载失败";
      return;
    }
    instanceId = ++instanceSeq;
    renderingEngine = new RenderingEngine(`mobile3dEngine-${instanceId}`);
    const viewportId = `mobile3dViewport-${instanceId}`;
    renderingEngine.enableElement({
      viewportId,
      type: csEnums.ViewportType.VOLUME_3D,
      element,
      defaultOptions: { background: [0, 0, 0] } as csTypes.ViewportInputOptions
    });
    viewport = renderingEngine.getViewport<csTypes.IVolumeViewport>(viewportId);
    // 移动端全页只有 3D，直接开启体积级降采样：纹理与步数成本在手机 GPU 上更敏感
    setVolumePreviewQuality(true);

    toolGroup = ToolGroupManager.createToolGroup(`mobile3dTools-${instanceId}`);
    if (!toolGroup) throw new Error("无法创建工具组");
    toolGroup.addTool(VolumeOrbitTool.toolName);
    // 必须在 setToolActive 前写入：setToolConfiguration 直接 merge 到工具实例的 configuration
    toolGroup.setToolConfiguration(VolumeOrbitTool.toolName, { interactiveSampleFactor: MOBILE_INTERACTIVE_SAMPLE_FACTOR });
    toolGroup.addViewport(viewportId, renderingEngine.id);
    // 单指/左键拖动旋转；滚轮沿用 VolumeOrbitTool 内部的平行投影缩放分支
    toolGroup.setToolActive(VolumeOrbitTool.toolName, {
      bindings: [{ mouseButton: csToolsEnums.MouseBindings.Primary }, { mouseButton: csToolsEnums.MouseBindings.Wheel }]
    });

    bindPinchZoom(element);
    resizeObserver = new ResizeObserver(() => {
      if (disposed || !renderingEngine) return;
      try {
        renderingEngine.resize(true, true);
      } catch (error) {
        console.warn("[PACS-3D] 尺寸更新失败:", error);
      }
    });
    resizeObserver.observe(element);

    await loadSeries(series);
  } catch (error) {
    errorText.value = `加载失败：${describeError(error)}`;
  }
}

// 双指捏合缩放：内置 ZoomTool 在 volume viewport 上实际不改变取景，这里直接改 parallelScale
function bindPinchZoom(element: HTMLDivElement) {
  unbindPinchZoom();
  pinchStartHandler = (event: TouchEvent) => {
    if (event.touches.length !== 2 || !viewport) return;
    const a = event.touches[0];
    const b = event.touches[1];
    if (!a || !b) return;
    pinchStartDistance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    pinchStartScale = viewport.getCamera()?.parallelScale ?? 0;
  };
  pinchMoveHandler = (event: TouchEvent) => {
    if (event.touches.length !== 2 || !viewport || pinchStartDistance <= 0 || pinchStartScale <= 0) return;
    const a = event.touches[0];
    const b = event.touches[1];
    if (!a || !b) return;
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (distance <= 0) return;
    viewport.setCamera({ parallelScale: pinchStartScale * (pinchStartDistance / distance) });
    scheduleRender();
  };
  pinchTarget = element;
  element.addEventListener("touchstart", pinchStartHandler, { passive: true });
  element.addEventListener("touchmove", pinchMoveHandler, { passive: true });
}

function unbindPinchZoom() {
  if (!pinchTarget) return;
  if (pinchStartHandler) pinchTarget.removeEventListener("touchstart", pinchStartHandler);
  if (pinchMoveHandler) pinchTarget.removeEventListener("touchmove", pinchMoveHandler);
  pinchTarget = null;
  pinchStartHandler = null;
  pinchMoveHandler = null;
  pinchStartDistance = 0;
  pinchStartScale = 0;
}

// App.vue 用 KeepAlive 包裹路由，离开页面时只触发 deactivated，需要手动重建
let needRebuild = false;

onMounted(() => {
  void bootstrap();
});

onActivated(() => {
  if (!needRebuild) return;
  needRebuild = false;
  void bootstrap();
});

onDeactivated(() => {
  teardown();
  needRebuild = true;
});

onBeforeUnmount(() => {
  teardown();
});
</script>

<style scoped>
.mobile3d {
  position: fixed;
  inset: 0;
  background: #000;
  color: #fff;
  overflow: hidden;
}

.mobile3d__viewport {
  position: absolute;
  inset: 0;
  /* 关掉浏览器默认手势，否则单指拖动会被页面滚动吞掉 */
  touch-action: none;
}

.mobile3d__bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.72), rgba(0, 0, 0, 0));
}

.mobile3d__back {
  width: 34px;
  height: 34px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 20px;
  line-height: 1;
}

.mobile3d__title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mobile3d__patient {
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile3d__series {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.66);
}

.mobile3d__action {
  padding: 7px 12px;
  border: 1px solid rgba(63, 127, 191, 0.85);
  border-radius: 10px;
  background: rgba(47, 123, 212, 0.22);
  color: #cfe3ff;
  font-size: 13px;
}

.mobile3d__action:disabled {
  opacity: 0.4;
}

.mobile3d__series-picker {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + 58px);
  left: 12px;
  z-index: 2;
}

.mobile3d__series-picker select {
  max-width: 70vw;
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 8px;
  background: rgba(20, 24, 30, 0.88);
  color: #fff;
  font-size: 12px;
}

.mobile3d__progress {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 42px);
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 10px;
}

.mobile3d__progress-track {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  overflow: hidden;
}

.mobile3d__progress-fill {
  height: 100%;
  border-radius: 999px;
  background: #2f7bd4;
  transition: width 0.2s linear;
}

.mobile3d__progress-text {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.78);
  white-space: nowrap;
}

.mobile3d__hint {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);
  z-index: 2;
  margin: 0;
  text-align: center;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.45);
}

.mobile3d__error {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 0 28px;
  background: rgba(0, 0, 0, 0.86);
  text-align: center;
}

.mobile3d__error p {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: #ffb4b4;
}

.mobile3d__retry {
  padding: 9px 18px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 14px;
}
</style>
