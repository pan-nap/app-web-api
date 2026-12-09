// 本地开发启动器：一条命令同时拉起 Orthanc 内核与后端（nodemon）。
// 规则：
//   - PACS_BACKEND=orthanc 且 ORTHANC_URL 指向本机时，自动启动 packages/backend/orthanc/bin/Orthanc.exe；
//   - Orthanc 已在运行则直接复用（SQLite 索引目录不能多实例共享）；
//   - 二进制缺失 / 启动超时只告警，不阻塞后端启动（PACS 接口会报错，其余功能可用）；
//   - 退出（Ctrl+C 或后端进程结束）时一并关闭 Orthanc。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

const ORTHANC_URL = (process.env.ORTHANC_URL || 'http://localhost:8042').replace(/\/+$/, '');
const ORTHANC_BIN_DIR = path.join(ROOT, 'orthanc', 'bin');
const ORTHANC_EXE = path.join(ORTHANC_BIN_DIR, 'Orthanc.exe');
const ORTHANC_CONFIG = path.join(ROOT, 'orthanc', 'orthanc.json');
const NODEMON_JS = path.join(ROOT, 'node_modules', 'nodemon', 'bin', 'nodemon.js');
const READY_TIMEOUT_MS = 20000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const log = (message) => console.log(`[dev] ${message}`);
const warn = (message) => console.warn(`[dev] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const children = new Set();
let stopping = false;

const isLocalOrthancUrl = () => {
  try {
    return LOCAL_HOSTS.has(new URL(ORTHANC_URL).hostname);
  } catch {
    return false;
  }
};

const reachable = async () => {
  try {
    // 鉴权开启时 /system 会返回 401，仍视为可达：此处只判断进程是否在监听。
    await fetch(`${ORTHANC_URL}/system`, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
};

const spawnChild = (command, args, options = {}) => {
  const child = spawn(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
  children.add(child);
  child.once('exit', () => children.delete(child));
  child.once('error', (error) => warn(`启动失败 ${command}: ${error.message}`));
  return child;
};

const killChild = (child) => {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    // nodemon 会再拉起 node 子进程，Windows 下需整棵树结束，避免残留占用端口。
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  child.kill('SIGTERM');
};

const shutdown = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) killChild(child);
  setTimeout(() => process.exit(code), 500);
};

const startOrthanc = async () => {
  if (process.env.PACS_BACKEND !== 'orthanc') {
    log(`PACS_BACKEND=${process.env.PACS_BACKEND || 'mini'}，跳过 Orthanc`);
    return null;
  }
  if (await reachable()) {
    log(`复用已在运行的 Orthanc: ${ORTHANC_URL}`);
    return null;
  }
  if (!isLocalOrthancUrl()) {
    warn(`ORTHANC_URL=${ORTHANC_URL} 非本机地址，不自动启动 Orthanc`);
    return null;
  }
  if (!existsSync(ORTHANC_EXE)) {
    warn(`未找到 ${ORTHANC_EXE}，跳过 Orthanc。解压方式见 orthanc/start-orthanc.ps1 头部说明`);
    return null;
  }

  log(`启动 Orthanc: ${ORTHANC_URL} （DICOMweb /dicom-web/，C-STORE HS_PACS@4242）`);
  const child = spawnChild(ORTHANC_EXE, [ORTHANC_CONFIG], { cwd: ORTHANC_BIN_DIR });

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      warn('Orthanc 进程已退出，请检查 orthanc/orthanc.log');
      return null;
    }
    if (await reachable()) {
      log('Orthanc 就绪');
      return child;
    }
    await sleep(400);
  }
  warn(`等待 Orthanc 就绪超时（${READY_TIMEOUT_MS}ms），后端继续启动，PACS 相关接口可能报错`);
  return child;
};

const startBackend = () => {
  if (existsSync(NODEMON_JS)) {
    return spawnChild(process.execPath, [NODEMON_JS, 'src/index.js']);
  }
  return spawnChild('nodemon', ['src/index.js'], { shell: true });
};

const main = async () => {
  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));

  const orthanc = await startOrthanc();
  if (stopping) return;

  const backend = startBackend();
  if (!orthanc) return;

  // 后端进程结束（nodemon 退出/崩溃到退出）时收摊，避免 Orthanc 残留。
  backend.once('exit', (code) => {
    if (stopping) return;
    log(`后端进程已退出（code=${code ?? 0}），关闭 Orthanc`);
    shutdown(code ?? 0);
  });
};

main().catch((error) => {
  console.error(`[dev] 启动失败: ${error.message}`);
  shutdown(1);
});
