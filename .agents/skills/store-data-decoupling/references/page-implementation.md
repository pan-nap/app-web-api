---
name: page-implementation
description: 页面层实现规范、文件结构、页面实现示例、注意事项
---

# 页面层实现规范

## 文件结构

```
src/views/admin/student/
├── index.vue           # 主页面
├── gridOptions.ts      # 表格配置
└── popup/
    ├── index.ts        # 弹窗调用方法
    └── popup.vue       # 弹窗内容组件
```

## 页面实现示例（index.vue）

```vue
<script setup lang="ts">
import { reactive, onBeforeMount } from "vue";
import { HsMessage, HsMessageBox } from "hs-admin-ui";
import { useGridTableMethods } from "@/hook/useGridTableMethods";
import { gridOptions } from "./gridOptions";
import { showPopup } from "./popup";
import type { Student } from "@/types";
import { useStudentStore } from "@/stores/student";

const studentStore = useStudentStore();
const { gridRef, checkboxData, gridEvents, ...tableMethods } = useGridTableMethods(gridOptions);

const searchForm = reactive({
  school: "",
  grade: null as number | null,
  className: "",
  name: "",
  status: null as number | null
});

onBeforeMount(() => {
  tableMethods.getList();
});

const handleSearch = () => {
  tableMethods.getList(
    Object.assign({}, searchForm, {
      currentPage: gridOptions.pagerConfig!.currentPage,
      pageSize: gridOptions.pagerConfig!.pageSize
    })
  );
};

const handleDelete = async (row: Student) => {
  HsMessageBox.confirm("确定要删除该学生吗？", "提示", {
    type: "warning",
    confirmButtonText: "确定",
    cancelButtonText: "取消",
    closeOnClickModal: false,
    beforeClose: (action: string, instance: any, done: Function) => {
      if (action !== "confirm") return done();
      instance.confirmButtonLoading = true;
      studentStore
        .deleteById(row.id)
        .then(() => {
          tableMethods.getList();
          HsMessage.success("删除成功");
        })
        .finally(() => {
          instance.confirmButtonLoading = false;
          done();
        });
    }
  });
};
</script>
```

## 页面层注意事项

1. **禁止直接调用 API**：页面/弹窗层不得出现 `Utils.useRequest`、`Utils.request`、`fetch`、`axios`，包括上传、下载、导出
2. **只读 Store 状态**：渲染直接绑定 Store 暴露的 `ref` / `computed`；页面不自建接口数据副本，也不在页面里 `map/filter/sort` 接口响应
3. **统一使用 Store 方法**：所有数据操作都通过 Store 提供的方法完成
4. **分页参数**：使用 `currentPage` 和 `pageSize` 作为分页参数
5. Store 方法应该返回 Promise，支持异步操作
6. 错误处理在 Store 层统一处理
7. Store 之间的依赖通过方法调用解决，避免循环依赖
8. 保持 Store 方法的单一职责原则

## 列表与表单例外

只有这两类允许把数据逻辑留在页面层，其余一律进 Store（原则见 [core-principles](core-principles.md)「例外：列表与表单」）。

### 列表（表格）例外

```vue
// ✅ 列表数据走框架约定：gridOptions.url + useGridTableMethods import { gridOptions } from "./gridOptions"; const { gridRef, checkboxData,
gridEvents, ...tableMethods } = useGridTableMethods(gridOptions); onBeforeMount(() => { tableMethods.getList(); });
```

- 不强制改成 `store.getList()`；但页面不得在 `getList` 回调里二次加工接口数据
- 如果需要跨页面复用同一列表查询结果，则在 Store 中提供方法，并让它返回 Promise 供 `useGridTableMethods` 复用

### 表单（弹窗）例外

```vue
// ✅ 字段状态与校验留弹窗，提交与回填走 Store
const form = reactive<Student>({ ...props.row });

const submit = async () => {
  await formRef.value?.validate();
  if (props.row?.id) {
    await studentStore.update(props.row.id, form);
  } else {
    await studentStore.create(form);
  }
  props.close("confirm");
};
```

- 表单内的字段状态、校验规则、`submitting` 交互态允许留在弹窗层
- **提交/回填不得直接调接口**，只能调 `store.create` / `store.update` 等 Store 方法
- 下拉选项等字典数据读 Store（`dictionaryStore.getDictionary('school')`），不在弹窗里自己发请求

### 常见违规写法（不在例外范围）

```vue
// ❌ 页面上传：自己取 token、自己拼域名、直接 fetch const token = await Utils.systemStore.get("userInfo").then((r) => r?.access_token); const
response = await fetch("http://localhost:3001/upload", { method: "POST", body: formData }); // ✅ 应下沉到 Store：uploadStore.uploadFiles(files)
```
