import { Readable } from 'node:stream';
import path from 'node:path';
import fs from 'node:fs/promises';
import * as dcmjs from 'dcmjs';
import dicomAnnotationService, {
  DICOM_ANNOTATION_SOP_CLASS_UIDS,
} from '../src/services/DicomAnnotationService.js';
import annotationStore from '../src/services/AnnotationService.js';
import PacsService from '../src/services/PacsService.js';
import DicomAnnotationValidator from '../src/validators/DicomAnnotationValidator.js';
import {
  exportDicomAnnotations,
  importDicomAnnotations,
  listDicomAnnotationObjects,
} from '../src/controllers/pacsController/dicomAnnotations.js';
import { getConnectionWithCharset, pool } from '../src/config/database.js';
import { storageRoot } from '../src/utils/pacsStorage.js';
import { buildDicomFile, makeUid } from './fixtures/dicom.js';
import { ensurePacsTables } from './helpers/pacsDb.js';

const { DicomMessage, DicomMetaDictionary, datasetToBuffer } = dcmjs.data;
const studies = new Set();
let fixtureCounter = 0;

const parse = (buffer) => {
  const parsed = DicomMessage.readFile(new Uint8Array(buffer));
  return DicomMetaDictionary.naturalizeDataset(parsed.dict);
};
const encode = (dataset) => {
  dataset._meta ||= {};
  return Buffer.from(datasetToBuffer(dataset));
};
const asArray = (value) => (value == null ? [] : Array.isArray(value) ? value : [value]);
const pointKey = (point) => `${Number(point[0]).toFixed(3)},${Number(point[1]).toFixed(3)}`;
const sortedPointKeys = (points) => points.map(pointKey).sort();

const toolPoints = {
  Length: [[1, 1, 0], [5, 1, 0]],
  Angle: [[1, 1, 0], [4, 1, 0], [4, 4, 0]],
  // 第一轴为短轴，导出时会按 DICOM 要求调整为长轴优先。
  EllipticalROI: [[5, 2, 0], [5, 6, 0], [1, 4, 0], [9, 4, 0]],
  RectangleROI: [[1, 1, 0], [1, 6, 0], [9, 6, 0], [9, 1, 0]],
  ArrowAnnotate: [[2, 2, 0], [8, 7, 0]],
  Bidirectional: [[1, 4, 0], [9, 4, 0], [5, 1, 0], [5, 7, 0]],
};

function recordFor(studyUid, sopUid, toolName, index) {
  const annotationUID = `${toolName}-${++fixtureCounter}`;
  return {
    annotationUID,
    studyUid,
    sopUid,
    toolName,
    payload: {
      annotationUID,
      highlighted: false,
      invalidated: true,
      isLocked: false,
      isVisible: true,
      metadata: {
        toolName,
        referencedImageId: `wadouri:/sf-web/pacs/studies/${studyUid}/instances/${sopUid}`,
        FrameOfReferenceUID: '1.2.826.0.1.3680043.10.999.1',
        viewPlaneNormal: [0, 0, 1],
        viewUp: [0, 1, 0],
      },
      data: {
        handles: {
          points: toolPoints[toolName] || [[1, 1, 0]],
          activeHandleIndex: null,
          textBox: {
            hasMoved: false,
            worldPosition: [0, 0, 0],
            worldBoundingBox: {
              topLeft: [0, 0, 0], topRight: [0, 0, 0],
              bottomLeft: [0, 0, 0], bottomRight: [0, 0, 0],
            },
          },
        },
        cachedStats: {},
        label: toolName === 'ArrowAnnotate' ? '注意此处' : '',
      },
    },
  };
}

async function createAnnotations(includeUnknown = true) {
  // 每个用例独立前缀，禁止复用或清空真实 Study。
  const studyUid = makeUid('1.2.826.0.1.3680043.10.999');
  studies.add(studyUid);
  const image = buildDicomFile({
    studyInstanceUid: studyUid,
    patientName: 'Dicom^Annotation',
    patientId: `TEST-${fixtureCounter}`,
    modality: 'CT',
  });
  await PacsService.store(image.buffer);
  const records = Object.keys(toolPoints).map((toolName, index) =>
    recordFor(studyUid, image.sopInstanceUid, toolName, index)
  );
  if (includeUnknown) records.push(recordFor(studyUid, image.sopInstanceUid, 'ProbeTool', 99));
  await annotationStore.saveBatch(records);
  return { studyUid, image, records };
}

async function createMultiImageAnnotations() {
  const studyUid = makeUid('1.2.826.0.1.3680043.10.999');
  studies.add(studyUid);
  const images = [0, 1].map((index) => buildDicomFile({
    studyInstanceUid: studyUid,
    seriesInstanceUid: makeUid('1.2.826.0.1.3680043.10.999'),
    patientName: 'Dicom^MultiImage',
    patientId: `TEST-MULTI-${fixtureCounter}`,
    modality: 'CT',
    instanceNumber: String(index + 1),
  }));
  for (const image of images) await PacsService.store(image.buffer);
  const records = images.map((image, index) =>
    recordFor(studyUid, image.sopInstanceUid, index === 0 ? 'Length' : 'ArrowAnnotate', index)
  );
  await annotationStore.saveBatch(records);
  return { studyUid, images, records };
}

async function cleanupTestStudies() {
  if (studies.size === 0) return;
  const uids = [...studies];
  const placeholders = uids.map(() => '?').join(',');
  await getConnectionWithCharset(async (connection) => {
    // 只删除本文件创建的唯一 Study 前缀，不调用 cleanPacsData/clearAll。
    for (const [table, studyColumn] of [
      ['pacs_dicom_annotation_objects', 'study_uid'],
      ['pacs_annotations', 'study_uid'],
      ['pacs_instances', 'study_instance_uid'],
      ['pacs_series', 'study_instance_uid'],
      ['pacs_studies', 'study_instance_uid'],
    ]) {
      await connection.query(`DELETE FROM ${table} WHERE ${studyColumn} IN (${placeholders})`, uids);
    }
  });
  await Promise.all(uids.map((uid) =>
    fs.rm(path.join(storageRoot, uid), { recursive: true, force: true })
  ));
  studies.clear();
}

beforeAll(async () => {
  await ensurePacsTables();
});

afterEach(async () => {
  await cleanupTestStudies();
});

afterAll(async () => {
  await pool.end();
});

describe('DICOM GSPS/SR 批注交换', () => {
  it('GSPS 导出/回环：六种工具、未知工具保留并提示、关联表记录', async () => {
    const { studyUid, image, records } = await createAnnotations(true);
    const result = await dicomAnnotationService.exportStudy(studyUid, {
      format: 'GSPS', createdBy: 7, creatorName: 'Tester',
    });

    expect(Object.keys(result).sort()).toEqual([
      'buffer', 'fileName', 'skippedTools', 'sopClassUid', 'sopInstanceUid',
    ]);
    expect(Buffer.isBuffer(result.buffer)).toBe(true);
    expect(result.buffer.subarray(128, 132).toString('ascii')).toBe('DICM');
    expect(result.sopClassUid).toBe(DICOM_ANNOTATION_SOP_CLASS_UIDS.GSPS);
    expect(result.fileName).toContain(result.sopInstanceUid);
    expect(result.skippedTools).toEqual([
      expect.objectContaining({ toolName: 'ProbeTool', reason: expect.stringContaining('不支持') }),
    ]);

    const dataset = parse(result.buffer);
    expect(dataset.StudyInstanceUID).toBe(studyUid);
    expect(dataset.Modality).toBe('PR');
    expect(dataset.GraphicAnnotationUnits).toBe('PIXEL');
    expect(asArray(dataset.GraphicAnnotationSequence)).toHaveLength(6);
    expect(asArray(dataset.ReferencedSeriesSequence)[0]).toMatchObject({
      SeriesInstanceUID: image.seriesInstanceUid,
      ReferencedImageSequence: [{
        ReferencedSOPClassUID: image.sopClassUid,
        ReferencedSOPInstanceUID: image.sopInstanceUid,
      }],
    });
    const bidi = asArray(dataset.GraphicAnnotationSequence).find((item) =>
      item.GraphicLayer.startsWith('BID')
    );
    expect(asArray(bidi.GraphicObjectSequence)).toHaveLength(2);

    // 导出不删除源 JSON；未知工具仍留在 AnnotationService。
    const beforeImport = await annotationStore.list({ studyUid });
    expect(beforeImport).toHaveLength(7);
    expect(beforeImport.find((item) => item.toolName === 'ProbeTool')).toBeTruthy();

    const imported = await dicomAnnotationService.import(result.buffer, { createdBy: 7 });
    expect(imported).toMatchObject({
      format: 'GSPS', savedCount: 6, sopClassUid: result.sopClassUid,
      sopInstanceUid: result.sopInstanceUid, skippedTools: [],
    });
    const afterImport = await annotationStore.list({ studyUid });
    expect(afterImport).toHaveLength(7);
    for (const sourceRecord of records.slice(0, 6)) {
      const restored = afterImport.find((item) => item.annotationUID === sourceRecord.annotationUID);
      expect(restored?.toolName).toBe(sourceRecord.toolName);
      expect(restored?.payload.metadata.dicomAnnotation).toMatchObject({
        sourceObjectUid: result.sopInstanceUid,
        sourceSOPClassUID: result.sopClassUid,
        format: 'GSPS',
        direction: 'import',
      });
      expect(sortedPointKeys(restored.payload.data.handles.points))
        .toEqual(sortedPointKeys(sourceRecord.payload.data.handles.points));
    }
    expect(afterImport.find((item) => item.toolName === 'ProbeTool')?.payload.metadata.dicomAnnotation)
      .toBeUndefined();

    const objects = await dicomAnnotationService.listObjects(studyUid);
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({
      objectUid: result.sopInstanceUid,
      studyUid,
      sopClassUid: result.sopClassUid,
      format: 'GSPS',
      version: 1,
      direction: 'import',
      storageBackend: 'mini',
      createdBy: 7,
    });
    expect(objects[0].filePath).toContain(`${studyUid}/`);
  });

  it('SR 导出/回环：TID 1500 测量组和逐图形影像引用', async () => {
    const { studyUid, image, records } = await createAnnotations(true);
    const result = await dicomAnnotationService.exportStudy(studyUid, { format: 'sr' });
    expect(result.sopClassUid).toBe(DICOM_ANNOTATION_SOP_CLASS_UIDS.ENHANCED_SR);
    expect(result.skippedTools).toHaveLength(1);

    const dataset = parse(result.buffer);
    expect(dataset.Modality).toBe('SR');
    expect(dataset.ContentTemplateSequence.TemplateIdentifier).toBe('1500');
    const root = asArray(dataset.ContentSequence)[0];
    expect(root.ConceptNameCodeSequence.CodeValue).toBe('126000');
    const imageLibrary = asArray(root.ContentSequence)[0];
    expect(imageLibrary.ContentSequence[0]).toMatchObject({
      ValueType: 'IMAGE',
      ReferencedSOPSequence: [{ ReferencedSOPInstanceUID: image.sopInstanceUid }],
    });
    const groups = asArray(root.ContentSequence).filter((item) =>
      item.ConceptNameCodeSequence?.CodeValue === '125007'
    );
    expect(groups).toHaveLength(6);
    const bidi = groups.find((group) => asArray(group.ContentSequence).some((item) =>
      item.ConceptNameCodeSequence?.CodeValue === 'TOOL'
      && item.ConceptCodeSequence?.CodeValue === 'Bidirectional'
    ));
    expect(bidi).toBeTruthy();
    const coordinates = [];
    const collect = (value) => {
      for (const item of asArray(value)) {
        if (item?.ValueType === 'SCOORD') coordinates.push(item);
        collect(item?.ContentSequence);
      }
    };
    collect(groups);
    expect(coordinates).toHaveLength(7); // Bidirectional 使用两条 LINE
    expect(coordinates.every((item) =>
      ['POINT', 'POLYLINE', 'CIRCLE', 'ELLIPSE'].includes(item.GraphicType)
    )).toBe(true);
    expect(coordinates[0].ContentSequence[0].ReferencedSOPSequence[0].ReferencedSOPInstanceUID)
      .toBe(image.sopInstanceUid);

    const imported = await dicomAnnotationService.import(result.buffer);
    expect(imported.savedCount).toBe(6);
    const saved = await annotationStore.list({ studyUid });
    expect(saved).toHaveLength(7);
    for (const sourceRecord of records.slice(0, 6)) {
      const restored = saved.find((item) => item.annotationUID === sourceRecord.annotationUID);
      expect(restored.toolName).toBe(sourceRecord.toolName);
      expect(restored.payload.metadata.dicomAnnotation.format).toBe('SR');
      expect(sortedPointKeys(restored.payload.data.handles.points))
        .toEqual(sortedPointKeys(sourceRecord.payload.data.handles.points));
    }
    expect((await dicomAnnotationService.listObjects(studyUid))[0])
      .toMatchObject({ direction: 'import', format: 'SR', objectUid: result.sopInstanceUid });
  });

  it('GSPS 多影像回环保持逐批注 SOP UID 关联', async () => {
    const { studyUid, records } = await createMultiImageAnnotations();
    const result = await dicomAnnotationService.exportStudy(studyUid, { format: 'GSPS' });
    const dataset = parse(result.buffer);
    expect(asArray(dataset.ReferencedSeriesSequence)).toHaveLength(2);

    const imported = await dicomAnnotationService.import(result.buffer);
    expect(imported.savedCount).toBe(2);
    const saved = await annotationStore.list({ studyUid });
    for (const sourceRecord of records) {
      expect(saved.find((item) => item.annotationUID === sourceRecord.annotationUID)?.sopUid)
        .toBe(sourceRecord.sopUid);
    }
  });

  it('GSPS 缺少私有映射时跳过多影像批注，避免错绑第一张图', async () => {
    const { studyUid, records } = await createMultiImageAnnotations();
    const result = await dicomAnnotationService.exportStudy(studyUid, { format: 'GSPS' });
    const dataset = parse(result.buffer);
    dataset.SOPInstanceUID = makeUid('1.2.826.0.1.3680043.10.999');
    dataset.SeriesInstanceUID = makeUid('1.2.826.0.1.3680043.10.999');
    for (const annotation of asArray(dataset.GraphicAnnotationSequence)) {
      delete annotation.PrivateCreator99PACSGSPSMap;
      delete annotation.GSPSAnnotationImageMap;
    }

    const imported = await dicomAnnotationService.import(encode(dataset));
    expect(imported.savedCount).toBe(0);
    expect(imported.skippedTools).toHaveLength(records.length);
    expect(imported.skippedTools.every((item) =>
      item.reason.includes('多影像 GSPS 缺少逐批注影像映射')
    )).toBe(true);
    expect(await annotationStore.list({ studyUid })).toHaveLength(records.length);
  });

  it('同一 GSPS SOP UID 内容冲突时拒绝导入且保留原归档', async () => {
    const { studyUid } = await createAnnotations(false);
    const result = await dicomAnnotationService.exportStudy(studyUid, { format: 'GSPS' });
    const dataset = parse(result.buffer);
    dataset.GraphicAnnotationSequence[0].UnformattedTextValue = '冲突内容';
    const changed = encode(dataset);

    await expect(dicomAnnotationService.import(changed))
      .rejects.toMatchObject({ code: 'DUPLICATE_DICOM_INSTANCE', status: 409 });
    const stored = await PacsService.getInstanceBuffer(studyUid, result.sopInstanceUid);
    expect(stored.equals(result.buffer)).toBe(true);
  });

  it('校验器拒绝非法 UID、格式和非 Part 10 数据', async () => {
    expect(DicomAnnotationValidator.validateExport({ studyUid: 'study-1' }).valid).toBe(false);
    expect(DicomAnnotationValidator.validateExport({ studyUid: '1.2.3', format: 'PDF' }).valid).toBe(false);
    expect(DicomAnnotationValidator.validateExport({ studyUid: '1.2.3', format: 'GSPS' }).valid).toBe(true);
    expect(DicomAnnotationValidator.validateImport(Buffer.from('not dicom')).valid).toBe(false);
    await expect(dicomAnnotationService.import(Buffer.from('not dicom'))).rejects.toThrow('Part 10');
  });
});

describe('DICOM 批注控制器', () => {
  it('导出返回 buffer 元数据；导入直接读取 raw body 并返回 response 风格', async () => {
    const { studyUid, records } = await createAnnotations(false);
    const exportCtx = {
      params: { studyUid }, query: { format: 'GSPS' }, request: { body: {} },
      state: { user: { id: 12, username: 'ControllerTester' } },
    };
    const result = await exportDicomAnnotations(exportCtx);
    expect(Object.keys(result).sort()).toEqual([
      'buffer', 'fileName', 'skippedTools', 'sopClassUid', 'sopInstanceUid',
    ]);
    expect(exportCtx.body).toBeUndefined();

    const importCtx = {
      req: Readable.from([result.buffer]),
      request: { headers: { 'content-type': 'application/dicom' } },
      params: {}, query: {}, state: { user: { id: 12 } },
      get: () => undefined,
    };
    const returned = await importDicomAnnotations(importCtx);
    expect(returned.savedCount).toBe(records.length);
    expect(importCtx.body).toMatchObject({
      code: 1,
      data: { format: 'GSPS', savedCount: records.length },
      msg: 'DICOM 批注导入成功',
    });

    const listCtx = { params: {}, query: { studyUid } };
    await listDicomAnnotationObjects(listCtx);
    expect(listCtx.body.code).toBe(1);
    expect(listCtx.body.data[0].objectUid).toBe(result.sopInstanceUid);
  });
});
