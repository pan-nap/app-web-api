import { defineStore } from "pinia";
import { Utils } from "hs-admin-ui";
import { parseSurfaceError, resolveSurfacePreset, resolveSurfaceQuality, type SurfacePreset, type SurfaceQuality } from "./pacsSurface";

export type { SurfacePreset, SurfaceQuality };

export interface PacsInstance {
  sopInstanceUid: string;
  instanceNumber: number | string;
  sliceThickness?: number | string | null;
  pixelSpacing?: number[] | string | null;
  imagePositionPatient?: number[] | string | null;
}

export interface PacsSeries {
  seriesInstanceUid: string;
  modality?: string | null;
  seriesNumber?: number | string | null;
  numberOfInstances: number;
  sliceThickness?: number | string | null;
  instances: PacsInstance[];
}

export interface PacsStudy {
  studyInstanceUid: string;
  patientName?: string | null;
  patientId?: string | null;
  patientSex?: string | null;
  studyDate?: string | null;
  studyTime?: string | null;
  accessionNumber?: string | null;
  studyId?: string | null;
  modalities?: string[];
  numberOfSeries?: number;
  numberOfInstances?: number;
  series?: PacsSeries[];
}

export interface AnnotationRecord {
  annotationUID: string;
  studyUid: string;
  sopUid: string;
  toolName: string;
  payload: Record<string, unknown>;
}

export type DicomAnnotationFormat = "gsps" | "sr";

export interface DicomAnnotationObject {
  objectUid: string;
  studyUid: string;
  annotationUid?: string | null;
  sopClassUid: string;
  format: string;
  version?: number;
  direction?: string;
  storageBackend?: string;
  filePath?: string | null;
  createdBy?: number | string | null;
  createdAt?: string;
}

// 构造 Cornerstone wadouri 影像标识，走 Vite /sf-web 代理（同源免 CORS）
export const buildImageId = (studyUid: string, sopUid: string) => `wadouri:/sf-web/pacs/studies/${studyUid}/instances/${sopUid}`;

export const usePacsStore = defineStore("pacs", () => {
  const seedDemo = async () => {
    const res = await Utils.useRequest("/sf-web/pacs/demo/seed", {}, "post");
    return res.data as {
      studyInstanceUid: string;
      seriesInstanceUid: string;
      instances: PacsInstance[];
    };
  };

  const getStudies = async (params: Record<string, unknown> = {}) => {
    const res = await Utils.useRequest("/sf-web/pacs/studies", params, "get");
    return res.data as PacsStudy[];
  };

  const getStudy = async (studyUid: string) => {
    const res = await Utils.useRequest(`/sf-web/pacs/studies/${studyUid}`, {}, "get");
    return res.data as PacsStudy;
  };

  const getAnnotations = async (studyUid: string) => {
    const res = await Utils.useRequest("/sf-web/pacs/annotations", { studyUid }, "get");
    return res.data as AnnotationRecord[];
  };

  const saveAnnotations = async (annotations: AnnotationRecord[]) => {
    const res = await Utils.useRequest("/sf-web/pacs/annotations", { annotations }, "post");
    return res.data;
  };

  const deleteAnnotation = async (uid: string) => {
    const res = await Utils.useRequest(`/sf-web/pacs/annotations/${uid}`, {}, "delete");
    return res.data;
  };

  const clearAnnotations = async (studyUid: string) => {
    const res = await Utils.useRequest(`/sf-web/pacs/annotations?studyUid=${encodeURIComponent(studyUid)}`, {}, "delete");
    return res.data;
  };

  const getDicomAnnotationObjects = async (studyUid: string) => {
    const res = await Utils.request<{ data: DicomAnnotationObject[] }, { data: DicomAnnotationObject[] }>({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/annotations/dicom`,
      method: "get"
    });
    return res.data;
  };

  const exportDicomAnnotations = async (studyUid: string, { format, sopUid }: { format: DicomAnnotationFormat; sopUid?: string }) => {
    const params: Record<string, string> = { format };
    if (sopUid) params.sopUid = sopUid;

    // request 拦截器会原样返回 Blob，避免 JSON 解析破坏 DICOM 字节。
    const blob = await Utils.request<Blob, Blob>({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/annotations/dicom/export`,
      method: "post",
      params,
      responseType: "blob",
      timeout: 120_000
    });
    if (!(blob instanceof Blob)) {
      throw new Error("导出接口未返回 DICOM 文件");
    }

    const suffix = sopUid ? `-${sopUid}` : "";
    const fileName = `pacs-${studyUid}-${format}${suffix}.dcm`;
    Utils.downloadFile(blob, fileName);
    return fileName;
  };

  const importDicomAnnotations = async (studyUid: string, file: File) => {
    if (!file || file.size === 0) {
      throw new Error("请选择有效的 DICOM 文件");
    }
    if (file.size > 32 * 1024 * 1024) {
      throw new Error("DICOM 文件超过 32MB 限制");
    }

    // 后端要求请求体就是原始 DICOM 字节，不能包装为 JSON 或 multipart。
    return Utils.request({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/annotations/dicom/import`,
      method: "post",
      data: file,
      headers: { "Content-Type": "application/dicom" },
      timeout: 120_000
    });
  };

  const previewUrls = new Map<string, string>();
  const previewRequests = new Map<string, Promise<string>>();
  let previewGeneration = 0;

  const getInstancePreview = (studyUid: string, sopUid: string) => {
    const key = `${studyUid}:${sopUid}`;
    const cached = previewUrls.get(key);
    if (cached) return Promise.resolve(cached);
    const pending = previewRequests.get(key);
    if (pending) return pending;
    const generation = previewGeneration;
    const request = Utils.request<Blob, Blob>({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/instances/${encodeURIComponent(sopUid)}/preview`,
      method: "get",
      responseType: "blob",
      timeout: 60_000
    })
      .then((blob) => {
        if (generation !== previewGeneration) throw new Error("预览缓存已失效");
        if (!(blob instanceof Blob) || blob.size === 0) {
          throw new Error("预览接口未返回影像图像");
        }
        const url = URL.createObjectURL(blob);
        previewUrls.set(key, url);
        return url;
      })
      .finally(() => {
        if (previewRequests.get(key) === request) previewRequests.delete(key);
      });
    previewRequests.set(key, request);
    return request;
  };

  const clearPreviewCache = () => {
    previewGeneration++;
    previewRequests.clear();
    previewUrls.forEach((url) => URL.revokeObjectURL(url));
    previewUrls.clear();
  };

  // 三维表面重建：后端把序列网格化为 GLB（glTF 2.0 二进制）后整块返回，
  // 首次生成需数秒（实测 226 层约 2.5s），因此超时给足 3 分钟。
  const getSeriesSurface = async (
    studyUid: string,
    seriesUid: string,
    options: { preset?: SurfacePreset; quality?: SurfaceQuality; refresh?: boolean } = {}
  ) => {
    const params: Record<string, string> = {
      preset: resolveSurfacePreset(options.preset),
      quality: resolveSurfaceQuality(options.quality)
    };
    if (options.refresh) params.refresh = "1";

    // responseType=blob：拦截器原样返回二进制，避免 JSON 解析破坏 GLB 字节
    const blob = await Utils.request<Blob, Blob>({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/surface`,
      method: "get",
      params,
      responseType: "blob",
      timeout: 180_000
    });
    if (!(blob instanceof Blob) || blob.size === 0) {
      throw new Error("三维重建接口未返回模型文件");
    }
    // 后端失败时仍返回 JSON 错误体，靠文件头区分并还原成可读信息
    const head = await blob.slice(0, 4).text();
    if (!head.startsWith("glTF")) {
      throw new Error(parseSurfaceError(await blob.text()));
    }
    return blob;
  };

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
    getInstancePreview,
    clearPreviewCache,
    getSeriesSurface
  };
});
