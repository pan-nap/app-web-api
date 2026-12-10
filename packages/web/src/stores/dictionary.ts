import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { Utils } from "hs-admin-ui";

export interface DictionaryItem {
  id: number;
  type: string;
  label: string;
  value: string;
  sort_order: number;
}

type DictionaryMap = Record<string, DictionaryItem[]>;

/** systemStore 缓存 key，与旧版本 localStorage 的 DICTIONARIES 保持同名便于排查 */
const DICTIONARIES_KEY = "DICTIONARIES";

export const useDictionaryStore = defineStore("dictionary", () => {
  // 用 ref 承接接口数据：computed 包 localStorage 没有响应式依赖，接口刷新后页面不会更新
  const dictionaries = ref<DictionaryMap>({});
  const restored = ref(false);

  const dictionariesClass = computed(() => {
    return Object.keys(dictionaries.value).map((key) => ({
      label: key,
      value: key
    }));
  });

  /** 从缓存恢复整份字典；页面刷新后下拉框不必等接口返回 */
  const restore = async () => {
    if (restored.value) return dictionaries.value;
    try {
      const cached = await Utils.systemStore.get<DictionaryMap>(DICTIONARIES_KEY);
      if (cached && typeof cached === "object") {
        dictionaries.value = cached;
      }
    } catch (error) {
      console.warn("[dictionary] 字典缓存读取失败", error);
    } finally {
      restored.value = true;
    }
    return dictionaries.value;
  };

  const fetchDictionaries = async () => {
    return Utils.useRequest("/sf-web/dictionary", {}, "get").then(async (res) => {
      const data = (res?.data ?? {}) as DictionaryMap;
      dictionaries.value = data;
      restored.value = true;
      await Utils.systemStore.set(DICTIONARIES_KEY, data);
      return data;
    });
  };

  const getDictionary = (key: string) => {
    return dictionaries.value[key] || [];
  };

  const addDictionary = async (data: Omit<DictionaryItem, "id">) => {
    return Utils.useRequest("/sf-web/dictionary", data, "post");
  };

  const updateDictionary = async (id: number, data: Partial<Omit<DictionaryItem, "id">>) => {
    return Utils.useRequest(`/sf-web/dictionary/${id}`, data, "put");
  };

  const deleteDictionary = async (id: number) => {
    return Utils.useRequest(`/sf-web/dictionary/${id}`, {}, "delete");
  };

  return {
    dictionaries,
    dictionariesClass,
    restore,
    fetchDictionaries,
    getDictionary,
    addDictionary,
    updateDictionary,
    deleteDictionary
  };
});
