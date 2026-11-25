<template>
  <div class="pacs-page">
    <div class="toolbar">
      <el-button-group>
        <el-button
          v-for="mode in viewerModes"
          :key="mode.value"
          :type="viewerMode === mode.value ? 'primary' : 'default'"
          :disabled="isModeDisabled(mode.value)"
          :title="
            mode.value === 'mpr' || mode.value === '3d'
              ? volumeModesUnavailableReason || '体积模式'
              : undefined
          "
          size="small"
          @click="switchViewerMode(mode.value)"
        >
          {{ mode.label }}
        </el-button>
      </el-button-group>
      <el-divider direction="vertical" />
      <el-button-group>
        <el-button
          v-for="t in operationTools"
          :key="t.name"
          :type="activeTool === t.name ? 'primary' : 'default'"
          :disabled="viewerMode === '3d'"
          size="small"
          @click="setActiveTool(t.name)"
        >
          {{ t.label }}
        </el-button>
      </el-button-group>
      <el-button-group v-if="canWrite">
        <el-button
          v-for="t in annotationTools"
          :key="t.name"
          :type="activeTool === t.name ? 'primary' : 'default'"
          :disabled="viewerMode === '3d'"
          size="small"
          @click="setActiveTool(t.name)"
        >
          {{ t.label }}
        </el-button>
      </el-button-group>
      <el-divider v-if="canWrite" direction="vertical" />
      <el-button size="small" @click="resetView">重置视图</el-button>
      <el-button
        size="small"
        type="success"
        :loading="saving"
        :disabled="!canWrite"
        @click="saveAnnotations"
        >保存批注</el-button
      >
      <el-button size="small" @click="reloadAnnotations">复现批注</el-button>
      <el-button size="small" type="danger" :disabled="!canWrite" @click="clearAnnotations"
        >清空批注</el-button
      >
      <el-button
        size="small"
        :type="showReport ? 'primary' : 'default'"
        @click="showReport = !showReport"
        >报告</el-button
      >
    </div>

    <div v-if="viewerMode === 'cine'" class="cine-controls">
      <el-button-group>
        <el-button size="small" :disabled="switchingMode || !totalSlices" @click="goToSlice(0)"
          >首帧</el-button
        >
        <el-button size="small" :disabled="switchingMode || !totalSlices" @click="stepCine(-1)"
          >上一帧</el-button
        >
        <el-button
          size="small"
          :type="cinePlaying ? 'warning' : 'primary'"
          :disabled="switchingMode || !totalSlices"
          @click="toggleCine"
        >
          {{ cinePlaying ? '暂停' : '播放' }}
        </el-button>
        <el-button size="small" :disabled="switchingMode || !totalSlices" @click="stepCine(1)"
          >下一帧</el-button
        >
        <el-button
          size="small"
          :disabled="switchingMode || !totalSlices"
          @click="goToSlice(totalSlices - 1)"
          >末帧</el-button
        >
      </el-button-group>
      <span>帧率</span>
      <el-input-number
        v-model="cineFps"
        :min="1"
        :max="60"
        :step="1"
        :disabled="switchingMode"
        size="small"
        controls-position="right"
        @change="restartCineTimer"
      />
      <span>FPS</span>
      <el-checkbox v-model="cineLoop" :disabled="switchingMode" size="small">循环播放</el-checkbox>
    </div>

    <div class="info-bar">
      <el-tag size="small">{{ patientInfo || '未加载' }}</el-tag>
      <el-select
        v-model="currentSeriesUid"
        size="small"
        class="series-select"
        placeholder="选择序列"
        :disabled="loading || switchingMode"
        @change="selectSeries"
      >
        <el-option
          v-for="s in seriesList"
          :key="s.seriesInstanceUid"
          :label="`${s.modality || '?'} · ${s.numberOfInstances} 幅`"
          :value="s.seriesInstanceUid"
        />
      </el-select>
      <el-select
        v-if="viewerMode === 'mpr'"
        v-model="mprOrientation"
        size="small"
        class="orientation-select"
        @change="applyMprOrientation"
      >
        <el-option
          v-for="item in mprOrientationOptions"
          :key="item.value"
          :label="item.label"
          :value="item.value"
        />
      </el-select>
      <el-select
        v-model="currentWindowIndex"
        size="small"
        class="window-select"
        placeholder="窗宽窗位"
        @change="applyWindow"
      >
        <el-option v-for="(w, i) in windowPresets" :key="i" :label="w.label" :value="String(i)" />
      </el-select>
      <el-tag size="small" type="info">切片 {{ currentSlice }} / {{ totalSlices }}</el-tag>
      <el-tag size="small" type="warning">工具：{{ activeToolLabel }}</el-tag>
      <span class="status">{{ statusText }}</span>
      <span class="hint">左键操作 · 右键缩放 · 中键平移 · 滚轮翻片/旋转</span>
    </div>

    <div v-if="volumeModesUnavailableReason" class="mode-notice">
      {{ volumeModesUnavailableReason }}
    </div>

    <div class="dicom-toolbar">
      <el-tag size="small" :type="dicomObjectsError ? 'danger' : 'info'">
        DICOM 标准对象 {{ dicomObjectsError ? '不可用' : dicomAnnotationObjects.length }}
      </el-tag>
      <span>导出格式</span>
      <el-select v-model="dicomExportFormat" size="small" class="format-select">
        <el-option label="GSPS" value="gsps" />
        <el-option label="SR" value="sr" />
      </el-select>
      <span>范围</span>
      <el-select
        v-model="dicomExportScope"
        size="small"
        class="scope-select"
        @change="onExportScopeChange"
      >
        <el-option label="整个检查" value="study" />
        <el-option label="指定实例" value="instance" />
      </el-select>
      <el-select
        v-if="dicomExportScope === 'instance'"
        v-model="dicomExportSopUid"
        size="small"
        class="instance-select"
        placeholder="选择 SOP Instance"
      >
        <el-option
          v-for="item in dicomInstanceOptions"
          :key="item.sopInstanceUid"
          :label="item.label"
          :value="item.sopInstanceUid"
        />
      </el-select>
      <el-button
        size="small"
        type="primary"
        :loading="exportingDicom"
        :disabled="
          !canWrite || !currentStudyUid || (dicomExportScope === 'instance' && !dicomExportSopUid)
        "
        @click="exportDicom"
      >
        导出 DICOM
      </el-button>
      <el-button
        size="small"
        :loading="importingDicom"
        :disabled="!canWrite || !currentStudyUid"
        @click="dicomImportInputRef?.click()"
      >
        导入 DICOM
      </el-button>
      <input
        ref="dicomImportInputRef"
        class="dicom-file-input"
        type="file"
        accept=".dcm,.dicom,application/dicom"
        @change="onDicomFileChange"
      />
      <span class="dicom-hint">导入原始 application/dicom，最大 32MB</span>
    </div>

    <div class="pacs-workspace">
      <div v-loading="loading" class="viewer-wrap">
        <div ref="viewerRef" class="viewer"></div>
      </div>
      <PacsReportPanel
        v-if="showReport && reportStudyUid"
        :key="reportStudyUid"
        :study-uid="reportStudyUid"
        :can-manage="canManageReport"
        :current-user-id="currentUserId"
        :current-user-role="userRole"
        class="report-panel"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { HsMessage, Utils } from 'hs-admin-ui'
import {
  init as coreInit,
  RenderingEngine,
  Enums as csEnums,
  Types as csTypes,
  metaData,
  volumeLoader,
  getRenderingCapabilities,
} from '@cornerstonejs/core'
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
} from '@cornerstonejs/tools'
import dicomImageLoader from '@cornerstonejs/dicom-image-loader'
import {
  usePacsStore,
  buildImageId,
  type DicomAnnotationFormat,
  type DicomAnnotationObject,
} from '@/stores/pacs'
import PacsReportPanel from './components/PacsReportPanel.vue'

type ViewerMode = 'stack' | 'mpr' | '3d' | 'cine'
type MprOrientation = 'axial' | 'coronal' | 'sagittal'
type PacsViewport = csTypes.IStackViewport | csTypes.IBaseVolumeViewport
type PacsVolume = csTypes.IImageVolume

const pacsStore = usePacsStore()

const RENDERING_ENGINE_ID = 'pacsEngine'
const VIEWPORT_ID = 'pacsStack'
const TOOL_GROUP_ID = 'pacsToolGroup'

const ALL_TOOLS = [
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
]
// 可绑定到左键的工具（操作 + 批注）
const PRIMARY_TOOLS = [
  WindowLevelTool,
  LengthTool,
  AngleTool,
  EllipticalROITool,
  RectangleROITool,
  ArrowAnnotateTool,
  BidirectionalTool,
]

const operationTools = [
  { name: WindowLevelTool.toolName, label: '窗宽窗位' },
  { name: PanTool.toolName, label: '平移' },
  { name: ZoomTool.toolName, label: '缩放' },
]
const annotationTools = [
  { name: LengthTool.toolName, label: '长度' },
  { name: AngleTool.toolName, label: '角度' },
  { name: EllipticalROITool.toolName, label: '椭圆ROI' },
  { name: RectangleROITool.toolName, label: '矩形ROI' },
  { name: ArrowAnnotateTool.toolName, label: '箭头标注' },
  { name: BidirectionalTool.toolName, label: '双向径线' },
]
const viewerModes: { value: ViewerMode; label: string }[] = [
  { value: 'stack', label: 'STACK' },
  { value: 'mpr', label: 'MPR' },
  { value: '3d', label: '3D' },
  { value: 'cine', label: '电影回放' },
]
const mprOrientationOptions: { value: MprOrientation; label: string }[] = [
  { value: 'axial', label: '轴位 Axial' },
  { value: 'coronal', label: '冠状位 Coronal' },
  { value: 'sagittal', label: '矢状位 Sagittal' },
]
const mprOrientationMap: Record<MprOrientation, csEnums.OrientationAxis> = {
  axial: csEnums.OrientationAxis.AXIAL,
  coronal: csEnums.OrientationAxis.CORONAL,
  sagittal: csEnums.OrientationAxis.SAGITTAL,
}

const viewerRef = ref<HTMLDivElement>()
const dicomImportInputRef = ref<HTMLInputElement>()
const loading = ref(true)
const saving = ref(false)
const statusText = ref('初始化中...')
const patientInfo = ref('')
const currentSlice = ref(1)
const totalSlices = ref(0)
const seriesList = ref<any[]>([])
const currentSeriesUid = ref('')
const windowPresets = ref<{ label: string; center: number; width: number }[]>([])
const currentWindowIndex = ref('0')
const activeTool = ref(WindowLevelTool.toolName)
const showReport = ref(true)
const reportStudyUid = ref('')
const currentUserId = ref<number | string | null>(null)

const viewerMode = ref<ViewerMode>('stack')
const switchingMode = ref(false)
const mprOrientation = ref<MprOrientation>('axial')
const volumeCapabilitySupported = ref(false)
const volumeCapabilityReason = ref('')
const volumeFailureReason = ref('')
const volumeReady = ref(false)
const volumeBuilding = ref(false)

const cinePlaying = ref(false)
const cineLoop = ref(true)
const cineFps = ref(15)

const dicomAnnotationObjects = ref<DicomAnnotationObject[]>([])
const dicomObjectsError = ref('')
const dicomExportFormat = ref<DicomAnnotationFormat>('gsps')
const dicomExportScope = ref<'study' | 'instance'>('study')
const dicomExportSopUid = ref('')
const exportingDicom = ref(false)
const importingDicom = ref(false)

// 角色 gating：与后端 requireRole 一致。admin 全权；technologist 可归档；radiologist 可批注。
const userRole = ref('')
const canWrite = computed(() => ['admin', 'radiologist', 'technologist'].includes(userRole.value))
const canIngest = computed(() => ['admin', 'technologist'].includes(userRole.value))
const canManageReport = computed(() => ['admin', 'radiologist'].includes(userRole.value))
const availableTools = computed(() =>
  canWrite.value
    ? ALL_TOOLS
    : [WindowLevelTool, PanTool, ZoomTool, StackScrollTool, VolumeRotateTool],
)
const availablePrimaryTools = computed(() => (canWrite.value ? PRIMARY_TOOLS : [WindowLevelTool]))

const activeToolLabel = computed(() => {
  if (activeTool.value === VolumeRotateTool.toolName) return '3D 旋转'
  const all = [...operationTools, ...annotationTools]
  return all.find((t) => t.name === activeTool.value)?.label || activeTool.value
})

const volumeModesUnavailableReason = computed(() => {
  if (!volumeCapabilitySupported.value)
    return volumeCapabilityReason.value || '当前环境不支持体积渲染'
  if (totalSlices.value < 2) return '当前序列不足 2 幅，MPR/3D 已禁用'
  return volumeFailureReason.value
})

const dicomInstanceOptions = computed(() =>
  seriesList.value.flatMap((series) =>
    (series.instances || []).map((instance: any) => ({
      sopInstanceUid: instance.sopInstanceUid,
      label: `${series.seriesInstanceUid} · #${instance.instanceNumber || '-'} · ${instance.sopInstanceUid}`,
    })),
  ),
)

let renderingEngine: RenderingEngine | null = null
let viewport: PacsViewport | null = null
let toolGroup: ReturnType<typeof ToolGroupManager.createToolGroup> | null = null
let currentStudyUid = ''
let imageIds: string[] = []
let imageIdToSop: Record<string, string> = {}
let volume: PacsVolume | null = null
let volumeBuildPromise: Promise<PacsVolume | null> | null = null
let cineTimer: number | null = null
let cineFrameBusy = false
let cineGeneration = 0
let viewportGeneration = 0
let seriesGeneration = 0
let studyRequestGeneration = 0
let annotationRequestGeneration = 0
let dicomObjectsRequestGeneration = 0
let unmounted = false

// Cornerstone 全局初始化（仅一次）
let csReady = false
async function ensureInit() {
  if (csReady) return
  await coreInit()
  await toolsInit()
  dicomImageLoader.init({ maxWebWorkers: 1, useLegacyMetadataProvider: true })
  // wadouri 影像走独立 XHR，不经 useRequest，需手动注入 JWT，否则受保护的 WADO 路由会拒绝
  dicomImageLoader.internal.setOptions({
    beforeSend: async (): Promise<Record<string, string>> => {
      const userInfo = await Utils.systemStore.get('userInfo')
      const token = userInfo?.access_token
      return token ? { Authorization: `Bearer ${token}` } : {}
    },
  })
  ALL_TOOLS.forEach((t) => addTool(t))
  csReady = true
}

function setActiveTool(toolName: string, mode: ViewerMode = viewerMode.value) {
  if (!toolGroup || mode === '3d') return
  if (!canWrite.value && annotationTools.some((tool) => tool.name === toolName)) return
  availablePrimaryTools.value.forEach((t) => toolGroup!.setToolPassive(t.toolName))
  toolGroup.setToolActive(toolName, {
    bindings: [{ mouseButton: csToolsEnums.MouseBindings.Primary }],
  })
  activeTool.value = toolName
}

function probeVolumeCapabilities() {
  try {
    const capabilities = getRenderingCapabilities()
    const hasLinearVolumeTexture =
      capabilities.norm16Linear || capabilities.floatLinear || capabilities.halfFloatLinear
    if (!capabilities.webgl) {
      volumeCapabilityReason.value = '当前环境不支持 WebGL，MPR/3D 已禁用'
    } else if (!hasLinearVolumeTexture) {
      volumeCapabilityReason.value = '当前 GPU 缺少体积渲染所需线性纹理格式，MPR/3D 已禁用'
    } else {
      volumeCapabilitySupported.value = true
      volumeCapabilityReason.value = ''
    }
  } catch (error: any) {
    volumeCapabilityReason.value = `体积渲染能力检测失败，MPR/3D 已禁用：${error?.message || error}`
  }
}

function getViewportType(mode: ViewerMode) {
  if (mode === 'mpr') return csEnums.ViewportType.ORTHOGRAPHIC
  if (mode === '3d') return csEnums.ViewportType.VOLUME_3D
  return csEnums.ViewportType.STACK
}

function configureToolGroup(mode: ViewerMode) {
  const group = toolGroup
  if (!group) return
  group.setToolActive(PanTool.toolName, {
    bindings: [{ mouseButton: csToolsEnums.MouseBindings.Auxiliary }],
  })
  group.setToolActive(ZoomTool.toolName, {
    bindings: [{ mouseButton: csToolsEnums.MouseBindings.Secondary }],
  })

  if (mode === '3d') {
    group.setToolPassive(StackScrollTool.toolName, { removeAllBindings: true })
    group.setToolActive(VolumeRotateTool.toolName, {
      bindings: [
        { mouseButton: csToolsEnums.MouseBindings.Primary },
        { mouseButton: csToolsEnums.MouseBindings.Wheel },
      ],
    })
    activeTool.value = VolumeRotateTool.toolName
    return
  }

  group.setToolPassive(VolumeRotateTool.toolName, { removeAllBindings: true })
  group.setToolActive(StackScrollTool.toolName, {
    bindings: [{ mouseButton: csToolsEnums.MouseBindings.Wheel }],
  })
  const preferredTool =
    activeTool.value === VolumeRotateTool.toolName ? WindowLevelTool.toolName : activeTool.value
  setActiveTool(preferredTool, mode)
}

function onStackNewImage(e: Event) {
  const idx = (e as CustomEvent).detail?.imageIdIndex ?? 0
  currentSlice.value = idx + 1
}

function onVolumeNewImage(e: Event) {
  const detail = (e as CustomEvent).detail
  currentSlice.value = (detail?.imageIndex ?? 0) + 1
  if (detail?.numberOfSlices) totalSlices.value = detail.numberOfSlices
}

function addViewportListeners(mode: ViewerMode) {
  const element = viewerRef.value
  if (!element) return
  removeViewportListeners()
  if (mode === 'mpr' || mode === '3d') {
    element.addEventListener(csEnums.Events.VOLUME_NEW_IMAGE, onVolumeNewImage)
  } else {
    element.addEventListener(csEnums.Events.STACK_NEW_IMAGE, onStackNewImage)
  }
}

function removeViewportListeners() {
  const element = viewerRef.value
  if (!element) return
  element.removeEventListener(csEnums.Events.STACK_NEW_IMAGE, onStackNewImage)
  element.removeEventListener(csEnums.Events.VOLUME_NEW_IMAGE, onVolumeNewImage)
}

function disposeViewport() {
  viewportGeneration++
  removeViewportListeners()
  if (toolGroup) toolGroup.removeViewports(RENDERING_ENGINE_ID, VIEWPORT_ID)
  if (renderingEngine && viewport) renderingEngine.disableElement(VIEWPORT_ID)
  viewport = null
}

function destroyVolume(target: PacsVolume) {
  target.destroy()
  try {
    target.removeFromCache()
  } catch (error) {
    console.warn('[PACS] volume 已从缓存移除:', error)
  }
}

function releaseVolume() {
  volumeBuildPromise = null
  if (volume) destroyVolume(volume)
  volume = null
  volumeReady.value = false
  volumeBuilding.value = false
}

function getCurrentVolumeId() {
  return `pacs-volume:${currentStudyUid}:${currentSeriesUid}`
}

async function ensureVolume(seriesToken: number): Promise<PacsVolume | null> {
  if (seriesToken !== seriesGeneration || unmounted) return null
  if (!volumeCapabilitySupported.value || imageIds.length < 2) return null
  if (volume && volume.volumeId === getCurrentVolumeId()) {
    volumeReady.value = true
    return volume
  }
  if (volumeBuildPromise) return volumeBuildPromise

  const desiredId = getCurrentVolumeId()
  const promise = (async () => {
    volumeBuilding.value = true
    try {
      const created = await volumeLoader.createAndCacheVolumeFromImages(desiredId, imageIds)
      if (seriesToken !== seriesGeneration || unmounted || desiredId !== getCurrentVolumeId()) {
        destroyVolume(created)
        return null
      }
      volume = created
      volumeReady.value = true
      volumeFailureReason.value = ''
      return created
    } catch (error: any) {
      if (seriesToken === seriesGeneration && !unmounted) {
        volumeFailureReason.value = `体积构建失败：${error?.message || error}`
      }
      throw error
    } finally {
      volumeBuilding.value = false
    }
  })()

  volumeBuildPromise = promise
  try {
    return await promise
  } finally {
    if (volumeBuildPromise === promise) volumeBuildPromise = null
  }
}

async function activateViewport(mode: ViewerMode) {
  if (!renderingEngine || !viewerRef.value || !imageIds.length) return false
  const seriesToken = seriesGeneration
  stopCine()
  disposeViewport()
  const activationToken = ++viewportGeneration

  const element = viewerRef.value
  renderingEngine.enableElement({
    viewportId: VIEWPORT_ID,
    type: getViewportType(mode),
    element,
    defaultOptions: { background: [0, 0, 0] },
  })
  viewport = renderingEngine.getViewport<PacsViewport>(VIEWPORT_ID)
  toolGroup?.addViewport(VIEWPORT_ID, RENDERING_ENGINE_ID)
  configureToolGroup(mode)
  addViewportListeners(mode)

  if (mode === 'mpr' || mode === '3d') {
    const currentVolume = await ensureVolume(seriesToken)
    if (
      activationToken !== viewportGeneration ||
      seriesToken !== seriesGeneration ||
      unmounted ||
      !currentVolume ||
      !viewport
    ) {
      return false
    }
    const volumeViewport = viewport as csTypes.IBaseVolumeViewport
    await volumeViewport.setVolumes([{ volumeId: currentVolume.volumeId }], true, true)
    if (activationToken !== viewportGeneration || unmounted) return false

    if (mode === 'mpr') {
      const mprViewport = volumeViewport as csTypes.IVolumeViewport
      mprViewport.setOrientation(mprOrientationMap[mprOrientation.value])
      totalSlices.value = mprViewport.getNumberOfSlices()
      currentSlice.value = Math.min(currentSlice.value, totalSlices.value)
    } else {
      const modality = String(
        seriesList.value.find((s) => s.seriesInstanceUid === currentSeriesUid.value)?.modality ||
          '',
      ).toUpperCase()
      const preset = modality === 'CT' ? 'CT-Bone' : modality === 'MR' ? 'MR-Default' : undefined
      volumeViewport.setProperties(preset ? { preset } : { sampleDistanceMultiplier: 1 })
      volumeViewport.resetCamera()
      totalSlices.value = currentVolume.numFrames
    }
  } else {
    const stackViewport = viewport as csTypes.IStackViewport
    const initialIndex = Math.max(0, Math.min(currentSlice.value - 1, imageIds.length - 1))
    await stackViewport.setStack(imageIds, initialIndex)
    if (activationToken !== viewportGeneration || seriesToken !== seriesGeneration || unmounted)
      return false
    totalSlices.value = imageIds.length
    currentSlice.value = initialIndex + 1
  }

  readWindowPresets()
  applyWindow(0, mode)
  viewport.render()
  return activationToken === viewportGeneration && !unmounted
}

async function setupViewer() {
  await ensureInit()
  probeVolumeCapabilities()
  if (unmounted) return
  renderingEngine = new RenderingEngine(RENDERING_ENGINE_ID)
  toolGroup = ToolGroupManager.createToolGroup(TOOL_GROUP_ID)
  if (!toolGroup) throw new Error('无法创建 PACS 工具组')
  const group = toolGroup
  availableTools.value.forEach((t) => group.addTool(t.toolName))
}

function isModeDisabled(mode: ViewerMode) {
  if (switchingMode.value || loading.value || volumeBuilding.value) return true
  if (mode === 'mpr' || mode === '3d') return Boolean(volumeModesUnavailableReason.value)
  return !imageIds.length
}

async function switchViewerMode(mode: ViewerMode): Promise<boolean> {
  if (mode === viewerMode.value || isModeDisabled(mode)) return false
  switchingMode.value = true
  try {
    const activated = await activateViewport(mode)
    if (!activated || unmounted) return false
    viewerMode.value = mode
    statusText.value =
      mode === '3d'
        ? '3D 体积渲染'
        : mode === 'mpr'
          ? 'MPR 多平面重建'
          : mode === 'cine'
            ? '电影回放就绪'
            : '就绪'
    return true
  } catch (error: any) {
    if (unmounted) return false
    const message = error?.message || String(error)
    if (mode === 'mpr' || mode === '3d') volumeFailureReason.value = message
    try {
      await activateViewport('stack')
      viewerMode.value = 'stack'
    } catch (fallbackError) {
      console.error('[PACS] STACK 回退失败:', fallbackError)
    }
    HsMessage.error(`${mode.toUpperCase()} 模式不可用，已尝试回退 STACK：${message}`)
    statusText.value = '模式切换失败'
    return false
  } finally {
    if (!unmounted) switchingMode.value = false
  }
}

function applyMprOrientation() {
  if (viewerMode.value !== 'mpr' || !viewport) return
  const mprViewport = viewport as csTypes.IVolumeViewport
  const orientation = mprOrientationMap[mprOrientation.value]
  mprViewport.setOrientation(orientation)
  mprViewport.resetCamera()
  totalSlices.value = mprViewport.getNumberOfSlices()
  currentSlice.value = Math.min(currentSlice.value, totalSlices.value)
  applyWindow(currentWindowIndex.value, 'mpr')
  mprViewport.render()
}

function stopCineTimer() {
  if (cineTimer !== null) {
    window.clearInterval(cineTimer)
    cineTimer = null
  }
}

function pauseCine() {
  cinePlaying.value = false
  cineGeneration++
  stopCineTimer()
}

function stopCine() {
  pauseCine()
  cineFrameBusy = false
}

function restartCineTimer() {
  stopCineTimer()
  if (!cinePlaying.value || viewerMode.value !== 'cine') return
  const generation = cineGeneration
  const fps = Math.min(60, Math.max(1, Number(cineFps.value) || 15))
  const interval = Math.max(16, Math.round(1000 / fps))
  cineTimer = window.setInterval(() => {
    if (generation !== cineGeneration || !cinePlaying.value) return
    void advanceCineFrame()
  }, interval)
}

async function setStackSlice(index: number) {
  if (!viewport || (viewerMode.value !== 'stack' && viewerMode.value !== 'cine')) return
  const stackViewport = viewport as csTypes.IStackViewport
  const target = Math.max(0, Math.min(index, imageIds.length - 1))
  const seriesToken = seriesGeneration
  const viewportToken = viewportGeneration
  await stackViewport.setImageIdIndex(target)
  if (seriesToken === seriesGeneration && viewportToken === viewportGeneration && !unmounted) {
    currentSlice.value = target + 1
  }
}

async function advanceCineFrame() {
  if (cineFrameBusy || !cinePlaying.value || !viewport || viewerMode.value !== 'cine') return
  cineFrameBusy = true
  try {
    const lastIndex = imageIds.length - 1
    if (!cineLoop.value && currentSlice.value >= totalSlices.value) {
      pauseCine()
      return
    }
    const nextIndex = currentSlice.value > lastIndex ? 0 : currentSlice.value
    await setStackSlice(nextIndex % (lastIndex + 1))
  } catch (error: any) {
    pauseCine()
    HsMessage.error('电影回放失败：' + (error?.message || error))
  } finally {
    cineFrameBusy = false
  }
}

async function toggleCine() {
  if (viewerMode.value !== 'cine') {
    const switched = await switchViewerMode('cine')
    if (!switched) return
  }
  if (cinePlaying.value) {
    pauseCine()
    return
  }
  try {
    await setStackSlice(0)
    if (unmounted) return
    cinePlaying.value = true
    cineGeneration++
    restartCineTimer()
  } catch (error: any) {
    HsMessage.error('无法开始电影回放：' + (error?.message || error))
  }
}

async function stepCine(delta: number) {
  pauseCine()
  await setStackSlice(currentSlice.value - 1 + delta)
}

async function goToSlice(index: number) {
  pauseCine()
  await setStackSlice(index)
}

async function loadStudy() {
  const requestToken = ++studyRequestGeneration
  loading.value = true
  try {
    const studies = await pacsStore.getStudies()
    if (requestToken !== studyRequestGeneration || unmounted) return
    const firstStudy = studies[0]
    if (firstStudy) {
      currentStudyUid = firstStudy.studyInstanceUid
      reportStudyUid.value = currentStudyUid
      const detail = await pacsStore.getStudy(currentStudyUid)
      if (requestToken !== studyRequestGeneration || unmounted) return
      seriesList.value = (detail.series || []) as any[]
      patientInfo.value = `${detail.patientName || ''} / ${detail.patientId || ''}`
    } else {
      if (!canIngest.value) {
        statusText.value = '无可用检查（需归档权限）'
        return
      }
      const seed = await pacsStore.seedDemo()
      if (requestToken !== studyRequestGeneration || unmounted) return
      currentStudyUid = seed.studyInstanceUid
      reportStudyUid.value = currentStudyUid
      seriesList.value = [
        {
          seriesInstanceUid: seed.seriesInstanceUid,
          modality: 'CT',
          numberOfInstances: seed.instances.length,
          instances: seed.instances.map((i, idx) => ({
            sopInstanceUid: i.sopInstanceUid,
            instanceNumber: idx + 1,
          })),
        },
      ]
      patientInfo.value = 'Demo^Patient / DEMO-0001'
    }

    const primary = [...seriesList.value].sort(
      (a, b) => (b.numberOfInstances || 0) - (a.numberOfInstances || 0),
    )[0]
    if (!primary) {
      statusText.value = '无可用序列'
      return
    }
    await selectSeries(primary.seriesInstanceUid)
    if (requestToken !== studyRequestGeneration || unmounted) return
    await Promise.all([reloadAnnotations(), refreshDicomObjects()])
    statusText.value = '就绪'
  } catch (e: any) {
    if (requestToken !== studyRequestGeneration || unmounted) return
    statusText.value = '加载失败'
    HsMessage.error('影像加载失败：' + (e?.message || e))
    console.error('[PACS] loadStudy error:', e)
  } finally {
    if (requestToken === studyRequestGeneration && !unmounted) loading.value = false
  }
}

async function selectSeries(seriesUid: string) {
  const series = seriesList.value.find((s) => s.seriesInstanceUid === seriesUid)
  if (!series || !renderingEngine) return
  const seriesToken = ++seriesGeneration
  stopCine()
  loading.value = true
  statusText.value = '加载序列中...'
  try {
    disposeViewport()
    releaseVolume()
    volumeFailureReason.value = ''
    currentSeriesUid.value = seriesUid
    viewerMode.value = 'stack'
    mprOrientation.value = 'axial'
    currentSlice.value = 1
    dicomExportSopUid.value = ''
    const instances = [...(series.instances || [])].sort(
      (a: any, b: any) => (a.instanceNumber || 0) - (b.instanceNumber || 0),
    )
    const sopUids = instances.map((i: any) => i.sopInstanceUid).filter(Boolean)
    imageIds = sopUids.map((s) => buildImageId(currentStudyUid, s))
    imageIdToSop = Object.fromEntries(imageIds.map((id, i) => [id, sopUids[i]]))
    totalSlices.value = imageIds.length
    const activated = await activateViewport('stack')
    if (!activated || seriesToken !== seriesGeneration || unmounted) return
    statusText.value = '就绪'
  } catch (error: any) {
    if (seriesToken !== seriesGeneration || unmounted) return
    statusText.value = '序列加载失败'
    HsMessage.error('序列加载失败：' + (error?.message || error))
    console.error('[PACS] selectSeries error:', error)
  } finally {
    if (seriesToken === seriesGeneration && !unmounted) loading.value = false
  }
}

const toArray = (v: any) => (Array.isArray(v) ? v : v == null ? [] : [v])

function readWindowPresets() {
  windowPresets.value = []
  currentWindowIndex.value = '0'
  const firstImageId = imageIds[0]
  if (!firstImageId) return
  const voi = metaData.get('voiLutModule', firstImageId) as any
  const centers = toArray(voi?.windowCenter)
  const widths = toArray(voi?.windowWidth)
  const n = Math.min(centers.length, widths.length)
  for (let i = 0; i < n; i++) {
    const center = Number(centers[i])
    const width = Number(widths[i])
    if (!Number.isFinite(center) || !Number.isFinite(width) || width <= 0) continue
    windowPresets.value.push({ label: `窗位 ${center} / 窗宽 ${width}`, center, width })
  }
}

function applyWindow(index: number | string, mode: ViewerMode = viewerMode.value) {
  const w = windowPresets.value[Number(index)]
  currentWindowIndex.value = String(index)
  if (!w || !viewport) return
  const voiRange = { lower: w.center - w.width / 2, upper: w.center + w.width / 2 }
  if (mode === 'stack' || mode === 'cine') {
    ;(viewport as csTypes.IStackViewport).setProperties({ voiRange })
  } else {
    ;(viewport as csTypes.IBaseVolumeViewport).setProperties({ voiRange })
  }
  viewport.render()
}

async function reloadAnnotations() {
  if (!currentStudyUid) return
  const requestToken = ++annotationRequestGeneration
  const studyUid = currentStudyUid
  try {
    const records = await pacsStore.getAnnotations(studyUid)
    if (requestToken !== annotationRequestGeneration || studyUid !== currentStudyUid || unmounted)
      return
    const element = viewerRef.value
    if (!element) return
    annotation.state.removeAllAnnotations()
    for (const r of records) {
      if (!r.sopUid) continue
      const payload: any = JSON.parse(JSON.stringify(r.payload))
      const currentImageId = buildImageId(studyUid, r.sopUid)
      if (payload?.metadata) payload.metadata.referencedImageId = currentImageId
      try {
        annotation.state.addAnnotation(payload, element)
      } catch (err) {
        console.warn('[PACS] 恢复批注失败:', err)
      }
    }
    viewport?.render()
  } catch (e: any) {
    if (requestToken === annotationRequestGeneration) console.warn('[PACS] 加载批注失败:', e)
  }
}

async function saveAnnotations() {
  if (!canWrite.value) return
  saving.value = true
  try {
    const all = (annotation.state.getAllAnnotations() || []) as any[]
    const records = all
      .map((a) => {
        const imageId = a.metadata?.referencedImageId
        const sopUid = imageId ? imageIdToSop[imageId] : undefined
        return {
          annotationUID: a.annotationUID,
          studyUid: currentStudyUid,
          sopUid: sopUid || '',
          toolName: a.metadata?.toolName,
          payload: JSON.parse(JSON.stringify(a)),
        }
      })
      .filter((r) => r.sopUid && r.annotationUID)

    if (records.length === 0) {
      HsMessage.info('当前没有批注可保存')
      return
    }
    await pacsStore.saveAnnotations(records)
    HsMessage.success(`已保存 ${records.length} 条批注`)
  } catch (e: any) {
    HsMessage.error('保存失败：' + (e?.message || e))
    console.error('[PACS] save error:', e)
  } finally {
    saving.value = false
  }
}

async function clearAnnotations() {
  if (!canWrite.value) return
  annotation.state.removeAllAnnotations()
  await pacsStore.clearAnnotations(currentStudyUid)
  viewport?.render()
  HsMessage.success('批注已清空')
}

function resetView() {
  viewport?.resetCamera()
  applyWindow(0)
  viewport?.render()
}

async function refreshDicomObjects() {
  if (!currentStudyUid) return
  const requestToken = ++dicomObjectsRequestGeneration
  const studyUid = currentStudyUid
  try {
    const objects = await pacsStore.getDicomAnnotationObjects(studyUid)
    if (requestToken !== dicomObjectsRequestGeneration || studyUid !== currentStudyUid || unmounted)
      return
    dicomAnnotationObjects.value = objects
    dicomObjectsError.value = ''
  } catch (error: any) {
    if (requestToken !== dicomObjectsRequestGeneration || studyUid !== currentStudyUid || unmounted)
      return
    dicomAnnotationObjects.value = []
    dicomObjectsError.value = error?.message || String(error)
    console.warn('[PACS] 加载 DICOM 标准对象失败:', error)
  }
}

function onExportScopeChange() {
  if (dicomExportScope.value === 'instance' && !dicomExportSopUid.value) {
    dicomExportSopUid.value = dicomInstanceOptions.value[0]?.sopInstanceUid || ''
  }
}

async function exportDicom() {
  if (!canWrite.value || !currentStudyUid || exportingDicom.value) return
  const sopUid = dicomExportScope.value === 'instance' ? dicomExportSopUid.value : undefined
  if (dicomExportScope.value === 'instance' && !sopUid) {
    HsMessage.warning('请选择要导出的实例')
    return
  }
  const studyUid = currentStudyUid
  exportingDicom.value = true
  try {
    await pacsStore.exportDicomAnnotations(studyUid, { format: dicomExportFormat.value, sopUid })
    HsMessage.success('DICOM 批注已导出')
    if (studyUid === currentStudyUid) await refreshDicomObjects()
  } catch (error: any) {
    HsMessage.error('DICOM 导出失败：' + (error?.message || error))
    console.error('[PACS] DICOM export error:', error)
  } finally {
    exportingDicom.value = false
  }
}

async function onDicomFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !canWrite.value || !currentStudyUid || importingDicom.value) return
  const studyUid = currentStudyUid
  importingDicom.value = true
  try {
    await pacsStore.importDicomAnnotations(studyUid, file)
    HsMessage.success('DICOM 批注导入成功')
    if (studyUid === currentStudyUid) {
      await Promise.all([reloadAnnotations(), refreshDicomObjects()])
    }
  } catch (error: any) {
    HsMessage.error('DICOM 导入失败：' + (error?.message || error))
    console.error('[PACS] DICOM import error:', error)
  } finally {
    importingDicom.value = false
  }
}

onMounted(async () => {
  try {
    const userInfo = await Utils.systemStore.get('userInfo')
    if (unmounted) return
    userRole.value = userInfo?.role || ''
    currentUserId.value = userInfo?.id ?? null
    await setupViewer()
    await loadStudy()
  } catch (error: any) {
    if (unmounted) return
    loading.value = false
    statusText.value = '初始化失败'
    HsMessage.error('阅片器初始化失败：' + (error?.message || error))
    console.error('[PACS] setup error:', error)
  }
})

onBeforeUnmount(() => {
  unmounted = true
  studyRequestGeneration++
  seriesGeneration++
  viewportGeneration++
  annotationRequestGeneration++
  dicomObjectsRequestGeneration++
  stopCine()
  disposeViewport()
  releaseVolume()
  ToolGroupManager.destroyToolGroup(TOOL_GROUP_ID)
  toolGroup = null
  renderingEngine?.destroy()
  renderingEngine = null
})
</script>

<style scoped>
.pacs-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 12px;
  gap: 8px;
  box-sizing: border-box;
}
.toolbar,
.cine-controls,
.info-bar,
.dicom-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cine-controls {
  padding: 4px 8px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
  font-size: 12px;
}
.info-bar,
.dicom-toolbar {
  font-size: 12px;
}
.dicom-toolbar {
  padding: 6px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
}
.series-select {
  width: 150px;
}
.orientation-select {
  width: 150px;
}
.window-select {
  width: 180px;
}
.format-select {
  width: 90px;
}
.scope-select {
  width: 110px;
}
.instance-select {
  width: 300px;
}
.dicom-file-input {
  display: none;
}
.dicom-hint {
  color: #909399;
}
.mode-notice {
  padding: 6px 10px;
  color: var(--el-color-warning);
  background: var(--el-color-warning-light-9);
  border-radius: 4px;
  font-size: 12px;
}
.status {
  color: #67c23a;
}
.hint {
  color: #909399;
  margin-left: auto;
}
.pacs-workspace {
  display: flex;
  flex: 1;
  min-height: 0;
  gap: 8px;
}
.viewer-wrap {
  flex: 1;
  min-width: 0;
  min-height: 480px;
  position: relative;
  background: #000;
  border-radius: 4px;
  overflow: hidden;
}
.report-panel {
  flex: 0 0 420px;
  min-width: 0;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  overflow: hidden;
}
.viewer {
  width: 100%;
  height: 100%;
  min-height: 480px;
}
</style>
