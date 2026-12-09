<template>
  <aside class="pacs-study-browser" aria-label="检查与序列浏览">
    <header class="study-header">
      <div class="study-title-row">
        <PacsIcon name="series" :size="13" class="study-mark" />
        <strong class="study-name" :title="currentStudy?.patientName || '未选择检查'">{{ currentStudy?.patientName || "未选择检查" }}</strong>
        <span class="study-modalities">
          <span v-for="modality in studySummary.modalities" :key="modality" class="modality-badge">
            {{ modality }}
          </span>
        </span>
      </div>
      <div class="study-meta-row">
        <span v-if="studySummary.patientId" class="meta-item"> <em>ID</em>{{ studySummary.patientId }} </span>
        <span v-if="studySummary.patientSex" class="meta-item"> <em>性别</em>{{ studySummary.patientSex }} </span>
        <span v-if="studySummary.accessionNumber" class="meta-item"> <em>申请号</em>{{ studySummary.accessionNumber }} </span>
        <span v-if="studySummary.studyDate" class="meta-item meta-date">
          <em>检查时间</em>{{ formatStudyDate(studySummary.studyDate) }} {{ studySummary.studyTime || "" }}
        </span>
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
        <span class="tab-count">{{ seriesList.length }}</span>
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
        关联&amp;历史
        <span class="tab-count">{{ studies.length }}</span>
      </button>
    </div>

    <div v-loading="loading" class="browser-content">
      <section v-if="activeTab === 'series'" id="pacs-series-panel" class="series-panel" role="tabpanel" aria-labelledby="pacs-series-tab">
        <div class="list-summary">共 {{ seriesList.length }} 个序列，{{ totalImages }} 个影像</div>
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
              <PacsIcon v-else name="series" :size="16" class="thumbnail-placeholder" />
            </span>
            <span class="series-info">
              <span class="series-title-row">
                <span class="series-title">序列 {{ series.seriesNumber ?? "-" }}</span>
                <span class="series-modality">{{ series.modality || "影像" }}</span>
              </span>
              <span class="series-detail">
                {{ getSeriesImageCount(series) }} image<template v-if="getSeriesSliceThickness(series)">
                  · {{ getSeriesSliceThickness(series) }}</template
                >
              </span>
            </span>
          </button>
        </div>
        <div v-else class="empty-state">
          <PacsIcon name="series" :size="22" />
          <span>{{ currentStudy ? "暂无序列" : "请先选择检查" }}</span>
        </div>
      </section>

      <section v-else id="pacs-history-panel" class="history-panel" role="tabpanel" aria-labelledby="pacs-history-tab">
        <form class="filter-row" aria-label="检查筛选" @submit.prevent="handleQuery">
          <label class="filter-field patient-field" for="pacs-patient-id">
            <span class="sr-only">患者 ID</span>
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
            <input id="pacs-study-date" v-model="studyDate" type="date" />
          </label>
          <button class="search-button" type="submit" aria-label="查询检查" title="查询检查">
            <PacsIcon name="history" :size="13" />
          </button>
        </form>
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
              <span v-if="study.studyInstanceUid === currentStudyUid" class="current-badge">当前</span>
            </span>
            <span class="history-modality">
              <span v-for="modality in getStudyModalities(study)" :key="modality" class="modality-badge">
                {{ modality }}
              </span>
              <span v-if="!getStudyModalities(study).length" class="modality-badge">影像</span>
              <span class="history-time">{{ study.studyTime || "--:--" }}</span>
            </span>
            <span class="history-description">{{ study.accessionNumber || study.patientName || "检查" }}</span>
            <span class="history-count"> {{ study.numberOfSeries ?? 0 }} 序列 · {{ study.numberOfInstances ?? 0 }} 图像 </span>
          </button>
        </div>
        <div v-else class="empty-state">
          <PacsIcon name="history" :size="22" />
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
import { computed, ref } from "vue";
import type { PacsSeries, PacsStudy } from "@/stores/pacs";
import { formatStudyDate } from "../pacsViewer";
import PacsIcon from "../icons/PacsIcon.vue";

const props = withDefaults(
  defineProps<{
    studies: PacsStudy[];
    currentStudy: PacsStudy | null;
    seriesList: PacsSeries[];
    currentStudyUid: string;
    currentSeriesUid: string;
    thumbnails: Record<string, string>;
    loading?: boolean;
  }>(),
  {
    loading: false
  }
);

const emit = defineEmits<{
  (event: "select-study", studyUid: string): void;
  (event: "select-series", seriesUid: string): void;
  (event: "query", payload: { patientId?: string; studyDate?: string }): void;
}>();

const activeTab = ref<"series" | "history">("series");
const patientId = ref("");
const studyDate = ref("");
const failedThumbnails = ref(new Set<string>());

const studySummary = computed(() => ({
  patientId: props.currentStudy?.patientId ?? "",
  patientSex: props.currentStudy?.patientSex ?? "",
  accessionNumber: props.currentStudy?.accessionNumber ?? "",
  studyDate: props.currentStudy?.studyDate ?? "",
  studyTime: props.currentStudy?.studyTime ?? "",
  modalities: getStudyModalities(props.currentStudy),
  numberOfSeries: props.currentStudy?.numberOfSeries ?? props.seriesList.length
}));

const totalImages = computed(() => props.seriesList.reduce((total, series) => total + getSeriesImageCount(series), 0));

const closedSeriesCount = computed(
  () =>
    props.seriesList.filter((series) => {
      const status = (series as PacsSeries & { seriesStatus?: string | null }).seriesStatus;
      return ["CLOSED", "closed", "COMPLETE", "complete"].includes(status ?? "");
    }).length
);

function getStudyModalities(study: PacsStudy | null): string[] {
  return study?.modalities?.filter(Boolean) ?? [];
}

function getSeriesImageCount(series: PacsSeries): number {
  return series.numberOfInstances ?? series.instances?.length ?? 0;
}

function getSeriesSliceThickness(series: PacsSeries): string {
  if (series.sliceThickness == null || series.sliceThickness === "") return "";
  return `${series.sliceThickness} mm`;
}

function seriesCardLabel(series: PacsSeries): string {
  return `序列 ${series.seriesNumber ?? "-"}，${series.modality || "影像"}，${getSeriesImageCount(series)} 个图像`;
}

function historyCardLabel(study: PacsStudy): string {
  return `${formatStudyDate(study.studyDate)} ${study.studyTime || ""}，${getStudyModalities(study).join("、") || "影像"}检查`;
}

function onSeriesImageError(seriesUid: string) {
  failedThumbnails.value.add(seriesUid);
}

function handleQuery() {
  emit("query", {
    patientId: patientId.value.trim() || undefined,
    studyDate: studyDate.value || undefined
  });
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
  border-right: 1px solid #46505d;
  background: #2f3742;
  color: #dfe4ea;
  font-size: 12px;
}

.study-header {
  flex: 0 0 auto;
  padding: 7px 10px 8px;
  border-bottom: 1px solid #46505d;
  background: #2a313b;
}

.study-title-row,
.study-meta-row,
.browser-tabs,
.filter-row,
.list-summary,
.series-title-row,
.history-topline,
.history-modality {
  display: flex;
  align-items: center;
}

.study-title-row {
  gap: 6px;
  min-width: 0;
}

.study-mark {
  flex: 0 0 auto;
  color: #9fc6ec;
}

.study-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: #eef2f6;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.study-modalities {
  display: flex;
  flex: 0 0 auto;
  gap: 3px;
  margin-left: auto;
}

.modality-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 15px;
  padding: 0 4px;
  border: 1px solid #3f7fbf;
  border-radius: 2px;
  background: #26405c;
  color: #9fc6ec;
  font-size: 9px;
  line-height: 1;
}

.study-meta-row {
  flex-wrap: wrap;
  gap: 2px 10px;
  margin-top: 5px;
  color: #98a3b0;
  font-size: 10px;
  line-height: 1.5;
}

.meta-item {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta-item em {
  margin-right: 4px;
  color: #7e8a98;
  font-style: normal;
}

.browser-tabs {
  flex: 0 0 auto;
  gap: 16px;
  height: 32px;
  padding: 0 10px;
  border-bottom: 1px solid #46505d;
  background: #2a313b;
}

.browser-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: stretch;
  padding: 0;
  border: 0;
  background: transparent;
  color: #98a3b0;
  font: inherit;
  font-size: 11px;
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
  content: "";
}

.browser-tab.is-active {
  color: #ffffff;
}

.browser-tab.is-active::after {
  background: #2f7bd4;
}

.tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 14px;
  height: 14px;
  padding: 0 4px;
  border-radius: 7px;
  background: #46505d;
  color: #c4ccd6;
  font-size: 9px;
  line-height: 1;
}

.browser-tab.is-active .tab-count {
  background: #2f7bd4;
  color: #ffffff;
}

.browser-tab:focus-visible,
.search-button:focus-visible,
.series-card:focus-visible,
.history-card:focus-visible,
.filter-field:focus-within {
  outline: 1px solid #3f7fbf;
  outline-offset: -1px;
}

.filter-row {
  flex: 0 0 auto;
  gap: 4px;
  padding: 7px 8px;
  border-bottom: 1px solid #3d4753;
}

.filter-field {
  min-width: 0;
  height: 26px;
  gap: 4px;
  padding: 0 6px;
  border: 1px solid #46505d;
  border-radius: 3px;
  background: #343d49;
  color: #98a3b0;
}

.patient-field {
  flex: 1 1 84px;
}

.date-field {
  flex: 0 1 110px;
}

.filter-field input {
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: #dfe4ea;
  font: inherit;
  font-size: 11px;
  color-scheme: dark;
}

.filter-field input::placeholder {
  color: #7e8a98;
}

.filter-field input::-webkit-calendar-picker-indicator {
  opacity: 0.45;
  cursor: pointer;
}

.search-button {
  display: inline-flex;
  flex: 0 0 26px;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid #3f7fbf;
  border-radius: 3px;
  background: #26405c;
  color: #9fc6ec;
  cursor: pointer;
}

.search-button:hover {
  border-color: #5b9ede;
  background: #2c4a6b;
}

.browser-content {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-color: #526070 #2a313b;
  scrollbar-width: thin;
}

.browser-content::-webkit-scrollbar {
  width: 6px;
}

.browser-content::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: #526070;
}

.browser-content::-webkit-scrollbar-track {
  background: #2a313b;
}

.list-summary {
  min-height: 26px;
  padding: 0 10px;
  border-bottom: 1px solid #3d4753;
  color: #98a3b0;
  font-size: 10px;
}

.series-list,
.history-list {
  display: grid;
  gap: 3px;
  padding: 4px 6px 8px;
}

.series-card {
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: 52px;
  gap: 8px;
  padding: 4px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: #343d49;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background 120ms ease,
    border-color 120ms ease;
}

.series-card:hover,
.history-card:hover {
  border-color: #5b6879;
  background: #3e4856;
}

.series-card.is-active,
.history-card.is-active {
  border-color: #3f7fbf;
  background: #26405c;
  box-shadow: inset 2px 0 #3f7fbf;
}

.series-thumbnail {
  display: flex;
  flex: 0 0 44px;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  overflow: hidden;
  border: 1px solid #3c4552;
  border-radius: 2px;
  background: #1b2027;
}

.series-thumbnail img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
}

.thumbnail-placeholder {
  color: #66717d;
}

.series-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  gap: 3px;
}

.series-title-row {
  justify-content: space-between;
  gap: 4px;
}

.series-title {
  min-width: 0;
  overflow: hidden;
  color: #eef2f6;
  font-size: 11px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.series-modality {
  flex: 0 0 auto;
  padding: 0 3px;
  border: 1px solid #46505d;
  border-radius: 2px;
  background: #2a313b;
  color: #c4ccd6;
  font-size: 9px;
  line-height: 13px;
}

.series-detail,
.history-count,
.history-time {
  color: #98a3b0;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.series-card.is-active .series-detail {
  color: #a9c8e8;
}

.history-card {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  gap: 4px;
  padding: 6px 7px;
  border: 1px solid #46505d;
  border-radius: 3px;
  background: #343d49;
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
  color: #eef2f6;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.current-badge {
  display: inline-flex;
  align-items: center;
  height: 14px;
  padding: 0 4px;
  border-radius: 2px;
  background: #2f7bd4;
  color: #ffffff;
  font-size: 9px;
  line-height: 1;
}

.history-modality {
  justify-content: flex-start;
}

.history-time {
  margin-left: auto;
}

.history-description {
  overflow: hidden;
  color: #c4ccd6;
  font-size: 11px;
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
  color: #7e8a98;
  font-size: 11px;
}

.browser-footer {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 20px;
  padding: 0 10px;
  border-top: 1px solid #46505d;
  background: #2a313b;
  color: #7e8a98;
  font-size: 9px;
}

.footer-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.status-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #57ab5a;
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
