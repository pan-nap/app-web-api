/**
 * Android 打包（wgt 热更包 / apk 云打包 / 自定义调试基座），不带其它参数
 *
 *   pnpm build:wgt                     → 版本号自动 +1 后打 wgt
 *   pnpm build:apk                     → 版本号自动 +1 后走 HBuilderX 云打包
 *   pnpm build:app-android:custom-base → 云打包自定义调试基座（不改版本、不产 dist）
 *   pnpm libs:install                  → 一键安装全部 UTS 插件的 Android 本地依赖（各插件 init-libs）
 *   pnpm libs:clean                    → 一键清理这些本地依赖
 *
 * 约定：
 *   1) 打包前清掉上一次的产物，release 目录下只会有本次的结果
 *   2) 三种打包都会先删 uni_modules/<插件>/utssdk/app-android/libs（云打包只读 config.json 的远程依赖，
 *      本地 jar / aar 留在包里既重复又拖慢上传，TRTC 的 aar 就有 40MB+）；
 *      本地真机编译前再执行 pnpm libs:install 装回来
 *   3) wgt / apk 打包成功才保留新版本号；失败会把 manifest.json 原样还原，不白占版本
 *   4) wgt / apk 产物与自动生成的 app_version.json 一起放进 dist/，清单里只有 changelog 需要手工补
 *   5) 云打包（蒸汽模式）不在本地落 apk，只在输出里给下载地址，脚本自己下到 dist/
 *   6) 自定义基座走同一个 pack，只是多传 --iscustom true，不进入发行流程
 */
const { execFileSync, spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MANIFEST_FILE = path.join(ROOT, "manifest.json");
/** UTS 插件的 Android 本地编译依赖（utssdk/app-android/libs）都由各插件的 init-libs 脚本生成 */
const UNI_MODULES_DIR = path.join(ROOT, "uni_modules");
const CONFIG_FILE = path.join(ROOT, "config.json");
const UNPACKAGE_DIR = path.join(ROOT, "unpackage");
const RELEASE_DIR = path.join(UNPACKAGE_DIR, "release");
/** cli publish wgt 总是同时导出 android 和 ios，产物分别在各自的子目录 */
const WGT_DIR = path.join(RELEASE_DIR, "app-android");
const IOS_WGT_DIR = path.join(RELEASE_DIR, "app-ios");
const APK_DIR = path.join(RELEASE_DIR, "apk");
const OUT_DIR = path.join(ROOT, "dist");
/** 清单与产物放同一目录，一次上传两个文件 */
const VERSION_FILE = path.join(OUT_DIR, "app_version.json");
/** a-hua-unocss 在加载 vite.config.js 时就会 read 这个文件，缺了整次编译直接失败 */
const UNOCSS_TEMP = path.join(ROOT, "js_sdk", "a-hua-unocss", "temp.scss");
/** 云打包配置（云端证书，androidpacktype 固定为 3）；project 留空，项目路径由 --project 传入 */
const PACK_CONFIG_FILE = path.join(__dirname, "pack.android.json");
const CLI_PATH = process.platform === "darwin" ? "/Applications/HBuilderX.app/Contents/cli/cli.sh" : "C:\\Program Files\\HBuilderX\\cli.exe";

/** 产物命名：his-client_<versionName>_<versionCode>.wgt / .apk */
const FILE_PREFIX = "his-client";

function info(message) {
	console.log(`[build-app] ${message}`);
}

function fail(message) {
	console.error(`\n[build-app] ${message}\n`);
	process.exit(1);
}

/** 打包流程内部的错误必须抛出去，直接 exit 会跳过 main 里的版本回滚 */
function abort(message) {
	throw new Error(message);
}

function readText(file) {
	if (!existsSync(file)) fail(`文件不存在：${file}`);
	return readFileSync(file, "utf8");
}

function toText(value) {
	return typeof value == "string" ? value.trim() : "";
}

// manifest.json 已无注释，直接 JSON 解析；写回用 tab 缩进保持与原文件一致
function readManifest() {
	try {
		return JSON.parse(readText(MANIFEST_FILE).replace(/^\uFEFF/, ""));
	} catch (error) {
		fail(`manifest.json 解析失败：${error.message}`);
	}
}

function readVersion() {
	const data = readManifest();
	const versionName = toText(data.versionName);
	const versionCode = Number(data.versionCode);
	if (versionName.length == 0 || !Number.isInteger(versionCode) || versionCode <= 0) {
		fail("manifest.json 的 versionName / versionCode 不合法");
	}
	return { versionName: versionName, versionCode: versionCode };
}

function writeManifest(versionName, versionCode) {
	const data = readManifest();
	// 保持原文件类型：versionCode 原本是字符串就继续写字符串
	const asString = typeof data.versionCode == "string";
	data.versionName = versionName;
	data.versionCode = asString ? String(versionCode) : versionCode;
	writeFileSync(MANIFEST_FILE, `${JSON.stringify(data, null, "\t")}\n`);
}

/** 1.1.1 → 1.1.2，逢 10 进位；versionCode 与版本名同源（1.1.2 → 112），保证两者一起递增 */
function nextVersion(versionName) {
	const parts = versionName.split(".").map((item) => Number.parseInt(item, 10) || 0);
	while (parts.length < 3) parts.push(0);
	let major = parts[0];
	let minor = parts[1];
	let patch = parts[2] + 1;
	if (patch >= 10) {
		patch = 0;
		minor += 1;
	}
	if (minor >= 10) {
		minor = 0;
		major += 1;
	}
	const name = `${major}.${minor}.${patch}`;
	return { versionName: name, versionCode: Number(name.replaceAll(".", "")) };
}

function collectFiles(dir, ext, result = []) {
	if (!existsSync(dir)) return result;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			collectFiles(full, ext, result);
			continue;
		}
		if (entry.name.toLowerCase().endsWith(ext)) result.push(full);
	}
	return result;
}

function newestFile(files) {
	if (files.length == 0) return null;
	return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

function runCli(args) {
	if (!existsSync(CLI_PATH)) abort(`HBuilderX CLI 不存在：${CLI_PATH}`);
	info(`执行：cli ${args.join(" ")}`);
	execFileSync(CLI_PATH, args, { cwd: ROOT, stdio: "inherit" });
}

/** 同 runCli，但把输出也收一份：云打包的安装包下载地址只出现在控制台输出里 */
function runCliCapture(args) {
	if (!existsSync(CLI_PATH)) abort(`HBuilderX CLI 不存在：${CLI_PATH}`);
	info(`执行：cli ${args.join(" ")}`);
	return new Promise((resolve, reject) => {
		const child = spawn(CLI_PATH, args, { cwd: ROOT });
		let output = "";
		child.stdout.on("data", (chunk) => {
			output += chunk.toString();
			process.stdout.write(chunk);
		});
		child.stderr.on("data", (chunk) => {
			output += chunk.toString();
			process.stderr.write(chunk);
		});
		child.on("error", reject);
		child.on("close", (code) => (code == 0 ? resolve(output) : reject(new Error(`cli ${args[0]} 退出码 ${code}`))));
	});
}

/** 蒸汽模式云打包只返回下载链，自己下才能保证产物落在项目里 */
function downloadFile(url, target) {
	info(`下载安装包：${url}`);
	return fetch(url).then((response) => {
		if (!response.ok) abort(`下载安装包失败：HTTP ${response.status}`);
		return response.arrayBuffer();
	}).then((buffer) => writeFileSync(target, Buffer.from(buffer)));
}

/** 静态目录 = updateCheckUrl 去掉文件名，wgt / apk 与清单放在同一目录 */
function resolveBaseUrl() {
	let checkUrl = "";
	try {
		const config = JSON.parse(readText(CONFIG_FILE).replace(/^\uFEFF/, ""));
		checkUrl = toText(config.updateCheckUrl);
	} catch (error) {
		abort(`读取 config.json 失败：${error.message}`);
	}
	const index = checkUrl.lastIndexOf("/");
	if (index <= 0) abort("config.json 的 updateCheckUrl 不是有效地址，无法推导资源目录");
	return checkUrl.slice(0, index + 1);
}

/** 清单字段全部由打包结果推导，changelog 打包后手工补 */
function writeVersionFile(action, next, current, fileName, size, sha256) {
	const data = {
		update_type: action,
		update_mode: "dialog",
		version_name: next.versionName,
		version_code: next.versionCode,
		min_version_code: current.versionCode,
		url: `${resolveBaseUrl()}${fileName}`,
		sha256: sha256,
		file_size: size,
		changelog: "",
		force: false
	};
	writeFileSync(VERSION_FILE, `${JSON.stringify(data, null, "\t")}\n`);
}

/** temp.scss 是 git 忽略的生成文件，新克隆的仓库没有，必须先补一个空文件 */
function ensureUnocssTemp() {
	if (existsSync(UNOCSS_TEMP)) return;
	mkdirSync(path.dirname(UNOCSS_TEMP), { recursive: true });
	writeFileSync(UNOCSS_TEMP, "");
	info("js_sdk/a-hua-unocss/temp.scss 缺失，已创建空文件（编译期间由插件自动填充）");
}

function pluginNames() {
	if (!existsSync(UNI_MODULES_DIR)) abort(`uni_modules 目录不存在：${UNI_MODULES_DIR}`);
	return readdirSync(UNI_MODULES_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

/** 插件的 Android 本地依赖目录（不存在也返回路径，由调用方判断） */
function pluginLibsDir(name) {
	return path.join(UNI_MODULES_DIR, name, "utssdk", "app-android", "libs");
}

/** init-libs 每个插件一份，优先当前平台的脚本，缺了再退回另一份 */
function resolveInitScript(name) {
	const scriptsDir = path.join(UNI_MODULES_DIR, name, "scripts");
	const candidates = process.platform === "win32" ? ["init-libs.bat", "init-libs.sh"] : ["init-libs.sh", "init-libs.bat"];
	for (const file of candidates) {
		const full = path.join(scriptsDir, file);
		if (existsSync(full)) return full;
	}
	return null;
}

function hasLocalJar(libsDir) {
	if (!existsSync(libsDir)) return false;
	return readdirSync(libsDir).some((file) => file.toLowerCase().endsWith(".jar"));
}

/**
 * 云打包只看 config.json 里的远程依赖，libs 下的 jar / aar 会随工程一起上传（TRTC 的 aar 有 40MB+），
 * wgt 也不是本地编译，所以打包前统一删掉；该目录在 .gitignore 里，属于可再生成产物，删了不丢代码。
 */
function cleanLocalLibs() {
	let cleaned = 0;
	for (const name of pluginNames()) {
		const libsDir = pluginLibsDir(name);
		if (!existsSync(libsDir)) continue;
		rmSync(libsDir, { recursive: true, force: true });
		info(`已清理本地依赖：${path.relative(ROOT, libsDir)}`);
		cleaned += 1;
	}
	info(cleaned == 0 ? "没有需要清理的本地依赖" : `共清理 ${cleaned} 个插件的本地依赖`);
}

/** 逐个跑各插件的 init-libs，取代在 HBuilderX 里挨个插件点脚本 */
function installLocalLibs() {
	const pending = [];
	for (const name of pluginNames()) {
		const script = resolveInitScript(name);
		if (script == null) continue;
		if (hasLocalJar(pluginLibsDir(name))) {
			info(`${name}：本地依赖已就绪，跳过`);
			continue;
		}
		pending.push({ name, script });
	}

	if (pending.length == 0) {
		info("没有需要安装的本地依赖");
		return;
	}

	for (const item of pending) {
		info(`${item.name}：执行 ${path.relative(ROOT, item.script)}`);
		try {
			// .bat 在 Windows 必须过 cmd，直接 exec 会报 ENOENT
			if (item.script.toLowerCase().endsWith(".bat")) {
				execFileSync("cmd.exe", ["/c", item.script], { cwd: path.dirname(item.script), stdio: "inherit" });
			} else {
				execFileSync("bash", [item.script], { cwd: path.dirname(item.script), stdio: "inherit" });
			}
		} catch (error) {
			abort(`${item.name} 本地依赖安装失败（${path.relative(ROOT, item.script)}）：${error instanceof Error ? error.message : String(error)}`);
		}
	}
	info(`本地依赖安装完成，共 ${pending.length} 个插件`);
}

function buildWgt(versionName, versionCode) {
	// 本地 jar 只服务于本地编译，打包前统一清掉
	cleanLocalLibs();

	// CLI 会同时导出 android 和 ios，两端旧产物都清掉，只留本次 android 结果
	rmSync(WGT_DIR, { recursive: true, force: true });
	rmSync(IOS_WGT_DIR, { recursive: true, force: true });
	if (existsSync(APK_DIR)) rmSync(APK_DIR, { recursive: true, force: true });

	const fileName = `${FILE_PREFIX}_${versionName}_${versionCode}.wgt`;
	runCli(["publish", "app", "--type", "wgt", "--project", ROOT, "--name", fileName]);

	const source = newestFile(collectFiles(WGT_DIR, ".wgt"));
	if (source == null) abort("打包结束但 unpackage/release/app-android 下没有 .wgt，检查 HBuilderX 控制台输出");
	// 只做 Android，CLI 顺带出的 iOS 包丢掉，避免以后误取
	rmSync(IOS_WGT_DIR, { recursive: true, force: true });
	return { source, fileName };
}

async function buildApk(versionName, versionCode) {
	// 云打包依赖 config.json 的远程依赖，本地 libs 必须提前删掉，否则会随工程一起上传
	cleanLocalLibs();

	// 云打包产物固定落在 release/apk，整个删掉才能保证结果唯一
	if (existsSync(APK_DIR)) rmSync(APK_DIR, { recursive: true, force: true });

	if (!existsSync(PACK_CONFIG_FILE)) abort(`缺少云打包配置：${path.relative(ROOT, PACK_CONFIG_FILE)}`);

	// 云打包依赖 HBuilderX 客户端在运行且已登录
	await runCliCapture(["open"]);
	await runCliCapture(["user", "info"]);

	// project 必须是磁盘绝对路径，直接由参数传入，配置里不用写
	const output = await runCliCapture(["pack", "--config", PACK_CONFIG_FILE, "--project", ROOT]);

	const matched = output.match(/安装包下载地址[:：]\s*(\S+)/);
	if (matched == null) abort("云打包完成但输出里没有安装包下载地址，检查 HBuilderX 打包日志");

	mkdirSync(APK_DIR, { recursive: true });
	const source = path.join(APK_DIR, `${FILE_PREFIX}_${versionName}_${versionCode}.apk`);
	await downloadFile(matched[1], source);
	return { source, fileName: path.basename(source) };
}

/**
 * 自定义调试基座：跟正式 apk 同一条 pack 云打包链路，仅额外传 --iscustom true，
 * 由 HBuilderX CLI 覆盖配置里的 iscustom:false，产物只用于真机调试，不写 dist / 不生成更新清单。
 * 基座流程不改版本号，CLI 会报「基座版本相同」警告并要求交互确认，非交互下必须 --ignoreWarnings 才能继续；
 * 同版本基座设备不会自动覆盖，装新基座前需先卸载旧基座。
 */
async function buildCustomBase() {
	if (!existsSync(PACK_CONFIG_FILE)) abort(`缺少云打包配置：${path.relative(ROOT, PACK_CONFIG_FILE)}`);
	// 与正式 apk 同一条云打包链路，同样先清掉本地 libs
	cleanLocalLibs();
	await runCliCapture(["open"]);
	await runCliCapture(["user", "info"]);
	await runCliCapture(["pack", "--config", PACK_CONFIG_FILE, "--project", ROOT, "--iscustom", "true", "--ignoreWarnings", "true"]);
}

async function main() {
	const action = process.argv[2];
	if (action != "wgt" && action != "apk" && action != "base" && action != "libs-install" && action != "libs-clean") {
		fail("用法：node scripts/build-app.js wgt|apk|base|libs-install|libs-clean（不带其它参数）");
	}

	// 两个依赖管理命令与编译无关，也不碰 manifest / dist
	if (action == "libs-clean") {
		cleanLocalLibs();
		return;
	}
	if (action == "libs-install") {
		installLocalLibs();
		return;
	}

	ensureUnocssTemp();

	// 基座流程不动 manifest、不产 dist，失败也无需回滚版本
	if (action == "base") {
		try {
			await buildCustomBase();
			console.log(`
============================================================
自定义调试基座已提交云打包
装新基座到设备后，用 pnpm dev:app-android 选自定义基座运行
本地真机编译前先执行 pnpm libs:install 装回被清理的本地依赖
============================================================
`);
		} catch (error) {
			info("本次已清理本地依赖，本地真机编译前先执行 pnpm libs:install");
			fail(error instanceof Error ? error.message : String(error));
		}
		return;
	}

	const backup = readText(MANIFEST_FILE);
	const current = readVersion();

	try {
		const next = nextVersion(current.versionName);
		info(`版本：${current.versionName} (${current.versionCode}) → ${next.versionName} (${next.versionCode})`);
		writeManifest(next.versionName, next.versionCode);

		const { source, fileName } = action == "wgt" ? buildWgt(next.versionName, next.versionCode) : await buildApk(next.versionName, next.versionCode);

		// dist 只保留本次产物，上传时不会拿错版本
		rmSync(OUT_DIR, { recursive: true, force: true });
		mkdirSync(OUT_DIR, { recursive: true });
		const target = path.join(OUT_DIR, fileName);
		copyFileSync(source, target);
		rmSync(source, { force: true });

		const size = statSync(target).size;
		const sha256 = createHash("sha256").update(readFileSync(target)).digest("hex");
		writeVersionFile(action, next, current, fileName, size, sha256);
		console.log(`
============================================================
打包完成：${next.versionName} (${next.versionCode})
产物：${path.relative(ROOT, target)}（${(size / 1048576).toFixed(2)}MB）
清单：${path.relative(ROOT, VERSION_FILE)}（只需补 changelog）
把 dist 下这两个文件上传到 ${resolveBaseUrl()}
本次已清理本地依赖，本地真机编译前先执行 pnpm libs:install
============================================================
`);
	} catch (error) {
		writeFileSync(MANIFEST_FILE, backup);
		info(`打包失败，manifest.json 版本已还原为 ${current.versionName} (${current.versionCode})`);
		info("本次已清理本地依赖，本地真机编译前先执行 pnpm libs:install");
		fail(error instanceof Error ? error.message : String(error));
	}
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
