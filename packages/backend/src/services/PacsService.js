import OrthancPacs from '#services/OrthancPacs';

// PACS 服务门面：PACS 数据统一走 Orthanc 内核。
// 旧的 mini-PACS（磁盘 + MySQL 索引）已下线，pacs_studies / pacs_series / pacs_instances
// 三张索引表同步删除，影像统一存于 Orthanc（StorageDirectory + SQLite 索引）。
// 保留这层门面，是让工作流、HL7、标注导出等上层不直接依赖具体客户端实现。
export default {
  get aeTitle() {
    return OrthancPacs.aeTitle;
  },
  store: (buffer, options) => OrthancPacs.store(buffer, options),
  hasInstance: (sopInstanceUid) => OrthancPacs.hasInstance(sopInstanceUid),
  queryStudies: (filters) => OrthancPacs.queryStudies(filters),
  getStudy: (studyUid) => OrthancPacs.getStudy(studyUid),
  getInstanceBuffer: (studyUid, sopUid) => OrthancPacs.getInstanceBuffer(studyUid, sopUid),
  // 仅测试清理与运维脚本使用，不对应任何 HTTP 路由
  deleteStudy: (studyUid) => OrthancPacs.deleteStudy(studyUid),
  stats: () => OrthancPacs.stats(),
};
