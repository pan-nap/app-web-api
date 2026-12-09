<template>
  <aside class="pacs-study-browser" aria-label="检查与序列浏览">
    <header class="study-header">
      <div class="study-heading">
        <span class="study-mark"><bc-icon name="el-FirstAidKit" :size="14" /></span>
        <strong>{{ currentStudy?.patientName || '未选择检查' }}</strong>
      </div>
      <dl class="patient-meta">
        <div v-if="studySummary.patientId">
          <dt>ID</dt>
          <dd>{{ studySummary.patientId }}</dd>
        </div>
        <div v-if="studySummary.patientSex">
          <dt>性别</dt>
          <dd>{{ studySummary.patientSex }}</dd>
        </div>
        <div v-if="studySummary.accessionNumber">
          <dt>申请号</dt>
          <dd>{{ studySummary.accessionNumber }}</dd>
        </div>
      </dl>
      <div v-if="studySummary.studyDate" class="study-date">
        <bc-icon name="el-Calendar" :size="12" />
        <span>{{ formatStudyDate(studySummary.studyDate) }} {{ studySummary.studyTime || '' }}</span>
      </div>
      <div v-if="studySummary.modalities.length" class="modality-list" aria-label="检查模态">
        <span v-for="modality in studySummary.modalities" :key="modality" class="modality-badge">
          {{ modality }}
        </span>
        <span class="study-count">{{ studySummary.numberOfSeries }} 序列</span>
      </div>
    </header>

    <div class="browser-tabs" role="tablist" aria-label="浏览内容">
      <button
        id="pacs-series-tab"
        class="browser-tab"
        type="button"
        role="tab"
        aria-controls="pacs-series-panel"
        :aria-selected="activeTab === 'series'"
        :class="{ 'is-active': activeTab === 'series' }"
        @click="activeTab = 'series'"
      >
        序列
      </button>
      <button
        id="pacs-history-tab"
        class="browser-tab"
        type="button"
        role="tab"
        aria-controls="pacs-history-panel"
        :aria-selected="activeTab === 'history'"
        :class="{ 'is-active': activeTab === 'history' }"
        @click="activeTab = 'history'"
      >
        关联&amp;历史检查
      </button>
    </div>

    <form class="filter-row" aria-label="检查筛选" @submit.prevent="handleQuery">
      <label class="filter-field patient-field" for="pacs-patient-id">
        <span class="sr-only">患者 ID</span>
        <bc-icon name="el-User" :size="12" />
        <input
          id="pacs-patient-id"
          v-model="patientId"
          type="search"
          autocomplete="off"
          placeholder="患者 ID"
          @keydown.enter.prevent="handleQuery"
        />
      </label>
      <label class="filter-field date-field" for="pacs-study-date">
        <span class="sr-only">检查日期</span>
        <bc-icon name="el-Calendar" :size="12" />
        <input id="pacs-study-date" v-model="studyDate" type="date" />
      </label>
      <button class="search-button" type="submit" aria-label="查询检查" title="查询检查">
        <bc-icon name="el-Search" :size="14" />
      </button>
    </form>

    <div v-loading="loading" class="browser-content">
      <section
        v-if="activeTab === 'series'"
        id="pacs-series-panel"
        class="series-panel"
        role="tabpanel"
        aria-labelledby="pacs-series-tab"
      >
        <div class="list-summary">共 {{ seriesList.length }} 个序列，{{ totalImages }} 个图像</div>
        <div v-if="seriesList.length" class="series-list" aria-label="序列列表">
          <button
            v-for="series in seriesList"
            :key="series.seriesInstanceUid"
            class="series-card"
            type="button"
            :class="{ 'is-active': series.seriesInstanceUid === currentSeriesUid }"
            :aria-pressed="series.seriesInstanceUid === currentSeriesUid"
            :aria-label="seriesCardLabel(series)"
            @click="emit('select-series', series.seriesInstanceUid)"
          >
            <span class="series-thumbnail">
              <img
                v-if="thumbnails[series.seriesInstanceUid] && !failedThumbnails.has(series.seriesInstanceUid)"
                :src="thumbnails[series.seriesInstanceUid]"
                :alt="`${series.modality || '影像'} 序列 ${series.seriesNumber ?? '-'} 缩略图`"
                draggable="false"
                loading="lazy"
                @error="onSeriesImageError(series.seriesInstanceUid)"
              />
              <span v-else class="thumbnail-placeholder">
                <bc-icon name="el-Picture" :size="22" />
                <span>{{ series.modality || '影像' }}</span>
              </span>
              <span class="series-number">{{ series.seriesNumber ?? '-' }}</span>
            </span>
            <span class="series-info">
              <span class="series-title">
                <strong>{{ series.modality || '影像' }}</strong>
                <span>{{ getSeriesImageCount(series) }} 图像</span>
              </span>
              <span class="series-detail">
                <span>层厚 {{ getSeriesSliceThickness(series) }}</span>
                <bc-icon
                  v-if="series.seriesInstanceUid === currentSeriesUid"
                  name="el-Select"
                  :size="13"
                />
              </span>
            </span>
          </button>
        </div>
        <div v-else class="empty-state">
          <bc-icon name="el-Files" :size="24" />
          <span>{{ currentStudy ? '暂无序列' : '请先选择检查' }}</span>
        </div>
      </section>

      <section
        v-else
        id="pacs-history-panel"
        class="history-panel"
        role="tabpanel"
        aria-labelledby="pacs-history-tab"
      >
        <div class="list-summary">关联及历史检查 {{ studies.length }} 项</div>
        <div v-if="studies.length" class="history-list" aria-label="历史检查列表">
          <button
            v-for="study in studies"
            :key="study.studyInstanceUid"
            class="history-card"
            type="button"
            :class="{ 'is-active': study.studyInstanceUid === currentStudyUid }"
            :aria-pressed="study.studyInstanceUid === currentStudyUid"
            :aria-label="historyCardLabel(study)"
            @click="emit('select-study', study.studyInstanceUid)"
          >
            <span class="history-topline">
              <strong>{{ formatStudyDate(study.studyDate) }}</strong>
              <span v-if="study.studyInstanceUid === currentStudyUid" class="current-badge">
                当前
              </span>
            </span>
            <span class="history-modality">
              <span v-for="modality in getStudyModalities(study)" :key="modality" class="modality-badge">
                {{ modality }}
              </span>
              <span v-if="!getStudyModalities(study).length" class="modality-badge">影像</span>
              <span class="history-time">{{ study.studyTime || '--:--' }}</span>
            </span>
            <span class="history-description">{{ study.accessionNumber || study.patientName || '检查' }}</span>
            <span class="history-count">
              {{ study.numberOfSeries ?? 0 }} 序列 · {{ study.numberOfInstances ?? 0 }} 图像
            </span>
          </button>
        </div>
        <div v-else class="empty-state">
          <bc-icon name="el-Document" :size="24" />
          <span>暂无关联或历史检查</span>
        </div>
      </section>
    </div>

    <footer class="browser-footer">
      <span class="footer-status"><span class="status-dot" />检查已就绪</span>
      <span>{{ closedSeriesCount }} 个序列已关闭</span>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PacsSeries, PacsStudy } from '@/stores/pacs'
import { formatStudyDate } from '../pacsViewer'

const props = withDefaults(
  defineProps<{
    studies: PacsStudy[]
    currentStudy: PacsStudy | null
    seriesList: PacsSeries[]
    currentStudyUid: string
    currentSeriesUid: string
    thumbnails: Record<string, string>
    loading?: boolean
  }>(),
  {
    loading: false,
  },
)

const emit = defineEmits<{
  (event: 'select-study', studyUid: string): void
  (event: 'select-series', seriesUid: string): void
  (event: 'query', payload: { patientId?: string; studyDate?: string }): void
}>()

const activeTab = ref<'series' | 'history'>('series')
const patientId = ref('')
const studyDate = ref('')
const failedThumbnails = ref(new Set<string>())

const studySummary = computed(() => ({
  patientId: props.currentStudy?.patientId ?? '',
  patientSex: props.currentStudy?.patientSex ?? '',
  accessionNumber: props.currentStudy?.accessionNumber ?? '',
  studyDate: props.currentStudy?.studyDate ?? '',
  studyTime: props.currentStudy?.studyTime ?? '',
  modalities: getStudyModalities(props.currentStudy),
  numberOfSeries: props.currentStudy?.numberOfSeries ?? props.seriesList.length,
}))

const totalImages = computed(() =>
  props.seriesList.reduce((total, series) => total + getSeriesImageCount(series), 0),
)

const closedSeriesCount = computed(() =>
  props.seriesList.filter((series) => {
    const status = (series as PacsSeries & { seriesStatus?: string | null }).seriesStatus
    return ['CLOSED', 'closed', 'COMPLETE', 'complete'].includes(status ?? '')
  }).length,
)

function getStudyModalities(study: PacsStudy | null): string[] {
  return study?.modalities?.filter(Boolean) ?? []
}

function getSeriesImageCount(series: PacsSeries): number {
  return series.numberOfInstances ?? series.instances?.length ?? 0
}

function getSeriesSliceThickness(series: PacsSeries): string {
  if (series.sliceThickness == null || series.sliceThickness === '') return '-'
  return `${series.sliceThickness} mm`
}

function seriesCardLabel(series: PacsSeries): string {
  return `序列 ${series.seriesNumber ?? '-'}，${series.modality || '影像'}，${getSeriesImageCount(series)} 个图像`
}

function historyCardLabel(study: PacsStudy): string {
  return `${formatStudyDate(study.studyDate)} ${study.studyTime || ''}，${getStudyModalities(study).join('、') || '影像'}检查`
}

function onSeriesImageError(seriesUid: string) {
  failedThumbnails.value.add(seriesUid)
}

function handleQuery() {
  emit('query', {
    patientId: patientId.value.trim() || undefined,
    studyDate: studyDate.value || undefined,
  })
}
</script>

<style scoped>
.pacs-study-browser {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  overflow: hidden;
  border-right: 1px solid #2a3038;
  background: #111418;
  color: #d5d9df;
  font-size: 12px;
}

.study-header {
  flex: 0 0 auto;
  padding: 12px 12px 10px;
  border-bottom: 1px solid #2a3038;
  background: #181c22;
}

.study-heading,
.study-date,
.modality-list,
.patient-meta,
.patient-meta > div,
.browser-tabs,
.filter-row,
.filter-field,
.list-summary,
.series-card,
.series-title,
.series-detail,
.history-topline,
.history-modality,
.browser-footer {
  display: flex;
  align-items: center;
}

.study-heading {
  gap: 7px;
  min-width: 0;
  font-size: 13px;
}

.study-heading strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.study-mark {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid #4b3b29;
  border-radius: 4px;
  background: #2b241c;
  color: #f0a64a;
}

.patient-meta {
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 9px 0 0;
}

.patient-meta > div {
  min-width: 0;
  gap: 5px;
}

.patient-meta dt {
  color: #8b949f;
}

.patient-meta dd {
  margin: 0;
  overflow: hidden;
  color: #b8c0c9;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.study-date {
  gap: 5px;
  margin-top: 7px;
  color: #8b949f;
  font-variant-numeric: tabular-nums;
}

.modality-list {
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 9px;
}

.modality-badge,
.current-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 17px;
  padding: 1px 5px;
  border: 1px solid #38414c;
  border-radius: 3px;
  background: #222831;
  color: #cbd2da;
  font-size: 10px;
  line-height: 1;
}

.study-count {
  margin-left: auto;
  color: #8b949f;
}

.browser-tabs {
  flex: 0 0 auto;
  gap: 18px;
  height: 39px;
  padding: 0 12px;
  border-bottom: 1px solid #2a3038;
  background: #181c22;
}

.browser-tab {
  position: relative;
  align-self: stretch;
  padding: 0;
  border: 0;
  background: transparent;
  color: #8b949f;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.browser-tab::after {
  position: absolute;
  right: 0;
  bottom: -1px;
  left: 0;
  height: 2px;
  background: transparent;
  content: '';
}

.browser-tab.is-active {
  color: #f0a64a;
}

.browser-tab.is-active::after {
  background: #f0a64a;
}

.browser-tab:focus-visible,
.search-button:focus-visible,
.series-card:focus-visible,
.history-card:focus-visible,
.filter-field:focus-within {
  outline: 1px solid #f0a64a;
  outline-offset: -1px;
}

.filter-row {
  flex: 0 0 auto;
  gap: 5px;
  padding: 8px 9px;
  border-bottom: 1px solid #2a3038;
}

.filter-field {
  min-width: 0;
  height: 27px;
  gap: 4px;
  padding: 0 6px;
  border: 1px solid #2a3038;
  border-radius: 3px;
  background: #181c22;
  color: #8b949f;
}

.patient-field {
  flex: 1 1 90px;
}

.date-field {
  flex: 0 1 114px;
}

.filter-field input {
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: #d5d9df;
  font: inherit;
  color-scheme: dark;
}

.filter-field input::placeholder {
  color: #737d88;
}

.filter-field input::-webkit-calendar-picker-indicator {
  opacity: 0.45;
  cursor: pointer;
}

.search-button {
  display: inline-flex;
  flex: 0 0 27px;
  align-items: center;
  justify-content: center;
  width: 27px;
  height: 27px;
  padding: 0;
  border: 1px solid #76552f;
  border-radius: 3px;
  background: #3a2c1d;
  color: #f0a64a;
  cursor: pointer;
}

.search-button:hover {
  border-color: #f0a64a;
  background: #49361f;
}

.browser-content {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-color: #3a424c #15191e;
  scrollbar-width: thin;
}

.browser-content::-webkit-scrollbar {
  width: 5px;
}

.browser-content::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: #3a424c;
}

.list-summary {
  min-height: 31px;
  padding: 0 10px;
  color: #8b949f;
  font-size: 11px;
}

.series-list,
.history-list {
  display: grid;
  gap: 7px;
  padding: 0 8px 10px;
}

.series-card {
  width: 100%;
  min-width: 0;
  gap: 9px;
  padding: 7px;
  border: 1px solid #2a3038;
  border-radius: 4px;
  background: #181c22;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.series-card:hover,
.history-card:hover {
  border-color: #48515c;
  background: #1d2229;
}

.series-card.is-active,
.history-card.is-active {
  border-color: #c88434;
  background: #272219;
  box-shadow: inset 2px 0 #f0a64a;
}

.series-thumbnail {
  position: relative;
  display: flex;
  flex: 0 0 66px;
  align-items: center;
  justify-content: center;
  width: 66px;
  height: 54px;
  overflow: hidden;
  border: 1px solid #303741;
  border-radius: 3px;
  background: #090b0e;
}

.series-thumbnail img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
}

.thumbnail-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  color: #66717d;
  font-size: 10px;
  letter-spacing: 0.08em;
}

.series-number {
  position: absolute;
  bottom: 2px;
  left: 3px;
  min-width: 16px;
  padding: 1px 4px;
  border-radius: 2px;
  background: rgb(17 20 24 / 88%);
  color: #d5d9df;
  font-size: 10px;
  line-height: 14px;
  text-align: center;
}

.series-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  gap: 7px;
}

.series-title {
  justify-content: space-between;
  gap: 6px;
}

.series-title strong {
  overflow: hidden;
  color: #d5d9df;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.series-title > span,
.series-detail,
.history-count,
.history-time {
  color: #8b949f;
  font-size: 10px;
  white-space: nowrap;
}

.series-card.is-active .series-title strong,
.series-card.is-active .series-detail {
  color: #f0a64a;
}

.series-detail {
  justify-content: space-between;
  gap: 5px;
}

.history-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  gap: 7px;
  padding: 9px;
  border: 1px solid #2a3038;
  border-radius: 4px;
  background: #181c22;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.history-topline,
.history-modality {
  justify-content: space-between;
  gap: 6px;
}

.history-topline strong {
  color: #d5d9df;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.history-card.is-active .history-topline strong {
  color: #f0a64a;
}

.current-badge {
  border-color: #76552f;
  background: #3a2c1d;
  color: #f0a64a;
}

.history-modality {
  justify-content: flex-start;
}

.history-time {
  margin-left: auto;
}

.history-description {
  overflow: hidden;
  color: #b8c0c9;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 120px;
  padding: 20px 10px;
  color: #737d88;
}

.browser-footer {
  flex: 0 0 auto;
  justify-content: space-between;
  gap: 8px;
  min-height: 33px;
  padding: 0 10px;
  border-top: 1px solid #2a3038;
  background: #181c22;
  color: #8b949f;
  font-size: 10px;
}

.footer-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.status-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #67c23a;
  box-shadow: 0 0 5px rgb(103 194 58 / 35%);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
