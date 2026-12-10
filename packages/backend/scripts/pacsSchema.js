// PACS 业务表结构。单一数据源：迁移脚本、initAdmin、测试共用。
// 影像本体统一由 Orthanc 内核归档，数据库只保存批注、报告、工作流、审计等业务数据。
// 每个字段都带中文注释，便于直接看 information_schema 或建表语句理解语义。
export const pacsTables = [
  {
    name: 'pacs_annotations',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_annotations (
        id INT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        annotation_uid VARCHAR(64) NOT NULL UNIQUE COMMENT '批注唯一标识，由前端生成',
        study_uid VARCHAR(64) NOT NULL COMMENT '所属检查的 StudyInstanceUID',
        sop_uid VARCHAR(64) COMMENT '所属影像的 SOPInstanceUID',
        tool_name VARCHAR(64) COMMENT '标注工具名，如 Length/Angle/EllipticalROI/ArrowAnnotate',
        payload JSON NOT NULL COMMENT '标注数据，含坐标点、标签与样式',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
        INDEX idx_study (study_uid),
        INDEX idx_sop (sop_uid)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='阅片批注（箭头、测量、ROI 等前端标注）';
    `,
  },
  {
    // P3 安全审计：记录登录与 PACS 敏感操作（调阅/归档/批注写删），含拒绝尝试。
    // user_id 无外键：登录失败/匿名尝试也需落审计，不被约束阻断。
    name: 'pacs_audit_log',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_audit_log (
        id BIGINT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        user_id INT NULL COMMENT '操作人用户 ID，匿名或登录失败时为 NULL',
        username VARCHAR(50) NULL COMMENT '操作人用户名快照',
        action VARCHAR(64) NOT NULL COMMENT '操作动作，如登录、调阅、归档、批注写入、批注删除',
        resource_type VARCHAR(32) NULL COMMENT '被操作资源类型，如 study/series/annotation/report',
        resource_id VARCHAR(64) NULL COMMENT '被操作资源标识',
        study_uid VARCHAR(64) NULL COMMENT '关联检查的 StudyInstanceUID',
        ip VARCHAR(64) NULL COMMENT '客户端 IP 地址',
        user_agent VARCHAR(255) NULL COMMENT '客户端 User-Agent',
        status_code INT NULL COMMENT 'HTTP 响应状态码',
        result_code INT NULL COMMENT '业务结果码',
        detail JSON NULL COMMENT '审计详情 JSON',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '事件发生时间',
        INDEX idx_user (user_id),
        INDEX idx_action (action),
        INDEX idx_study (study_uid),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PACS 安全审计日志';
    `,
  },
  {
    name: 'pacs_reports',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_reports (
        id BIGINT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        study_uid VARCHAR(64) NOT NULL UNIQUE COMMENT '所属检查的 StudyInstanceUID，一次检查一份报告',
        template_id INT NULL COMMENT '使用的报告模板 ID',
        content JSON NOT NULL COMMENT '报告正文，含所见、结论、建议等结构化内容',
        status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT '报告状态，如 draft 草稿、pending 待审、signed 已签发',
        author_id INT NOT NULL COMMENT '书写医师用户 ID',
        reviewer_id INT NULL COMMENT '审核医师用户 ID',
        version INT NOT NULL DEFAULT 1 COMMENT '报告版本号',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
        reviewed_at TIMESTAMP NULL DEFAULT NULL COMMENT '审核完成时间',
        signed_at TIMESTAMP NULL DEFAULT NULL COMMENT '签发时间',
        INDEX idx_report_status (status),
        INDEX idx_report_author (author_id),
        INDEX idx_report_reviewer (reviewer_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='诊断报告（含审核与签发流转）';
    `,
  },
  {
    name: 'pacs_worklist',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_worklist (
        id BIGINT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        worklist_uid VARCHAR(64) NOT NULL UNIQUE COMMENT '工作单项唯一标识',
        accession_number VARCHAR(64) NULL COMMENT '检查号，RIS 登记号',
        study_instance_uid VARCHAR(64) NULL COMMENT '检查的 StudyInstanceUID',
        patient_id VARCHAR(64) NULL COMMENT '患者 ID',
        patient_name VARCHAR(255) NULL COMMENT '患者姓名',
        patient_sex VARCHAR(16) NULL COMMENT '患者性别，M 男 / F 女 / O 其他',
        patient_birth_date VARCHAR(8) NULL COMMENT '患者出生日期，格式 YYYYMMDD',
        modality VARCHAR(16) NULL COMMENT '检查模态，如 CT/MR/US',
        requested_procedure_id VARCHAR(64) NULL COMMENT '申请的检查项目 ID',
        scheduled_station_aet VARCHAR(16) NULL COMMENT '预约设备的 AE Title',
        scheduled_datetime DATETIME NULL COMMENT '预约检查时间',
        referring_physician VARCHAR(255) NULL COMMENT '申请医师姓名',
        status VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED' COMMENT '工作单状态，如 SCHEDULED/ARRIVED/STARTED/COMPLETED/DISCONTINUED',
        mpps_status VARCHAR(24) NULL COMMENT 'MPPS 执行状态，由设备回传',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
        INDEX idx_worklist_accession (accession_number),
        INDEX idx_worklist_patient (patient_id),
        INDEX idx_worklist_modality (modality),
        INDEX idx_worklist_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='DICOM 工作列表（MWL），供设备拉取待检查项';
    `,
  },
  {
    name: 'pacs_mpps',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_mpps (
        id BIGINT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        sop_instance_uid VARCHAR(64) NOT NULL UNIQUE COMMENT 'MPPS 的 SOP 实例唯一标识',
        worklist_id BIGINT NULL COMMENT '关联的工作单主键',
        study_instance_uid VARCHAR(64) NULL COMMENT '检查的 StudyInstanceUID',
        accession_number VARCHAR(64) NULL COMMENT '检查号',
        status VARCHAR(24) NOT NULL COMMENT '执行状态，IN PROGRESS 进行中 / COMPLETED 已完成 / DISCONTINUED 已中止',
        performed_series JSON NULL COMMENT '已执行的序列列表',
        performed_instances JSON NULL COMMENT '已执行的影像实例列表',
        started_at TIMESTAMP NULL DEFAULT NULL COMMENT '检查开始时间',
        ended_at TIMESTAMP NULL DEFAULT NULL COMMENT '检查结束时间',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
        INDEX idx_mpps_study (study_instance_uid),
        INDEX idx_mpps_accession (accession_number),
        INDEX idx_mpps_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='MPPS 检查执行状态回传记录';
    `,
  },
  {
    name: 'pacs_hl7_messages',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_hl7_messages (
        id BIGINT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        control_id VARCHAR(64) NOT NULL UNIQUE COMMENT 'HL7 消息控制 ID，取自 MSH-10',
        message_type VARCHAR(32) NOT NULL COMMENT '消息类型，如 OMG^O19/ORM^O01/ORU^R01',
        payload_hash VARCHAR(64) NOT NULL COMMENT '消息体 SHA-256 摘要，用于幂等去重',
        status VARCHAR(16) NOT NULL COMMENT '处理状态，ok 成功 / error 失败 / conflict 冲突',
        ack_code VARCHAR(2) NULL COMMENT 'ACK 响应码，AA 成功 / AE 错误 / AR 拒绝',
        ack_message TEXT NULL COMMENT 'ACK 响应描述',
        received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '消息接收时间',
        INDEX idx_hl7_type (message_type),
        INDEX idx_hl7_received (received_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='HL7 消息收发与幂等记录';
    `,
  },
  {
    name: 'pacs_dicom_annotation_objects',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_dicom_annotation_objects (
        id BIGINT PRIMARY KEY AUTO_INCREMENT COMMENT '主键',
        object_uid VARCHAR(64) NOT NULL UNIQUE COMMENT '导出对象的 SOP 实例唯一标识',
        study_uid VARCHAR(64) NOT NULL COMMENT '所属检查的 StudyInstanceUID',
        annotation_uid VARCHAR(64) NULL COMMENT '关联的批注唯一标识，仅单批注对象填写',
        sop_class_uid VARCHAR(64) NOT NULL COMMENT 'DICOM SOP 类 UID，如 GSPS、Enhanced SR',
        format VARCHAR(8) NOT NULL COMMENT '导出格式，GSPS 图形标注 / SR 结构化报告',
        version INT NOT NULL DEFAULT 1 COMMENT '对象版本号',
        direction VARCHAR(8) NOT NULL COMMENT '方向，export 导出 / import 导入',
        created_by INT NULL COMMENT '操作人用户 ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        INDEX idx_dicom_annotation_study (study_uid),
        INDEX idx_dicom_annotation_uid (annotation_uid)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批注导出的标准 DICOM 对象索引，文件本体归档在 Orthanc';
    `,
  },
];
