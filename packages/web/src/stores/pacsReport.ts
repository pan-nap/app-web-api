import { defineStore } from 'pinia'
import { ref } from 'vue'
import { Utils } from 'hs-admin-ui'
import type { DocNode } from '@cashier/emr'

export type PacsReportStatus = 'draft' | 'reviewed' | 'signed'

export interface PacsReport {
  id: number | string
  studyUid: string
  templateId: number | null
  content: DocNode
  status: PacsReportStatus
  authorId: number | string
  reviewerId: number | string | null
  version: number
  createdAt?: string
  updatedAt?: string
  reviewedAt?: string | null
  signedAt?: string | null
}

export interface CreatePacsReportData {
  studyUid: string
  templateId?: number | null
  content: DocNode
}

export interface UpdatePacsReportData {
  templateId?: number | null
  content: DocNode
}

type ApiEnvelope<T> = {
  code: number
  data: T
  msg: string
}

const unwrap = <T>(response: ApiEnvelope<T> | T): T => {
  if (response && typeof response === 'object' && 'code' in response && 'data' in response) {
    return (response as ApiEnvelope<T>).data
  }
  return response as T
}

const normalizeReport = (value: PacsReport | null): PacsReport | null => {
  if (!value) return null
  const raw = value as PacsReport & { content: DocNode | string }
  return {
    ...value,
    content: typeof raw.content === 'string' ? (JSON.parse(raw.content) as DocNode) : raw.content,
  }
}

export const usePacsReportStore = defineStore('pacsReport', () => {
  const report = ref<PacsReport | null>(null)
  const loading = ref(false)
  let latestGetRequestId = 0

  const reportPath = (studyUid: string) => `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/report`

  const applyResponse = (studyUid: string, response: unknown): PacsReport | null => {
    const data = unwrap(response as ApiEnvelope<PacsReport | null> | PacsReport | null)
    if (data == null) {
      return report.value?.studyUid === studyUid ? report.value : null
    }
    report.value = normalizeReport(data)
    return report.value
  }

  const getReport = async (studyUid: string): Promise<PacsReport | null> => {
    const requestId = ++latestGetRequestId
    loading.value = true
    report.value = null
    try {
      const response = await Utils.useRequest(reportPath(studyUid), {}, 'get')
      return requestId === latestGetRequestId ? applyResponse(studyUid, response) : null
    } finally {
      if (requestId === latestGetRequestId) {
        loading.value = false
      }
    }
  }

  const createReport = async (data: CreatePacsReportData): Promise<PacsReport | null> => {
    const response = await Utils.useRequest(`/sf-web/pacs/studies/${encodeURIComponent(data.studyUid)}/report`, data, 'post')
    return applyResponse(data.studyUid, response)
  }

  const updateReport = async (
    studyUid: string,
    data: UpdatePacsReportData,
    expectedVersion: number,
  ): Promise<PacsReport | null> => {
    const response = await Utils.useRequest(
      reportPath(studyUid),
      { ...data, version: expectedVersion },
      'put',
    )
    return applyResponse(studyUid, response)
  }

  const reviewReport = async (
    studyUid: string,
    expectedVersion: number,
  ): Promise<PacsReport | null> => {
    const response = await Utils.useRequest(
      `${reportPath(studyUid)}/review`,
      { version: expectedVersion },
      'post',
    )
    return applyResponse(studyUid, response)
  }

  const signReport = async (
    studyUid: string,
    expectedVersion: number,
  ): Promise<PacsReport | null> => {
    const response = await Utils.useRequest(
      `${reportPath(studyUid)}/sign`,
      { version: expectedVersion },
      'post',
    )
    return applyResponse(studyUid, response)
  }

  const reopenReport = async (
    studyUid: string,
    expectedVersion: number,
  ): Promise<PacsReport | null> => {
    const response = await Utils.useRequest(
      `${reportPath(studyUid)}/reopen`,
      { version: expectedVersion },
      'post',
    )
    return applyResponse(studyUid, response)
  }

  return {
    report,
    loading,
    getReport,
    createReport,
    updateReport,
    reviewReport,
    signReport,
    reopenReport,
  }
})
