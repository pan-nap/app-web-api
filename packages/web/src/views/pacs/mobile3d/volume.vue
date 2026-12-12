<template>
  <div class="volume3d">
    <div ref="viewportRef" class="volume3d__viewport" />

    <header class="volume3d__bar">
      <div class="volume3d__title">
        <span class="volume3d__patient">{{ patientName || "未知患者" }}</span>
        <span class="volume3d__series">{{ seriesLabel }}</span>
      </div>
      <button type="button" class="volume3d__action" :disabled="!ready" @click="resetCamera">重置</button>
    </header>

    <div v-if="seriesOptions.length > 1" class="volume3d__series-picker">
      <select :value="currentSeriesUid" :disabled="loading" @change="onSeriesChange">
        <option v-for="option in seriesOptions" :key="option.uid" :value="option.uid">{{ option.label }}</option>
      </select>
    </div>

    <div v-if="loading" class="volume3d__loading" role="status">
      <span class="volume3d__spinner" />
      <span>正在重建体数据…</span>
    </div>

    <div v-if="errorText" class="volume3d__error">
      <p>{{ errorText }}</p>
      <button type="button" class="volume3d__retry" @click="bootstrap">重新加载</button>
    </div>

    <footer v-if="!errorText" class="volume3d__dock">
      <div class="volume3d__row">
        <div class="volume3d__presets">
          <button
            v-for="option in presetOptions"
            :key="option.value"
            type="button"
            class="volume3d__preset"
            :class="{ 'is-active': option.value === preset }"
            :disabled="!ready"
            @click="switchPreset(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
        <div class="volume3d__quality">
          <button
            v-for="option in qualityOptions"
            :key="option.value"
            type="button"
            class="volume3d__quality-btn"
            :class="{ 'is-active': option.value === quality }"
            :disabled="loading || !ready"
            @click="switchQuality(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <div class="volume3d__row">
        <button type="button" class="volume3d__toggle" :disabled="!ready" @click="windowOpen = !windowOpen">
          {{ windowOpen ? "收起窗调节" : "窗宽窗位" }}
        </button>
        <button v-if="windowOpen" type="button" class="volume3d__link" :disabled="!ready" @click="resetWindow">复位</button>
      </div>

      <div v-if="windowOpen" class="volume3d__window">
        <label class="volume3d__slider">
          <span class="volume3d__slider-label">窗位 {{ Math.round(windowCenter) }}</span>
          <input
            type="range"
            :min="windowRange.minCenter"
            :max="windowRange.maxCenter"
            step="1"
            :value="windowCenter"
            :disabled="!ready"
            @input="onWindowInput('center', $event)"
          />
        </label>
        <label class="volume3d__slider">
          <span class="volume3d__slider-label">窗宽 {{ Math.round(windowWidth) }}</span>
          <input
            type="range"
            :min="windowRange.minWidth"
            :max="windowRange.maxWidth"
            step="1"
            :value="windowWidth"
            :disabled="!ready"
            @input="onWindowInput('width', $event)"
          />
        </label>
      </div>

      <p class="volume3d__hint">
        单指旋转 · 双指缩放<template v-if="infoText"> · {{ infoText }}</template>
      </p>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import { Utils } from "hs-admin-ui";
import { usePacsStore, buildVolumeSeriesOptions, type PacsSeries, type PacsStudy } from "@/stores/pacs";
import {
  VOLUME_PRESET_OPTIONS,
  VOLUME_QUALITY_OPTIONS,
  describeVolumeDims,
  parseVolumePackage,
  parseVolumeQuery,
  type VolumePreset,
  type VolumeQuality
} from "@/stores/pacsVolume";
import { describeError, formatBytes } from "@/stores/pacsSurface";
import { describeSeries, parseTokenFromHash, pickDisplaySeries } from "./pacs3dParams";
import { VolumeRenderer } from "./volumeRenderer";
import { volumeWindowRange, type VolumeDomain } from "./volumeLut";

// 移动端三维页：后端把序列降采样成 8bit 体数据（PACSVOL1），这里用 three.js
// 光线投射做真体渲染。与旧的 GLB 表面重建相比，能看到骨骼内部结构。
// 四档预设（骨骼/软组织/血管/MIP）与窗宽窗位都在 GPU 侧完成，切换不发请求；
// 只有 quality（标准/精细）与序列变化才重新拉体数据。
const presetOptions = VOLUME_PRESET_OPTIONS;
const qualityOptions = VOLUME_QUALITY_OPTIONS;

const pacsStore = usePacsStore();
const viewportRef = ref<HTMLDivElement | null>(null);
const patientName = ref("");
const seriesLabel = ref("");
const seriesOptions = ref<{ uid: string; label: string }[]>([]);
const currentSeriesUid = ref("");
const currentStudy = ref<PacsStudy | null>(null);
const preset = ref<VolumePreset>("bone");
const quality = ref<VolumeQuality>("normal");
const loading = ref(false);
const ready = ref(false);
const errorText = ref("");
const infoText = ref("");
const windowOpen = ref(false);
const domain = ref<VolumeDomain>({ huMin: -1024, huMax: 1600 });
const windowCenter = ref(288);
const windowWidth = ref(2624);

const windowRange = computed(() => volumeWindowRange(domain.value));

let viewer: VolumeRenderer | null = null;
let resizeObserver: ResizeObserver | null = null;
let loadToken = 0;
let disposed = true;
let studyUid = "";
let preferredSeriesUid = "";

function resetWindowRange(next: VolumeDomain) {
  domain.value = next;
  windowCenter.value = Math.round((next.huMin + next.huMax) / 2);
  windowWidth.value = Math.max(1, Math.round(next.huMax - next.huMin));
  viewer?.setWindow(null);
}

function onWindowInput(kind: "center" | "width", event: Event) {
  const value = Number((event.target as HTMLInputElement | null)?.value);
  if (!Number.isFinite(value)) return;
  if (kind === "center") windowCenter.value = value;
  else windowWidth.value = value;
  applyWindow();
}

function applyWindow() {
  if (!viewer) return;
  const range = windowRange.value;
  const width = Math.min(Math.max(windowWidth.value, range.minWidth), range.maxWidth);
  const center = Math.min(Math.max(windowCenter.value, range.minCenter), range.maxCenter);
  viewer.setWindow({ center, width });
}

function resetWindow() {
  resetWindowRange(domain.value);
}

function resetCamera() {
  viewer?.resetCamera();
}

function switchPreset(next: VolumePreset) {
  if (next === preset.value) return;
  preset.value = next;
  // 换传递函数只重建 256×4 的 LUT，体纹理不动，因此这里没有任何网络请求
  viewer?.setPreset(next);
}

function switchQuality(next: VolumeQuality) {
  if (next === quality.value || loading.value) return;
  quality.value = next;
  void loadVolume();
}

async function loadVolume() {
  const token = ++loadToken;
  loading.value = true;
  errorText.value = "";
  ready.value = false;
  try {
    const buffer = await pacsStore.getSeriesVolume(studyUid, currentSeriesUid.value, {
      quality: quality.value
    });
    if (disposed || token !== loadToken) return;

    const pkg = parseVolumePackage(buffer);
    if (!viewer) throw new Error("三维视口未就绪");
    viewer.setVolume(pkg, preset.value);
    resetWindowRange({ huMin: pkg.meta.huMin, huMax: pkg.meta.huMax });
    infoText.value = `${describeVolumeDims(pkg.meta)} · ${formatBytes(buffer.byteLength)}`;
    ready.value = true;
    viewer.resize();
  } catch (error) {
    if (token === loadToken && !disposed) {
      errorText.value = `体数据加载失败：${describeError(error, "接口未返回体数据")}`;
    }
  } finally {
    if (token === loadToken) loading.value = false;
  }
}

function onSeriesChange(event: Event) {
  const target = event.target as HTMLSelectElement | null;
  const uid = target?.value || "";
  if (!uid || uid === currentSeriesUid.value) return;
  const next = currentStudy.value?.series?.find((item) => item.seriesInstanceUid === uid);
  if (!next) return;
  currentSeriesUid.value = uid;
  seriesLabel.value = describeSeries(next);
  void loadVolume();
}

function teardown() {
  disposed = true;
  loadToken++;
  loading.value = false;
  ready.value = false;
  windowOpen.value = false;
  resizeObserver?.disconnect();
  resizeObserver = null;
  viewer?.dispose();
  viewer = null;
}

async function bootstrap() {
  teardown();
  disposed = false;
  errorText.value = "";
  infoText.value = "";

  const query = parseVolumeQuery(window.location.search);
  studyUid = query.studyUid;
  preferredSeriesUid = query.seriesUid;
  preset.value = query.preset;
  quality.value = query.quality;

  const { token, restHash } = parseTokenFromHash(window.location.hash);
  if (token) {
    // token 由 App 以 fragment 传入；写入 systemStore 后立即从地址栏抹掉
    await Utils.systemStore.set("userInfo", { access_token: token });
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${restHash}`);
  }

  if (!studyUid) {
    errorText.value = "缺少 studyUid 参数，无法打开三维视图";
    return;
  }

  const element = viewportRef.value;
  if (!element) {
    errorText.value = "三维视口挂载失败";
    return;
  }
  if (!document.createElement("canvas").getContext("webgl2")) {
    errorText.value = "当前浏览器不支持 WebGL2，无法进行体渲染";
    return;
  }

  try {
    viewer = new VolumeRenderer(element, {
      onContextLost: (message) => {
        ready.value = false;
        errorText.value = message;
      },
      onContextRestored: () => {
        errorText.value = "";
      }
    });
  } catch (error) {
    console.warn("[PACS-VOLUME] WebGL 初始化失败:", error);
    errorText.value = "当前浏览器不支持 WebGL2，无法进行体渲染";
    return;
  }

  resizeObserver = new ResizeObserver(() => viewer?.resize());
  resizeObserver.observe(element);
  viewer.resize();

  try {
    const study = await pacsStore.getStudy(studyUid);
    if (disposed) return;
    currentStudy.value = study;
    patientName.value = String(study?.patientName || "");
    const series = pickDisplaySeries(study?.series, preferredSeriesUid) as PacsSeries | null;
    if (!series || series.instances.length < 2) {
      errorText.value = "当前检查没有可用于三维重建的序列";
      return;
    }
    seriesOptions.value = buildVolumeSeriesOptions(study?.series);
    currentSeriesUid.value = series.seriesInstanceUid;
    seriesLabel.value = describeSeries(series);
    await loadVolume();
  } catch (error) {
    if (!disposed) errorText.value = `加载失败：${describeError(error, "无法读取检查信息")}`;
  }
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
.volume3d {
  position: fixed;
  inset: 0;
  background: #000;
  color: #fff;
  overflow: hidden;
}

.volume3d__viewport {
  position: absolute;
  inset: 0;
  /* 关掉浏览器默认手势，否则单指拖动会被页面滚动吞掉 */
  touch-action: none;
}

.volume3d__viewport :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}

.volume3d__bar {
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

.volume3d__title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.volume3d__patient {
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.volume3d__series {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.66);
}

.volume3d__action,
.volume3d__toggle,
.volume3d__link {
  padding: 7px 12px;
  border: 1px solid rgba(63, 127, 191, 0.85);
  border-radius: 10px;
  background: rgba(47, 123, 212, 0.22);
  color: #cfe3ff;
  font-size: 13px;
}

.volume3d__action:disabled,
.volume3d__toggle:disabled,
.volume3d__link:disabled {
  opacity: 0.4;
}

.volume3d__series-picker {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + 58px);
  left: 12px;
  z-index: 2;
}

.volume3d__series-picker select {
  max-width: 70vw;
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 8px;
  background: rgba(20, 24, 30, 0.88);
  color: #fff;
  font-size: 12px;
}

.volume3d__dock {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px calc(env(safe-area-inset-bottom, 0px) + 10px);
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.86), rgba(0, 0, 0, 0));
}

.volume3d__row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.volume3d__presets {
  flex: 1;
  display: flex;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 10px;
  overflow: hidden;
}

.volume3d__preset {
  flex: 1;
  padding: 8px 4px;
  border: 0;
  background: rgba(20, 24, 30, 0.6);
  color: rgba(255, 255, 255, 0.72);
  font-size: 13px;
}

.volume3d__preset.is-active {
  background: rgba(47, 123, 212, 0.55);
  color: #fff;
}

.volume3d__preset:disabled {
  opacity: 0.5;
}

.volume3d__quality {
  display: flex;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 10px;
  overflow: hidden;
}

.volume3d__quality-btn {
  padding: 8px 10px;
  border: 0;
  background: rgba(20, 24, 30, 0.6);
  color: rgba(255, 255, 255, 0.6);
  font-size: 12px;
}

.volume3d__quality-btn.is-active {
  background: rgba(47, 123, 212, 0.4);
  color: #fff;
}

.volume3d__quality-btn:disabled {
  opacity: 0.45;
}

.volume3d__window {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 10px;
  background: rgba(12, 16, 22, 0.68);
}

.volume3d__slider {
  display: flex;
  align-items: center;
  gap: 10px;
}

.volume3d__slider-label {
  flex: 0 0 96px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
  font-variant-numeric: tabular-nums;
}

.volume3d__slider input {
  flex: 1;
  accent-color: #2f7bd4;
}

.volume3d__hint {
  margin: 0;
  text-align: center;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.45);
}

.volume3d__loading {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  transform: translateY(-50%);
  font-size: 13px;
  color: rgba(255, 255, 255, 0.8);
}

.volume3d__spinner {
  width: 18px;
  height: 18px;
  border: 2px solid rgba(255, 255, 255, 0.25);
  border-top-color: #2f7bd4;
  border-radius: 50%;
  animation: volume3d-spin 0.9s linear infinite;
}

@keyframes volume3d-spin {
  to {
    transform: rotate(360deg);
  }
}

.volume3d__error {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 0 28px;
  background: rgba(0, 0, 0, 0.86);
  text-align: center;
}

.volume3d__error p {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: #ffb4b4;
}

.volume3d__retry {
  padding: 9px 18px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 14px;
}
</style>
