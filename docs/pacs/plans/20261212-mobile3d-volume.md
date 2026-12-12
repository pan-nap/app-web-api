# 移动端 3D 真体渲染方案（20261212-mobile3d-volume）

> 档位：**L2**（新增模块 + 改变接口与数据结构 + 跨前后端）｜ 状态：**阶段① 待确认**
> 总纲（唯一事实源）：[`../PACS开发清单.md`](../PACS开发清单.md) ｜ 改动流水：[`../变更台账.md`](../变更台账.md) ｜ 问题/坑点：[`pitfalls/references/pacs.md`](../../../.agents/skills/pitfalls/references/pacs.md)
> 上一方案：[`../mobile3d-plan.md`](../mobile3d-plan.md)（移动端 3D 阅片）。本方案推翻其 §6「后端 GLB 表面只做形态展示」的结论，GLB 链路转为兜底保留。

---

## 1. 总览与约束

**目标**：把 `/pacs-3d/glb` 从「GLB 表面网格」改为「后端出降采样 Uint8 体数据 + 前端 three.js 光线投射体渲染」，支持骨骼 / 软组织 / 血管 / MIP 四档传递函数与窗宽窗位，移动端可直接看到骨骼等内部结构。

**已拍板边界（明确不做）**：

- 只改 `/pacs-3d/glb` 页面与其专属后端接口/服务；不改 `views/pacs/mobile3d/index.vue`（Cornerstone 体渲染页）、`PacsDiagnosticWorkspace.vue`、`pacsVolumePresets.ts`。
- 不做 App `web-view` 接入（`mobile3d-plan.md` Step 2 仍待决策）。
- 不做 MPR / 测量 / 批注 / 分割，不承诺诊断级精度（沿用「形态展示」定位）。
- 质量档沿用现有两档语义（`normal` / `high`），不新增第三档。
- v1 不做 gzip 传输、不做分块渐进流式、不做 16-bit 体素（协议字段预留）。

**事实源 / 分层铁律**：

- 二进制契约（§2.1）是前后端唯一事实源，两端任一字段变更必须同步改两处并各补一条解析/编码单测。
- TF 唯一事实源是 [`packages/web/src/views/admin/pacs/pacsVolumePresets.ts`](../../../packages/web/src/views/admin/pacs/pacsVolumePresets.ts)（纯数据、无 cornerstone 依赖）；本方案只解析、不复制曲线数值。
- 体数据与预设解耦：后端缓存键只含 `quality`，预设与窗宽窗位全在 GPU 侧完成。
- `surfaceGeometry.js` / `PacsSurfaceService.js` / `surfaceStorage.js` / `pacsSurface.ts` 一律不改（现有回归基线）。

**坑点收口方式**：阶段④ 若发现新坑，按 `pitfalls` 规范分配 `P-<里程碑>-<NN>` 写入 `pacs.md`，本文与台账只引用 ID。

---

## 2. 变更清单（按文件）

### 2.1 前后端二进制契约（`PACSVOL1`，唯一事实源）

```
[0..7]    ASCII   "PACSVOL1"
[8..11]   uint32LE metaLength
[12..]    UTF-8 JSON meta
[..]      payload：dims[0]*dims[1]*dims[2] 字节，x 最快 → y → z 最慢
          （与 THREE.Data3DTexture(data, w, h, d) 的存储顺序一致）
```

meta 字段（除 `generatedAt` 外全部必填）：

```json
{
  "version": 1,
  "dtype": "u8",
  "dims": [128, 128, 226],
  "spacing": [2.8, 2.8, 3.4],
  "origin": [-178.6, 765.0, 205.4],
  "axisX": [-1, 0, 0],
  "axisY": [0, 0, -1],
  "axisZ": [0, 1, 0],
  "huMin": -1024,
  "huMax": 1600,
  "slices": 226,
  "steps": [4, 4, 1],
  "quality": "normal",
  "modality": "CT",
  "aggregate": "max",
  "generatedAt": "2026-12-12T00:00:00.000Z"
}
```

- `origin`：显示坐标系下 tex(0,0,0) **角点**（mm）。
- `axisX/Y/Z`：x/y/z 体素轴在显示坐标系下的单位向量。
- 显示变换沿用现有 `toGltfPositions` 语义：`toDisplay([x,y,z]) = [-x, z, -y]`（+Y 头侧、+Z 腹侧），页面 `VIEW_DIRECTION=(0,0,1)` 与 `fitCameraDistance` 不变。
- 方向来源：DICOM `ImageOrientationPatient` 前三位为行方向（x 索引方向）、后三位为列方向（y 索引方向）、法向 `normalize(cross(row, col))`；修掉现有 `toGltfPositions` 忽略 IOP 的隐患。
- 间距来源：x → `PixelSpacing[1]`（列间距）、y → `PixelSpacing[0]`（行间距）、z → 相邻层 IPP 距离（禁用 `SliceThickness`）。现有 `readSliceGeometry` 把 `spacing[0]` 命名为 `spacingX`，新模块自行读取 dataset，不复用该命名。
- 自校验：magic、`version===1`、`dims` 正整数、`payloadLength === dims 乘积`、`12 + metaLength + payloadLength === byteLength`，任一不符即抛错。

### 2.2 A 新增

| 文件                                                               | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/backend/src/services/pacs/volumeGeometry.js`             | 纯函数层：`VOLUME_QUALITY`（`normal{taretMm:3, maxVoxels:6e6}` / `high{2, 12e6}`）、`VOLUME_LIMITS`（`maxSlices:2000`、`maxEdge:256`、`huMin:-1024`、`huMax:1600`）、`VOLUME_MAGIC`；`planVolumeLayout(geometries, quality)`、`buildVolumeSamples(datasets, layout)`、`encodeVolumePackage(meta, data)`、`decodeVolumePackage(buffer)`、`VolumeFormatError`。复用 `./surfaceGeometry.js` 的 `parseDataset`/`readSliceGeometry`/`sortSlices`/`sliceSpacing`/`decodeSliceHu`/`SurfaceUnsupportedError`（只读引用） |
| `packages/backend/src/services/pacs/PacsVolumeWorker.js`           | 照 `PacsSurfaceWorker.js`：`run({buffers, quality})` → plan → samples → encode → `postMessage({ok, buffer, stats}, [arrayBuffer])`；错误回传 `{ok:false,name,message}`                                                                                                                                                                                                                                                                                                                                           |
| `packages/backend/src/utils/volumeStorage.js`                      | 独立存储层：`volumeRoot`（`PACS_VOLUME_DIR` 或 `uploads/pacs_volume[_test]`）、`volumeRelPath`（`study/series/volume-${quality}.pacsv`）、`.json` 统计旁文件、路径越界校验、临时文件 + rename 原子写                                                                                                                                                                                                                                                                                                             |
| `packages/backend/src/services/PacsVolumeService.js`               | 编排：`resolveVolumeOptions`（`Object.hasOwn` 白名单，默认 `normal`）、`mapLimit(6)` 取原始字节、`runWorker`（120s 超时 + 单次结算 + `terminate`）、磁盘缓存、`inflight` 键 `${study}/${series}/${quality}`（不含 preset）、失败回退旧缓存、`invalidateSeriesVolume`                                                                                                                                                                                                                                             |
| `packages/backend/src/controllers/pacsController/volume.js`        | `GET /studies/:studyUid/series/:seriesUid/volume`：`application/octet-stream`、`Content-Length`、`Cache-Control: private,no-store`、`X-Volume-Cache`/`X-Volume-Dims`/`X-Volume-Bytes`/`X-Volume-Build-Ms`；错误映射 404/415/500 同 `surface.js`                                                                                                                                                                                                                                                                  |
| `packages/backend/__tests__/pacsVolume.test.js`                    | 纯函数 + e2e，复用 `fixtures/volumeDicom.js` 与 `helpers/pacsDb.js`，独立 username/UID root 与清理                                                                                                                                                                                                                                                                                                                                                                                                               |
| `packages/web/src/stores/pacsVolume.ts`                            | 契约层（无 three）：`VolumePreset`/`VolumeQuality`、`VOLUME_PRESET_OPTIONS`（label/hint 从 `pacsVolumePresets.ts` 派生）、`resolveVolumePreset`/`resolveVolumeQuality`、`parseVolumeQuery`、`isVolumePackage`、`parseVolumePackage`、`computeDisplayBox`                                                                                                                                                                                                                                                         |
| `packages/web/src/views/pacs/mobile3d/volumeLut.ts`                | `buildVolumeLut(presetId, {huMin,huMax,center,width}, size=256)`：解析 `colorTransfer`/`scalarOpacity` 字符串 → RGBA `Uint8Array(1024)`；默认 domain 取 `[huMin,huMax]`（等价不做窗变换）；`clampWindow`                                                                                                                                                                                                                                                                                                         |
| `packages/web/src/views/pacs/mobile3d/volumeShader.ts`             | `VOLUME_VERTEX_SHADER` / `VOLUME_FRAGMENT_SHADER`（three 自动注入 `#version 300 es`，已核实 `three.module.js:6744`）：slab 求交、起始抖动、前向 α 合成 + `a>0.97` 早停、MIP 分支、首命中单次梯度光照                                                                                                                                                                                                                                                                                                             |
| `packages/web/src/views/pacs/mobile3d/volumeRenderer.ts`           | `createVolumeObject({meta,data,lut,window,stepScale})` → `{object,setLut,setWindow,setStepScale,setMode,dispose}`：`Data3DTexture`（`RedFormat`/`UnsignedByteType`/`LinearFilter`/`ClampToEdge`/`generateMipmaps=false`/`unpackAlignment=1`）、`ShaderMaterial`（`BackSide`/`depthWrite:false`）、`mesh.matrix = worldFromTex`                                                                                                                                                                                   |
| `packages/web/src/views/pacs/mobile3d/volume.vue`                  | 由 `glb.vue` 重写（见 2.3），保留 bootstrap/teardown/KeepAlive/相机/序列/错误骨架，替换加载与渲染核心；新增四档预设与窗宽窗位滑杆                                                                                                                                                                                                                                                                                                                                                                                |
| `packages/web/src/stores/__tests__/pacsVolume.spec.ts`             | 容器解析（合法/截断/脏 magic/dims 非正/长度不符）、`computeDisplayBox` 的 x 取反、preset/quality 回退、`parseVolumeQuery`                                                                                                                                                                                                                                                                                                                                                                                        |
| `packages/web/src/views/pacs/mobile3d/__tests__/volumeLut.spec.ts` | LUT 长度 1024；骨骼档 <260HU α=0、600HU≈0.55；血管档 >460HU α=0；MIP 复用骨骼色；窗宽收窄后有效区间变窄                                                                                                                                                                                                                                                                                                                                                                                                          |

### 2.3 B 修改

| 文件                                                          | 改前 → 改后                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/backend/src/routes/pacs.js`                         | 只有 `/surface` 路由 → 在其后新增 `/volume` 路由（`auditLog('volume.view','study',{idParam:'studyUid'})` + `authMiddleware` + `wrap`）；`/surface` 路由加 `// @deprecated 移动端已改用 /volume 真体渲染` 注释，行为不变                                                                       |
| `packages/web/src/views/pacs/mobile3d/glb.vue` → `volume.vue` | GLB 加载 + `GLTFLoader` + `countTriangles` → 体数据加载 + `Data3DTexture` 光线投射；预设切换从「重新请求」改为「只换 LUT」；渲染器 `antialias:false`、`pixelRatio=1`、按需渲染；`git mv` 保留历史                                                                                             |
| `packages/web/src/stores/pacs.ts`                             | 只有 `getSeriesSurface` → 追加 `getSeriesVolume(studyUid, seriesUid, {quality, refresh})` 并加入返回对象（`responseType:'blob'` + `blob.arrayBuffer()` + `timeout:180_000` + `isVolumePackage` 校验失败时用 `parseSurfaceError(blob.text())`）；`getSeriesSurface` 原样保留并标 `@deprecated` |
| `packages/web/src/router/route.ts`                            | `/pacs-3d/glb` 的 `component` 指向 `glb.vue` → `volume.vue`，`meta.title` 改「移动三维体渲染」；`path` 与 `name` 不变（外部链接/WebView 入口兼容）                                                                                                                                            |
| `docs/pacs/PACS开发清单.md`                                   | §5 P4 条目新增本条；L210 GLB 条目补注「已由 /volume 体渲染取代」；§6 进度同步                                                                                                                                                                                                                 |
| `docs/pacs/变更台账.md`                                       | 追加 L2 一行，指针指向本文件                                                                                                                                                                                                                                                                  |
| `docs/pacs/plans/README.md`                                   | 方案目录表新增本文件行（档位 L2）                                                                                                                                                                                                                                                             |
| `docs/pacs/mobile3d-plan.md`                                  | §6 注明「GLB 丢内部结构」结论被本方案推翻；§7 新增待办项指针                                                                                                                                                                                                                                  |

### 2.4 C 不做（保持不变，作为回归基线）

- `packages/backend/src/services/pacs/surfaceGeometry.js`、`surfaceGlb.js`、`PacsSurfaceWorker.js`、`PacsSurfaceService.js`、`utils/surfaceStorage.js`、`controllers/pacsController/surface.js` 与 `/surface` 路由（作为唯一回滚路径保留，实测达标后再单独 L1 清理）。
- `packages/web/src/stores/pacsSurface.ts`（`mobile3d/index.vue` 仍依赖其 `describeError`）。
- `packages/web/src/views/pacs/mobile3d/index.vue`、`views/admin/pacs/PacsDiagnosticWorkspace.vue`、`views/admin/pacs/pacsVolumePresets.ts`、`pacsVolumeQuality.ts`。
- `packages/app/**`（App 接入不在本期）。
- 不新增任何 npm 依赖（`three@0.187.0`、`dicom-parser`、`worker_threads`、Node `zlib` 均为既有）。

---

## 3. 实施顺序与依赖

| Step        | 内容                                                                                                             | 依赖           | 产出/准出                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------ |
| **Step 0**  | 阶段① 文档落盘：本文件 + 清单/台账/plans 索引登记                                                                | —              | 文档齐备 + 用户明确确认（未确认不得进入 Step 1） |
| **Step 1**  | `volumeGeometry.js`：常量、`planVolumeLayout`、`buildVolumeSamples`、`encodeVolumePackage`/`decodeVolumePackage` | Step 0         | 纯函数可 node 直跑自检；契约与 §2.1 逐字段一致   |
| **Step 2**  | `PacsVolumeWorker.js` + `volumeStorage.js`                                                                       | Step 1         | worker 单次消息可回传二进制；缓存路径越界校验    |
| **Step 3**  | `PacsVolumeService.js`（编排/缓存/去重/超时/回退）                                                               | Step 2         | 同一 `quality` 并发只重建一次；命中缓存不重算    |
| **Step 4**  | `controllers/pacsController/volume.js` + `routes/pacs.js` 接入                                                   | Step 3         | `curl` 可取到 `PACSVOL1` 字节 + 诊断头           |
| **Step 5**  | 后端测试 `pacsVolume.test.js`                                                                                    | Step 1–4       | 纯函数 + e2e 全绿（逐文件单跑）                  |
| **Step 6**  | 前端契约层 `pacsVolume.ts` + `pacs.ts#getSeriesVolume`                                                           | Step 4（接口） | `type-check` 通过；解析纯函数单测绿              |
| **Step 7**  | `volumeLut.ts`（TF → LUT）                                                                                       | Step 6         | LUT 单测绿；骨骼/血管档阈值符合桌面端曲线        |
| **Step 8**  | `volumeShader.ts` + `volumeRenderer.ts`                                                                          | Step 6、7      | 页面外可独立构建纹理与材质（浏览器手测）         |
| **Step 9**  | `volume.vue` 重写 + 四档预设 + 窗宽窗位 + 交互降采样 + 上下文恢复                                                | Step 8         | 浏览器四档可用、切档零请求                       |
| **Step 10** | `router/route.ts` 组件切换                                                                                       | Step 9         | `/pacs-3d/glb` 打开新页面，`name`/`path` 不变    |
| **Step 11** | 前端测试 `pacsVolume.spec.ts`、`volumeLut.spec.ts`                                                               | Step 6–9       | 新增 2 个 spec 全绿，原 16 个 spec 无回归        |
| **Step 12** | 阶段④ 收口：清单 §5/§6 回填、台账「验证结果」更新、坑点沉淀、环境指纹                                            | 全部           | 见 §7                                            |

**执行顺序约束**：Step 1 的契约先定，Step 6 才能写解析；Step 3 之前不得动 `routes/pacs.js`（避免半成品路由暴露）。

---

## 4. 验证方式

| 范围         | 命令 / 动作                                                                                 | 通过标准                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 后端单测     | `cd packages/backend && node test-runner.js __tests__/pacsVolume.test.js`                   | 全绿（**禁止全量套件**，见 BUG-005）                                                                                                                                   |
| 后端接口     | `curl -H "Authorization: Bearer <jwt>" ".../series/<uid>/volume?quality=normal" -o v.pacsv` | 头 8 字节 `PACSVOL1`；`meta.dims` 合法；`payload` 长度 = dims 乘积；二次请求 `X-Volume-Cache: HIT` 且字节一致                                                          |
| 静态检查     | `pnpm --filter hs-sf-web type-check`                                                        | 无新增 error                                                                                                                                                           |
| 前端单测     | `pnpm --filter hs-sf-web test:run`                                                          | 原 16 spec + 新增 2 spec 全绿                                                                                                                                          |
| 浏览器（H5） | `localhost:8090/pacs-3d/glb?studyUid=<226 层真实 CT>#token=<jwt>`，手机纵向视口             | 骨骼档见椎体/肋骨；软组织档见皮肤轮廓；血管档骨消失；MIP 边缘锐利；窗宽窗位生效；单指旋转 / 双指缩放流畅；切四档预设 Network 面板 `/volume` 请求数为 0；控制台 0 error |
| 资源核对     | DevTools Performance / `renderer.info.memory.textures`                                      | normal 档体数据约 3.7MB、high 约 6.6MB（以 226×512²@0.7/3.4mm 计）；纹理字节与体数据一致                                                                               |
| 上下文恢复   | 切后台再回前台 / 触发 `WEBGL_lose_context`                                                  | 纹理重建成功、画面与丢失前一致、不重新下载                                                                                                                             |
| 回归守卫     | `git diff --stat`                                                                           | `surfaceGeometry.js`、`PacsSurfaceService.js`、`surfaceStorage.js`、`pacsSurface.ts`、`mobile3d/index.vue`、`PacsDiagnosticWorkspace.vue` 必须 0 变更                  |
| 回滚演练     | `git checkout -- packages/web/src/views/pacs/mobile3d/volume.vue` 并落回路由组件            | 旧 GLB 页面与 `/surface` 完整可用                                                                                                                                      |

**环境指纹**（每条验证记录都要带）：commit sha / Node 版本 / OS / 浏览器版本 / 执行时间。

---

## 5. 关键风险与缓解

| 风险                                    | 影响                   | 缓解                                                                                                                                                        |
| --------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8-bit 量化条带（骨窗、血管带边缘）      | 视觉颗粒感被误判为回退 | 量化域 `[-1024,1600]`（约 10HU/级）+ 起始抖动 + 线性过滤；`dtype` 字段预留 16-bit 升级；验收用骨窗三档截图对照                                              |
| 坐标系/左右镜像                         | 读片方向错误           | 单测锁「球心在患者左侧 → 显示 x 为负」；首帧目检主动脉弓在左、肝脏在右                                                                                      |
| `PixelSpacing` 行列顺序                 | 各向异性序列被拉伸     | 新模块显式取 `PixelSpacing[0]=行/y`、`[1]=列/x`，并用非对称间距体模单测锁定                                                                                 |
| WebGL2 / 3D 纹理限制                    | 页面白屏               | three r187 本身要求 WebGL2，沿用现有 renderer 创建 try/catch 文案；后端 `maxEdge=256` 对齐 `MAX_3D_TEXTURE_SIZE` 规范最小保证                               |
| 弱 GPU 帧率不足                         | 拖拽卡顿               | `pixelRatio=1`、`antialias:false`、按需渲染（`controls.update()` 返回 true 才续帧）、交互步长 ×2.5、`a>0.97` 早停、帧耗时 >33ms 自适应加步长；默认 `normal` |
| 后端冷建耗时/内存                       | 首屏慢、长稳风险       | 沿用并发 6 + transferable + worker；体数据 3.7/6.6MB；不引入网格中间态                                                                                      |
| 压缩/封装传输语法、层数不足、尺寸不一致 | 重建失败               | 复用 `decodeSliceHu`/`buildField` 既有报错，映射 415 并保留可读中文文案                                                                                     |
| 旧 `/surface` 变死代码                  | 维护成本               | 注释标 `@deprecated`，手机实测达标后单独立 L1 清理（含 `getSeriesSurface` 与 `isosurface`/`@gltf-transform` 依赖）                                          |
| 测试污染共享影像库                      | 影响他人环境           | 新测试独用 username/UID root，`afterAll` 删 study 与 `uploads/pacs_volume_test`；逐文件单跑                                                                 |
| 文档与实际漂移                          | 事实源失真             | 接口字段以 §2.1 为唯一事实源；Step 12 必须回填清单 §5/§6 与台账验证结果                                                                                     |

---

## 6. 已拒绝的备选方案

| 方案                                                           | 拒绝理由                                                                                                       |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 多层 GLB（体表/骨骼/血管分层 + 前端剖切平面）                  | 能满足「看见骨」，但仍是空壳、无法调窗、多壳透明排序不稳，且每个预设要独立重建                                 |
| 只修现有 `bone` 预设（阈值/连通域/材质）                       | 仍无内部结构与窗宽窗位，不满足「看到骨骼层面」的诉求                                                           |
| Uint16 体数据                                                  | 体积与显存翻倍（7.4/13.2MB），移动端流量与显存不值；以 `dtype` 预留升级路径                                    |
| 固定 128 字节头（非 JSON meta）                                | 两端手工对齐字节布局易漂移，扩展需改版本号；JSON meta 自描述、可校验、开销 <1KB                                |
| 各向同性 `maxEdge` 降采样                                      | 0.7×3.4mm 序列会被压到 4.8mm 体素，骨皮质丢失；改为「物理体素目标 + 各轴取整步长」                             |
| 分块渐进流式（先粗后细）                                       | 协议与前端状态机复杂度高，收益在当前 3.7/6.6MB 体量下不明显，推迟 v2                                           |
| 响应 gzip                                                      | Koa 无全局压缩、错误体处理复杂；先实测 3.7MB 链路，必要时再加 `Content-Encoding`（浏览器透明解压，前端零改动） |
| 删除 `/surface` GLB 链路与 `isosurface`/`@gltf-transform` 依赖 | 丧失唯一回滚路径；手机实测达标后再单独立 L1 清理                                                               |
| 前端 Cornerstone 体渲染 / 后端转盘 PNG                         | 既有结论（118MB 纹理 20-40s；PNG 只能水平切帧），不重复评估                                                    |

---

## 7. 完成状态

> 2026-12-12 收口。浏览器证据见 `.vite/vol-0*.png`；偏差集中在实现细节，未改变 §2 契约。

| Step                     | 状态 | 证据 / 偏差                                                                                                                                   |
| ------------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Step 0 文档落盘          | 完成 | 本文件 + 清单/台账/plans 索引；`check-doc-paths.mjs` 91 条引用全部存在                                                                        |
| Step 1 体数据纯函数      | 完成 | `volumeGeometry.js`；偏差：`planVolumeLayout(datasets, quality)` 而非 `geometries`（需读 DICOM 尺寸/间距，不能只传几何）                      |
| Step 2 worker + 存储     | 完成 | `PacsVolumeWorker.js`、`utils/volumeStorage.js`（`volume-${quality}.pacsv`）                                                                  |
| Step 3 编排服务          | 完成 | `PacsVolumeService.js`；缓存键只含 study/series/quality，切预设零重建                                                                         |
| Step 4 控制器 + 路由     | 完成 | `/volume` + 诊断头；`/surface` 标 `@deprecated`                                                                                               |
| Step 5 后端测试          | 完成 | `pacsVolume.test.js` 14/14（含新增「high 不劣于 normal」守卫）；`pacsSurface.test.js` 17/17 回归通过                                          |
| Step 6 前端契约 + store  | 完成 | `pacsVolume.ts`、`pacs.ts#getSeriesVolume`；`noUncheckedIndexedAccess` 下改用元组解构                                                         |
| Step 7 TF → LUT          | 完成 | `volumeLut.ts` + `windowScalarRange`；偏差：LUT 恒定全域，窗宽窗位只改 shader 采样区间（原计划允许按窗重建 LUT，会让 shader 坐标错位）        |
| Step 8 shader + renderer | 完成 | `volumeShader.ts` / `volumeRenderer.ts`（类封装，非计划的 `createVolumeObject` 工厂）；偏差：不传 `glslVersion`，由 three 注入 `pc_fragColor` |
| Step 9 页面重写          | 完成 | `volume.vue`：四档 + 标准/精细 + 窗宽窗位 + 按需渲染；浏览器实测 171×171×99 与 256×256×99 两档均正常                                          |
| Step 10 路由切换         | 完成 | `route.ts` 指向 `volume.vue`，`path`/`name` 不变；偏差：沙箱禁用 `git mv`，改为新建 + 删除，git 记为 delete+add                               |
| Step 11 前端测试         | 完成 | 新增 2 spec / 28 用例；全量 18 spec / 146 用例通过；`vue-tsc --build --force` 无 error                                                        |
| Step 12 收口             | 完成 | 清单 §5/§6、台账、坑点 `P-P4-01~03`、环境指纹已回填                                                                                           |

**验证记录**（2026-12-12，Node v26.13.1 / Windows 26H2 / Chromium 视口 854×680）：

- 真实 198 层 CT（HN_P001）：normal 171×171×99 / 2.90MB / 434ms；high 256×256×99 / 6.49MB / 525ms；二次请求 `X-Volume-Cache: HIT` 且字节一致。
- 浏览器：骨骼档见颅骨/下颌/颈椎/锁骨/肋骨；软组织档见皮肤轮廓；血管档平扫只剩钙化噪点（符合预设注释）；MIP 边缘锐利；窗位 800/窗宽 400 后软组织完全剔除；切四档 `/volume` 请求数恒为 1；控制台 0 error。

**待人工项**：手机真机（同网段访问 8090）实测帧率与内存；单指旋转/双指缩放与切后台恢复未做自动化拖拽验证，依赖 OrbitControls 标准行为；App `web-view` 接入（不在本期）。

### 7.1 后续修正（2026-12-12，交互流畅度）

验收后用户反馈「动画不是很流畅」，定位到四个独立问题，均只改 `volumeRenderer.ts`（不涉接口与样式）：

| 问题                                                                                           | 修法                                                                                                                        |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| rAF 重复调度：阻尼期 `controls.update()` 同步派发 `change`，句柄已被清零又排一帧，末尾再排一帧 | 收拢为单一入口 `scheduleFrame()`（靠 `this.raf` 幂等），tick 内不再直接 `requestAnimationFrame`；实测一帧回调数 46 → **1**  |
| 交互期只降采样数、不降像素数                                                                   | 交互期额外把内部绘制缓冲降到 0.6（canvas 的 CSS 尺寸由页面固定 100%，浏览器负责放大）；帧间隔连续 >28ms 时自适应再降至 0.45 |
| 松手瞬间跳回 160 步全质量，而阻尼还要跑约 55 帧                                                | `dampingFactor` 0.08 → 0.16；松手后先保持低质量，等相机实际静止（位移 < 包围盒 0.15%）再按 0.68→1.0 两级升清                |
| `OrbitControls` 的 `end` 在 `pointercancel`/手势被系统接管时不会发，页面会永久卡在低质量档     | 自己在 window 上计数 `pointerdown`/`pointerup`/`pointercancel`，归零才结束交互；双指缩放任一指仍在按不进升清                |

另将材质从 `NormalBlending` + `premultipliedAlpha` 改为 `NoBlending`（片元输出的本就是预乘色、背景恒黑），省掉整屏 alpha 混合与合成器透明通道开销。

**实测**（Chromium，canvas 524×680，真实 198 层 CT，合成指针事件驱动 40 帧拖拽）：修复前 21 帧/约 1s、p90 116ms、单帧最多 46 个 rAF 回调；修复后 78 个 rAF 回调 / 78 帧，mean 16.6ms、p90 17.0ms、**max 17.1ms、0 帧 >28ms**；松手 100ms 内画布回到 524 全分辨率；双指时任一指抬起仍保持交互档。截图 `.vite/vol-10-smooth-bone.png`、`.vite/vol-11-smooth-mip.png`；控制台 0 error/warn；`vue-tsc` 无 error、前端 18 spec / 146 用例全绿。坑点沉淀为 `P-P4-04`。
