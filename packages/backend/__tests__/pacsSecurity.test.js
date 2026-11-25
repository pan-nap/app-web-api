import { afterAll, describe, expect, it, jest } from '@jest/globals';
import { PassThrough } from 'node:stream';
import request from 'supertest';
import app from '../src/index.js';
import { readRawDicomBody } from '../src/controllers/pacsController/dicomAnnotations.js';
import { wrap } from '../src/utils/response.js';
import { pool } from '#config/database';

afterAll(async () => {
  await pool.end();
});

describe('PACS HTTP 安全边界', () => {
  it.each(['/uploads/pacs/', '/uploads/pacs/study/series/', '/uploads/pacs_test/', '/uploads/%70acs/', '/uploads/other/../pacs/'])('拒绝直接访问 %s', async (url) => {
    const response = await request(app.callback()).get(url);
    expect(response.status).toBe(404);
  });

  it('wrap 保留 DICOM 冲突的 HTTP 409', async () => {
    const ctx = {};
    const conflict = Object.assign(new Error('DICOM SOP Instance UID 已存在'), { status: 409 });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await wrap(async () => { throw conflict; })(ctx);
      expect(ctx.status).toBe(409);
      expect(ctx.body).toMatchObject({ code: 0, msg: conflict.message });
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('wrap 不向客户端泄露 SQL 或内部错误', async () => {
    const ctx = {};
    const failure = Object.assign(new Error('内部错误'), { sqlMessage: 'SELECT secret FROM pacs_studies' });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await wrap(async () => { throw failure; })(ctx);
      expect(ctx.status).toBe(500);
      expect(ctx.body.msg).toBe('服务器内部错误');
      expect(JSON.stringify(ctx.body)).not.toContain('secret');
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('按 Content-Length 拒绝超限 DICOM 并排空请求流', async () => {
    const req = new PassThrough();
    req.resume = jest.fn(req.resume.bind(req));
    await expect(readRawDicomBody({
      req,
      get: () => String(32 * 1024 * 1024 + 1),
    })).rejects.toMatchObject({ status: 413 });
    expect(req.resume).toHaveBeenCalled();
  });

  it('流式超限时停止缓冲并继续排空请求流', async () => {
    const req = new PassThrough();
    req.resume = jest.fn(req.resume.bind(req));
    const result = readRawDicomBody({ req, get: () => '' });
    req.write(Buffer.alloc(32 * 1024 * 1024 + 1));
    await expect(result).rejects.toMatchObject({ status: 413 });
    expect(req.resume).toHaveBeenCalled();
    req.end();
  });
});
