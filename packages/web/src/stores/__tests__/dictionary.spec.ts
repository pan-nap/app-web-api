import { setActivePinia, createPinia } from "pinia";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { useDictionaryStore } from "../dictionary";

// systemStore 由 localforage 实现，这里用内存对象模拟其异步读写
const mockSystemCache: Record<string, any> = {};

vi.mock("hs-admin-ui", () => ({
  Utils: {
    useRequest: vi.fn(),
    systemStore: {
      get: vi.fn((key: string) => Promise.resolve(mockSystemCache[key] ?? null)),
      set: vi.fn((key: string, value: any) => {
        mockSystemCache[key] = value;
        return Promise.resolve();
      }),
      remove: vi.fn((key: string) => {
        delete mockSystemCache[key];
        return Promise.resolve();
      })
    }
  }
}));

const { Utils } = await import("hs-admin-ui");

describe("字典Store", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    Object.keys(mockSystemCache).forEach((key) => delete mockSystemCache[key]);
  });

  it("restore 应从 systemStore 恢复字典缓存", async () => {
    const store = useDictionaryStore();
    mockSystemCache.DICTIONARIES = { school: [{ label: "第一学校", value: "school1" }] };

    await store.restore();

    expect(Utils.systemStore.get).toHaveBeenCalledWith("DICTIONARIES");
    expect(store.getDictionary("school")).toEqual([{ label: "第一学校", value: "school1" }]);
  });

  it("restore 在无缓存时应保持空字典", async () => {
    const store = useDictionaryStore();

    await store.restore();

    expect(store.dictionaries).toEqual({});
    expect(store.getDictionary("school")).toEqual([]);
  });

  it("getDictionary 应在 key 不存在时返回空数组", () => {
    const store = useDictionaryStore();
    const result = store.getDictionary("nonexistent");
    expect(result).toEqual([]);
  });

  it("fetchDictionaries 应更新 store 状态并写入 systemStore", async () => {
    const store = useDictionaryStore();
    const mockData = {
      school: [{ label: "第一学校", value: "school1" }],
      grade: [{ label: "一年级", value: "grade1" }]
    };
    (Utils.useRequest as any).mockResolvedValue({ data: mockData });

    const result = await store.fetchDictionaries();

    expect(Utils.useRequest).toHaveBeenCalledWith("/sf-web/dictionary", {}, "get");
    expect(result).toEqual(mockData);
    // 回归断言：接口返回后页面绑定的字典必须立即更新（旧版 computed + localStorage 不会更新）
    expect(store.getDictionary("school")).toEqual(mockData.school);
    expect(store.dictionariesClass).toEqual([
      { label: "school", value: "school" },
      { label: "grade", value: "grade" }
    ]);
    expect(Utils.systemStore.set).toHaveBeenCalledWith("DICTIONARIES", mockData);
  });

  it("fetchDictionaries 在接口无 data 时应保持空字典", async () => {
    const store = useDictionaryStore();
    (Utils.useRequest as any).mockResolvedValue({ data: null });

    const result = await store.fetchDictionaries();

    expect(result).toEqual({});
    expect(store.getDictionary("school")).toEqual([]);
  });

  it("addDictionary 应以 POST 方法调用 Utils.useRequest", async () => {
    const store = useDictionaryStore();
    const dictData = { type: "school", label: "第二学校", value: "school2", sort_order: 1 };
    (Utils.useRequest as any).mockResolvedValue({ data: { id: 1 } });

    const result = await store.addDictionary(dictData);

    expect(Utils.useRequest).toHaveBeenCalledWith("/sf-web/dictionary", dictData, "post");
    expect(result).toEqual({ data: { id: 1 } });
  });

  it("updateDictionary 应以 PUT 方法调用 Utils.useRequest", async () => {
    const store = useDictionaryStore();
    const dictData = { label: "更新后的标签" };
    (Utils.useRequest as any).mockResolvedValue({ data: null });

    const result = await store.updateDictionary(1, dictData);

    expect(Utils.useRequest).toHaveBeenCalledWith("/sf-web/dictionary/1", dictData, "put");
    expect(result).toEqual({ data: null });
  });

  it("deleteDictionary 应以 DELETE 方法调用 Utils.useRequest", async () => {
    const store = useDictionaryStore();
    (Utils.useRequest as any).mockResolvedValue({ data: null });

    const result = await store.deleteDictionary(1);

    expect(Utils.useRequest).toHaveBeenCalledWith("/sf-web/dictionary/1", {}, "delete");
    expect(result).toEqual({ data: null });
  });
});
