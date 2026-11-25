import { createHash } from 'node:crypto';
import * as dcmjs from 'dcmjs';
import PacsService from '#services/PacsService';
import annotationStore from '#services/AnnotationService';
import PacsDicomAnnotationModel from '#models/PacsDicomAnnotationModel';
import DicomAnnotationValidator from '#validators/DicomAnnotationValidator';
import { isOrthancBackend } from '#config/orthanc';
import { instanceRelPath } from '#utils/pacsStorage';

const { DicomMessage, DicomMetaDictionary, datasetToBuffer } = dcmjs.data;
const EXPLICIT_VR_LITTLE_ENDIAN = '1.2.840.10008.1.2.1';
const SECONDARY_CAPTURE_UID = '1.2.840.10008.5.1.4.1.1.7';
const GSPS_UID = '1.2.840.10008.5.1.4.1.1.11.1';
const ENHANCED_SR_UID = '1.2.840.10008.5.1.4.1.1.88.22';
const COMPREHENSIVE_SR_UID = '1.2.840.10008.5.1.4.1.1.88.33';
const BASIC_TEXT_SR_UID = '1.2.840.10008.5.1.4.1.1.88.11';
const SR_CLASS_UIDS = new Set([ENHANCED_SR_UID, COMPREHENSIVE_SR_UID, BASIC_TEXT_SR_UID]);
const GSPS_PRIVATE_CREATOR = '99PACS_GSPS_MAP';
const GSPS_PRIVATE_CREATOR_NAME = 'PrivateCreator99PACSGSPSMap';
const GSPS_PRIVATE_MAP_NAME = 'GSPSAnnotationImageMap';
const GSPS_PRIVATE_CREATOR_ENTRY = {
  tag: '(0071,0010)', vr: 'LO', vm: '1', name: GSPS_PRIVATE_CREATOR_NAME, version: 'PrivateTag',
};
const GSPS_PRIVATE_MAP_ENTRY = {
  tag: '(0071,1001)', vr: 'UT', vm: '1', name: GSPS_PRIVATE_MAP_NAME, version: 'PrivateTag',
};
DicomMetaDictionary.dictionary[GSPS_PRIVATE_CREATOR_ENTRY.tag] = GSPS_PRIVATE_CREATOR_ENTRY;
DicomMetaDictionary.dictionary[GSPS_PRIVATE_MAP_ENTRY.tag] = GSPS_PRIVATE_MAP_ENTRY;
DicomMetaDictionary.nameMap[GSPS_PRIVATE_CREATOR_NAME] = GSPS_PRIVATE_CREATOR_ENTRY;
DicomMetaDictionary.nameMap[GSPS_PRIVATE_MAP_NAME] = GSPS_PRIVATE_MAP_ENTRY;

const TOOL_CODES = {
  Length: 'LEN',
  Angle: 'ANG',
  EllipticalROI: 'ELL',
  RectangleROI: 'REC',
  ArrowAnnotate: 'ARR',
  Bidirectional: 'BID',
};
const CODE_TO_TOOL = Object.fromEntries(
  Object.entries(TOOL_CODES).map(([toolName, code]) => [code, toolName])
);
const TOOL_POINT_COUNTS = {
  Length: 2,
  Angle: 3,
  EllipticalROI: 4,
  RectangleROI: 4,
  ArrowAnnotate: 2,
  Bidirectional: 4,
};

const asArray = (value) => {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
};
const first = (value) => asArray(value)[0];
const numberArray = (value) => asArray(value).map(Number);
const flattenPoints = (points) => points.flatMap((point) => [point[0], point[1]]);
const unflattenPoints = (data) => {
  const values = numberArray(data);
  const points = [];
  for (let i = 0; i + 1 < values.length; i += 2) points.push([values[i], values[i + 1]]);
  return points;
};
const newUid = () => DicomMetaDictionary.uid();
const code = (value, meaning, scheme = 'DCM') => ({
  CodeValue: value,
  CodingSchemeDesignator: scheme,
  CodeMeaning: meaning,
});
const localCode = (value, meaning) => code(value, meaning, '99PACS');
const conceptValue = (item) => first(item?.ConceptNameCodeSequence)?.CodeValue;
const conceptMeaning = (item) => first(item?.ConceptNameCodeSequence)?.CodeMeaning;

function readGspsImageMap(annotation) {
  if (annotation?.[GSPS_PRIVATE_CREATOR_NAME] !== GSPS_PRIVATE_CREATOR) return null;
  const raw = annotation[GSPS_PRIVATE_MAP_NAME];
  if (typeof raw !== 'string') return null;
  try {
    const value = JSON.parse(raw);
    if (value?.version !== 1 || typeof value.annotationUid !== 'string' || typeof value.sopUid !== 'string') {
      return null;
    }
    if (value.sopClassUid !== undefined && typeof value.sopClassUid !== 'string') return null;
    return value;
  } catch {
    return null;
  }
}

function deterministicUid(seed) {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 32);
  return `2.25.${BigInt(`0x${hex}`).toString()}`;
}

function parseDataset(buffer) {
  const validation = DicomAnnotationValidator.validateImport(buffer);
  if (!validation.valid) throw new Error(validation.message);

  // dcmjs 0.52: readFile 返回 {meta, dict}，dict 是 DICOM JSON Model；
  // naturalizeDataset 后才可作为 Dataset 使用，datasetToBuffer 负责写 Part 10。
  const parsed = DicomMessage.readFile(new Uint8Array(buffer));
  const meta = DicomMetaDictionary.naturalizeDataset(parsed.meta || {});
  const dataset = DicomMetaDictionary.naturalizeDataset(parsed.dict || {});
  dataset.SOPClassUID ||= meta.MediaStorageSOPClassUID;
  dataset.SOPInstanceUID ||= meta.MediaStorageSOPInstanceUID;
  dataset.TransferSyntaxUID ||= meta.TransferSyntaxUID || EXPLICIT_VR_LITTLE_ENDIAN;
  return dataset;
}

function writeDataset(dataset) {
  // 0.52 的 datasetToBuffer 要求自然化 Dataset 带 _meta 对象。
  dataset._meta ||= {};
  return Buffer.from(datasetToBuffer(dataset));
}

function annotationPayload(record) {
  if (typeof record.payload === 'string') {
    try {
      return JSON.parse(record.payload);
    } catch {
      return {};
    }
  }
  return record.payload || {};
}

function planeGeometry(dataset) {
  const shared = first(dataset?.SharedFunctionalGroupsSequence) || {};
  const perFrame = first(dataset?.PerFrameFunctionalGroupsSequence) || {};
  const sharedOrientation = first(shared.PlaneOrientationSequence) || {};
  const frameOrientation = first(perFrame.PlaneOrientationSequence) || {};
  const sharedPixelMeasures = first(shared.PixelMeasuresSequence) || {};
  const framePixelMeasures = first(perFrame.PixelMeasuresSequence) || {};
  const orientation = numberArray(
    dataset?.ImageOrientationPatient ?? sharedOrientation.ImageOrientationPatient
      ?? frameOrientation.ImageOrientationPatient
  );
  const position = numberArray(
    dataset?.ImagePositionPatient ?? sharedOrientation.ImagePositionPatient
      ?? frameOrientation.ImagePositionPatient
  );
  const spacing = numberArray(
    dataset?.PixelSpacing ?? sharedPixelMeasures.PixelSpacing ?? framePixelMeasures.PixelSpacing
  );
  return {
    orientation: orientation.length === 6 ? orientation : null,
    position: position.length === 3 ? position : null,
    // PixelSpacing = [行间距, 列间距]
    spacing: spacing.length === 2 && spacing.every((v) => Number.isFinite(v) && v > 0)
      ? spacing : null,
  };
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function worldToPixel(point, geometry) {
  const { orientation, position, spacing } = geometry;
  if (!orientation || !position || !spacing) return [point[0] + 0.5, point[1] + 0.5];
  const delta = [point[0] - position[0], point[1] - position[1], (point[2] ?? 0) - position[2]];
  const column = (
    delta[0] * orientation[0] + delta[1] * orientation[1] + delta[2] * orientation[2]
  ) / spacing[1];
  const row = (
    delta[0] * orientation[3] + delta[1] * orientation[4] + delta[2] * orientation[5]
  ) / spacing[0];
  // DICOM PIXEL 坐标原点位于图像左上角，左上像素中心为 (0.5, 0.5)。
  return [column + 0.5, row + 0.5];
}

function pixelToWorld(point, geometry) {
  const { orientation, position, spacing } = geometry;
  if (!orientation || !position || !spacing) {
    return [point[0] - 0.5, point[1] - 0.5, 0];
  }
  const column = (point[0] - 0.5) * spacing[1];
  const row = (point[1] - 0.5) * spacing[0];
  return [
    position[0] + orientation[0] * column + orientation[3] * row,
    position[1] + orientation[1] * column + orientation[4] * row,
    position[2] + orientation[2] * column + orientation[5] * row,
  ];
}

function mapAnnotation(record, source) {
  const payload = annotationPayload(record);
  const toolName = record.toolName || payload?.metadata?.toolName;
  const skipped = (reason) => ({
    annotationUID: record.annotationUID || null,
    toolName: toolName || '(unknown)',
    reason,
  });
  if (!TOOL_CODES[toolName]) return { skipped: skipped('不支持的 Cornerstone 工具') };

  const points = payload?.data?.handles?.points;
  if (!Array.isArray(points) || points.length !== TOOL_POINT_COUNTS[toolName]
      || !points.every((p) => Array.isArray(p) && p.length >= 2
        && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))) {
    return { skipped: skipped(`工具需要 ${TOOL_POINT_COUNTS[toolName]} 个有效平面控制点`) };
  }
  if (!record.sopUid || !DicomAnnotationValidator.validateSopUid(record.sopUid).valid) {
    return { skipped: skipped('缺少有效引用影像 SOP Instance UID') };
  }
  if (typeof record.annotationUID !== 'string' || !record.annotationUID
      || record.annotationUID.length > 64) {
    return { skipped: skipped('缺少有效 annotationUID') };
  }

  const geometry = planeGeometry(source);
  let pixelPoints = points.map((point) => worldToPixel(point, geometry));
  if (toolName === 'EllipticalROI') {
    // DICOM ELLIPSE 的前两个点是长轴端点；Cornerstone 允许任意两根轴。
    const firstAxis = Math.hypot(
      pixelPoints[1][0] - pixelPoints[0][0], pixelPoints[1][1] - pixelPoints[0][1]
    );
    const secondAxis = Math.hypot(
      pixelPoints[3][0] - pixelPoints[2][0], pixelPoints[3][1] - pixelPoints[2][1]
    );
    if (secondAxis > firstAxis) pixelPoints = [pixelPoints[2], pixelPoints[3], pixelPoints[0], pixelPoints[1]];
  }

  let graphics;
  if (toolName === 'Bidirectional') {
    graphics = [
      { GraphicType: 'LINE', GraphicData: flattenPoints(pixelPoints.slice(0, 2)) },
      { GraphicType: 'LINE', GraphicData: flattenPoints(pixelPoints.slice(2, 4)) },
    ];
  } else {
    const graphicType = {
      Length: 'LINE',
      Angle: 'POLYLINE',
      EllipticalROI: 'ELLIPSE',
      RectangleROI: 'RECTANGLE',
      ArrowAnnotate: 'LINE',
    }[toolName];
    graphics = [{ GraphicType: graphicType, GraphicData: flattenPoints(pixelPoints) }];
  }

  return {
    record,
    source,
    toolName,
    pixelPoints,
    graphics,
    label: String(payload?.data?.label ?? payload?.label ?? '').slice(0, 1024),
  };
}

function copyCommonStudyTags(target, source, studyUid) {
  for (const tag of [
    'PatientName', 'PatientID', 'PatientBirthDate', 'PatientSex',
    'StudyDate', 'StudyTime', 'AccessionNumber', 'StudyID',
    'ReferringPhysicianName', 'FrameOfReferenceUID',
  ]) {
    if (source?.[tag] != null && source[tag] !== '') target[tag] = source[tag];
  }
  target.PatientName ??= '';
  target.PatientID ??= '';
  target.PatientSex ??= 'O';
  target.StudyDate ??= DicomMetaDictionary.date();
  target.StudyTime ??= DicomMetaDictionary.time();
  target.StudyID ??= '1';
  target.StudyInstanceUID = studyUid;
  target.SpecificCharacterSet = 'ISO_IR 192';
}

function makeBaseDataset({ studyUid, source, sopClassUid, modality, format, creatorName }) {
  const sopInstanceUid = newUid();
  const dataset = {
    _meta: {},
    SOPClassUID: sopClassUid,
    SOPInstanceUID: sopInstanceUid,
    SeriesInstanceUID: newUid(),
    StudyInstanceUID: studyUid,
    Modality: modality,
    SeriesNumber: '99',
    InstanceNumber: '1',
    SeriesDescription: `DICOM ${format} annotations`,
    ImageType: ['DERIVED', 'PRIMARY'],
    ContentDate: DicomMetaDictionary.date(),
    ContentTime: DicomMetaDictionary.time(),
    ContentLabel: 'ANNOTATION',
    ContentDescription: 'Cornerstone JSON annotations',
    ContentCreatorName: String(creatorName || 'PACS').slice(0, 64),
    SoftwareVersions: '1',
  };
  copyCommonStudyTags(dataset, source, studyUid);
  return dataset;
}

function buildReferencedSeries(mapped, sources, fallbackSeriesUid, imageSequenceName) {
  const groups = new Map();
  for (const item of mapped) {
    const source = sources.get(item.record.sopUid);
    const seriesUid = source?.SeriesInstanceUID
      || item.record.payload?.metadata?.SeriesInstanceUID
      || fallbackSeriesUid;
    if (!groups.has(seriesUid)) groups.set(seriesUid, []);
    const images = groups.get(seriesUid);
    if (!images.some((image) => image.ReferencedSOPInstanceUID === item.record.sopUid)) {
      images.push({
        ReferencedSOPClassUID: source?.SOPClassUID || SECONDARY_CAPTURE_UID,
        ReferencedSOPInstanceUID: item.record.sopUid,
      });
    }
  }
  return [...groups.entries()].map(([seriesUid, images]) => ({
    SeriesInstanceUID: seriesUid,
    [imageSequenceName]: images,
  }));
}

function graphicObjects(item) {
  return item.graphics.map((graphic) => ({
    GraphicType: graphic.GraphicType,
    GraphicData: graphic.GraphicData,
    NumberOfGraphicPoints: graphic.GraphicData.length / 2,
    GraphicFilled: ['ELLIPSE', 'RECTANGLE'].includes(item.toolName) ? 'Y' : 'N',
  }));
}

function textObject(item) {
  if (!item.label) return null;
  const [x, y] = item.pixelPoints[0];
  return {
    AnchorPoint: [x, y],
    AnchorPointVisibility: 'Y',
    BoundingBoxTopLeftHandCorner: [x, y],
    BoundingBoxBottomRightHandCorner: [x + Math.max(4, item.label.length), y + 1],
    TextValue: item.label,
  };
}

function buildGsps({ studyUid, mapped, sources, creatorName }) {
  const dataset = makeBaseDataset({
    studyUid, source: first(mapped)?.source, sopClassUid: GSPS_UID,
    modality: 'PR', format: 'GSPS', creatorName,
  });
  dataset.PresentationCreationDate = DicomMetaDictionary.date();
  dataset.PresentationCreationTime = DicomMetaDictionary.time();
  dataset.PresentationSizeMode = 'TRUE SIZE';
  dataset.GraphicAnnotationUnits = 'PIXEL';
  dataset.ReferencedSeriesSequence = buildReferencedSeries(mapped, sources, newUid(), 'ReferencedImageSequence');

  const layers = [];
  const annotations = [];
  mapped.forEach((item, index) => {
    const layer = `${TOOL_CODES[item.toolName]}${String(index + 1).padStart(6, '0')}`;
    layers.push({
      GraphicLayer: layer,
      GraphicLayerOrder: index + 1,
      // LO(64) 恰好可保存现有 annotation_uid，不引入私有 DICOM 标签。
      GraphicLayerDescription: item.record.annotationUID,
    });
    const annotation = {
      GraphicLayer: layer,
      UnformattedTextValue: item.label,
      GraphicObjectSequence: graphicObjects(item),
      [GSPS_PRIVATE_CREATOR_NAME]: GSPS_PRIVATE_CREATOR,
      [GSPS_PRIVATE_MAP_NAME]: JSON.stringify({
        version: 1,
        annotationUid: item.record.annotationUID,
        sopUid: item.record.sopUid,
        sopClassUid: sources.get(item.record.sopUid)?.SOPClassUID,
      }),
    };
    const text = textObject(item);
    if (text) annotation.TextObjectSequence = [text];
    annotations.push(annotation);
  });
  dataset.GraphicLayerSequence = layers;
  dataset.GraphicAnnotationSequence = annotations;
  return dataset;
}

function srCoordinate(item, reference) {
  // SR SCOORD 的 GraphicType 枚举仅含 POINT/POLYLINE/CIRCLE/ELLIPSE；
  // LINE/RECTANGLE 用 POLYLINE 表达，工具语义由 99PACS TOOL 代码保留。
  const graphicType = ['LINE', 'RECTANGLE'].includes(item.graphics[0].GraphicType)
    ? 'POLYLINE' : item.graphics[0].GraphicType;
  return {
    RelationshipType: 'CONTAINS',
    ValueType: 'SCOORD',
    GraphicType: graphicType,
    GraphicData: item.graphics[0].GraphicData,
    ContentSequence: [{
      RelationshipType: 'SELECTED FROM',
      ValueType: 'IMAGE',
      ReferencedSOPSequence: [reference],
    }],
  };
}

function buildSr({ studyUid, mapped, sources, creatorName }) {
  const dataset = makeBaseDataset({
    studyUid, source: first(mapped)?.source, sopClassUid: ENHANCED_SR_UID,
    modality: 'SR', format: 'SR', creatorName,
  });
  const references = buildReferencedSeries(mapped, sources, newUid(), 'ReferencedSOPSequence');
  dataset.ContinuityOfContent = 'SEPARATE';
  dataset.CompletionFlag = 'COMPLETE';
  dataset.VerificationFlag = 'UNVERIFIED';
  dataset.ContentTemplateSequence = { MappingResource: 'DCMR', TemplateIdentifier: '1500' };
  dataset.CodingSchemeIdentificationSequence = [{
    CodingSchemeDesignator: '99PACS',
    CodingSchemeName: 'Local PACS Cornerstone annotation tools',
    CodingSchemeVersion: '1',
    CodingSchemeResponsibleOrganization: 'Local PACS',
  }];
  dataset.CurrentRequestedProcedureEvidenceSequence = [{
    StudyInstanceUID: studyUid,
    ReferencedSeriesSequence: references,
  }];

  const groups = mapped.map((item) => {
    const source = sources.get(item.record.sopUid);
    const reference = {
      ReferencedSOPClassUID: source?.SOPClassUID || SECONDARY_CAPTURE_UID,
      ReferencedSOPInstanceUID: item.record.sopUid,
    };
    const content = [{
      RelationshipType: 'HAS OBS CONTEXT',
      ValueType: 'TEXT',
      ConceptNameCodeSequence: code('112039', 'Tracking Identifier'),
      TextValue: item.record.annotationUID,
    }, {
      RelationshipType: 'HAS OBS CONTEXT',
      ValueType: 'UIDREF',
      ConceptNameCodeSequence: code('112040', 'Tracking Unique Identifier'),
      UID: newUid(),
    }, {
      RelationshipType: 'HAS CONCEPT MOD',
      ValueType: 'CODE',
      ConceptNameCodeSequence: localCode('TOOL', 'Cornerstone Tool Name'),
      ConceptCodeSequence: localCode(item.toolName, item.toolName),
    }];
    if (item.label) {
      content.push({
        RelationshipType: 'HAS CONCEPT MOD',
        ValueType: 'TEXT',
        ConceptNameCodeSequence: localCode('LABEL', 'Annotation Label'),
        TextValue: item.label,
      });
    }
    if (item.toolName === 'Bidirectional') {
      content.push({
        ...srCoordinate({ ...item, graphics: [item.graphics[0]] }, reference),
      }, {
        ...srCoordinate({ ...item, graphics: [item.graphics[1]] }, reference),
      });
    } else {
      content.push(srCoordinate(item, reference));
    }
    return {
      RelationshipType: 'CONTAINS',
      ValueType: 'CONTAINER',
      ConceptNameCodeSequence: code('125007', 'Measurement Group'),
      ContinuityOfContent: 'SEPARATE',
      ContentSequence: content,
    };
  });

  const imageReferences = new Map();
  for (const series of references) {
    for (const reference of series.ReferencedSOPSequence) {
      imageReferences.set(reference.ReferencedSOPInstanceUID, reference);
    }
  }
  const imageLibrary = [...imageReferences.values()].map((reference) => ({
    RelationshipType: 'CONTAINS',
    ValueType: 'IMAGE',
    ReferencedSOPSequence: [reference],
  }));

  dataset.ContentSequence = [{
    ValueType: 'CONTAINER',
    ConceptNameCodeSequence: code('126000', 'Imaging Measurement Report'),
    ContinuityOfContent: 'SEPARATE',
    ContentSequence: [{
      RelationshipType: 'CONTAINS',
      ValueType: 'CONTAINER',
      ConceptNameCodeSequence: code('111028', 'Image Library'),
      ContinuityOfContent: 'SEPARATE',
      ContentSequence: imageLibrary,
    }, ...groups],
  }];
  return dataset;
}

function collectContentItems(value, output = []) {
  for (const item of asArray(value)) {
    if (!item || typeof item !== 'object') continue;
    if (item.ValueType) output.push(item);
    collectContentItems(item.ContentSequence, output);
  }
  return output;
}

function referencedImages(dataset) {
  const images = [];
  for (const series of asArray(dataset.ReferencedSeriesSequence)) {
    for (const image of asArray(series.ReferencedImageSequence ?? series.ReferencedSOPSequence)) {
      images.push({
        sopUid: image.ReferencedSOPInstanceUID,
        sopClassUid: image.ReferencedSOPClassUID,
        seriesUid: series.SeriesInstanceUID,
      });
    }
  }
  for (const evidence of asArray(dataset.CurrentRequestedProcedureEvidenceSequence)) {
    for (const series of asArray(evidence.ReferencedSeriesSequence)) {
      for (const image of asArray(series.ReferencedSOPSequence)) {
        images.push({
          sopUid: image.ReferencedSOPInstanceUID,
          sopClassUid: image.ReferencedSOPClassUID,
          seriesUid: series.SeriesInstanceUID,
        });
      }
    }
  }
  return images;
}

function imageReferenceFromContent(item) {
  for (const child of asArray(item?.ContentSequence)) {
    if (child?.ValueType !== 'IMAGE') continue;
    const reference = first(child.ReferencedSOPSequence);
    if (reference?.ReferencedSOPInstanceUID) return reference;
  }
  return null;
}

function inferTool(graphics) {
  if (graphics.length === 2 && graphics.every((g) => g.GraphicType === 'LINE')) return 'Bidirectional';
  const graphic = graphics[0];
  if (!graphic) return null;
  if (graphic.GraphicType === 'LINE') return 'Length';
  if (graphic.GraphicType === 'ELLIPSE') return 'EllipticalROI';
  if (graphic.GraphicType === 'RECTANGLE') return 'RectangleROI';
  if (graphic.GraphicType === 'POLYLINE') {
    const count = numberArray(graphic.GraphicData).length / 2;
    if (count === 3) return 'Angle';
    if (count === 2) return 'ArrowAnnotate';
  }
  return null;
}

function safeAnnotationUid(value, seed) {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(value)
    ? value : deterministicUid(seed);
}

function makeCornerstoneRecord({
  annotationUID, toolName, points, label, sopUid, sopClassUid, source,
  sourceObjectUid, sourceClassUid, format, graphicTypes,
}) {
  const geometry = planeGeometry(source);
  const worldPoints = points.map((point) => pixelToWorld(point, geometry));
  const orientation = geometry.orientation;
  const viewPlaneNormal = orientation
    ? cross(orientation.slice(0, 3), orientation.slice(3, 6)) : [0, 0, 1];
  const viewUp = orientation ? orientation.slice(3, 6) : [0, 1, 0];
  return {
    annotationUID,
    studyUid: source?.StudyInstanceUID,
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
        referencedImageId: `wadouri:/sf-web/pacs/studies/${source?.StudyInstanceUID}/instances/${sopUid}`,
        ...(source?.FrameOfReferenceUID ? { FrameOfReferenceUID: source.FrameOfReferenceUID } : {}),
        viewPlaneNormal,
        viewUp,
        dicomAnnotation: {
          sourceObjectUid,
          sourceSOPClassUID: sourceClassUid,
          sourceSOPInstanceUID: sopUid,
          referencedSOPClassUID: sopClassUid,
          format,
          direction: 'import',
          graphicTypes,
        },
      },
      data: {
        handles: {
          points: worldPoints,
          activeHandleIndex: null,
          textBox: {
            hasMoved: false,
            worldPosition: [0, 0, 0],
            worldBoundingBox: {
              topLeft: [0, 0, 0], topRight: [0, 0, 0],
              bottomLeft: [0, 0, 0], bottomRight: [0, 0, 0],
            },
          },
          ...(toolName === 'ArrowAnnotate' ? { arrowFirst: true } : {}),
        },
        cachedStats: {},
        label: label || '',
        ...(toolName === 'EllipticalROI' ? { initialRotation: 0 } : {}),
      },
    },
  };
}

class DicomAnnotationService {
  constructor({ pacsStore = PacsService, annotations = annotationStore, model = PacsDicomAnnotationModel } = {}) {
    this.pacsStore = pacsStore;
    this.annotations = annotations;
    this.model = model;
  }

  async sourceDataset(studyUid, sopUid, cache) {
    if (!sopUid) return null;
    // SOP Instance UID 全局唯一；缓存同时供导出引用序列和导入解析复用。
    if (cache.has(sopUid)) return cache.get(sopUid);
    let source = null;
    try {
      const buffer = await this.pacsStore.getInstanceBuffer(studyUid, sopUid);
      if (buffer) source = parseDataset(buffer);
    } catch {
      // 外部 DICOM 可能只带引用、PACS 中没有源影像；导出仍可按平面坐标生成。
      source = null;
    }
    cache.set(sopUid, source);
    return source;
  }

  async association(dataset, format, direction, createdBy, annotationUid = null) {
    const storageBackend = isOrthancBackend() ? 'orthanc' : 'mini';
    return this.model.upsert({
      objectUid: dataset.SOPInstanceUID,
      studyUid: dataset.StudyInstanceUID,
      annotationUid,
      sopClassUid: dataset.SOPClassUID,
      format,
      version: 1,
      direction,
      storageBackend,
      filePath: storageBackend === 'mini'
        ? instanceRelPath(dataset.StudyInstanceUID, dataset.SeriesInstanceUID, dataset.SOPInstanceUID)
        : null,
      createdBy,
    });
  }

  async exportStudy(studyUid, options = {}) {
    const validation = DicomAnnotationValidator.validateExport({ studyUid, ...options });
    if (!validation.valid) throw new Error(validation.message);
    const format = validation.format;
    const records = await this.annotations.list({ studyUid, sopUid: options.sopUid });
    const skippedTools = [];
    const sources = new Map();
    const mapped = [];

    for (const record of records) {
      const source = await this.sourceDataset(record.studyUid || studyUid, record.sopUid, sources);
      const result = mapAnnotation(record, source);
      if (result.skipped) skippedTools.push(result.skipped);
      else mapped.push(result);
    }
    if (mapped.length === 0) throw new Error('没有可导出的 Length/Angle/EllipticalROI/RectangleROI/ArrowAnnotate/Bidirectional 批注');

    const dataset = format === 'GSPS'
      ? buildGsps({ studyUid, mapped, sources, creatorName: options.creatorName })
      : buildSr({ studyUid, mapped, sources, creatorName: options.creatorName });
    const buffer = writeDataset(dataset);
    await this.pacsStore.store(buffer);
    await this.association(
      dataset, format, 'export', options.createdBy,
      mapped.length === 1 ? mapped[0].record.annotationUID : null
    );

    return {
      buffer,
      sopInstanceUid: dataset.SOPInstanceUID,
      sopClassUid: dataset.SOPClassUID,
      fileName: `${format.toLowerCase()}-${dataset.SOPInstanceUID}.dcm`,
      skippedTools,
    };
  }

  async parseGsps(dataset, sourceCache, skippedTools) {
    const images = referencedImages(dataset);
    const layers = new Map(asArray(dataset.GraphicLayerSequence).map((layer) => [layer.GraphicLayer, layer]));
    const records = [];

    for (const [index, annotation] of asArray(dataset.GraphicAnnotationSequence).entries()) {
      const layer = layers.get(annotation.GraphicLayer);
      const layerCode = String(annotation.GraphicLayer || '').match(/^(LEN|ANG|ELL|REC|ARR|BID)\d+$/)?.[1];
      const graphics = asArray(annotation.GraphicObjectSequence).map((graphic) => ({
        GraphicType: graphic.GraphicType,
        GraphicData: numberArray(graphic.GraphicData),
      }));
      const toolName = CODE_TO_TOOL[layerCode] || inferTool(graphics);
      if (!TOOL_CODES[toolName]) {
        skippedTools.push({ annotationUID: layer?.GraphicLayerDescription || null, toolName: '(unknown)', reason: 'GSPS 图形无法映射到受支持工具' });
        continue;
      }
      const expectedGraphics = toolName === 'Bidirectional' ? 2 : 1;
      if (graphics.length !== expectedGraphics) {
        skippedTools.push({ annotationUID: layer?.GraphicLayerDescription || null, toolName, reason: 'GSPS 图形数量与工具不匹配' });
        continue;
      }
      const imageMap = readGspsImageMap(annotation);
      let reference;
      if (imageMap) {
        if (layer?.GraphicLayerDescription && imageMap.annotationUid !== layer.GraphicLayerDescription) {
          skippedTools.push({ annotationUID: layer?.GraphicLayerDescription || null, toolName, reason: 'GSPS 私有影像映射与图形层不匹配' });
          continue;
        }
        reference = images.find((image) => image.sopUid === imageMap.sopUid
          && (!imageMap.sopClassUid || !image.sopClassUid || image.sopClassUid === imageMap.sopClassUid));
        if (!reference) {
          skippedTools.push({ annotationUID: layer?.GraphicLayerDescription || null, toolName, reason: 'GSPS 私有影像映射未命中引用影像' });
          continue;
        }
      } else if (images.length === 1) {
        reference = images[0];
      } else {
        skippedTools.push({
          annotationUID: layer?.GraphicLayerDescription || null,
          toolName,
          reason: images.length === 0 ? 'GSPS 缺少引用影像' : '多影像 GSPS 缺少逐批注影像映射',
        });
        continue;
      }
      const points = graphics.flatMap((graphic) => unflattenPoints(graphic.GraphicData));
      const source = await this.sourceDataset(dataset.StudyInstanceUID, reference.sopUid, sourceCache);
      if (!source?.StudyInstanceUID || source.StudyInstanceUID !== dataset.StudyInstanceUID) {
        skippedTools.push({ annotationUID: layer?.GraphicLayerDescription || null, toolName, reason: '引用影像不属于当前检查或不在 PACS 中' });
        continue;
      }
      const label = first(annotation.TextObjectSequence)?.TextValue || annotation.UnformattedTextValue || '';
      records.push(makeCornerstoneRecord({
        annotationUID: safeAnnotationUid(layer?.GraphicLayerDescription, `${dataset.SOPInstanceUID}.gsps.${index}`),
        toolName,
        points,
        label,
        sopUid: reference.sopUid,
        sopClassUid: reference.sopClassUid,
        source,
        sourceObjectUid: dataset.SOPInstanceUID,
        sourceClassUid: dataset.SOPClassUID,
        format: 'GSPS',
        graphicTypes: graphics.map((graphic) => graphic.GraphicType),
      }));
    }
    return records;
  }

  async parseSr(dataset, sourceCache, skippedTools) {
    const images = referencedImages(dataset);
    const items = collectContentItems(dataset.ContentSequence);
    const groups = items.filter((item) => conceptValue(item) === '125007'
      || conceptMeaning(item) === 'Measurement Group');
    const records = [];

    for (const [index, group] of groups.entries()) {
      const children = collectContentItems(group.ContentSequence);
      const tracking = children.find((item) => conceptValue(item) === '112039');
      const toolItem = children.find((item) => {
        const name = first(item.ConceptNameCodeSequence);
        return name?.CodingSchemeDesignator === '99PACS' && name?.CodeValue === 'TOOL';
      });
      const labelItem = children.find((item) => {
        const name = first(item.ConceptNameCodeSequence);
        return name?.CodingSchemeDesignator === '99PACS' && name?.CodeValue === 'LABEL';
      });
      const graphics = children.filter((item) => ['SCOORD', 'SCOORD3D'].includes(item.ValueType));
      if (graphics.some((item) => item.ValueType === 'SCOORD3D')) {
        skippedTools.push({ annotationUID: tracking?.TextValue || null, toolName: '(unknown)', reason: '暂不支持 SR SCOORD3D 三维坐标' });
        continue;
      }
      const normalizedGraphics = graphics.map((item) => ({
        GraphicType: item.GraphicType,
        GraphicData: numberArray(item.GraphicData),
      }));
      const toolName = first(toolItem?.ConceptCodeSequence)?.CodeValue || inferTool(normalizedGraphics);
      if (!TOOL_CODES[toolName]) {
        skippedTools.push({ annotationUID: tracking?.TextValue || null, toolName: toolName || '(unknown)', reason: 'SR 图形无法映射到受支持工具' });
        continue;
      }
      const reference = imageReferenceFromContent(graphics[0]) || images[0];
      if (!reference?.ReferencedSOPInstanceUID && !reference?.sopUid) {
        skippedTools.push({ annotationUID: tracking?.TextValue || null, toolName, reason: 'SR 缺少引用影像' });
        continue;
      }
      const sopUid = reference.ReferencedSOPInstanceUID || reference.sopUid;
      const sopClassUid = reference.ReferencedSOPClassUID || reference.sopClassUid;
      const source = await this.sourceDataset(dataset.StudyInstanceUID, sopUid, sourceCache);
      if (!source?.StudyInstanceUID || source.StudyInstanceUID !== dataset.StudyInstanceUID) {
        skippedTools.push({ annotationUID: tracking?.TextValue || null, toolName, reason: '引用影像不属于当前检查或不在 PACS 中' });
        continue;
      }
      records.push(makeCornerstoneRecord({
        annotationUID: safeAnnotationUid(tracking?.TextValue, `${dataset.SOPInstanceUID}.sr.${index}`),
        toolName,
        points: normalizedGraphics.flatMap((graphic) => unflattenPoints(graphic.GraphicData)),
        label: labelItem?.TextValue || '',
        sopUid,
        sopClassUid,
        source,
        sourceObjectUid: dataset.SOPInstanceUID,
        sourceClassUid: dataset.SOPClassUID,
        format: 'SR',
        graphicTypes: normalizedGraphics.map((graphic) => graphic.GraphicType),
      }));
    }
    return records;
  }

  async archiveImport(buffer, dataset) {
    const sopUid = dataset.SOPInstanceUID;
    const studyUid = dataset.StudyInstanceUID;
    const exists = await this.pacsStore.hasInstance(sopUid);
    if (!exists) {
      try {
        await this.pacsStore.store(buffer, { overwrite: false });
        return;
      } catch (error) {
        const duplicate = error.code === 'DUPLICATE_DICOM_INSTANCE'
          || error.code === 'EEXIST' || error.code === 'ER_DUP_ENTRY' || error.status === 409;
        if (!duplicate) throw error;
      }
    }

    const existing = await this.pacsStore.getInstanceBuffer(studyUid, sopUid);
    if (!existing || !Buffer.from(existing).equals(Buffer.from(buffer))) {
      throw Object.assign(
        new Error(`DICOM SOP Instance UID 已存在且内容不同: ${sopUid}`),
        { code: 'DUPLICATE_DICOM_INSTANCE', status: 409 }
      );
    }
  }

  async import(buffer, options = {}) {
    const dataset = parseDataset(buffer);
    const format = dataset.SOPClassUID === GSPS_UID ? 'GSPS'
      : SR_CLASS_UIDS.has(dataset.SOPClassUID) ? 'SR' : null;
    if (!format) throw new Error('仅支持 GSPS 或 SR SOP Class 的 DICOM 批注对象');
    const studyValidation = DicomAnnotationValidator.validateStudyUid(dataset.StudyInstanceUID);
    if (!studyValidation.valid) throw new Error(studyValidation.message);
    if (options.expectedStudyUid && options.expectedStudyUid !== dataset.StudyInstanceUID) {
      throw new Error('DICOM 批注对象不属于当前检查');
    }

    await this.archiveImport(buffer, dataset);
    const skippedTools = [];
    const sourceCache = new Map();
    const records = format === 'GSPS'
      ? await this.parseGsps(dataset, sourceCache, skippedTools)
      : await this.parseSr(dataset, sourceCache, skippedTools);
    const saved = records.length > 0 ? await this.annotations.saveBatch(records) : [];
    await this.association(
      dataset, format, 'import', options.createdBy,
      saved.length === 1 ? saved[0].annotationUID : null
    );

    return {
      format,
      studyUid: dataset.StudyInstanceUID,
      sopInstanceUid: dataset.SOPInstanceUID,
      sopClassUid: dataset.SOPClassUID,
      savedCount: saved.length,
      annotations: saved,
      skippedTools,
    };
  }

  async listObjects(studyUid) {
    const validation = DicomAnnotationValidator.validateStudyUid(studyUid);
    if (!validation.valid) throw new Error(validation.message);
    return this.model.listObjects(studyUid);
  }
}

export const DICOM_ANNOTATION_SOP_CLASS_UIDS = Object.freeze({
  GSPS: GSPS_UID,
  ENHANCED_SR: ENHANCED_SR_UID,
  COMPREHENSIVE_SR: COMPREHENSIVE_SR_UID,
  BASIC_TEXT_SR: BASIC_TEXT_SR_UID,
});

export default new DicomAnnotationService();
