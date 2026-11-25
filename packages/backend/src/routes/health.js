import Router from '@koa/router';
import { pool } from '#config/database';
import { isOrthancBackend } from '#config/orthanc';
import OrthancClient from '#services/OrthancClient';

const router = new Router();

router.get('/healthz', async (ctx) => {
  ctx.type = 'text/plain';
  ctx.body = 'ok\n';
});

router.get('/readyz', async (ctx) => {
  const checks = { database: false, orthanc: true };
  try {
    await pool.query('SELECT 1');
    checks.database = true;
  } catch {
    checks.database = false;
  }
  if (isOrthancBackend()) {
    try {
      await OrthancClient.system();
      checks.orthanc = true;
    } catch {
      checks.orthanc = false;
    }
  }
  const ready = checks.database && checks.orthanc;
  ctx.status = ready ? 200 : 503;
  ctx.type = 'application/json';
  ctx.body = { status: ready ? 'ready' : 'not_ready', checks };
});

export default router;
