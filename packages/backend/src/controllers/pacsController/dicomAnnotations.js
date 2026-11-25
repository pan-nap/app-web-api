import dicomAnnotationService from '#services/DicomAnnotationService';
import { success } from '#utils/response';

const MAX_DICOM_BYTES = 32 * 1024 * 1024;

// application/dicom 不走 JSON bodyParser；优先使用框架已缓存的原始字节。
export function readRawDicomBody(ctx) {
  const cached = ctx.request?.rawBody ?? ctx.request?.body;
  if (Buffer.isBuffer(cached)) return Promise.resolve(cached);
  if (ArrayBuffer.isView(cached)) return Promise.resolve(Buffer.from(cached));

  const req = ctx.req;
  if (!req || req.readableEnded || req.destroyed) {
    return Promise.reject(new Error('请求体为空或已被消费，需上传 application/dicom 文件'));
  }
  const declaredLength = Number(ctx.get?.('content-length') || 0);
  if (declaredLength > MAX_DICOM_BYTES) {
    req.resume();
    return Promise.reject(Object.assign(new Error('DICOM 文件超过 32MB 限制'), { status: 413 }));
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    const rejectLimit = () => {
      if (settled) return;
      settled = true;
      cleanup();
      req.once('error', () => {});
      req.resume();
      reject(Object.assign(new Error('DICOM 文件超过 32MB 限制'), { status: 413 }));
    };
    const onData = (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_DICOM_BYTES) {
        rejectLimit();
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks));
    };
    const onError = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', onError);
  });
}

// 路由据此设置 Content-Type/Content-Disposition，并直接发送 result.buffer。
export async function exportDicomAnnotations(ctx) {
  const body = ctx.request?.body || {};
  return dicomAnnotationService.exportStudy(
    ctx.params?.studyUid || ctx.query?.studyUid,
    {
      format: ctx.query?.format ?? body.format,
      sopUid: ctx.query?.sopUid ?? body.sopUid,
      createdBy: ctx.state?.user?.id ?? null,
      creatorName: ctx.state?.user?.username,
    }
  );
}

// POST application/dicom：解析、归档来源对象、保存 Cornerstone JSON 批注。
export async function importDicomAnnotations(ctx) {
  const buffer = await readRawDicomBody(ctx);
  const result = await dicomAnnotationService.import(buffer, {
    createdBy: ctx.state?.user?.id ?? null,
    expectedStudyUid: ctx.params?.studyUid,
  });
  success(ctx, result, 'DICOM 批注导入成功');
  return result;
}

export async function listDicomAnnotationObjects(ctx) {
  const studyUid = ctx.params?.studyUid || ctx.query?.studyUid;
  success(ctx, await dicomAnnotationService.listObjects(studyUid), '查询成功');
}
