import { defineStore } from 'pinia'
import { Utils } from 'hs-admin-ui'

export interface PacsInstance {
  sopInstanceUid: string
  instanceNumber: number
}

export interface PacsStudy {
  studyInstanceUid: string
  patientName?: string
  patientId?: string
  modalities?: string[]
  numberOfSeries?: number
  numberOfInstances?: number
  series?: { seriesInstanceUid: string; instances: { sopInstanceUid: string }[] }[]
}

export interface AnnotationRecord {
  annotationUID: string
  studyUid: string
  sopUid: string
  toolName: string
  payload: Record<string, unknown>
}

export type DicomAnnotationFormat = 'gsps' | 'sr'

export interface DicomAnnotationObject {
  objectUid: string
  studyUid: string
  annotationUid?: string | null
  sopClassUid: string
  format: string
  version?: number
  direction?: string
  storageBackend?: string
  filePath?: string | null
  createdBy?: number | string | null
  createdAt?: string
}

// 构造 Cornerstone wadouri 影像标识，走 Vite /sf-web 代理（同源免 CORS）
export const buildImageId = (studyUid: string, sopUid: string) =>
  `wadouri:/sf-web/pacs/studies/${studyUid}/instances/${sopUid}`

export const usePacsStore = defineStore('pacs', () => {
  const seedDemo = async () => {
    const res = await Utils.useRequest('/sf-web/pacs/demo/seed', {}, 'post')
    return res.data as {
      studyInstanceUid: string
      seriesInstanceUid: string
      instances: PacsInstance[]
    }
  }

  const getStudies = async (params: Record<string, unknown> = {}) => {
    const res = await Utils.useRequest('/sf-web/pacs/studies', params, 'get')
    return res.data as PacsStudy[]
  }

  const getStudy = async (studyUid: string) => {
    const res = await Utils.useRequest(`/sf-web/pacs/studies/${studyUid}`, {}, 'get')
    return res.data as PacsStudy
  }

  const getAnnotations = async (studyUid: string) => {
    const res = await Utils.useRequest('/sf-web/pacs/annotations', { studyUid }, 'get')
    return res.data as AnnotationRecord[]
  }

  const saveAnnotations = async (annotations: AnnotationRecord[]) => {
    const res = await Utils.useRequest('/sf-web/pacs/annotations', { annotations }, 'post')
    return res.data
  }

  const deleteAnnotation = async (uid: string) => {
    const res = await Utils.useRequest(`/sf-web/pacs/annotations/${uid}`, {}, 'delete')
    return res.data
  }

  const clearAnnotations = async (studyUid: string) => {
    const res = await Utils.useRequest(
      `/sf-web/pacs/annotations?studyUid=${encodeURIComponent(studyUid)}`,
      {},
      'delete',
    )
    return res.data
  }

  const getDicomAnnotationObjects = async (studyUid: string) => {
    const res = await Utils.request<
      { data: DicomAnnotationObject[] },
      { data: DicomAnnotationObject[] }
    >({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/annotations/dicom`,
      method: 'get',
    })
    return res.data
  }

  const exportDicomAnnotations = async (
    studyUid: string,
    { format, sopUid }: { format: DicomAnnotationFormat; sopUid?: string },
  ) => {
    const params: Record<string, string> = { format }
    if (sopUid) params.sopUid = sopUid

    // request 拦截器会原样返回 Blob，避免 JSON 解析破坏 DICOM 字节。
    const blob = await Utils.request<Blob, Blob>({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/annotations/dicom/export`,
      method: 'post',
      params,
      responseType: 'blob',
      timeout: 120_000,
    })
    if (!(blob instanceof Blob)) {
      throw new Error('导出接口未返回 DICOM 文件')
    }

    const suffix = sopUid ? `-${sopUid}` : ''
    const fileName = `pacs-${studyUid}-${format}${suffix}.dcm`
    Utils.downloadFile(blob, fileName)
    return fileName
  }

  const importDicomAnnotations = async (studyUid: string, file: File) => {
    if (!file || file.size === 0) {
      throw new Error('请选择有效的 DICOM 文件')
    }
    if (file.size > 32 * 1024 * 1024) {
      throw new Error('DICOM 文件超过 32MB 限制')
    }

    // 后端要求请求体就是原始 DICOM 字节，不能包装为 JSON 或 multipart。
    return Utils.request({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/annotations/dicom/import`,
      method: 'post',
      data: file,
      headers: { 'Content-Type': 'application/dicom' },
      timeout: 120_000,
    })
  }

  return {
    seedDemo,
    getStudies,
    getStudy,
    getAnnotations,
    saveAnnotations,
    deleteAnnotation,
    clearAnnotations,
    getDicomAnnotationObjects,
    exportDicomAnnotations,
    importDicomAnnotations,
  }
})
