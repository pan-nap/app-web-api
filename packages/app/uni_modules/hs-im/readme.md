# hs-im

腾讯云 IM（TIM）即时通信 UTS 插件。当前只做 **C2C 单聊**：登录鉴权、文本/图片/视频/语音/自定义消息、发送结果回调、历史消息分页、会话列表、已读回执、撤回。

> 本文件按插件**实际实现**编写。早期版本 readme 列的是腾讯 IM 产品功能清单（`initSDK`、`createGroup`、好友关系链、离线推送等），这些能力本插件并未实现，已按代码重写，不要再照旧文档调用。

| 平台    | 实现程度 | 说明                                                                                                                         |
| ------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Android | 完整     | Kotlin 桥接 `IMBridge.kt` + `imsdk-plus:8.7.7201`（arm64-v8a，minSdk 24）                                                    |
| Web     | 完整     | `tim-js-sdk` + `tim-upload-plugin`（插件 package.json 未声明，需自行安装）；媒体消息参数收 `File` 对象                       |
| iOS     | 部分     | Swift 混编 `IMBridgeHelper.swift`（TencentCloudIM OC SDK）；缺会话列表 API、发送结果回调、`off*`、`getLastVideoSnapshotPath` |
| 鸿蒙    | 未实现   | `app-harmony/index.uts` 全部返回空值/`""`，历史消息回调 `"Harmony 未实现"`                                                   |

## 安装与依赖

1. 原生库（首次编译前跑一次，AAR 已存在会自动跳过）：

```bash
uni_modules/hs-im/scripts/init-libs.bat   # Windows
sh uni_modules/hs-im/scripts/init-libs.sh # macOS / Linux
```

产物：`utssdk/app-android/libs/imsdk-plus-8.7.7201.aar` + `libs/classes.jar`。

2. `utssdk/app-android/config.json` 已声明：

```json
{ "abis": ["arm64-v8a"], "minSdkVersion": 24, "dependencies": ["com.tencent.imsdk:imsdk-plus:8.7.7201"] }
```

3. `AndroidManifest.xml` 已声明 INTERNET、ACCESS_NETWORK_STATE、ACCESS_WIFI_STATE。

4. Web 端源码 `import TIM from "tim-js-sdk"` / `"tim-upload-plugin"`，**插件 package.json 未声明这两个 npm 依赖**，编译 Web 前需自行安装。

## 快速开始

```ts
import { IMService, IMStatusConst, MessageType } from "@/uni_modules/hs-im";
import type { ChatMessage, C2CConversation, IMLoginConfig } from "@/uni_modules/hs-im";

// 1. 先注册回调（必须在 login 之前，login 时可能立刻回报状态）
IMService.onLoginStatusChange((status: number) => {
	if (status === IMStatusConst.Connected) {
		currentUserId.value = IMService.getCurrentUserId();
	}
});
IMService.onMessageReceived((msg: ChatMessage) => {
	// msg.isSelf 表示是否自己发的
	messages.value.push(msg);
});
IMService.onMessageSendSuccess((tempMsgId: string, realMsgId: string) => {
	// 用 realMsgId 替换临时 id
});
IMService.onMessageSendFailed((tempMsgId: string, code: number, msg: string) => {
	// 标记本地消息发送失败
});
IMService.onError((code: number, msg: string) => {
	console.error("IM", code, msg);
});

// 2. 登录（无返回值；结果通过 onLoginStatusChange 回来）
const config: IMLoginConfig = {
	sdkAppId: credentials.SDKAppID,
	userId: credentials.userId,
	userSig: credentials.userSig
};
IMService.login(config);

// 3. 发消息：同步返回临时 msgId，失败返回 ""
const tempMsgId = IMService.sendTextMessage(peerUserId, "你好");
IMService.sendImageMessage(peerUserId, imagePath);
IMService.sendVoiceMessage(peerUserId, voicePath, 12); // 时长（秒）
IMService.sendVideoMessage(peerUserId, videoPath, videoType, duration, snapshotPath);
IMService.sendCustomMessage(peerUserId, JSON.stringify(data), "自定义消息", "");

// 4. 历史消息分页（lastMsgId 为空 = 最近一页）
IMService.getC2CMessageList(peerUserId, 20, "", (list: ChatMessage[], total: number, error: string) => {
	if (error.length) return;
	messages.value = list.concat(messages.value);
});

// 5. 已读
IMService.markC2CMessageAsRead(peerUserId);
IMService.sendMessageReadReceipts(unreadMsgIds);

// 6. 换账号 / 退出：先注销回调再 destroy
IMService.offLoginStatusChange();
IMService.offMessageReceived();
IMService.destroy();
```

项目内完整封装见 `store/im.uts`（store 侧维护会话列表、分页游标、临时消息替换）。

## 类型与常量

```ts
export class MessageType {
	static Text = 0;
	static Image = 1;
	static Video = 2;
	static Voice = 3;
	static Custom = 4;
}

export class IMStatusConst {
	static Disconnected = 0;
	static Connecting = 1;
	static Connected = 2;
}
```

`IMLoginConfig`：`sdkAppId: number`、`userId: string`、`userSig: string`。

`ChatMessage`：

| 字段      | 类型    | 说明                                          |
| --------- | ------- | --------------------------------------------- |
| msgId     | string  | 消息标识（发送成功前的临时 id 也是它）        |
| sender    | string  | 发送者用户标识                                |
| type      | number  | `MessageType` 之一                            |
| text      | string  | 文本内容或消息摘要（图片/语音显示占位文案）   |
| extra     | string  | 图片/语音/视频路径或自定义数据                |
| extension | string? | 消息扩展数据（如本项目存 `voiceDuration:12`） |
| timestamp | number  | 消息时间戳                                    |
| isSelf    | boolean | 是否自己发送                                  |

`C2CConversation`：`conversationId`（C2C 场景即对方 userId）、`avatar`、`nickname`、`lastMessage: ChatMessage`、`lastMessageTime`、`unreadCount`。

## API

方法右侧标注平台支持：**A**=Android、**W**=Web、**I**=iOS、**H**=鸿蒙。

回调注册（**单槽：同一回调后注册覆盖先注册**）：

| 方法                                                                                                                                                                                                            | 平台    | 说明                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------- |
| `onLoginStatusChange(cb)`                                                                                                                                                                                       | A W I H | 登录状态变化（H 为桩，不会触发）    |
| `onMessageReceived(cb)`                                                                                                                                                                                         | A W I H | 收到新消息                          |
| `onMessageRevoked(cb)`                                                                                                                                                                                          | A W I H | 消息被撤回，回调 msgId              |
| `onError(cb)`                                                                                                                                                                                                   | A W I H | 错误回调 `(code, msg)`              |
| `onMessageSendSuccess(cb)`                                                                                                                                                                                      | A W     | `(tempMsgId, realMsgId)`            |
| `onMessageSendFailed(cb)`                                                                                                                                                                                       | A W     | `(tempMsgId, code, msg)`            |
| `onC2CConversationChanged(cb)`                                                                                                                                                                                  | A W     | 会话（头像/昵称/最近消息/未读）变化 |
| `onC2CConversationRemoved(cb)`                                                                                                                                                                                  | A W     | 会话被删除                          |
| `offLoginStatusChange()` / `offMessageReceived()` / `offMessageRevoked()` / `offError()` / `offMessageSendSuccess()` / `offMessageSendFailed()` / `offC2CConversationChanged()` / `offC2CConversationRemoved()` | A W     | 注销对应回调                        |

登录与状态：

| 方法                 | 平台    | 返回    | 说明                                    |
| -------------------- | ------- | ------- | --------------------------------------- |
| `login(config)`      | A W I H | void    | 无返回值，结果走 `onLoginStatusChange`  |
| `logout()`           | A W I H | void    | 登出，状态置 Disconnected               |
| `destroy()`          | A W I H | void    | 销毁 SDK **并清空全部回调与已登录信息** |
| `getLoginStatus()`   | A W I H | number  | `IMStatusConst` 之一                    |
| `getCurrentUserId()` | A W I H | string  | 当前登录用户，未登录为 `""`             |
| `isLoggedIn()`       | A W I H | boolean | 是否已登录                              |

消息发送（同步返回临时 msgId，未登录返回 `""` 并触发一次 `onMessageSendFailed("", -1, "未登录")`）：

| 方法                                                                       | 平台    | 说明                                |
| -------------------------------------------------------------------------- | ------- | ----------------------------------- |
| `sendTextMessage(toUserId, text)`                                          | A W I H | 文本                                |
| `sendImageMessage(toUserId, imagePath)`                                    | A W I H | 图片（本机路径；Web 传 File 对象）  |
| `sendVideoMessage(toUserId, videoPath, videoType, duration, snapshotPath)` | A W I H | 视频 + 封面                         |
| `sendVoiceMessage(toUserId, voicePath, duration)`                          | A W I H | 语音，`duration` 单位秒             |
| `sendCustomMessage(toUserId, data, desc, extension)`                       | A W I H | 自定义消息（data 建议 JSON 字符串） |
| `getLastVideoSnapshotPath()`                                               | A W     | 最近一次视频消息的封面路径          |

消息与已读：

| 方法                                                  | 平台    | 说明                                                                  |
| ----------------------------------------------------- | ------- | --------------------------------------------------------------------- |
| `getC2CMessageList(peerUserId, count, lastMsgId, cb)` | A W I H | 历史消息分页；`cb(messages, total, error)`，`lastMsgId` 空 = 最近一页 |
| `loadMessages(peerUserId, count, cb)`                 | A W I H | 加载本地消息；`cb(messages, error)`                                   |
| `deleteMessage(msgId)`                                | A W I H | 删除本地消息，返回是否成功                                            |
| `revokeMessage(msgId)`                                | A W I H | 撤回消息，返回是否成功                                                |
| `markC2CMessageAsRead(userId)`                        | A W I H | 标记单聊已读                                                          |
| `markGroupMessageAsRead(groupId)`                     | A W I H | 标记群聊已读（接口保留，本插件无群组能力）                            |
| `sendMessageReadReceipts(msgIds)`                     | A W I H | 发送已读回执                                                          |

会话（仅 Android / Web）：

| 方法                                                             | 说明                             |
| ---------------------------------------------------------------- | -------------------------------- |
| `getC2CConversationList(cb)`                                     | `cb(conversations, error)`       |
| `updateC2CConversationProfile(conversationId, avatar, nickname)` | 更新会话头像与昵称，返回是否成功 |
| `deleteC2CConversation(conversationId)`                          | 删除会话，返回是否成功           |

## 注意事项

- **回调必须在 `login()` 之前注册**：`login()` 内部会立刻把状态置为 Connecting 并开始鉴权，回调注册晚了会漏掉首次状态与首条消息。
- **回调是全局单槽静态字段**（`_onMessageReceived = callback`），同一回调重复注册会覆盖；**不同页面各自注册会互相顶掉**，建议像本项目一样在 store 里统一注册一次，页面只读 store。
- **`destroy()` 会清空所有回调并重置登录信息**：换账号必须先 `destroy()` 再 `login()`，否则会残留上一账号的回调与状态（本项目 `store/im.uts` 在切换 userId 时先 destroy）。
- **发送是「乐观」的**：`sendXxxMessage` 同步返回临时 msgId，真正成功要等 `onMessageSendSuccess` 回调拿到 realMsgId 再替换本地消息 id；`onMessageSendFailed` 只给临时 id 与错误码。
- **未登录时发送不抛异常**：返回 `""` 并触发一次失败回调，业务侧要判断返回值，别把空 id 写进列表。
- **iOS / 鸿蒙实现不完整**：`onMessageSendSuccess/Failed`、`off*`、`getLastVideoSnapshotPath`、C2C 会话相关 API 在 iOS 分支不存在（项目 `store/im.uts` 用了这些方法，iOS 端未验证）；鸿蒙分支全部返回空值。业务代码要按平台兜住，不要假定「一套代码全平台可用」。
- **Web 端传参类型不同**：`sendImageMessage` / `sendVideoMessage` / `sendVoiceMessage` 在 Web 分支收的是 `File` 对象而不是路径字符串，跨端封装时要转换。
- **`markGroupMessageAsRead` 是保留接口**：本插件只做 C2C，群组能力没有实现，不要拿它当群聊功能用。
- **登录/发消息都是异步的**：`login()` 返回 void，别用「有没有返回值」判断是否成功；一切以 `onLoginStatusChange` 为准。
- 插件不做消息持久化与业务字段拼装：`text` / `extra` / `extension` 的含义由业务层约定（本项目用 `extra` 存语音 `路径|秒数`、`extension` 存 `voiceDuration:12`）。
