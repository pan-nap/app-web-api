/**
 * gen-api.js —— 批量生成 app 端接口文件 api/<Controller>.uts
 *
 * 数据源（默认 swagger，与 components/api-doc/api-doc.uvue 页面同款逻辑）：
 *   后端 OpenAPI 文档 <baseUrl>/his-web/v3/api-docs → 按 tags[0]（Controller）分组 → 每个控制器一个 .uts
 *
 * 用法（在 hs-his-app 目录下执行）:
 *   node scripts/gen-api.js                 # 从 swagger 拉全量并生成（已存在文件默认跳过）
 *   node scripts/gen-api.js --force         # 覆盖已存在的 .uts
 *   node scripts/gen-api.js --only login    # 只生成控制器名含 login 的
 *
 * 生成格式与 api-doc 页面一致（import request + 每个接口一个 export function），
 * 函数名规则：请求方式前缀(get/post/update/delete) + 路径大驼峰，{id} 保留参数名。
 */
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const http = require("node:http");

const projectRoot = process.cwd();

function parseArgs(argv) {
	const opts = { out: "api", force: false, only: "" };
	for (let i = 0; i < argv.length; i += 1) {
		const a = argv[i];
		if (a === "--out" && argv[i + 1]) opts.out = argv[i + 1];
		else if (a === "--only" && argv[i + 1]) opts.only = argv[i + 1];
		else if (a === "--force") opts.force = true;
	}
	return opts;
}

/* ==================== swagger 数据源 ==================== */

/** 拉 swagger 文档：开发环境是自签证书，默认放行校验 */
function fetchJson(url) {
	return new Promise((resolve, reject) => {
		const mod = url.startsWith("https") ? https : http;
		const req = mod.get(
			url,
			{
				headers: {
					Accept: "application/json"
				},
				// 开发环境自签证书：不校验
				rejectUnauthorized: false
			},
			(res) => {
				const chunks = [];
				res.on("data", (c) => chunks.push(c));
				res.on("end", () => {
					const body = Buffer.concat(chunks).toString("utf8");
					if (res.statusCode !== 200) {
						reject(new Error("HTTP " + res.statusCode + "：" + body.slice(0, 200)));
						return;
					}
					try {
						resolve(JSON.parse(body));
					} catch (e) {
						reject(new Error("响应不是 JSON：" + body.slice(0, 200)));
					}
				});
			}
		);
		req.on("error", reject);
		req.setTimeout(120000, () => req.destroy(new Error("请求超时")));
	});
}

/** schema → 可读类型名（与 api-doc 页面 onSchemaType 一致） */
function schemaType(schema) {
	if (schema == null) return "any";
	if (typeof schema.type === "string" && schema.type.length > 0) return schema.type;
	if (typeof schema.$ref === "string" && schema.$ref.length > 0) {
		return schema.$ref.substring(schema.$ref.lastIndexOf("/") + 1);
	}
	return "any";
}

/** operation.parameters[] + requestBody → 拍平的入参列表（与 api-doc 页面 onParseParameters 一致） */
function parseParameters(op) {
	const list = [];
	if (Array.isArray(op.parameters)) {
		for (const p of op.parameters) {
			list.push({
				name: p.name != null ? p.name : "",
				type: schemaType(p.schema),
				description: p.description != null ? p.description : "",
				required: p.required === true
			});
		}
	}
	const body = op.requestBody;
	if (body != null) {
		let bodyType = "object";
		const content = body.content;
		if (content != null && content["application/json"] != null) {
			bodyType = schemaType(content["application/json"].schema);
		}
		list.push({
			name: "data",
			type: bodyType,
			description: "JSON 请求体（body）",
			required: body.required === true
		});
	}
	return list;
}

/** 请求方式 → 函数名前缀（PUT 用 update，与 api-doc 页面一致） */
function methodVerb(method) {
	const m = method.toUpperCase();
	if (m === "GET") return "get";
	if (m === "POST") return "post";
	if (m === "PUT") return "update";
	if (m === "DELETE") return "delete";
	return m;
}

/** 路径 → 大驼峰：{id} 保留参数名，- 与 _ 作分隔符 */
function pathToPascal(url) {
	const clean = url.replace(/\{/g, "").replace(/\}/g, "").replace(/-/g, "/").replace(/_/g, "/");
	const parts = clean.split("/");
	let name = "";
	for (const part of parts) {
		if (part.length === 0) continue;
		name += part.charAt(0).toUpperCase() + part.substring(1);
	}
	return name;
}

/** swagger → 按控制器分组的接口列表 */
function parseSwagger(doc, prefix) {
	const methods = ["get", "post", "put", "delete"];
	const tagDesc = {};
	if (Array.isArray(doc.tags)) {
		for (const t of doc.tags) {
			if (t.name) tagDesc[t.name] = t.description != null ? t.description : "";
		}
	}
	const groups = {};
	const order = [];
	const paths = doc.paths != null ? doc.paths : {};
	for (const p of Object.keys(paths)) {
		const ops = paths[p];
		if (ops == null) continue;
		for (const method of methods) {
			const op = ops[method];
			if (op == null) continue;
			const tags = Array.isArray(op.tags) ? op.tags : [];
			const tag = tags.length > 0 ? tags[0] : "Other";
			const summary = op.summary != null ? op.summary : op.operationId != null ? op.operationId : "";
			if (groups[tag] == null) {
				groups[tag] = [];
				order.push(tag);
			}
			groups[tag].push({
				fn: methodVerb(method) + pathToPascal(p),
				method,
				url: prefix + p,
				summary,
				description: tagDesc[tag] != null ? tagDesc[tag] : "",
				tag,
				parameters: parseParameters(op)
			});
		}
	}
	const list = order.map((name) => ({ name, apis: groups[name] }));
	list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	return list;
}

/* ==================== 代码生成 ==================== */

/**
 * 注释文本转义：后端描述里可能含注释结束符（星号 + 斜杠），会提前闭合 JSDoc 块，
 * 生成的文件就会出现游离的结束符而编译报错。这里用 “* /” 代替，语义不变且注释合法。
 */
function safeComment(text) {
	return (text != null ? String(text) : "").replace(/\*\//g, "* /");
}

/** 单个接口 → 与 api-doc 页面 onBuildCode 完全一致的文本 */
function buildApiCode(api) {
	let code = "/**\n";
	code += "* 接口分类: " + safeComment(api.description) + " - " + safeComment(api.tag) + "\n";
	code += "* 接口名称: " + safeComment(api.summary) + "\n";
	code += "* 接口地址: " + safeComment(api.url) + "\n";
	code += "* 请求方式: " + api.method.toLowerCase() + "\n";
	for (const parame of api.parameters) {
		code +=
			"* @param {" +
			safeComment(parame.type) +
			"} " +
			safeComment(parame.name) +
			" [" +
			safeComment(parame.description) +
			"] 是否必填: " +
			(parame.required ? "是" : "否") +
			"\n";
	}
	code += "* @return {Promise<any>} 接口响应数据\n";
	code += "*/\n";
	code += "export function " + api.fn + "(data: any = {}) {\n";
	code += "  data['other_log_info'] = { action_name: '" + api.summary.replace(/'/g, "\\'") + "' };\n";
	code += "  return request('" + api.url + "', data, '" + api.method.toUpperCase() + "');\n";
	code += "}\n";
	return code;
}

/** 一个控制器 → 一个 .uts 文件文本 */
function buildControllerFile(ctrl) {
	let code = "import request from '@/utils/request';\n\n";
	const used = {};
	for (const api of ctrl.apis) {
		let fn = api.fn;
		let n = 1;
		while (used[fn]) {
			n += 1;
			fn = api.fn + n;
		}
		used[fn] = true;
		const item = Object.assign({}, api, { fn });
		code += buildApiCode(item) + "\n";
	}
	return code;
}

/* ==================== 主流程 ==================== */

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const outDir = path.resolve(projectRoot, opts.out);
	fs.mkdirSync(outDir, { recursive: true });

	const config = JSON.parse(fs.readFileSync(path.join(projectRoot, "config.json"), "utf8"));
	const url = config.baseUrl + "/his-web/v3/api-docs";
	console.log("拉取 swagger：" + url);
	const doc = await fetchJson(url);
	let groups = parseSwagger(doc, "/his-web");

	if (opts.only) {
		const kw = opts.only.toLowerCase();
		groups = groups.filter((g) => g.name.toLowerCase().includes(kw));
	}

	let fileCount = 0;
	let apiCount = 0;
	const skipped = [];
	for (const ctrl of groups) {
		const outFile = path.join(outDir, ctrl.name + ".uts");
		if (fs.existsSync(outFile) && !opts.force) {
			skipped.push(ctrl.name + ".uts（已有，加 --force 覆盖）");
			continue;
		}
		fs.writeFileSync(outFile, buildControllerFile(ctrl), "utf8");
		fileCount += 1;
		apiCount += ctrl.apis.length;
	}
	console.log(`\n来源: ${url}`);
	console.log(`完成：${fileCount} 个文件 / ${apiCount} 个接口 → ${path.relative(projectRoot, outDir)}`);
	if (skipped.length > 0) {
		console.log(`跳过 ${skipped.length} 个已存在文件`);
	}
}

main().catch((err) => {
	console.error("生成失败：", err.message != null ? err.message : err);
	process.exit(1);
});
