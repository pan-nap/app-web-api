# hs-stomp

基于 `uni.connectSocket` 实现的 STOMP 1.2 客户端 UTS 插件，兼容 ActiveMQ 等消息中间件。纯 UTS 单文件（`utssdk/index.uts`），无原生库、无 npm 依赖、无权限。

插件已内置：握手与解析、心跳收发、入向数据判死、退避重连、重连后订阅恢复、按订阅 id 精确分发。

| 平台    | 支持   | 说明                                       |
| ------- | ------ | ------------------------------------------ |
| Android | 是     | 纯 UTS                                     |
| iOS     | 是     | 同上                                       |
| Web     | 是     | 浏览器原生 WebSocket                       |
| 鸿蒙    | 未声明 | `package.json` 的 platforms 未包含，未验证 |

## 快速开始

```ts
import { StompClient, StompMessage } from "@/uni_modules/hs-stomp";

const client = new StompClient();

const ok = await client.connect({
	host: "im.example.com",
	port: 443,
	protocol: "wss", // 默认 wss，可用 ws
	path: "/stomp", // 默认 /stomp
	login: userStore.info.userId,
	passcode: userStore.info.token
});
if (ok != true) {
	// 没收到 CONNECTED：连接被服务端关掉或握手超时，检查 stompUrl / 端口 / 账密
	return;
}

const subId = client.subscribe(
	"/topic/topic.destination.business",
	(msg: StompMessage) => {
		const payload = JSON.parse(msg.body);
	},
	{ selector: "selector_id='123'" }
);

client.send("/queue/xxx", JSON.stringify({ a: 1 }));
if (subId != null) client.unsubscribe(subId);
client.disconnect();
```

项目内真实用例见 `utils/stomp.uts`（全局单例 + 主题表 + 切前台自愈）。

## StompConfig

| 字段              | 类型   | 默认值     | 说明                                                                              |
| ----------------- | ------ | ---------- | --------------------------------------------------------------------------------- |
| host              | string | —          | 服务器 ip / 域名                                                                  |
| port              | number | —          | ws 端口                                                                           |
| protocol          | string | `"wss"`    | `ws` 或 `wss`                                                                     |
| path              | string | `"/stomp"` | 路径                                                                              |
| login             | string | —          | STOMP CONNECT 的 `login` 头                                                       |
| passcode          | string | —          | STOMP CONNECT 的 `passcode` 头                                                    |
| heartbeatIncoming | number | `4000`     | 接收心跳间隔（ms），同时决定判死阈值（3 倍且不低于 30000）；**传 0 关闭入向监督** |
| heartbeatOutgoing | number | `4000`     | 发送心跳间隔（ms）                                                                |
| heartbeatTimeout  | number | —          | 传正数则直接作为判死阈值（ms），覆盖上面按心跳推导的算法                          |

## 实例方法

| 方法                                          | 返回               | 说明                                                                                      |
| --------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------- |
| `connect(config)`                             | Promise\<boolean\> | 握手；收到 CONNECTED 结算 `true`，失败/超时/被服务端关掉一律结算 `false`，**不会 reject** |
| `isConnected()`                               | boolean            | 只代表「收到过 CONNECTED」，**不代表链路现在还活着**                                      |
| `checkAlive()`                                | void               | 切前台自愈：未连接则立即重连（清零退避）；仍标记已连接则延后 1.5s 按入向超时判死          |
| `subscribe(destination, onMessage, options?)` | string \| null     | 成功返回订阅 id（`sub-1`、`sub-2`…）；未连接返回 `null` 并打日志                          |
| `unsubscribe(subId)`                          | void               | 发 UNSUBSCRIBE 帧并从本地订阅表移除                                                       |
| `send(destination, body = "")`                | void               | 发 SEND 帧，固定 `content-type: application/json`；未连接时静默丢弃                       |
| `disconnect()`                                | void               | 发 DISCONNECT、关 socket、清空 config/订阅/缓冲，并阻止重连「复活」                       |

`SubscribeOptions`：

| 字段     | 类型           | 说明                                                                                                                |
| -------- | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| selector | string \| null | STOMP selector 表达式，服务端按**消息头/property**过滤（不看 JSON body），如 `selector_id='123'`；不传 = 收主题全量 |

## 内置行为（不需要业务层再实现）

- **心跳**：CONNECTED 之后按 `heartbeatOutgoing` 发纯换行帧，每次发送顺带做一次入向判死检查。
- **判死**：超过阈值没收到任何入向数据（**含服务端心跳的纯 EOL 帧**）就主动拆链重连。
- **重连退避**：5s 起步、每次翻倍、上限 30s；收到 CONNECTED 归零。
- **订阅恢复**：重连拿到 CONNECTED 后按原订阅记录重发 SUBSCRIBE（ActiveMQ 的新会话不携带旧订阅，实测不重发则一条都收不到）。
- **精确分发**：优先按 MESSAGE 帧的 `subscription` 头匹配订阅 id；服务端不带该头时才退回按 destination 匹配。这样同主题多 selector 的订阅不会互相串消息。
- **握手超时**：发 CONNECT 后 10s 没收到 CONNECTED，判失败并重连（防服务器半死、代理吞包导致永久卡在未连接）。
- **连接代数（connSeq）**：每次建连/拆链递增，旧 socket 的迟到 `onClose/onError` 会被忽略，避免「旧连接把新连接标成断开 → 多开一条 socket → 同主题双份消息」。
- **并发 connect**：新的 `connect()` 会把上一轮未结算的 Promise 以 `false` 结掉，不会让 `await` 永久挂住。

## 注意事项

- **切前台必须调 `checkAlive()`**。Android 切后台会冻结 JS 定时器，插件那个重连定时器根本不会跑，回来的实例看起来还在、链路其实已死、永远不重连。本项目在 `onAppShow` 里调它自愈。
- **不要在业务层再包一层重连**：插件内部已重连并恢复订阅，外层重复建连会开出两条链路，同一条消息会被处理两次。
- **切前台不要直接 `disconnect()` + 新建实例**：后台期间排队的入向帧会在恢复后被补投，先拆就丢了；`checkAlive()` 已按这个前提设计。
- **必须判断 connect 的返回值**。ActiveMQ 鉴权失败时不回 STOMP ERROR 帧、直接掉 WS，失败是通过 `onClose` 结算成 `false` 的，**不会抛异常**；只看有没有抛错会误判成功。
- **心跳是纯 EOL 帧**（不带 `\0`）。`handleData` 先剔除 buffer 开头的换行再按 `\0` 切帧，否则空闲超过一个心跳周期后到达的第一条消息会被当成空命令行静默丢弃（此坑已修，改代码时别破坏）。
- **`send` 不做排队**：未连接时直接丢弃，不报错；需要可靠投递请走「接口落库 + 订阅推送」或业务侧自己排队。
- **`disconnect()` 会置空 config**：这是刻意的，否则退出登录/换账号后定时器会把一条无订阅的僵尸连接「复活」（上层单例已置 null，插件会彻底脱管）。所以 `disconnect()` 后要重连必须重新 `connect(config)`。
- **`subscribe` 前必须已连接**：返回 `null` 时不要当成订阅成功继续往下走。
- selector / destination 拼错不会有本地报错（服务端不投递而已），排查要靠 broker 日志。
