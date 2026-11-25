// PACS 持久化表结构（P1）。单一数据源：迁移脚本、initAdmin、测试共用。
// 遵循 DICOM 四级层次中的 Study → Series → Instance；Patient 信息内嵌于 Study。
// 影像原始字节存磁盘（uploads/pacs），此处仅存元数据索引与文件相对路径。
export const pacsTables = [
  {
    name: 'pacs_studies',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_studies (
        id INT PRIMARY KEY AUTO_INCREMENT,
        study_instance_uid VARCHAR(64) NOT NULL UNIQUE,
        patient_name VARCHAR(255),
        patient_id VARCHAR(64),
        patient_sex VARCHAR(16),
        study_date VARCHAR(8),
        study_time VARCHAR(16),
        accession_number VARCHAR(64),
        study_id VARCHAR(64),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_patient_id (patient_id),
        INDEX idx_study_date (study_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_series',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_series (
        id INT PRIMARY KEY AUTO_INCREMENT,
        series_instance_uid VARCHAR(64) NOT NULL UNIQUE,
        study_instance_uid VARCHAR(64) NOT NULL,
        modality VARCHAR(16),
        series_number VARCHAR(16),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_study (study_instance_uid),
        FOREIGN KEY (study_instance_uid) REFERENCES pacs_studies(study_instance_uid) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_instances',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_instances (
        id INT PRIMARY KEY AUTO_INCREMENT,
        sop_instance_uid VARCHAR(64) NOT NULL UNIQUE,
        series_instance_uid VARCHAR(64) NOT NULL,
        study_instance_uid VARCHAR(64) NOT NULL,
        sop_class_uid VARCHAR(64),
        instance_number VARCHAR(16),
        \`rows\` INT,
        cols INT,
        bits_allocated INT,
        transfer_syntax_uid VARCHAR(64),
        has_pixel_data TINYINT DEFAULT 0,
        pixel_data_length INT DEFAULT 0,
        file_path VARCHAR(255) NOT NULL,
        metadata JSON,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_series (series_instance_uid),
        INDEX idx_study (study_instance_uid),
        FOREIGN KEY (series_instance_uid) REFERENCES pacs_series(series_instance_uid) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_annotations',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_annotations (
        id INT PRIMARY KEY AUTO_INCREMENT,
        annotation_uid VARCHAR(64) NOT NULL UNIQUE,
        study_uid VARCHAR(64) NOT NULL,
        sop_uid VARCHAR(64),
        tool_name VARCHAR(64),
        payload JSON NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_study (study_uid),
        INDEX idx_sop (sop_uid)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    // P3 安全审计：记录登录与 PACS 敏感操作（调阅/归档/批注写删），含拒绝尝试。
    // user_id 无外键：登录失败/匿名尝试也需落审计，不被约束阻断。
    name: 'pacs_audit_log',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_audit_log (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        user_id INT NULL,
        username VARCHAR(50) NULL,
        action VARCHAR(64) NOT NULL,
        resource_type VARCHAR(32) NULL,
        resource_id VARCHAR(64) NULL,
        study_uid VARCHAR(64) NULL,
        ip VARCHAR(64) NULL,
        user_agent VARCHAR(255) NULL,
        status_code INT NULL,
        result_code INT NULL,
        detail JSON NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user (user_id),
        INDEX idx_action (action),
        INDEX idx_study (study_uid),
        INDEX idx_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_reports',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_reports (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        study_uid VARCHAR(64) NOT NULL UNIQUE,
        template_id INT NULL,
        content JSON NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'draft',
        author_id INT NOT NULL,
        reviewer_id INT NULL,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        reviewed_at TIMESTAMP NULL DEFAULT NULL,
        signed_at TIMESTAMP NULL DEFAULT NULL,
        INDEX idx_report_status (status),
        INDEX idx_report_author (author_id),
        INDEX idx_report_reviewer (reviewer_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_worklist',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_worklist (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        worklist_uid VARCHAR(64) NOT NULL UNIQUE,
        accession_number VARCHAR(64) NULL,
        study_instance_uid VARCHAR(64) NULL,
        patient_id VARCHAR(64) NULL,
        patient_name VARCHAR(255) NULL,
        patient_sex VARCHAR(16) NULL,
        patient_birth_date VARCHAR(8) NULL,
        modality VARCHAR(16) NULL,
        requested_procedure_id VARCHAR(64) NULL,
        scheduled_station_aet VARCHAR(16) NULL,
        scheduled_datetime DATETIME NULL,
        referring_physician VARCHAR(255) NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED',
        mpps_status VARCHAR(24) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_worklist_accession (accession_number),
        INDEX idx_worklist_patient (patient_id),
        INDEX idx_worklist_modality (modality),
        INDEX idx_worklist_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_mpps',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_mpps (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        sop_instance_uid VARCHAR(64) NOT NULL UNIQUE,
        worklist_id BIGINT NULL,
        study_instance_uid VARCHAR(64) NULL,
        accession_number VARCHAR(64) NULL,
        status VARCHAR(24) NOT NULL,
        performed_series JSON NULL,
        performed_instances JSON NULL,
        started_at TIMESTAMP NULL DEFAULT NULL,
        ended_at TIMESTAMP NULL DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_mpps_study (study_instance_uid),
        INDEX idx_mpps_accession (accession_number),
        INDEX idx_mpps_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_hl7_messages',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_hl7_messages (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        control_id VARCHAR(64) NOT NULL UNIQUE,
        message_type VARCHAR(32) NOT NULL,
        payload_hash VARCHAR(64) NOT NULL,
        status VARCHAR(16) NOT NULL,
        ack_code VARCHAR(2) NULL,
        ack_message TEXT NULL,
        received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_hl7_type (message_type),
        INDEX idx_hl7_received (received_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
  {
    name: 'pacs_dicom_annotation_objects',
    sql: `
      CREATE TABLE IF NOT EXISTS pacs_dicom_annotation_objects (
        id BIGINT PRIMARY KEY AUTO_INCREMENT,
        object_uid VARCHAR(64) NOT NULL UNIQUE,
        study_uid VARCHAR(64) NOT NULL,
        annotation_uid VARCHAR(64) NULL,
        sop_class_uid VARCHAR(64) NOT NULL,
        format VARCHAR(8) NOT NULL,
        version INT NOT NULL DEFAULT 1,
        direction VARCHAR(8) NOT NULL,
        storage_backend VARCHAR(16) NOT NULL,
        file_path VARCHAR(255) NULL,
        created_by INT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_dicom_annotation_study (study_uid),
        INDEX idx_dicom_annotation_uid (annotation_uid)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `,
  },
];