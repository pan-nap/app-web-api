const { spawn, spawnSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const { StringDecoder } = require("node:string_decoder");
const os = require("node:os");

const isMac = os.type() == "Darwin";

const cliPath = isMac ? "/Applications/HBuilderX.app/Contents/MacOS/cli" : "C:\\Program Files\\HBuilderX\\cli.exe";
const rawArgs = process.argv.slice(2);
const args = [];

for (let i = 0; i < rawArgs.length; i += 1) {
	const arg = rawArgs[i];

	if (arg === "--project" && rawArgs[i + 1] === ".") {
		args.push(arg, process.cwd());
		i += 1;
		continue;
	}
	args.push(arg);
}

if (!existsSync(cliPath)) {
	console.error(`HBuilderX CLI 不存在: ${cliPath}`);
	process.exit(1);
}

// cli.exe 只是 HBuilderX 的瘦客户端，launch/publish 等命令都要求主程序进程在运行，
// 否则会被「未检测到已打开的HBuilderX」拦下（5.38 实测：未启动时连 cli ver 都直接报此错）。
// 5.36+ 新增无头模式（cli 同目录 startup.ini 写 [General] HBUILDERX_CLI_HEADLESS=true），
// 也只是让主程序以无窗口后台进程运行，同样要先 cli open，故本段 open -> 轮询逻辑不可删；
// 且无头与 UI 二选一（启用后双击 HBuilderX.exe 也起不了界面），开发机不建议全局开启。
// 对齐 build-app.js 里 open -> user info 的做法：先查进程，已有 HBuilderX 在跑就直接跳过；
// 没有才执行 cli open，并轮询等待进程出现。
// user info 只是云打包的登录态检查，launch 走本地编译不依赖它，这里不重复带出来。
function isHBuilderRunning() {
	if (isMac) {
		const result = spawnSync("pgrep", ["-f", "HBuilderX.app/Contents/MacOS/HBuilderX"], { stdio: "ignore" });
		return !result.error && result.status === 0;
	}
	// tasklist 没有匹配进程时也会正常返回，按输出里是否含镜像名判断
	const result = spawnSync("tasklist", ["/FI", "IMAGENAME eq HBuilderX.exe", "/NH"], { encoding: "utf8" });
	return !result.error && /HBuilderX\.exe/i.test(result.stdout ?? "");
}

/** 同步休眠，避免为此引入依赖 */
function sleep(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** open 后 IDE 冷启动需要一段时间，轮询到进程出现为止；超时不阻断，让主命令自己报真实错误 */
function waitHBuilderReady(timeoutMs = 60_000, intervalMs = 1_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (isHBuilderRunning()) return true;
		sleep(intervalMs);
	}
	return false;
}

// 已在运行就不重复唤起，避免 cli open 把编辑器窗口拉到前台打断操作
let coldStarted = false;
if (args.length > 0 && args[0] !== "open" && !isHBuilderRunning()) {
	coldStarted = true;
	const openResult = spawnSync(cliPath, ["open"], {
		cwd: process.cwd(),
		stdio: "ignore"
	});
	if (openResult.error || (openResult.status ?? 1) !== 0) {
		console.error("cli open 未能启动 HBuilderX，继续执行原命令，失败请检查 HBuilderX 安装");
	} else if (!waitHBuilderReady()) {
		console.error("等待 HBuilderX 进程超时，继续执行原命令");
	}
}

// 进程出现 ≠ 命令可用：IDE 的 launch/publish 命令处理器注册滞后，
// 过早派发会报「未检测到已打开的HBuilderX」或「命令'xxx'不存在或缺少参数」。
// 冷启动和进程已在运行但仍在初始化（如刚手动打开 IDE）都会命中，统一限时重试；
// 真实参数错误重试后仍会以同样报错退出，只是延后暴露，不会吞掉。
const NOT_READY_RE = /未检测到已打开的HBuilderX|不存在或缺少参数/;
const RETRY_DEADLINE_MS = 60_000;
const RETRY_INTERVAL_MS = 2_000;

/** 实时回显输出，同时留一份尾部文本用于失败特征判断（launch 是常驻进程，不能等退出才回显） */
function runMain() {
	return new Promise((resolve) => {
		const child = spawn(cliPath, args, { cwd: process.cwd() });
		const outDecoder = new StringDecoder("utf8");
		const errDecoder = new StringDecoder("utf8");
		let tail = "";
		const collect = (text) => {
			tail = (tail + text).slice(-8192);
		};
		child.stdout.on("data", (chunk) => {
			collect(outDecoder.write(chunk));
			process.stdout.write(chunk);
		});
		child.stderr.on("data", (chunk) => {
			collect(errDecoder.write(chunk));
			process.stderr.write(chunk);
		});
		child.on("error", (error) => resolve({ status: 1, output: error.message }));
		child.on("close", (status) => resolve({ status: status ?? 1, output: tail }));
	});
}

const sleepAsync = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
	const deadline = Date.now() + RETRY_DEADLINE_MS;
	for (let attempt = 1; ; attempt += 1) {
		const { status, output } = await runMain();
		const notReady = NOT_READY_RE.test(output);
		if (!notReady) {
			process.exit(status);
		}
		if (Date.now() >= deadline) {
			// CLI 有时会把未就绪错误以 0 退出，不能继续当成功
			process.exit(status || 1);
		}
		console.error(`[hx] HBuilderX 尚未就绪（第 ${attempt} 次失败），${RETRY_INTERVAL_MS / 1000} 秒后重试`);
		await sleepAsync(RETRY_INTERVAL_MS);
	}
}

main();
