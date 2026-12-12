import Router from '@koa/router';
import { echo, stow, qido, studyDetail, wado, seed } from '#controllers/pacsController';
import { preview } from '../controllers/pacsController/preview.js';
import { seriesSurface } from '../controllers/pacsController/surface.js';
import { seriesVolume } from '../controllers/pacsController/volume.js';
import {
  listWorklist,
  createWorklist,
  updateWorklist,
  updateWorklistStatus,
  getStudyWorkflow,
} from '../controllers/pacsController/workflow.js';
import {
  exportDicomAnnotations,
  importDicomAnnotations,
  listDicomAnnotationObjects,
} from '../controllers/pacsController/dicomAnnotations.js';
import {
  getReport,
  createReport,
  updateReport,
  reviewReport,
  signReport,
  reopenReport,
} from '../controllers/pacsController/reports.js';
import {
  listAnnotations,
  saveAnnotations,
  deleteAnnotation,
  clearStudyAnnotations,
} from '#controllers/annotationController';
import { authMiddleware } from '#middleware/auth';
import { requireRole } from '#middleware/rbac';
import { auditLog } from '#middleware/audit';
import { wrap } from '#utils/response';

// PACS 路由（DICOMweb 风格）。P3 起全部需登录；写操作按角色授权；敏感操作落审计。
// 角色：admin 全权；technologist 可归档；radiologist 可批注/报告；其余（user/viewer）只读。
// 审计中间件置最外层，未登录/权限不足的拒绝尝试同样记录。
const router = new Router({ prefix: '/pacs' });

// 读：任意登录用户
router.get('/echo', authMiddleware, wrap(echo)); // C-ECHO 连通性验证
router.get('/studies', auditLog('study.list', 'study'), authMiddleware, wrap(qido)); // QIDO-RS 查询
router.get(
  '/studies/:studyUid',
  auditLog('study.view', 'study', { idParam: 'studyUid' }),
  authMiddleware,
  wrap(studyDetail)
); // 检查详情
// WADO-RS 调阅原始字节：逐切片审计噪声大，访问审计以 study.view 为粒度覆盖
router.get('/studies/:studyUid/instances/:sopUid', authMiddleware, wrap(wado));
router.get('/studies/:studyUid/instances/:sopUid/preview', authMiddleware, wrap(preview));
// 三维表面重建（GLB）：重建耗时长且按序列缓存，访问审计以 study.view 同粒度记录
// @deprecated 移动端已改用 /volume 真体渲染；保留作为手机性能不达标时的兜底路径
router.get(
  '/studies/:studyUid/series/:seriesUid/surface',
  auditLog('surface.view', 'study', { idParam: 'studyUid' }),
  authMiddleware,
  wrap(seriesSurface)
);
// 体数据（真体渲染）：输出与预设解耦的 PACSVOL1 包，缓存键只含质量档，切预设不重建
router.get(
  '/studies/:studyUid/series/:seriesUid/volume',
  auditLog('volume.view', 'study', { idParam: 'studyUid' }),
  authMiddleware,
  wrap(seriesVolume)
);
router.get(
  '/studies/:studyUid/workflow',
  authMiddleware,
  wrap(getStudyWorkflow)
);
router.get('/worklists', authMiddleware, wrap(listWorklist));
router.post(
  '/worklists',
  auditLog('worklist.create', 'worklist'),
  authMiddleware,
  requireRole('admin', 'technologist'),
  wrap(createWorklist)
);
router.put(
  '/worklists/:worklistUid',
  auditLog('worklist.update', 'worklist', { idParam: 'worklistUid' }),
  authMiddleware,
  requireRole('admin', 'technologist'),
  wrap(updateWorklist)
);
router.put(
  '/worklists/:worklistUid/status',
  auditLog('worklist.status', 'worklist', { idParam: 'worklistUid' }),
  authMiddleware,
  requireRole('admin', 'technologist'),
  wrap(updateWorklistStatus)
);

router.get(
  '/studies/:studyUid/annotations/dicom',
  authMiddleware,
  wrap(listDicomAnnotationObjects)
);
router.post(
  '/studies/:studyUid/annotations/dicom/export',
  auditLog('annotation.dicom.export', 'annotation', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist', 'technologist'),
  wrap(async (ctx) => {
    const result = await exportDicomAnnotations(ctx);
    ctx.type = 'application/dicom';
    ctx.set('Content-Disposition', `attachment; filename="${result.fileName}"`);
    ctx.set('X-DICOM-SOP-Instance-UID', result.sopInstanceUid);
    ctx.set('X-DICOM-SOP-Class-UID', result.sopClassUid);
    ctx.body = result.buffer;
  })
);
router.post(
  '/studies/:studyUid/annotations/dicom/import',
  auditLog('annotation.dicom.import', 'annotation', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist', 'technologist'),
  wrap(importDicomAnnotations)
);

router.get(
  '/studies/:studyUid/report',
  auditLog('report.view', 'report', { idParam: 'studyUid' }),
  authMiddleware,
  wrap(getReport)
);
router.post(
  '/studies/:studyUid/report',
  auditLog('report.create', 'report', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist'),
  wrap(createReport)
);
router.put(
  '/studies/:studyUid/report',
  auditLog('report.update', 'report', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist'),
  wrap(updateReport)
);
router.post(
  '/studies/:studyUid/report/review',
  auditLog('report.review', 'report', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist'),
  wrap(reviewReport)
);
router.post(
  '/studies/:studyUid/report/sign',
  auditLog('report.sign', 'report', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist'),
  wrap(signReport)
);
router.post(
  '/studies/:studyUid/report/reopen',
  auditLog('report.reopen', 'report', { idParam: 'studyUid' }),
  authMiddleware,
  requireRole('admin', 'radiologist'),
  wrap(reopenReport)
);

// 归档：admin / technologist
router.post(
  '/studies',
  auditLog('instance.ingest', 'instance'),
  authMiddleware,
  requireRole('admin', 'technologist'),
  wrap(stow)
); // STOW-RS 接收影像
router.post(
  '/demo/seed',
  auditLog('demo.seed', 'study'),
  authMiddleware,
  requireRole('admin', 'technologist'),
  wrap(seed)
); // 生成演示检查

// 批注读：任意登录用户
router.get('/annotations', authMiddleware, wrap(listAnnotations));
// 批注写删：admin / radiologist / technologist
router.post(
  '/annotations',
  auditLog('annotation.save', 'annotation'),
  authMiddleware,
  requireRole('admin', 'radiologist', 'technologist'),
  wrap(saveAnnotations)
);
router.delete(
  '/annotations/:uid',
  auditLog('annotation.delete', 'annotation', { idParam: 'uid' }),
  authMiddleware,
  requireRole('admin', 'radiologist', 'technologist'),
  wrap(deleteAnnotation)
);
router.delete(
  '/annotations',
  auditLog('annotation.clear', 'annotation'),
  authMiddleware,
  requireRole('admin', 'radiologist', 'technologist'),
  wrap(clearStudyAnnotations)
);

export default router;