import { describe, expect, it, vi } from "vitest";
import { clampProgress, describeSeries, parseMobile3dQuery, parseTokenFromHash, pickDisplaySeries, sortInstanceUids } from "../pacs3dParams";
import type { PacsSeries } from "@/stores/pacs";

// describeSeries 已下沉到 store，模块间接依赖 hs-admin-ui（含 vxe 等 CJS 工具库），单测中只取页面用到的纯函数
vi.mock("hs-admin-ui", () => ({ Utils: {} }));

function series(uid: string, instanceNumbers: (number | string)[]): PacsSeries {
  return {
    seriesInstanceUid: uid,
    modality: "CT",
    seriesNumber: 1,
    numberOfInstances: instanceNumbers.length,
    instances: instanceNumbers.map((number, index) => ({
      sopInstanceUid: `${uid}-sop-${index}`,
      instanceNumber: number
    }))
  };
}

describe("移动 3D 页参数解析", () => {
  it("读取 studyUid 与 seriesUid", () => {
    expect(parseMobile3dQuery("?studyUid=1.2.3&seriesUid=4.5.6")).toEqual({
      studyUid: "1.2.3",
      seriesUid: "4.5.6"
    });
  });

  it("缺失或空查询串返回空值", () => {
    expect(parseMobile3dQuery("")).toEqual({ studyUid: "", seriesUid: "" });
    expect(parseMobile3dQuery("?studyUid=")).toEqual({ studyUid: "", seriesUid: "" });
  });

  it("兼容带编码的 UID", () => {
    expect(parseMobile3dQuery("?studyUid=1.2%2E3").studyUid).toBe("1.2.3");
  });
});

describe("移动 3D 页 token 解析", () => {
  it("从 fragment 取出 token 并保留其余片段", () => {
    expect(parseTokenFromHash("#token=abc123&from=app")).toEqual({
      token: "abc123",
      restHash: "#from=app"
    });
  });

  it("仅有 token 时清空 hash", () => {
    expect(parseTokenFromHash("#token=abc123")).toEqual({ token: "abc123", restHash: "" });
  });

  it("没有 token 时原样返回", () => {
    expect(parseTokenFromHash("#from=app")).toEqual({ token: "", restHash: "#from=app" });
  });
});

describe("移动 3D 页序列选择", () => {
  it("优先使用指定且层数足够的序列", () => {
    const list = [series("a", [1, 2, 3]), series("b", [1, 2])];
    expect(pickDisplaySeries(list, "b")?.seriesInstanceUid).toBe("b");
  });

  it("指定序列不足 2 层时回退到最大序列", () => {
    const list = [series("a", [1]), series("b", [1, 2, 3])];
    expect(pickDisplaySeries(list, "a")?.seriesInstanceUid).toBe("b");
  });

  it("未指定序列时选层数最多的", () => {
    const list = [series("a", [1, 2]), series("b", [1, 2, 3, 4])];
    expect(pickDisplaySeries(list, "")?.seriesInstanceUid).toBe("b");
  });

  it("空列表返回 null", () => {
    expect(pickDisplaySeries([], "")).toBeNull();
    expect(pickDisplaySeries(undefined, "")).toBeNull();
  });
});

describe("移动 3D 页层序与进度", () => {
  it("按 instanceNumber 升序，非法值排在最后", () => {
    const target = series("a", [3, "1", "unknown", 2]);
    expect(sortInstanceUids(target)).toEqual(["a-sop-1", "a-sop-3", "a-sop-0", "a-sop-2"]);
  });

  it("null 序列返回空数组", () => {
    expect(sortInstanceUids(null)).toEqual([]);
  });

  it("进度钳制在 0-100 并处理缺失 total", () => {
    expect(clampProgress(50, 100, 100)).toBe(50);
    expect(clampProgress(0, undefined, 10)).toBe(0);
    expect(clampProgress(200, 100, 100)).toBe(100);
    expect(clampProgress(undefined, undefined, 10)).toBe(0);
  });

  it("序列文案包含模态与层数", () => {
    expect(describeSeries(series("a", [1, 2, 3]))).toBe("CT · 3 层");
    expect(describeSeries(null)).toBe("无可用序列");
  });
});
