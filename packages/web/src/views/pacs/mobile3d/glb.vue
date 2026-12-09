<template>
  <div class="glb3d">
    <div ref="viewportRef" class="glb3d__viewport" />

    <header class="glb3d__bar">
      <div class="glb3d__title">
        <span class="glb3d__patient">{{ patientName || "未知患者" }}</span>
        <span class="glb3d__series">{{ seriesLabel }}</span>
      </div>
      <div class="glb3d__presets">
        <button
          v-for="option in presetOptions"
          :key="option.value"
          type="button"
          class="glb3d__preset"
          :class="{ 'is-active': option.value === preset }"
          :disabled="loading"
          @click="switchPreset(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <button type="button" class="glb3d__action" :disabled="!modelReady" @click="resetCamera">重置</button>
    </header>

    <div v-if="seriesOptions.length > 1" class="glb3d__series-picker">
      <select :value="currentSeriesUid" @change="onSeriesChange">
        <option v-for="option in seriesOptions" :key="option.uid" :value="option.uid">{{ option.label }}</option>
      </select>
    </div>

    <div v-if="loading" class="glb3d__loading" role="status">
      <span class="glb3d__spinner" />
      <span>正在生成三维模型…</span>
    </div>

    <div v-if="errorText" class="glb3d__error">
      <p>{{ errorText }}</p>
      <button type="button" class="glb3d__retry" @click="bootstrap">重新加载</button>
    </div>

    <p v-if="!errorText" class="glb3d__hint">
      单指拖动旋转 · 双指捏合缩放<template v-if="modelInfo"> · {{ modelInfo }}</template>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import { Utils } from "hs-admin-ui";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { usePacsStore, type PacsSeries, type PacsStudy } from "@/stores/pacs";
import {
  SURFACE_PRESET_OPTIONS,
  describeError,
  fitCameraDistance,
  formatBytes,
  isGlbBuffer,
  parseSurfaceQuery,
  type SurfacePreset,
  type SurfaceQuality
} from "@/stores/pacsSurface";
import { describeSeries, parseTokenFromHash, pickDisplaySeries } from "./pacs3dParams";

// 移动端三维模型页：后端把序列网格化成 GLB，这里只负责加载与交互。
// 与 /pacs-3d（Cornerstone 体渲染）并列，供移动端 web-view 直接嵌入。
const FOV = 45;
// glTF 坐标由后端按 LPS→RAS 转换：+Y 为头侧、+Z 为患者腹侧，相机沿 +Z 观察即为正对前腹
const VIEW_DIRECTION = new THREE.Vector3(0, 0, 1);

const pacsStore = usePacsStore();
const viewportRef = ref<HTMLDivElement | null>(null);
const patientName = ref("");
const seriesLabel = ref("");
const seriesOptions = ref<{ uid: string; label: string }[]>([]);
const currentSeriesUid = ref("");
const currentStudy = ref<PacsStudy | null>(null);
const preset = ref<SurfacePreset>("skin");
const quality = ref<SurfaceQuality>("normal");
const loading = ref(false);
const modelReady = ref(false);
const errorText = ref("");
const triangleCount = ref(0);
const modelBytes = ref(0);

const presetOptions = SURFACE_PRESET_OPTIONS;
const modelInfo = computed(() => (modelReady.value ? `${triangleCount.value} 三角 · ${formatBytes(modelBytes.value)}` : ""));

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let modelRoot: THREE.Object3D | null = null;
let resizeObserver: ResizeObserver | null = null;
let frame = 0;
let loadToken = 0;
let disposed = true;
let touched = false;
let studyUid = "";
let preferredSeriesUid = "";
const boxCenter = new THREE.Vector3();
const boxSize = new THREE.Vector3(1, 1, 1);

function disposeObject(root: THREE.Object3D) {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
    geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else material?.dispose();
  });
}

function countTriangles(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    const count = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
    total += Math.floor(count / 3);
  });
  return total;
}

function parseGlb(buffer: ArrayBuffer): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, "", resolve, (error) => reject(error instanceof Error ? error : new Error(String(error))));
  });
}

// 按包围球重算相机距离与裁剪面，保证竖屏下模型左右不被裁切
function applyCamera() {
  if (!camera || !controls) return;
  const distance = fitCameraDistance(boxSize, FOV, camera.aspect);
  camera.near = Math.max(0.01, distance / 100);
  camera.far = distance + boxSize.length() * 2 + 100;
  camera.position.copy(boxCenter).addScaledVector(VIEW_DIRECTION, distance);
  camera.updateProjectionMatrix();
  controls.target.copy(boxCenter);
  controls.minDistance = distance * 0.25;
  controls.maxDistance = distance * 4;
  controls.update();
  touched = false;
}

function resetCamera() {
  if (!modelRoot) return;
  applyCamera();
}

function resize() {
  const element = viewportRef.value;
  if (!renderer || !camera || !element) return;
  const width = Math.max(1, element.clientWidth);
  const height = Math.max(1, element.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  // 用户拖动过就不打断视角，只更新投影；未交互时跟随尺寸重新取景
  if (modelRoot && !touched) applyCamera();
}

function startLoop() {
  if (frame || disposed) return;
  const tick = () => {
    frame = 0;
    if (disposed || !renderer || !scene || !camera) return;
    controls?.update();
    renderer.render(scene, camera);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

function clearModel() {
  if (!modelRoot) return;
  scene?.remove(modelRoot);
  disposeObject(modelRoot);
  modelRoot = null;
}

async function loadModel() {
  const token = ++loadToken;
  loading.value = true;
  errorText.value = "";
  modelReady.value = false;
  try {
    const blob = await pacsStore.getSeriesSurface(studyUid, currentSeriesUid.value, {
      preset: preset.value,
      quality: quality.value
    });
    const buffer = await blob.arrayBuffer();
    if (disposed || token !== loadToken) return;
    if (!isGlbBuffer(buffer)) throw new Error("接口未返回合法的 GLB 模型");

    const gltf = await parseGlb(buffer);
    if (disposed || token !== loadToken || !scene) {
      disposeObject(gltf.scene);
      return;
    }

    clearModel();
    modelRoot = gltf.scene;
    scene.add(modelRoot);

    const box = new THREE.Box3().setFromObject(modelRoot);
    box.getCenter(boxCenter);
    box.getSize(boxSize);
    triangleCount.value = countTriangles(modelRoot);
    modelBytes.value = buffer.byteLength;

    applyCamera();
    modelReady.value = true;
    startLoop();
  } catch (error) {
    if (token === loadToken && !disposed) {
      errorText.value = `三维模型加载失败：${describeError(error, "接口未返回模型")}`;
    }
  } finally {
    if (token === loadToken) loading.value = false;
  }
}

function switchPreset(next: SurfacePreset) {
  if (next === preset.value || loading.value) return;
  preset.value = next;
  void loadModel();
}

function onSeriesChange(event: Event) {
  const target = event.target as HTMLSelectElement | null;
  const uid = target?.value || "";
  if (!uid || uid === currentSeriesUid.value) return;
  const next = currentStudy.value?.series?.find((item) => item.seriesInstanceUid === uid);
  if (!next) return;
  currentSeriesUid.value = uid;
  seriesLabel.value = describeSeries(next);
  void loadModel();
}

function teardown() {
  disposed = true;
  loadToken++;
  loading.value = false;
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  resizeObserver?.disconnect();
  resizeObserver = null;
  controls?.dispose();
  controls = null;
  clearModel();
  if (renderer) {
    renderer.dispose();
    // 移动端 WebGL 上下文数量有限，显式释放避免反复进出页面后拿不到上下文
    renderer.forceContextLoss();
    renderer.domElement.remove();
    renderer = null;
  }
  scene = null;
  camera = null;
  modelReady.value = false;
}

async function bootstrap() {
  teardown();
  disposed = false;
  errorText.value = "";

  const query = parseSurfaceQuery(window.location.search);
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

  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch (error) {
    console.warn("[PACS-GLB] WebGL 初始化失败:", error);
    errorText.value = "当前浏览器不支持 WebGL，无法进行三维渲染";
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  element.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  // 半球光给环境补光，头灯给主光；强度过高会把肤色洗成灰白
  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a3340, 0.55));

  camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
  // 头灯跟随相机，任何角度都有正面受光；target 必须一起挂在相机下，否则方向会指向世界原点
  const headlight = new THREE.DirectionalLight(0xffffff, 0.95);
  headlight.position.set(0.3, 0.4, 1);
  headlight.target.position.set(0, 0, -1);
  camera.add(headlight);
  camera.add(headlight.target);
  scene.add(camera);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // 移动端只需旋转与缩放，双指平移会把手势语义搞乱
  controls.enablePan = false;
  controls.addEventListener("start", () => {
    touched = true;
  });

  resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(element);
  resize();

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
    seriesOptions.value = (study?.series || [])
      .filter((item) => item.instances.length > 1)
      .map((item) => ({
        uid: item.seriesInstanceUid,
        label: `序列 ${item.seriesNumber ?? "-"} · ${describeSeries(item)}`
      }));
    currentSeriesUid.value = series.seriesInstanceUid;
    seriesLabel.value = describeSeries(series);
    await loadModel();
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
.glb3d {
  position: fixed;
  inset: 0;
  background: #000;
  color: #fff;
  overflow: hidden;
}

.glb3d__viewport {
  position: absolute;
  inset: 0;
  /* 关掉浏览器默认手势，否则单指拖动会被页面滚动吞掉 */
  touch-action: none;
}

.glb3d__viewport :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}

.glb3d__bar {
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

.glb3d__title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.glb3d__patient {
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.glb3d__series {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.66);
}

.glb3d__presets {
  display: flex;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 10px;
  overflow: hidden;
}

.glb3d__preset {
  padding: 7px 10px;
  border: 0;
  background: rgba(20, 24, 30, 0.6);
  color: rgba(255, 255, 255, 0.72);
  font-size: 13px;
}

.glb3d__preset.is-active {
  background: rgba(47, 123, 212, 0.55);
  color: #fff;
}

.glb3d__preset:disabled {
  opacity: 0.5;
}

.glb3d__action {
  padding: 7px 12px;
  border: 1px solid rgba(63, 127, 191, 0.85);
  border-radius: 10px;
  background: rgba(47, 123, 212, 0.22);
  color: #cfe3ff;
  font-size: 13px;
}

.glb3d__action:disabled {
  opacity: 0.4;
}

.glb3d__series-picker {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + 58px);
  left: 12px;
  z-index: 2;
}

.glb3d__series-picker select {
  max-width: 70vw;
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 8px;
  background: rgba(20, 24, 30, 0.88);
  color: #fff;
  font-size: 12px;
}

.glb3d__loading {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  transform: translateY(-50%);
  font-size: 13px;
  color: rgba(255, 255, 255, 0.8);
}

.glb3d__spinner {
  width: 18px;
  height: 18px;
  border: 2px solid rgba(255, 255, 255, 0.25);
  border-top-color: #2f7bd4;
  border-radius: 50%;
  animation: glb3d-spin 0.9s linear infinite;
}

@keyframes glb3d-spin {
  to {
    transform: rotate(360deg);
  }
}

.glb3d__hint {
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

.glb3d__error {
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

.glb3d__error p {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: #ffb4b4;
}

.glb3d__retry {
  padding: 9px 18px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 14px;
}
</style>
