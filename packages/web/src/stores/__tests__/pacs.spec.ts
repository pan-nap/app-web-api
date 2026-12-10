import { vi, describe, it, expect } from "vitest";
import {
  buildSeriesImageIds,
  buildStudyView,
  buildVolumeSeriesOptions,
  describeSeries,
  getSeriesFirstInstance,
  getVolumeSeries,
  type PacsSeries,
  type PacsStudy
} from "../pacs";

vi.mock("hs-admin-ui", () => ({ Utils: {} }));

function series(uid: string, modality: string, instanceNumbers: (number | string)[], seriesNumber = 1): PacsSeries {
  return {
    seriesInstanceUid: uid,
    modality,
    seriesNumber,
    numberOfInstances: instanceNumbers.length,
    instances: instanceNumbers.map((number, index) => ({ sopInstanceUid: `${uid}-sop-${index}`, instanceNumber: number }))
  };
}

function study(seriesList: PacsSeries[]): PacsStudy {
  return {
    studyInstanceUid: "1.2.3",
    patientName: "PATIENT",
    patientSex: "M",
    patientId: "P-1",
    accessionNumber: "ACC-1",
    series: seriesList
  };
}

describe("PACS 序列派生", () => {
  it("非影像对象不参与渲染与 3D 选项", () => {
    const list = [series("a", "CT", [1, 2, 3]), series("b", "SR", [1, 2]), series("c", "SEG", [1])];
    expect(getVolumeSeries(list).map((item) => item.seriesInstanceUid)).toEqual(["a"]);
    expect(buildVolumeSeriesOptions(list)).toEqual([{ uid: "a", label: "序列 1 · CT · 3 层" }]);
  });

  it("层数不足 2 的序列被排除，空列表安全", () => {
    expect(getVolumeSeries([series("a", "CT", [1])])).toEqual([]);
    expect(buildVolumeSeriesOptions(undefined)).toEqual([]);
  });

  it("首帧取 instanceNumber 最小的有效实例", () => {
    expect(getSeriesFirstInstance(series("a", "CT", [3, 1, 2]))?.sopInstanceUid).toBe("a-sop-1");
  });

  it("imageIds 按层序构建并回填 sop 映射", () => {
    const built = buildSeriesImageIds("1.2.3", series("a", "CT", [2, 1]));
    expect(built.sopUids).toEqual(["a-sop-1", "a-sop-0"]);
    expect(built.imageIds).toEqual(["wadouri:/sf-web/pacs/studies/1.2.3/instances/a-sop-1", "wadouri:/sf-web/pacs/studies/1.2.3/instances/a-sop-0"]);
    expect(built.imageIdToSop[built.imageIds[0]]).toBe("a-sop-1");
  });

  it("检查视图过滤可渲染序列并重算模态与主序列", () => {
    const view = buildStudyView(study([series("a", "CT", [1, 2]), series("b", "SR", [1]), series("c", "MR", [1, 2, 3])]));
    expect(view.seriesList.map((item) => item.seriesInstanceUid)).toEqual(["a", "c"]);
    expect(view.study.modalities).toEqual(["CT", "MR"]);
    expect(view.primarySeries?.seriesInstanceUid).toBe("c");
    expect(view.patientInfoText).toBe("M · P-1 · ACC-1");
  });

  it("序列文案包含模态与层数", () => {
    expect(describeSeries(series("a", "CT", [1, 2, 3]))).toBe("CT · 3 层");
    expect(describeSeries(null)).toBe("无可用序列");
  });
});
