# hs-design

hs-his-app 基础组件库（uni-app x 蒸汽模式）。组件按 easycom 规范放在 `components/组件名/组件名.uvue`，**页面中直接写标签即可，无需 import 注册**。

| 组件                                                  | 说明                                                |
| ----------------------------------------------------- | --------------------------------------------------- |
| [hs-button](#hs-button-按钮)                          | 按钮，内置波纹/脉冲动画，支持异步自动 loading       |
| [hs-card](#hs-card-卡片)                              | 卡片容器，只提供皮肤（背景/圆角/内边距/阴影）       |
| [hs-input](#hs-input-输入框)                          | 输入框，v-model + 原生 input 属性透传，联动表单校验 |
| [hs-img](#hs-img-图片)                                | 图片，加载失败文字占位，尺寸由调用方控制            |
| [hs-empty](#hs-empty-空状态)                          | 空状态占位，居中提示                                |
| [hs-form / hs-form-item](#hs-form--hs-form-item-表单) | 表单与表单项，required / pattern / validator 校验   |
| [hs-picker](#hs-picker-底部单选)                      | 底部弹出单选列表（点选式，非滚轮）                  |
| [hs-tabs](#hs-tabs-选项卡)                            | 顶部选项卡，选中加粗 + 底部指示条，横向滚动         |
| [hs-select](#hs-select-下拉选择)                      | 原生 picker 封装的下拉选择，可清空 / 自定义触发器   |
| [hs-radio](#hs-radio-单选组)                          | 单选组，v-model 绑选中值，支持禁用态                |
| [hs-number-box](#hs-number-box-数量步进器)            | 数量步进器（− 输入 +），步长 / 范围约束             |
| [hs-more](#hs-more-加载更多)                          | 列表底部「加载中 / 没有更多数据了」状态条           |
| [hs-dialog](#hs-dialog-弹窗)                          | 弹窗，触发插槽（popover 风格）或命令式打开          |

> hs-icon 字体图标已移至项目级 `components/hs-icon/`（与项目 static 字体、业务映射耦合），使用文档见该目录 readme.md。

## 通用约定

- **样式分工**：组件内部一律 BEM 手写 `<style>`（蒸汽模式样式隔离 2.0，组件内引用不到页面全局原子类）；**调用方页面**用 a-hua-unocss 原子类控制布局与间距。
- **根样式传递**：单根组件上写的 `class` / `style` / `@tap` 会落到组件根节点。同权重优先级为 **全局 < 页面 < 组件**，即调用方原子类压不过组件 style 里已声明的同名属性——所以组件只声明自身必要的属性（如 hs-card 不声明 margin），确需覆盖皮肤属性时用内联 `style`（优先级最高）。
- **实例方法**：通过 `defineExpose` 暴露，页面用 easycom 自动生成的实例类型拿 ref：

```ts
const pickerRef = ref<HsPickerComponentPublicInstance | null>(null);
pickerRef.value?.open();
```

- 文字必须写在 `<text>` 标签里；字体类属性（font-size/color 等）不继承，要落在对应 text 上。

## 主题色板与暗黑模式（theme.js + store/theme.uts）

参照 [Element Plus 主题系统](https://element-plus.cn/en-US/guide/theming)分两层，令牌单一来源在 [`theme.js`](./theme.js)（light/dark 双色板，改色只改这一个文件）：

1. **全局令牌 `--hs-*`**：`hs-screen` 根节点挂 `themeStore.themeStyle`（当前亮/暗的全量变量串）；`vite.config.js` 把 `hsThemeColors` 写入 a-hua-unocss 的 `theme.colors` 默认色预设，页面原子类直接写 `bg-primary` / `text-main` / `bg-page`，预设值为 `var(--hs-*, #hex)` 带 hex 兜底，自动跟随亮/暗。
2. **组件级变量 `--hs-button-*` 等**（参考 el-button）：组件在自身 `rootStyle`（对象格式）里**只定义自己需要的变量**，值从 `hsTheme` / `hsDarkTheme` 色板取字面量（配合 `themeStore.isDark`），BEM 类消费 `var(--hs-button-*)`。⚠ App 端变量值/回退值不能嵌套 var()（官方 css/common/function.md），EP 的 `--el-button-bg-color: var(--el-color-primary)` 写法在 App 端不成立，引用在组件内从色板取字面量写入 rootStyle 对象；`isDark` 变化时 computed 重算，暗黑即时生效。样式隔离（isolated）只隔离 class 匹配，不影响变量随 DOM 继承。
3. **组件覆盖**：button / card / empty / img / form-item / picker / input / tabs / select / radio / number-box / more 均有自身皮肤，一律走组件级变量（rootStyle 对象）：`--hs-button-*`、`--hs-tabs-active-color` `--hs-tabs-inactive-color` `--hs-tabs-bar-color` `--hs-tabs-bar-left`、`--hs-select-text-color` `--hs-select-placeholder-color` `--hs-select-icon-color`、`--hs-radio-label-color` `--hs-radio-disabled-color`、`--hs-number-box-*`、`--hs-more-text-color`；hs-form（纯逻辑容器）不注入主题变量；hs-input 注入 `--hs-input-text`（默认主文本色，随亮/暗翻转，覆盖文字色用内联 style）；hs-dialog 弹层因插槽内容消费全局令牌且脱离根子树，仍挂全量 `themeStore.themeStyle`。

**暗黑模式**（参照 [EP 暗黑模式](https://element-plus.cn/en-US/guide/dark-mode)：EP 用 html.dark 类切换全局变量，这里用响应式 isDark 驱动变量串重算 + 根节点 :style 重挂，全平台一致）：

- `store/theme.uts`（库内 pinia store，随 hs-design 分发；宿主页面/组件经 `@/uni_modules/hs-design/store/theme.uts` 引用）：`mode`（light / dark / auto，持久化，默认 auto）、`systemTheme`（App 取 osTheme、Web/小程序取 hostTheme，官方 theme-change API 监听）、`isDark`、`themeStyle`、`setMode()`（App 端同步 uni.setAppTheme，框架自带 UI 跟随）。
- dark 色板参照 EP dark/var.scss：文本/边框/填充/背景向黑反转，品牌色保持。
- 切换：`themeStore.setMode('dark')`；demo 页「主题色板」卡片有浅色/暗黑/跟随系统开关。

| 预设名  | CSS 变量       | light   | dark    | 用途                             |
| ------- | -------------- | ------- | ------- | -------------------------------- |
| primary | --hs-primary   | #2376f3 | #2376f3 | 品牌主色（按钮/选中态/链接）     |
| success | --hs-success   | #00b42a | #00b42a | 成功                             |
| warning | --hs-warning   | #ff7d00 | #ff7d00 | 警告                             |
| error   | --hs-error     | #f53f3f | #f53f3f | 错误/危险（表单校验、warn 按钮） |
| main    | --hs-text-main | #12171c | #e5eaf3 | 主文本                           |
| sub     | --hs-text-sub  | #7c90ab | #a3a6ad | 次要文本/占位说明                |
| line    | --hs-line      | #d0d8e1 | #4c4d4f | 边框/分隔线                      |
| gray    | --hs-gray      | #f5f5f5 | #303030 | 灰底填充（默认按钮底）           |
| white   | --hs-white     | #ffffff | #141414 | 卡片/弹层底色                    |
| page    | --hs-page      | #eef1f7 | #0a0a0a | 页面底色（hs-screen 内容区）     |

```html
<!-- 页面：主题原子类（自动亮/暗） -->
<view class="bg-gray rd-12 px-20 py-12">
	<text class="text-26 text-primary">选中项</text>
</view>
<text class="text-28 text-main">标题</text>
<text class="text-24 text-sub">说明文字</text>

<!-- 单实例换肤：内联覆盖组件级变量（优先级最高，参考 EP <el-tag style="--el-tag-bg-color:red">） -->
<hs-button
	type="primary"
	style="--hs-button-primary-bg-color:#00b42a"
>
	绿色按钮
</hs-button>
```

> 限制：① unocss 颜色透明度尾缀（`bg-primary-10`）只对 hex 预设生效，var() 预设不生成，需要浅色底请在 theme.js 自行增加实色令牌；② App 端自定义变量值/回退值不能再嵌套 var()，不支持 :root（蒸汽模式可用 page 选择器），组件变量引用主题令牌必须在组件内从色板取字面量；③ 动态拼接的类名（`'bg-' + name`）不会被编译时扫描，预设类名必须以完整字面量出现在页面/项目组件文件里（uni_modules 在插件 exclude 内，写在组件里不生效）。

## hs-button 按钮

内置点击脉冲（scale 1.01，200ms）与波纹扩散动画；`type` 控制配色。配色走组件级变量 `--hs-button-*`（组件 rootStyle 对象格式，值从 hsTheme/hsDarkTheme 色板取字面量，随亮/暗重算）；单实例换肤内联覆盖组件变量即可。

| 属性           | 类型                | 默认值                 | 说明                                                                       |
| -------------- | ------------------- | ---------------------- | -------------------------------------------------------------------------- |
| type           | string              | 'default'              | primary（主题蓝）/ default（灰底）/ warn（错误红），色值来自主题变量       |
| disabled       | boolean             | false                  | 禁用（降透明度，不响应点击）                                               |
| onClick        | () => Promise<void> | —                      | 点击回调（页面以 @click 绑定）；返回 Promise 时自动「加载中…」并防重复点击 |
| rippleColor    | string              | rgba(255,255,255,0.55) | 波纹颜色                                                                   |
| rippleDuration | number              | 450                    | 波纹动画时长（ms）                                                         |

默认插槽 = 按钮文字。点击一律写 `@click`（命中 onClick prop，才会触发组件内置的 loading/防连点锁）：

```html
<!-- 普通点击 -->
<hs-button
	type="primary"
	@click="goTracCode"
>
	追溯码
</hs-button>

<!-- 异步提交：回调返回 Promise，按钮自动接管 loading，请求期间显示「加载中…」并防重复点击 -->
<hs-button
	type="primary"
	@click="onSubmit"
>
	提交盘点
</hs-button>

<hs-button
	type="warn"
	:disabled="list.length == 0"
	@click="onClear"
>
	清空
</hs-button>
```

```ts
// 异步回调——只需返回 Promise，loading 由组件管理，页面不用声明 loading 变量
const onSubmit = async (): Promise<void> => {
	await submitStocktaking();
	uni.navigateBack();
};
```

> 原理：hs-button 用 `defineProps` 声明了 `onClick` 函数 prop。页面写 `@click="fn"`（或 `:onClick="fn"`）会命中该 prop，组件内部 `await props.onClick()` 因此能正确等待异步回调、自动管理 loading 并防重复点击。⚠ `@tap="fn"` 编译成 `onTap`，**不会**命中 `onClick` prop，而是作为原生事件透传到根 `<view>`：虽仍能触发回调，但会绕过组件的 loading/防连点锁。故本项目接口按钮一律用 `@click`（详见 `.agents/skills/uniapp-x` 组件使用规范）。

## hs-card 卡片

白底 + 16rpx 圆角 + 30rpx 内边距 + 浅阴影。**只声明皮肤属性**，margin、display、flex 方向等布局一律由调用方原子类控制：

```html
<!-- 入口卡片：外间距 mt/mx、内部排布 flex 都由页面原子类决定 -->
<hs-card
	class="mt-12 mx-30 flex flex-col"
	@tap="goStock"
>
	<text class="text-30 fw-[700] text-[#12171C]">库存盘点</text>
	<text class="mt-8 text-26 text-[#7C90AB]">仓库商品盘库与追溯码录入</text>
</hs-card>

<!-- 覆盖皮肤属性：原子类压不过组件内同名声明，用内联 style -->
<hs-card
	class="mt-12 mx-30"
	style="background-color: #F5F7FA; box-shadow: none;"
>
	<text class="text-26 text-[#7C90AB]">灰底无阴影卡片</text>
</hs-card>
```

## hs-input 输入框

`v-model` 双向绑定；其余原生 input 属性（type / password / maxlength / placeholder / confirm-type / disabled / @confirm 等）经 attrs 显式透传，写法与原生 input 一致。放在 `hs-form-item` 内时，输入会自动触发该项校验。

| 属性             | 类型 | 默认值 | 说明                                                                    |
| ---------------- | ---- | ------ | ----------------------------------------------------------------------- |
| modelValue       | any  | ''     | v-model 绑定值                                                          |
| …原生 input 属性 | —    | —      | type、password、maxlength、placeholder、confirm-type、disabled 等直接写 |

```html
<!-- 搜索框：confirm-type="search" 让键盘右下角显示「搜索」 -->
<hs-input
	class="h-80 flex-1 text-28"
	type="text"
	placeholder="搜索商品名称/条码"
	confirm-type="search"
	v-model="keyword"
	@confirm="onSearch"
/>

<!-- 密码框 -->
<hs-input
	class="h-88 flex-1 text-30"
	:password="true"
	:maxlength="20"
	placeholder="请输入密码"
	v-model="formData.password"
/>

<!-- 数字键盘：type="digit" 带小数点，type="number" 纯数字 -->
<hs-input
	class="flex-1 text-28"
	type="digit"
	placeholder="请输入"
	v-model="model.reality_stock_num"
/>
```

> 布局（高度/背景/边框/圆角）由调用方 class 控制；文字色默认走组件级变量 `--hs-input-text`（主文本色，自动亮/暗），覆盖文字色用内联 style（如 `style="color: var(--hs-text-sub)"`）；需要边框时用内联 style（如登录页 `style="border-bottom: 1rpx solid #d0d8e1"`）。

## hs-img 图片

内部 image 撑满根节点（100%），**尺寸由调用方 class 决定**；加载失败或 src 为空时显示 `text` 占位文字。

| 属性     | 类型    | 默认值        | 说明                                                              |
| -------- | ------- | ------------- | ----------------------------------------------------------------- |
| src      | string  | ''            | 图片地址（支持 base64 data URL）                                  |
| text     | string  | '加载失败'    | 失败占位文字                                                      |
| mode     | string  | 'scaleToFill' | 官方 image mode：aspectFit / aspectFill / widthFix / heightFix 等 |
| lazyLoad | boolean | false         | 懒加载                                                            |
| fadeShow | boolean | false         | 加载完成淡入                                                      |

事件：`@error`（加载失败）、`@load`（加载完成，携带 UniImageLoadEvent）。

```html
<!-- 验证码：base64 图 + 点击刷新（@tap 透传到根节点） -->
<hs-img
	class="ml-16 h-88 w-160"
	:src="validateCodeImg"
	mode="aspectFit"
	@tap="loadValidateCode"
/>

<!-- 商品图：固定尺寸 + 圆角 + 失败占位 -->
<hs-img
	class="w-100 h-100 rd-20 shrink-0"
	:src="item.imgUrl"
	mode="aspectFit"
	text="暂无图片"
/>
```

## hs-empty 空状态

占满剩余空间（flex: 1）居中显示提示文字，列表无数据时与 `v-if/v-else` 搭配：

| 属性 | 类型   | 默认值     | 说明     |
| ---- | ------ | ---------- | -------- |
| text | string | '暂无数据' | 提示文字 |

```html
<view
	v-if="stocktakingStore.goodsList.length > 0"
	class="flex flex-col"
>
	<view
		v-for="row in stocktakingStore.goodsList"
		:key="row.id"
		class="mt-12 mx-30"
	>
		<hs-goods-card :item="row" />
	</view>
</view>
<hs-empty
	v-else
	text="暂无盘库商品"
/>
```

## hs-form / hs-form-item 表单

`hs-form` 提供数据与规则上下文，`hs-form-item` 负责 label、错误展示与单项校验；输入组件（hs-input）放在 item 插槽内，输入时自动触发该项校验。

**hs-form**

| 属性  | 类型      | 说明                                                             |
| ----- | --------- | ---------------------------------------------------------------- |
| model | any       | 表单数据对象（reactive）                                         |
| rules | FormRules | 校验规则，`Record<字段名, FormRule[]>`，每次校验现取（可动态改） |

实例方法（ref 调用）：

| 方法                      | 说明                                                      |
| ------------------------- | --------------------------------------------------------- |
| validate(): Promise<void> | 全局校验；未通过时 reject，Error message 带上未通过字段名 |
| clearValidate()           | 清空全部错误提示                                          |

**hs-form-item**

| 属性  | 类型   | 说明                                                 |
| ----- | ------ | ---------------------------------------------------- |
| label | string | 左侧标签（定宽 160rpx，不挤压输入区）                |
| prop  | string | 对应 model 字段名，也是 rules 的键；不写则不参与校验 |

**FormRule**（`types/form.uts`）：

| 字段      | 类型                  | 说明                                                          |
| --------- | --------------------- | ------------------------------------------------------------- |
| required  | boolean               | 必填；仅 `''` / null / undefined 算空（数字 0、false 不算空） |
| message   | string                | 错误提示（必填）                                              |
| pattern   | RegExp                | 正则校验（值先转字符串）                                      |
| validator | (val: any) => boolean | 自定义校验，返回 false 不通过                                 |

完整示例（登录页同款结构）：

```html
<hs-form
	ref="formRef"
	:model="formData"
	:rules="formRules"
>
	<hs-form-item
		label="账号"
		prop="username"
	>
		<hs-input
			class="h-88 flex-1 text-30"
			type="text"
			placeholder="请输入账号"
			:maxlength="32"
			v-model="formData.username"
		/>
	</hs-form-item>
	<hs-form-item
		label="密码"
		prop="password"
	>
		<hs-input
			class="h-88 flex-1 text-30"
			:password="true"
			placeholder="请输入密码"
			:maxlength="20"
			v-model="formData.password"
		/>
	</hs-form-item>
</hs-form>
<hs-button
	type="primary"
	class="mt-16"
	@click="handleSubmit"
>
	立即登录
</hs-button>
```

```ts
const formRef = ref<HsFormComponentPublicInstance | null>(null);
const formData = reactive({ username: "", password: "" });
const formRules = {
	username: [{ required: true, message: "请输入登录账号" }],
	password: [
		{ required: true, message: "请输入登录密码" },
		{ pattern: /^.{6,20}$/, message: "密码长度 6-20 位" }
	]
};

const handleSubmit = async () => {
	// 校验不通过时 validate reject，await 在此中断即不提交；未捕获的 reject 仅控制台告警，不会卡死页面（错误文案已显示在对应 form-item 下方）
	await formRef.value?.validate();
	await userStore.login(); // 校验通过才提交（表单模型在 store，异常由 store 消化）
};
```

自定义校验：

```ts
const formRules = {
	num: [{ validator: (val: any): boolean => Number(val) > 0, message: "数量必须大于 0" }]
};
```

> 注意：错误文案绝对定位在 item 底部（item 自带 36rpx 下边距容纳）；表单项不要放进 list-view 复用（回收不重跑 setup，注册/注销会失配）。

## hs-picker 底部单选

底部弹出的点选式单选列表（选项量少时比滚轮更快），自带取消/标题/确定头部、底部安全区占位、下滑关闭。

| 属性         | 类型   | 默认值   | 说明                                       |
| ------------ | ------ | -------- | ------------------------------------------ |
| title        | string | '请选择' | 头部标题                                   |
| options      | any[]  | []       | 选项数组，后端原始对象即可，无需预映射     |
| labelKey     | string | 'name'   | 展示字段名（如 repertory_name）            |
| currentValue | string | ''       | 打开时按 labelKey 匹配高亮，找不到回第一项 |

事件：`@confirm`（携带选中项**原始对象**）。实例方法：`open()` / `close()`。

两种触发方式：

```html
<!-- 1. ref 命令式：触发元素在别处（如筛选行），picker 本体无默认插槽 -->
<view
	class="flex flex-row items-center"
	@tap="showRepertory"
>
	<text class="text-26 text-[#7C90AB]">仓库：{{ repertoryName || '全部' }}</text>
</view>
<hs-picker
	ref="repertoryPickerRef"
	title="选择仓库"
	:options="repertoryOptions"
	label-key="repertory_name"
	:current-value="repertoryName"
	@confirm="onRepertoryConfirm"
/>

<!-- 2. 默认插槽 = 触发元素：点插槽内容自动打开 -->
<hs-picker
	title="选择状态"
	:options="statusOptions"
	label-key="name"
	@confirm="onStatusConfirm"
>
	<text class="text-26 text-[#2376F3]">点击选择状态</text>
</hs-picker>
```

```ts
const repertoryPickerRef = ref<HsPickerComponentPublicInstance | null>(null);
const showRepertory = () => {
	repertoryPickerRef.value?.open();
};
const onRepertoryConfirm = (item: any) => {
	// item 是 options 里的原始对象，id / 名称按需取
	selectRepertory(`${item.id ?? ""}`, `${item.repertory_name ?? ""}`);
};
```

## hs-tabs 选项卡

顶部横向选项卡，选中项加粗 + 底部指示条居中滑动。列表项固定读 `label` 字段展示，`v-model` 绑的是**下标索引**（不是业务值）。

| 属性          | 类型   | 默认值 | 说明                                                               |
| ------------- | ------ | ------ | ------------------------------------------------------------------ |
| list          | any[]  | []     | 选项数组，项约定 `{ label, value }`；`value` 供业务侧 @change 取用 |
| modelValue    | number | 0      | 当前选中项**索引**，配 `v-model`                                   |
| height        | number | 30     | 选项卡高度，**单位 px**（不是 rpx）                                |
| fontSize      | number | 32     | 文字大小，单位 rpx                                                 |
| swiperWidth   | string | '100%' | 选项卡容器宽度（作用在内部 scroll-view 上）                        |
| activeColor   | string | ''     | 选中文字色，空则取主题 primary                                     |
| inactiveColor | string | ''     | 未选中文字色，空则取主题主文本色                                   |
| barWidth      | number | 60     | 底部指示条宽度，单位 rpx                                           |
| barHeight     | number | 6      | 底部指示条高度，单位 rpx                                           |
| barColor      | string | ''     | 指示条颜色，空则取主题 primary                                     |
| gutter        | number | 40     | 选项卡间距（左右各 gutter/2），单位 rpx                            |
| bgColor       | string | ''     | 背景色，空则取主题白色                                             |
| zIndex        | number | 1      | 组件层级                                                           |

事件：`@change` 携带 `{ index, data }`（`data` 是 list 里的原始项）。实例方法：`select(index)`。

```html
<!-- 对齐 pages/online/index.uvue：吸在 hs-screen 头部插槽 -->
<hs-screen
	title="在线问诊"
	refresher-enabled
	@scrolltolower="loadMore"
>
	<template #header>
		<hs-tabs
			:list="statusTabs"
			:height="44"
			@change="changeStatus"
		/>
	</template>
</hs-screen>
```

```ts
const statusTabs = [
	{ label: "全部", value: -1 },
	{ label: "待接诊", value: TREATMENT_STATUS.PDZ },
	{ label: "进行中", value: TREATMENT_STATUS.WZZ }
];

// 不需要 v-model 时只接 @change 即可（内部自己维护高亮）
const changeStatus = (payload: { index: number; data: any }) => {
	const status = payload.data.value; // 业务筛选值
	loadData("refresh", status);
};
```

> 注意：① `height` 是 px，`fontSize` / `barWidth` / `barHeight` / `gutter` 是 rpx，单位不统一，别混；② 组件**只在初始化时**读 `props.modelValue`，之后外部改 v-model 不会重新高亮（没有 watch）——需要代码驱动切换时用 ref 调 `select(index)`；③ list 为空时不渲染任何项与指示条，但根节点仍按 `height` 占位（`hs-tabs--empty` 类目前无对应样式，属预留），空列表场景建议外部 v-if 遮住。

## hs-select 下拉选择

原生 `picker`（底部滚轮）封装：右侧展示值 + 可选清空（×）+ 箭头。放在 `hs-form-item` 内时，选择后会**自动触发该项校验**（与 hs-input 一致）。

| 属性        | 类型    | 默认值   | 说明                                     |
| ----------- | ------- | -------- | ---------------------------------------- |
| modelValue  | any     | ''       | 选中值（存的是 `labelValue` 字段的值）   |
| options     | any[]   | []       | 选项数组，后端原始对象即可，无需预映射   |
| labelText   | string  | 'label'  | 展示字段名（如 dict_child_name）         |
| labelValue  | string  | 'value'  | 值字段名（如 dict_child_name / id）      |
| clearable   | boolean | true     | 是否显示右侧清空按钮（×）                |
| showGuide   | boolean | true     | 是否显示右侧箭头（展开时旋转 90°）       |
| showCustom  | boolean | true     | 是否用内置触发器；false 时改渲染默认插槽 |
| placeholder | string  | '请选择' | 未选中时的占位文案                       |
| disabled    | boolean | false    | 禁用（降透明度、不响应）                 |

事件：`@change`（携带选中值）。实例方法：`clear()`、`getValue()`。

```html
<!-- 对齐 page_room/prescribe/index.uvue：字典下拉，右侧对齐 -->
<hs-select
	v-model="overallUseMethod"
	:options="dictOptions('chinese_medicine_usage')"
	labelText="dict_child_name"
	labelValue="dict_child_name"
	:clearable="false"
	class="flex-1 justify-end"
/>

<!-- 自定义触发器：show-custom=false 时默认插槽接管展示，拿到 value/show -->
<hs-select
	v-model="drugDraft.factory_id"
	:options="factoryOptions"
	labelText="name"
	:show-custom="false"
>
	<template #default="{ value, show }">
		<text class="text-28 text-main">{{ value || '请选择厂家' }}</text>
		<text class="ml-8 text-24 text-sub">{{ show ? '收起' : '展开' }}</text>
	</template>
</hs-select>
```

> 注意：① v-model 的值在 options 里匹配不到时，触发器直接回显 `modelValue` 原值（不是空）；② `clearable` 清空后 emit 的是空字符串 `""`；③ `showCustom=false` 时清空按钮和箭头都不再渲染，交互完全由插槽内容决定。

## hs-radio 单选组

基于原生 `radio-group`，选中色默认主题 primary；选项项固定读 `label` / `value` 两个字段（不支持改字段名）。

| 属性       | 类型    | 默认值 | 说明                                  |
| ---------- | ------- | ------ | ------------------------------------- |
| modelValue | any     | ''     | 当前选中值（对应选项的 `value`）      |
| options    | any[]   | []     | 选项数组，项固定为 `{ label, value }` |
| color      | string  | ''     | 选中配色，空则取主题 primary          |
| disabled   | boolean | false  | 禁用全部选项（文字转禁用色）          |

事件：`@change`（携带选中值）。放在 `hs-form-item` 内时，切换后自动触发该项校验。

```html
<hs-form-item
	label="性别"
	prop="sex"
>
	<hs-radio
		v-model="formData.sex"
		:options="sexOptions"
	/>
</hs-form-item>
```

```ts
const formData = reactive({ sex: "1" });
const sexOptions = [
	{ label: "男", value: "1" },
	{ label: "女", value: "2" }
];
```

> 注意：`value` 比较用的是 `==`（字符串/数字宽松相等），所以后端给数字 1、页面给字符串 "1" 也能匹配上；反之需要严格区分时请在 options 里统一类型。

## hs-number-box 数量步进器

左侧 − / 中间输入框 / 右侧 +，默认尺寸固定 180rpx × 50rpx，需要改宽高用 class 覆盖。放在 `hs-form-item` 内时，commit 后自动触发该项校验。

| 属性       | 类型    | 默认值           | 说明                             |
| ---------- | ------- | ---------------- | -------------------------------- |
| modelValue | number  | 0                | 当前数值                         |
| min        | number  | 0                | 最小值（到达时 − 置灰不可点）    |
| max        | number  | Number.MAX_VALUE | 最大值（到达时 + 置灰不可点）    |
| step       | number  | 1                | 每次增减的步长（≤ 0 时回退为 1） |
| disabled   | boolean | false            | 禁用（整体降透明度）             |

事件：`@change`（携带归一后的数值）。实例方法：`setValue(n)`、`getValue()`。

```html
<!-- 对齐 page_room/prescribe/index.uvue：默认 1 起、受库存上限约束 -->
<hs-number-box
	v-model="drugDraft.commodity_num"
	:min="1"
	:max="maxQuantity(drugDraft)"
	class="ml-auto"
/>
```

```ts
const boxRef = ref<HsNumberBoxComponentPublicInstance | null>(null);
boxRef.value?.setValue(3);
boxRef.value?.getValue();
```

> 行为约定：① 点 +/− 后会**对齐到 `min + n*step` 网格**（避免 0.1 误差累积）；② 输入框允许临时清空/乱输，**失焦才 commit**，空值或非数字回落到 `min`；③ `modelValue` 必须是 `number`，绑到字符串字段上会被当 0/NaN 处理。

## hs-more 加载更多

列表底部状态条，居中 26rpx 次要色文字，配合 `useLoadData` 的状态字段使用。

| 属性 | 类型   | 默认值   | 说明                                                   |
| ---- | ------ | -------- | ------------------------------------------------------ |
| type | string | 'nomore' | `more` = 「正在加载中」；`nomore` = 「没有更多数据了」 |

```html
<!-- 对齐 pages/online、pages/record、pages/askorder、pages/user/appraise -->
<hs-more
	v-if="state.loading"
	type="more"
/>
<hs-more
	v-else
	:type="state.loadingType"
/>
```

> `state.loading` / `state.loadingType`（`"more" | "nomore"`）由 `hook/load-data.uts` 的 `useLoadData` 维护，不需要页面自己算。

## hs-dialog 弹窗

基于官方 `page-container` 封装。**默认插槽 = 触发元素**（点它自动打开，el-popover 风格），**#content 插槽 = 弹窗内容**；也可不写触发插槽，纯 ref 命令式开关。

| 属性                | 类型    | 默认值   | 说明                                 |
| ------------------- | ------- | -------- | ------------------------------------ |
| modelValue          | boolean | false    | v-model 双向绑定显隐                 |
| position            | string  | 'bottom' | top / bottom / left / right / center |
| round               | boolean | false    | 弹出层圆角                           |
| overlay             | boolean | true     | 是否显示遮罩                         |
| closeOnClickOverlay | boolean | false    | 点遮罩是否关闭                       |
| closeOnSlideDown    | boolean | false    | 下滑关闭（仅 bottom 生效）           |
| overlayStyle        | string  | ''       | 自定义遮罩样式                       |
| customStyle         | string  | ''       | 自定义弹出层样式                     |
| duration            | number  | 300      | 动画时长（ms）                       |
| zIndex              | number  | 100      | 层级                                 |

实例方法：`open(config?)`（可临时覆盖位置，如 `open({ position: 'center' })`）、`close()`（带离开动画）。

```html
<!-- 1. 触发插槽方式：点卡片打开，无需外部状态变量 -->
<hs-dialog
	v-model="visible"
	position="bottom"
	:round="true"
>
	<hs-card class="mt-12 mx-30 flex flex-col">
		<text class="text-30 fw-[700] text-[#12171C]">点击我打开弹窗</text>
	</hs-card>
	<template #content>
		<view class="flex flex-col bg-white w-[70%] rd-24 px-36 py-40">
			<text class="text-36 fw-[700] text-[#12171C]">提示</text>
			<text class="mt-20 text-26 text-[#7C90AB]">弹窗内容写在 #content 插槽里。</text>
			<hs-button
				class="mt-32"
				type="primary"
				@click="visible = false"
			>
				关闭
			</hs-button>
		</view>
	</template>
</hs-dialog>

<!-- 2. 命令式：无触发插槽，ref.open() 打开，可临时改位置 -->
<hs-dialog
	ref="dialogRef"
	v-model="dialogVisible"
	:close-on-click-overlay="true"
>
	<template #content>
		<view class="flex flex-col bg-white w-[70%] rd-24 px-36 py-40">
			<text class="text-32 fw-[700] text-[#12171C]">确定退出登录吗？</text>
			<view class="mt-32 flex flex-row">
				<hs-button
					class="flex-1"
					@click="dialogVisible = false"
				>
					取消
				</hs-button>
				<hs-button
					class="flex-1 ml-16"
					type="warn"
					@click="confirmLogout"
				>
					退出
				</hs-button>
			</view>
		</view>
	</template>
</hs-dialog>
```

```ts
const visible = ref(false);
const dialogRef = ref<HsDialogComponentPublicInstance | null>(null);
const dialogVisible = ref(false);

const openConfirm = () => {
	dialogRef.value?.open({ position: "center" });
};
```

> 遮罩机制：page-container 没有「点遮罩关闭」开关，组件通过 `overlay-style: pointer-events: none` 实现 `closeOnClickOverlay=false`——代价是**遮罩点击会穿透到下层页面**；设为 true 则遮罩正常吃事件并关闭弹窗。按场景选择。

## 组件开发规范（新增组件必读）

- 目录：`components/hs-xxx/hs-xxx.uvue`，easycom 自动注册。
- 主题（参考 el-button）：组件在自身 rootStyle（对象格式）里只定义自己需要的变量（`--hs-xxx-*`），值从 hsTheme/hsDarkTheme 色板取字面量（配合 themeStore.isDark），BEM 颜色一律 `var(--hs-xxx-*)`，不写死 hex；新增令牌先改 theme.js。themeStore 来自库内 `store/theme.uts`（宿主经 `@/uni_modules/hs-design/store/theme.uts` 引用，pinia，亮/暗响应式）。hs-form 无自身皮肤不注入主题变量；hs-input 仅注入 `--hs-input-text`（文字色，默认主文本色）；hs-dialog 弹层（page-container）内容节点挂全量 themeStore.themeStyle（插槽消费全局令牌且脱离根子树，防继承断）。
- 样式：BEM 手写 `<style>`——块 `.hs-xxx`、元素 `.hs-xxx__yyy`、状态/变体 `.hs-xxx--zzz`；只用单类与逗号分组选择器（ucss 不支持后代/子代/兄弟/伪类）。
- 只声明组件自身必要的样式属性，布局属性（margin/display 等）留给调用方原子类，避免优先级冲突。
- 字体类属性不继承，必须落在对应 `<text>` 的 class 上。
- 事件：需要异步 loading 等拦截逻辑时声明 `onClick` prop（参考 hs-button）；普通点击依赖单根 `@tap` 透传。
- 实例方法用 `defineExpose` 暴露；页面 ref 类型为 `HsXxxComponentPublicInstance`。
