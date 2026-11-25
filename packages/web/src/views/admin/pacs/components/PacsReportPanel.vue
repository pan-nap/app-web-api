<template>
  <section class="pacs-report-panel" aria-label="检查报告">
    <header class="report-header">
      <div class="report-title">
        <strong>检查报告</strong>
        <el-tag :type="statusMeta.type" size="small">{{ statusMeta.label }}</el-tag>
        <el-tag :type="editorReadOnly ? 'info' : 'success'" size="small">
          {{ editorReadOnly ? '只读' : '可编辑' }}
        </el-tag>
      </div>
      <div class="report-meta">
        <span v-if="report">版本 {{ report.version }}</span>
        <span v-if="report">作者 ID：{{ report.authorId }}</span>
        <span v-if="report?.reviewerId != null">审核人 ID：{{ report.reviewerId }}</span>
      </div>
    </header>

    <div class="template-bar">
      <label for="pacs-report-template">文书模板</label>
      <el-select
        id="pacs-report-template"
        v-model="selectedTemplateId"
        class="template-select"
        placeholder="选择报告模板"
        filterable
        clearable
        :loading="templatesLoading"
        :disabled="!canEdit || busy"
        @change="handleTemplateChange"
      >
        <el-option
          v-for="template in templates"
          :key="template.id"
          :label="template.name"
          :value="String(template.id)"
        />
      </el-select>
      <span class="template-hint">切换模板会替换编辑器中的当前内容</span>
    </div>

    <el-alert
      v-if="readOnlyText"
      class="readonly-tip"
      :title="readOnlyText"
      type="info"
      show-icon
      :closable="false"
    />

    <div v-loading="reportLoading || templatesLoading || templateLoading" class="editor-wrap">
      <EmrEditor ref="editorRef" :editable="!editorReadOnly" :disabled="busy" />
      <div v-if="loadFailed" class="editor-overlay">
        <span>报告加载失败</span>
        <el-button size="small" :loading="reportLoading" @click="loadReport">重新加载</el-button>
      </div>
    </div>

    <footer v-if="canManage" class="report-actions">
      <span class="action-hint">保存正文后，再提交审核、签发或重新打开报告。</span>
      <div class="action-buttons">
        <bc-button
          v-if="status === 'draft'"
          type="primary"
          :loading="pendingAction === 'save'"
          :disabled="busy || loadFailed || !canEdit"
          @click="handleSave"
        >
          保存草稿
        </bc-button>
        <bc-button
          v-if="status === 'draft' && report"
          type="warning"
          :title="isSelfAuthor ? '作者不能自审' : '提交审核'"
          :loading="pendingAction === 'review'"
          :disabled="busy || loadFailed || isSelfAuthor"
          @click="handleReview"
        >
          提交审核
        </bc-button>
        <bc-button
          v-if="status === 'reviewed'"
          type="success"
          :title="isSelfAuthor ? '作者不能自审' : isReviewer ? '签发报告' : '仅审核人可签发'"
          :loading="pendingAction === 'sign'"
          :disabled="busy || loadFailed || isSelfAuthor || !isReviewer"
          @click="handleSign"
        >
          签发报告
        </bc-button>
        <bc-button
          v-if="status === 'reviewed' || status === 'signed'"
          type="danger"
          :loading="pendingAction === 'reopen'"
          :disabled="busy || loadFailed"
          @click="handleReopen"
        >
          重新打开
        </bc-button>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { EmrEditor } from '@cashier/emr'
import type { DocNode, DocumentRecord } from '@cashier/emr'
import { HsMessage, HsMessageBox } from 'hs-admin-ui'
import { useDocumentStore } from '@/stores/documents'
import { usePacsReportStore } from '@/stores/pacsReport'
import type { PacsReportStatus } from '@/stores/pacsReport'

const props = withDefaults(
  defineProps<{
    studyUid: string
    canManage?: boolean
    currentUserId?: number | string | null
    currentUserRole?: string
  }>(),
  {
    canManage: false,
    currentUserId: null,
    currentUserRole: '',
  },
)

const documentStore = useDocumentStore()
const reportStore = usePacsReportStore()
const editorRef = ref<InstanceType<typeof EmrEditor> | null>(null)

const EMPTY_DOC: DocNode = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
}

const STATUS_META: Record<
  PacsReportStatus,
  { label: string; type: 'info' | 'warning' | 'primary' | 'success' }
> = {
  draft: { label: '草稿', type: 'warning' },
  reviewed: { label: '已审核', type: 'primary' },
  signed: { label: '已签发', type: 'success' },
}

const templates = ref<DocumentRecord[]>([])
const templatesLoading = ref(false)
const templateLoading = ref(false)
const selectedTemplateId = ref('')
const lastAppliedTemplateId = ref('')
const reportLoading = ref(false)
const loadFailed = ref(false)
const pendingAction = ref<'save' | 'review' | 'sign' | 'reopen' | ''>('')

let reportRequestId = 0
let templateRequestId = 0

const report = computed(() => reportStore.report)
const status = computed<PacsReportStatus>(() => report.value?.status ?? 'draft')
const statusMeta = computed(() => STATUS_META[status.value])
const canEdit = computed(() => {
  if (!props.canManage || status.value !== 'draft') return false
  if (props.currentUserRole === 'admin') return true
  if (report.value == null) return props.currentUserId != null
  return String(report.value.authorId) === String(props.currentUserId)
})
const busy = computed(
  () =>
    reportLoading.value ||
    templatesLoading.value ||
    templateLoading.value ||
    pendingAction.value !== '',
)
const editorReadOnly = computed(() => !canEdit.value || busy.value)
const isSelfAuthor = computed(
  () =>
    report.value != null &&
    props.currentUserId != null &&
    String(report.value.authorId) === String(props.currentUserId),
)
const isReviewer = computed(
  () =>
    report.value?.reviewerId != null &&
    props.currentUserId != null &&
    String(report.value.reviewerId) === String(props.currentUserId),
)
const readOnlyText = computed(() => {
  if (pendingAction.value) return '操作处理中，编辑器暂时只读'
  if (!props.canManage) return '当前角色仅可查看报告'
  if (status.value === 'draft' && !canEdit.value) return '仅作者或管理员可以编辑草稿'
  if (status.value === 'reviewed') return '报告已审核，内容只读；可签发或重新打开'
  if (status.value === 'signed') return '报告已签发，内容只读；重新打开后可编辑'
  return ''
})

const normalizeTemplateId = (value: string): number | null => {
  if (!value) return null
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

async function loadTemplates() {
  templatesLoading.value = true
  try {
    const response = await documentStore.getList({ currentPage: 1, pageSize: 100 })
    templates.value = (
      Array.isArray(response) ? response : (response?.data ?? [])
    ) as DocumentRecord[]
  } catch {
    // Utils.useRequest 已统一提示错误，此处仅恢复模板选择状态。
    templates.value = []
  } finally {
    templatesLoading.value = false
  }
}

async function loadReport() {
  const studyUid = props.studyUid
  const requestId = ++reportRequestId
  if (!studyUid) return

  reportLoading.value = true
  loadFailed.value = false
  try {
    const currentReport = await reportStore.getReport(studyUid)
    if (requestId !== reportRequestId || studyUid !== props.studyUid) return

    selectedTemplateId.value =
      currentReport?.templateId != null ? String(currentReport.templateId) : ''
    lastAppliedTemplateId.value = selectedTemplateId.value
    await nextTick()
    editorRef.value?.setContent(currentReport?.content ?? EMPTY_DOC, {})
  } catch {
    // Utils.useRequest 已统一提示错误，面板保留重试入口。
    if (requestId === reportRequestId && studyUid === props.studyUid) {
      loadFailed.value = true
    }
  } finally {
    if (requestId === reportRequestId) {
      reportLoading.value = false
    }
  }
}

async function confirmTemplateReplacement() {
  if (!report.value) return true
  try {
    await HsMessageBox.confirm('切换模板将替换当前报告正文，是否继续？', '提示', {
      type: 'warning',
      confirmButtonText: '继续',
      cancelButtonText: '取消',
      closeOnClickModal: false,
    })
    return true
  } catch {
    return false
  }
}

async function handleTemplateChange(value: string | number) {
  if (!canEdit.value || busy.value) return
  const nextTemplateId = String(value ?? '')
  const previousTemplateId = lastAppliedTemplateId.value
  if (nextTemplateId === previousTemplateId) return
  if (!(await confirmTemplateReplacement())) {
    selectedTemplateId.value = previousTemplateId
    return
  }

  const requestId = ++templateRequestId
  selectedTemplateId.value = nextTemplateId
  if (!nextTemplateId) {
    editorRef.value?.setContent(EMPTY_DOC, {})
    lastAppliedTemplateId.value = ''
    return
  }

  try {
    templateLoading.value = true
    const response = await documentStore.getTemplate(nextTemplateId)
    const template = (
      response && typeof response === 'object' && 'data' in response
        ? response.data
        : response
    ) as DocNode | null
    if (requestId !== templateRequestId || nextTemplateId !== selectedTemplateId.value) return
    if (!template) {
      HsMessage.warning('所选模板没有可用内容')
      selectedTemplateId.value = previousTemplateId
      return
    }
    editorRef.value?.setContent(template, {})
    lastAppliedTemplateId.value = nextTemplateId
  } catch {
    // Utils.useRequest 已统一提示错误，恢复选择以避免误用其他模板正文。
    if (requestId === templateRequestId) {
      selectedTemplateId.value = previousTemplateId
    }
  } finally {
    if (requestId === templateRequestId) {
      templateLoading.value = false
    }
  }
}

async function runAction(
  action: 'save' | 'review' | 'sign' | 'reopen',
  task: () => Promise<unknown>,
  successMessage: string,
) {
  if (busy.value || loadFailed.value || !props.studyUid) return
  pendingAction.value = action
  try {
    await task()
    HsMessage.success(successMessage)
  } catch {
    // Utils.useRequest 已统一提示错误，避免重复弹错。
  } finally {
    pendingAction.value = ''
  }
}

async function handleSave() {
  if (!canEdit.value) return
  const content = editorRef.value?.getEditor()?.getJSON() as DocNode | null | undefined
  if (!content || content.type !== 'doc') {
    HsMessage.warning('编辑器尚未就绪，请稍后重试')
    return
  }

  await runAction(
    'save',
    async () => {
      const data = {
        templateId: normalizeTemplateId(selectedTemplateId.value),
        content,
      }
      if (report.value) {
        await reportStore.updateReport(props.studyUid, data, report.value.version)
      } else {
        await reportStore.createReport({ studyUid: props.studyUid, ...data })
      }
    },
    '报告草稿已保存',
  )
}

async function handleReview() {
  if (!report.value || isSelfAuthor.value || !props.canManage) return
  const required = editorRef.value?.validateRequired()
  if (required && !required.valid) {
    HsMessage.warning(`请填写必填项：${required.missing.map((item) => item.widgetName).join('、')}`)
    return
  }
  const studyUid = props.studyUid
  const expectedVersion = report.value.version
  try {
    await HsMessageBox.confirm('确认提交审核？提交后报告内容将只读。', '审核确认', {
      type: 'warning',
      confirmButtonText: '提交审核',
      cancelButtonText: '取消',
      closeOnClickModal: false,
    })
  } catch {
    return
  }
  if (studyUid !== props.studyUid) return
  await runAction(
    'review',
    () => reportStore.reviewReport(studyUid, expectedVersion),
    '报告已提交审核',
  )
}

async function handleSign() {
  if (!report.value || isSelfAuthor.value || !isReviewer.value || !props.canManage) return
  const studyUid = props.studyUid
  const expectedVersion = report.value.version
  try {
    await HsMessageBox.confirm('确认签发报告？签发后报告将锁定。', '签发确认', {
      type: 'warning',
      confirmButtonText: '确认签发',
      cancelButtonText: '取消',
      closeOnClickModal: false,
    })
  } catch {
    return
  }
  if (studyUid !== props.studyUid) return
  await runAction('sign', () => reportStore.signReport(studyUid, expectedVersion), '报告已签发')
}

async function handleReopen() {
  if (!report.value) return
  const studyUid = props.studyUid
  const expectedVersion = report.value.version
  try {
    await HsMessageBox.confirm('确认重新打开报告？重新打开后可继续编辑。', '重新打开确认', {
      type: 'warning',
      confirmButtonText: '重新打开',
      cancelButtonText: '取消',
      closeOnClickModal: false,
    })
  } catch {
    return
  }
  if (studyUid !== props.studyUid) return
  await runAction(
    'reopen',
    () => reportStore.reopenReport(studyUid, expectedVersion),
    '报告已重新打开',
  )
}

watch(
  () => props.studyUid,
  () => {
    templateRequestId++
    templateLoading.value = false
    void loadReport()
  },
  { immediate: true },
)
onMounted(loadTemplates)
</script>

<style scoped>
.pacs-report-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 12px;
  box-sizing: border-box;
  overflow: hidden;
  background: #fff;
  color: #303133;
}

.report-header,
.template-bar,
.report-actions,
.action-buttons,
.report-title,
.report-meta {
  display: flex;
  align-items: center;
}

.report-header,
.report-actions {
  justify-content: space-between;
  gap: 12px;
}

.report-header,
.report-actions {
  flex-wrap: wrap;
}

.report-title,
.report-meta {
  gap: 8px;
}

.report-title {
  font-size: 14px;
}

.report-meta,
.template-hint,
.action-hint {
  color: #909399;
  font-size: 12px;
}

.template-bar {
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
}

.template-select {
  width: 220px;
  max-width: 100%;
}

.readonly-tip {
  flex: 0 0 auto;
}

.editor-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  background: #f3f4f6;
}

.editor-wrap :deep(.emr-editor) {
  width: 100%;
  height: 100%;
  min-height: 0;
}

.editor-wrap :deep(.emr-content) {
  flex: 1;
  min-height: 0;
  margin: 0;
}

.editor-overlay {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: rgb(255 255 255 / 88%);
  color: #909399;
}

.report-actions {
  flex: 0 0 auto;
}

.action-buttons {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
</style>
