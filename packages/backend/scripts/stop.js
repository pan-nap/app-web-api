// 本地开发一键收摊：按端口回收残留进程（默认 3001 后端 / 8042 Orthanc HTTP / 4242 DICOM）。
// 用法:
//   node scripts/stop.js                 # 处理默认端口
//   node scripts/stop.js 3001 8042       # 只处理指定端口
// 实现:
//   Windows: netstat -ano 定位 LISTENING PID -> taskkill /PID <pid> /T /F
//   POSIX  : lsof -ti tcp:<port> -sTCP:LISTEN -> SIGTERM（仍在则 SIGKILL），lsof 缺失时回退 ss
import { execFileSync, spawnSync } from 'node:child_process';

const DEFAULT_PORTS = [3001, 8042, 4242];
const IS_WINDOWS = process.platform === 'win32';
// 不误伤自身与父进程（例如在 npm script 里回溯 PID 时）。
const PROTECTED_PIDS = new Set([process.pid, process.ppid]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[stop] ${message}`);
const warn = (message) => console.warn(`[stop] ${message}`);

const parsePorts = () => {
  const ports = process.argv
    .slice(2)
    .map((arg) => Number(arg))
    .filter((port) => Number.isInteger(port) && port > 0 && port < 65536);
  return ports.length ? [...new Set(ports)] : DEFAULT_PORTS;
};

const findListenersWindows = (port) => {
  const output = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
  const pids = new Set();
  for (const line of output.split(/\r?\n/)) {
    if (!/LISTENING/i.test(line)) continue;
    const columns = line.trim().split(/\s+/);
    if (columns.length < 5) continue;
    const localAddress = columns[1];
    const pid = Number(columns[columns.length - 1]);
    if (!localAddress.endsWith(`:${port}`) || !Number.isInteger(pid) || pid <= 0) continue;
    pids.add(pid);
  }
  return [...pids];
};

const findListenersPosix = (port) => {
  try {
    const output = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
    return [...new Set(output.split(/\s+/).map(Number).filter(Boolean))];
  } catch (error) {
    if (error.code !== 'ENOENT') return []; // lsof 有返回非 0：说明无监听
  }
  try {
    const output = execFileSync('ss', ['-H', '-ltnp', `sport = :${port}`], { encoding: 'utf8' });
    return [...new Set([...output.matchAll(/pid=(\d+)/g)].map((match) => Number(match[1])))];
  } catch {
    return [];
  }
};

const findListeners = (port) => (IS_WINDOWS ? findListenersWindows(port) : findListenersPosix(port));

const terminateWindows = (pid) => {
  const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'inherit' });
  return result.status === 0;
};

const terminatePosix = async (pid) => {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return false;
  }
  await sleep(600);
  try {
    process.kill(pid, 0); // 仍存活则强杀
    process.kill(pid, 'SIGKILL');
    await sleep(200);
    return true;
  } catch {
    return true;
  }
};

const main = async () => {
  const ports = parsePorts();
  log(`回收端口: ${ports.join(' / ')}`);

  let remaining = 0;
  for (const port of ports) {
    let pids = [];
    try {
      pids = findListeners(port);
    } catch (error) {
      warn(`端口 ${port} 查询失败: ${error.message}`);
      remaining += 1;
      continue;
    }
    if (!pids.length) {
      log(`${port}: 无监听`);
      continue;
    }

    for (const pid of pids) {
      if (PROTECTED_PIDS.has(pid)) {
        warn(`${port}: PID ${pid} 是当前进程/父进程，跳过`);
        continue;
      }
      log(`${port}: 结束 PID ${pid}`);
      const ok = IS_WINDOWS ? terminateWindows(pid) : await terminatePosix(pid);
      if (!ok) {
        warn(`${port}: PID ${pid} 结束失败（可能已退出或无权限）`);
        continue;
      }
    }

    const left = findListeners(port).filter((pid) => !PROTECTED_PIDS.has(pid));
    if (left.length) {
      warn(`${port}: 仍被 PID ${left.join(', ')} 占用`);
      remaining += 1;
    } else {
      log(`${port}: 已释放`);
    }
  }

  if (remaining) {
    warn(`存在未释放端口（${remaining} 个），请按提示手动处理`);
    process.exitCode = 1;
    return;
  }
  log('收摊完成');
};

main().catch((error) => {
  console.error(`[stop] 执行失败: ${error.message}`);
  process.exitCode = 1;
});
