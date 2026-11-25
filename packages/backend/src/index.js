import 'dotenv/config';
import fs from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Koa from 'koa';
import cors from '@koa/cors';
import mount from 'koa-mount';
import Static from 'koa-static';
import staticIndex from '#utils/staticIndex';
import { bodyParser } from '@koa/bodyparser';
import { error } from '#utils/response';
import { registerRoutes } from '#routes/index';
import { pool } from '#config/database';
import { workflowConfig } from '#config/workflow';
import MllpServer from '#services/MllpServer';
import MppsServer from '#services/MppsServer';
import PacsWorkflowService from '#services/PacsWorkflowService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = new Koa();
const enabled = (value) => ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());

app.use(cors());

app.use(async (ctx, next) => {
  if (ctx.path.startsWith('/upload')) {
    await next();
  } else {
    await bodyParser()(ctx, next);
  }
});

app.use(async (ctx, next) => {
  let requestPath;
  try {
    requestPath = path.posix.normalize(decodeURIComponent(ctx.path).replaceAll('\\', '/'));
  } catch {
    ctx.status = 400;
    return;
  }
  if (/^\/uploads\/pacs(?:_test)?(?:\/|$)/i.test(requestPath)) {
    ctx.status = 404;
    return;
  }
  await next();
});
app.use(staticIndex(__dirname));
app.use(mount('/uploads', Static(path.join(__dirname, '../uploads'), {
  index: false,
  maxage: 86400000,
  gzip: true,
  hidden: false,
})));

registerRoutes(app);

app.use(async (ctx, next) => {
  try {
    await next();
    if (ctx.body === undefined) {
      ctx.status = 404;
      error(ctx, '接口不存在', 404);
    }
  } catch (err) {
    console.error('服务器错误:', err);
    const status = Number.isInteger(err.status) && err.status >= 400 && err.status <= 599
      ? err.status
      : err.expose ? 400 : 500;
    ctx.status = status;
    error(ctx, status < 500 ? err.message || '请求失败' : '服务器内部错误');
  }
});

const PORT = Number(process.env.PORT || 3001);
let server = null;
let mllpServer = null;
let mppsServer = null;
let shuttingDown = false;

const startWorkflowServers = async () => {
  if (workflowConfig.hl7.enabled || workflowConfig.mpps.enabled) {
    const count = await new PacsWorkflowService().publishScheduledWorklists();
    console.log(`已同步 ${count} 条模态工作单`);
  }
  if (workflowConfig.hl7.enabled) {
    mllpServer = new MllpServer();
    await mllpServer.start();
    console.log(`HL7 MLLP 监听 ${workflowConfig.hl7.host}:${mllpServer.port}`);
  }
  if (workflowConfig.mpps.enabled) {
    mppsServer = new MppsServer();
    await mppsServer.start();
    console.log(`MPPS DIMSE 监听 ${workflowConfig.mpps.aeTitle}@${workflowConfig.mpps.host}:${mppsServer.port}`);
  }
};

export const shutdown = async (signal = 'SIGTERM') => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`收到 ${signal}，正在优雅关闭...`);
  const forceExit = setTimeout(() => {
    console.error('优雅关闭超时，强制退出');
    process.exit(1);
  }, 10000);
  forceExit.unref();

  try {
    if (mllpServer) await mllpServer.close();
    if (mppsServer) await mppsServer.close();
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((closeError) => closeError ? reject(closeError) : resolve());
        server.closeIdleConnections?.();
      });
    }
    await pool.end();
    clearTimeout(forceExit);
    process.exitCode = 0;
  } catch (closeError) {
    console.error('服务关闭失败:', closeError.message);
    clearTimeout(forceExit);
    process.exitCode = 1;
  }
};

export const startServer = async () => {
  let listener = app;
  const scheme = enabled(process.env.HTTPS_ENABLED) ? 'https' : 'http';
  if (scheme === 'https') {
    if (!process.env.HTTPS_CERT_PATH || !process.env.HTTPS_KEY_PATH) {
      throw new Error('HTTPS_ENABLED 启用时必须设置 HTTPS_CERT_PATH 和 HTTPS_KEY_PATH');
    }
    const [cert, key] = await Promise.all([
      fs.readFile(process.env.HTTPS_CERT_PATH),
      fs.readFile(process.env.HTTPS_KEY_PATH),
    ]);
    listener = https.createServer({ cert, key }, app);
  }

  await new Promise((resolve, reject) => {
    server = listener.listen(PORT, () => resolve());
    server.once('error', reject);
  });
  console.log(`服务器运行在 ${scheme}://localhost:${PORT}`);

  try {
    await startWorkflowServers();
  } catch (startError) {
    await shutdown('START_FAILED');
    throw startError;
  }

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  return server;
};

if (process.env.NODE_ENV !== 'test') {
  startServer().catch((startError) => {
    console.error('服务启动失败:', startError.message);
    process.exitCode = 1;
  });
}

export default app;
