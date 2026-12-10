---
name: store-implementation
description: Store 层实现规范、文件结构、方法命名、实现示例
---

# Store 层实现规范

## Store文件结构

```
src/stores/
├── user.ts
├── dictionary.ts
├── student.ts
└── order.ts
```

## 实现示例（student.ts）

```typescript
import { defineStore } from "pinia";
import { Utils } from "hs-admin-ui";

export const useStudentStore = defineStore("student", () => {
  const getList = async (params: any = {}) => {
    return Utils.useRequest("/sf-web/student", params, "get");
  };

  const getById = async (id: string) => {
    return Utils.useRequest(`/sf-web/student/${id}`, {}, "get");
  };

  const create = async (data: any) => {
    return Utils.useRequest("/sf-web/student", data, "post");
  };

  const update = async (id: string, data: any) => {
    return Utils.useRequest(`/sf-web/student/${id}`, data, "put");
  };

  const deleteById = async (id: string) => {
    return Utils.useRequest(`/sf-web/student/${id}`, {}, "delete");
  };

  const batchDelete = async (ids: string[]) => {
    return Utils.useRequest("/sf-web/student/batch/delete", { ids }, "post");
  };

  const batchUpdate = async (data: any) => {
    return Utils.useRequest("/sf-web/student/batch", data, "put");
  };

  return { getList, getById, create, update, deleteById, batchDelete, batchUpdate };
});
```

## 状态暴露约定（页面只读）

Store 除了提供方法，还必须**把页面要渲染的数据以状态形式暴露出去**，页面直接绑定，不再自己请求或二次加工：

```typescript
export const useStudentStore = defineStore("student", () => {
  const list = ref<Student[]>([]);
  const loading = ref(false);
  const current = ref<Student | null>(null);
  // 加工结果也放 Store：页面只负责 v-for / v-model
  const options = computed(() => list.value.map((item) => ({ label: item.name, value: item.id })));

  const getList = async (params: any = {}) => {
    loading.value = true;
    return Utils.useRequest("/sf-web/student", params, "get")
      .then((res) => {
        list.value = res.data ?? [];
        return list.value;
      })
      .finally(() => {
        loading.value = false;
      });
  };

  return { list, loading, current, options, getList };
});
```

- 接口数据的**加工结果**（下拉选项、合计、格式化文本）放 Store 的 `computed`，页面只做展示
- `loading` / `error` / 缓存等交互态属 Store，页面不再自建同名 `ref`
- 需要页面可写时再暴露 `setXxx` 方法，不把可变引用直接交给页面改写

## 字典 Store 示例（dictionary.ts）

```typescript
import { defineStore } from "pinia";
import { ref } from "vue";
import { Utils } from "hs-admin-ui";

export const useDictionaryStore = defineStore("dictionary", () => {
  const dictionaries = ref<any>({});

  const fetchDictionaries = async () => {
    return Utils.useRequest("/sf-web/dictionary", {}, "get").then((res) => {
      dictionaries.value = res.data;
      return res.data;
    });
  };

  const create = async (data: any) => {
    return Utils.useRequest("/sf-web/dictionary", data, "post");
  };

  const update = async (id: number, data: any) => {
    return Utils.useRequest(`/sf-web/dictionary/${id}`, data, "put");
  };

  const deleteById = async (id: number) => {
    return Utils.useRequest(`/sf-web/dictionary/${id}`, {}, "delete");
  };

  const getDictionary = (key: string) => {
    return dictionaries.value[key] || [];
  };

  return { dictionaries, fetchDictionaries, create, update, deleteById, getDictionary };
});
```

## 方法命名规范

| 方法名      | 参数                  | 说明                 |
| ----------- | --------------------- | -------------------- |
| getList     | params: object        | 获取列表，支持分页   |
| getById     | id: string            | 按ID获取详情         |
| create      | data: any             | 创建新记录           |
| update      | id: string, data: any | 更新记录             |
| deleteById  | id: string            | 删除单条记录         |
| batchDelete | ids: string[]         | 批量删除（POST方式） |
| batchUpdate | data: any             | 批量更新             |
| getItems    | parentId: string      | 获取子资源列表       |

> `getList` 只在「多页面复用同一列表查询」或「需要缓存列表结果」时保留；普通列表页走 `gridOptions.url` + `useGridTableMethods`（列表例外），不必为了对齐命名写一个无人调用的 `getList`。
