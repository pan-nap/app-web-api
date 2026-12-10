import request from 'supertest';
import app from '../src/index.js';
import { pool } from '#config/database';

afterAll(async () => {
  await pool.end();
});

describe('PACS 运维探针', () => {
  it('/healthz 无需认证且只报告进程存活', async () => {
    const response = await request(app.callback()).get('/healthz');
    expect(response.status).toBe(200);
    expect(response.text).toBe('ok\n');
  });

  it('/readyz 验证数据库与 Orthanc 内核均就绪', async () => {
    const response = await request(app.callback()).get('/readyz');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'ready',
      checks: { database: true, orthanc: true },
    });
  });
});
