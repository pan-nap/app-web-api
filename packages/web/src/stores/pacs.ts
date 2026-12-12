import { defineStore } from "pinia";
import { Utils } from "hs-admin-ui";
import { parseSurfaceError, resolveSurfacePreset, resolveSurfaceQuality, type SurfacePreset, type SurfaceQuality } from "./pacsSurface";
import { isVolumePackage, resolveVolumeQuality, type VolumeQuality } from "./pacsVolume";

export type { SurfacePreset, SurfaceQuality, VolumeQuality };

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

// 非影像对象（PR/SR/SEG 等）不含像素，预览接口会返回 415 Unsupported Media Type，渲染也无法出图，
// 因此直接从序列列表中排除，不参与缩略图请求与视口加载。
const NON_IMAGE_MODALITIES = new Set(["PR", "SR", "SEG", "KO", "REG", "RTPLAN", "RTSTRUCT", "FID"]);

export const isRenderableSeries = (series: PacsSeries) => {
  return !NON_IMAGE_MODALITIES.has(
    String(series.modality || "")
      .trim()
      .toUpperCase()
  );
};

/** 按 instanceNumber 升序，与 Cornerstone 的 imageIds 顺序保持一致 */
export const sortInstances = (instances: PacsInstance[] | null | undefined) => {
  return [...(instances ?? [])].sort((a, b) => Number(a.instanceNumber || 0) - Number(b.instanceNumber || 0));
};

/** 序列缩略图取首帧（排序后第一个有效实例） */
export const getSeriesFirstInstance = (series: PacsSeries): PacsInstance | null => {
  const first = sortInstances(series.instances).find((item) => Boolean(item.sopInstanceUid));
  return first ?? null;
};

/** 序列内实例排序 + wadouri 构建，页面只需把结果交给 Cornerstone */
export const buildSeriesImageIds = (studyUid: string, series: PacsSeries) => {
  const instances = sortInstances(series.instances).filter((item) => Boolean(item.sopInstanceUid));
  const sopUids = instances.map((item) => item.sopInstanceUid);
  const imageIds = sopUids.map((sop) => buildImageId(studyUid, sop));
  const imageIdToSop: Record<string, string> = {};
  imageIds.forEach((imageId, index) => {
    const sopUid = sopUids[index];
    if (sopUid) imageIdToSop[imageId] = sopUid;
  });
  return { instances, sopUids, imageIds, imageIdToSop };
};

export interface PacsStudyView {
  /** modalities 已重算为仅可渲染序列的模态，与左侧序列列表一致 */
  study: PacsStudy;
  seriesList: PacsSeries[];
  primarySeries: PacsSeries | null;
  patientInfoText: string;
}

/** 把检查详情加工成页面直接可渲染的视图数据 */
export const buildStudyView = (study: PacsStudy): PacsStudyView => {
  const seriesList = (study.series ?? []).filter(isRenderableSeries);
  const modalities = [...new Set(seriesList.map((item) => item.modality).filter((item): item is string => Boolean(item)))];
  const primarySeries = seriesList.reduce<PacsSeries | null>((best, item) => {
    return best == null || (item.numberOfInstances || 0) > (best.numberOfInstances || 0) ? item : best;
  }, null);
  const patientInfoText = [study.patientSex, study.patientId, study.accessionNumber].filter(Boolean).join(" · ");
  return {
    study: { ...study, modalities },
    seriesList,
    primarySeries,
    patientInfoText
  };
};

export interface PacsVolumeSeriesOption {
  uid: string;
  label: string;
}

/** 序列信息展示文案：模态 + 层数，避免移动端信息条过长 */
export const describeSeries = (series: PacsSeries | null | undefined) => {
  if (!series) return "无可用序列";
  const modality = series.modality ? String(series.modality) : "未知模态";
  return `${modality} · ${(series.instances ?? []).length} 层`;
};

/** 3D 重建可用序列：可渲染且有实际像素层（实例数 > 1） */
export const getVolumeSeries = (seriesList: PacsSeries[] | null | undefined) => {
  return (seriesList ?? []).filter(
    (item) => isRenderableSeries(item) && sortInstances(item.instances).filter((instance) => Boolean(instance.sopInstanceUid)).length > 1
  );
};

/** 移动 3D 页的序列下拉选项，页面只负责渲染 */
export const buildVolumeSeriesOptions = (seriesList: PacsSeries[] | null | undefined): PacsVolumeSeriesOption[] => {
  return getVolumeSeries(seriesList).map((item) => ({
    uid: item.seriesInstanceUid,
    label: `序列 ${item.seriesNumber ?? "-"} · ${describeSeries(item)}`
  }));
};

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

  /** 检查详情 + 可渲染序列/主序列/患者信息文本，页面不再自行过滤排序 */
  const getStudyView = async (studyUid: string) => {
    const study = await getStudy(studyUid);
    // 接口 code=1 但 data 为空时保持旧行为：页面按“无检查”处理
    if (!study) return null;
    return buildStudyView(study);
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
  // @deprecated 移动端已改用 getSeriesVolume 真体渲染，保留作为手机性能不达标时的兜底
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

  // 真体渲染：后端返回 PACSVOL1 容器（JSON 元数据 + uint8 体素，约 3.7/6.6MB），
  // 与预设无关，切四档预设不会重新请求；首次重建同样给足 3 分钟。
  const getSeriesVolume = async (
    studyUid: string,
    seriesUid: string,
    options: { quality?: VolumeQuality; refresh?: boolean } = {}
  ): Promise<ArrayBuffer> => {
    const params: Record<string, string> = { quality: resolveVolumeQuality(options.quality) };
    if (options.refresh) params.refresh = "1";

    const blob = await Utils.request<Blob, Blob>({
      url: `/sf-web/pacs/studies/${encodeURIComponent(studyUid)}/series/${encodeURIComponent(seriesUid)}/volume`,
      method: "get",
      params,
      responseType: "blob",
      timeout: 180_000
    });
    if (!(blob instanceof Blob) || blob.size === 0) {
      throw new Error("体数据接口未返回数据");
    }
    const buffer = await blob.arrayBuffer();
    // 后端失败时仍返回 JSON 错误体，靠 magic 区分并还原成可读信息
    if (!isVolumePackage(buffer)) {
      throw new Error(parseSurfaceError(await blob.text()));
    }
    return buffer;
  };

  return {
    seedDemo,
    getStudies,
    getStudy,
    getStudyView,
    getAnnotations,
    saveAnnotations,
    deleteAnnotation,
    clearAnnotations,
    getDicomAnnotationObjects,
    exportDicomAnnotations,
    importDicomAnnotations,
    getInstancePreview,
    clearPreviewCache,
    getSeriesSurface,
    getSeriesVolume
  };
});
