# hs-md5

MD5 摘要 UTS 插件，输出 **32 位小写十六进制**。接口全平台统一为 `Md5Service.hash`，各平台用不同底层实现（Web 用纯 UTS 手写 RFC 1321、Android 用 JDK `MessageDigest`、iOS 用 Swift 混编 CommonCrypto、鸿蒙用 CryptoArchitectureKit）。

| 平台    | 支持 | 实现                                                    | 约束                      |
| ------- | ---- | ------------------------------------------------------- | ------------------------- |
| Android | 是   | `java.security.MessageDigest`（`index.uts` 直调）       | arm64-v8a / minSdk 24     |
| iOS     | 是   | Swift 混编类 `Md5BridgeHelper`（CommonCrypto）          | 仅 Swift 源码参与原生混编 |
| Web     | 是   | 纯 UTS 实现 RFC 1321（同步）                            | 无                        |
| 鸿蒙    | 是   | `@kit.CryptoArchitectureKit` + `@ohos.util` TextEncoder | 需 API 12+                |

无 npm 依赖、无额外权限。

## 快速开始

```ts
import { Md5Service } from "@/uni_modules/hs-md5";

Md5Service.hash("abc"); // "900150983cd24fb0d6963f7d28e17f72"
```

项目内真实用例（`utils/request.uts` 请求去重 key）：

```ts
import { Md5Service } from "@/uni_modules/hs-md5";

function buildRequestKey(method: string, url: string, requestData: any) {
	// 参数序列化后做 MD5，避免超长 key 占用内存；method|url 保留明文便于调试排查
	return method + "|" + url + "|" + Md5Service.hash(JSON.stringify(requestData));
}
```

## API

### Md5Service.hash(input: string | null): string

| 参数  | 类型           | 说明                                                   |
| ----- | -------------- | ------------------------------------------------------ |
| input | string \| null | 待摘要字符串，内部按 UTF-8 取字节；传 `null` 返回 `""` |
| 返回  | string         | 32 位小写十六进制摘要                                  |

## 注意事项

- **`null` 与 `""` 行为不同**：传 `null` 返回 `""`；传空字符串 `""` 会算出空串的标准 MD5（`d41d8cd98f00b204e9800998ecf8427e`）。interface 注释写的是「输入为空时返回空字符串」，但实现只判了 `null`，**别依赖注释**，需要「空输入返回空」时请调用方自己判空。
- **同步 API 是刻意的**：Web 端没有用 Web Crypto 的 `crypto.subtle.digest`，因为它只有异步接口，拿不到同步返回值（本插件的主要用途是同步计算请求去重 key）。因此 Web 端是手写 RFC 1321，改动时要保持同步语义。
- **鸿蒙分支会吞错**：`updateSync/digestSync` 失败（含设备 API 低于 12、算法不可用）时 catch 后返回 `""`，不抛异常；Android / iOS / Web 不吞错。
- **Android 两个 Kotlin 细节**：① UTS 的 `string` 没有 `getBytes`，必须先转 `java.lang.String` 再按 UTF-8 取字节；② Kotlin `Byte` 有符号，需 `+256` 归一为 0~255 再查十六进制表，否则负数会算出 `ffffffff` 类脏数据。
- **Android 只编 arm64-v8a**（`utssdk/app-android/config.json` 的 `abis`），且 `minSdkVersion 24`。
- **Web 的 K 表用有符号 32 位字面量硬编码**（大于 2^31 的项写成 `0x... - 0x100000000`），保证转译到 Kotlin 时不超 `Int` 范围；改动时不要换成无符号写法。
- `utssdk/unierror.uts` 仅为对齐插件结构保留：MD5 是纯计算函数，失败返回空串，**不抛 UniError**。
- **MD5 不是加密**：只用于去重 key、校验、签名占位，不要用于密码存储或任何安全边界。
