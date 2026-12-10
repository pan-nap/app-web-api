// 一次性结构迁移：下线 mini-PACS 遗留结构，并为全库字段补齐中文注释。
//
// 做什么：
//   1. DROP TABLE pacs_instances / pacs_series / pacs_studies（mini-PACS 的 MySQL 索引表）
//   2. DROP COLUMN pacs_dicom_annotation_objects.storage_backend / file_path（双后端已移除）
//   3. 为剩余 14 张表逐列 ALTER TABLE ... MODIFY COLUMN ... COMMENT '中文'
//   4. 为每张表补 TABLE COMMENT
//
// 用法：
//   node scripts/db/migrate-orthanc-only.js --dry-run   # 只打印将要执行的 SQL
//   node scripts/db/migrate-orthanc-only.js             # 实际执行
//
// 执行前请先备份：node scripts/db/backupBeforeMigrate.js
import 'dotenv/config';
import { getConnectionWithCharset, pool } from '../../src/config/database.js';

const DROP_TABLES = ['pacs_instances', 'pacs_series', 'pacs_studies'];

const DROP_COLUMNS = [
  { table: 'pacs_dicom_annotation_objects', column: 'storage_backend' },
  { table: 'pacs_dicom_annotation_objects', column: 'file_path' },
];

// 表名 -> { comment: 表注释, columns: { 列名: 列注释 } }
// pacs_* 表的语义与 scripts/pacsSchema.js 保持一致，两边改动需同步。
const COMMENTS = {
  user: {
    comment: '后台系统用户账号',
    columns: {
      id: '主键',
      username: '登录用户名，全局唯一',
      password: '登录密码，加盐哈希后存储',
      name: '姓名',
      phone: '联系电话',
      email: '电子邮箱',
      role: '角色，如 admin 管理员 / radiologist 影像医师 / technician 技师 / viewer 只读',
      status: '状态，1 启用 / 0 禁用',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  students: {
    comment: '学生基本信息',
    columns: {
      id: '主键',
      name: '学生姓名',
      gender: '性别，男 / 女',
      school: '学校名称',
      grade: '年级',
      class_name: '班级名称',
      id_card: '身份证号，全局唯一',
      phone: '联系电话',
      status: '状态，1 正常 / 0 停用',
      has_order: '是否已下单，1 已下单 / 0 未下单',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  orders: {
    comment: '体检订单主表',
    columns: {
      id: '主键',
      order_no: '订单编号，全局唯一',
      school: '学校名称',
      grade: '年级',
      class_name: '班级名称',
      package_name: '体检套餐名称',
      package_amount: '套餐金额，单位元',
      order_status: '订单状态，待处理 / 已完成 / 已取消',
      creator: '创建人',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  order_items: {
    comment: '订单明细，一条记录对应一名学生的体检缴费',
    columns: {
      id: '主键',
      order_id: '所属订单 ID，关联 orders.id',
      student_id: '学生 ID，关联 students.id',
      payment_status: '缴费状态，已缴费 / 未缴费',
      payment_time: '缴费时间',
      created_at: '创建时间',
    },
  },
  dictionaries: {
    comment: '数据字典，维护下拉选项与枚举值',
    columns: {
      id: '主键',
      type: '字典类型编码，用于区分不同枚举集合',
      label: '字典项显示名称',
      value: '字典项实际取值',
      sort_order: '同类型字典项排序序号，越小越靠前',
      created_at: '创建时间',
    },
  },
  documents: {
    comment: '医疗文书（模板与实例）',
    columns: {
      id: '主键',
      name: '文书名称',
      type: '文书类型，template 模板 / instance 实例',
      template_id: '所属模板 ID，实例文书指向其模板',
      content: '文书正文内容，富文本或 HTML',
      patient_id: '关联患者 ID',
      status: '文书状态，draft 草稿 / completed 已完成 / archived 已归档',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  document_values: {
    comment: '医疗文书变量取值，按变量名存储模板填充内容',
    columns: {
      id: '主键',
      document_id: '所属文书 ID，关联 documents.id',
      var_key: '变量名，对应模板中的占位符标识',
      var_value: '变量取值',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  pacs_annotations: {
    comment: '阅片批注，含箭头、测量、ROI 等前端标注',
    columns: {
      id: '主键',
      annotation_uid: '批注唯一标识，由前端生成',
      study_uid: '所属检查的 StudyInstanceUID',
      sop_uid: '所属影像的 SOPInstanceUID',
      tool_name: '标注工具名，如 Length/Angle/EllipticalROI/ArrowAnnotate',
      payload: '标注数据，含坐标点、标签与样式',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  pacs_audit_log: {
    comment: 'PACS 安全审计日志，记录登录与敏感操作',
    columns: {
      id: '主键',
      user_id: '操作人用户 ID，匿名或登录失败时为 NULL',
      username: '操作人用户名快照',
      action: '操作动作，如登录、调阅、归档、批注写入、批注删除',
      resource_type: '被操作资源类型，如 study/series/annotation/report',
      resource_id: '被操作资源标识',
      study_uid: '关联检查的 StudyInstanceUID',
      ip: '客户端 IP 地址',
      user_agent: '客户端 User-Agent',
      status_code: 'HTTP 响应状态码',
      result_code: '业务结果码',
      detail: '审计详情 JSON',
      created_at: '事件发生时间',
    },
  },
  pacs_reports: {
    comment: '诊断报告，含审核与签发流转',
    columns: {
      id: '主键',
      study_uid: '所属检查的 StudyInstanceUID，一次检查一份报告',
      template_id: '使用的报告模板 ID',
      content: '报告正文，含所见、结论、建议等结构化内容',
      status: '报告状态，draft 草稿 / pending 待审 / signed 已签发',
      author_id: '书写医师用户 ID',
      reviewer_id: '审核医师用户 ID',
      version: '报告版本号',
      created_at: '创建时间',
      updated_at: '更新时间',
      reviewed_at: '审核完成时间',
      signed_at: '签发时间',
    },
  },
  pacs_worklist: {
    comment: 'DICOM 工作列表（MWL），供设备拉取待检查项',
    columns: {
      id: '主键',
      worklist_uid: '工作单项唯一标识',
      accession_number: '检查号，RIS 登记号',
      study_instance_uid: '检查的 StudyInstanceUID',
      patient_id: '患者 ID',
      patient_name: '患者姓名',
      patient_sex: '患者性别，M 男 / F 女 / O 其他',
      patient_birth_date: '患者出生日期，格式 YYYYMMDD',
      modality: '检查模态，如 CT/MR/US',
      requested_procedure_id: '申请的检查项目 ID',
      scheduled_station_aet: '预约设备的 AE Title',
      scheduled_datetime: '预约检查时间',
      referring_physician: '申请医师姓名',
      status: '工作单状态，SCHEDULED 已预约 / ARRIVED 已到达 / STARTED 已开始 / COMPLETED 已完成 / DISCONTINUED 已中止',
      mpps_status: 'MPPS 执行状态，由设备回传',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  pacs_mpps: {
    comment: 'MPPS 检查执行状态回传记录',
    columns: {
      id: '主键',
      sop_instance_uid: 'MPPS 的 SOP 实例唯一标识',
      worklist_id: '关联的工作单主键',
      study_instance_uid: '检查的 StudyInstanceUID',
      accession_number: '检查号',
      status: '执行状态，IN PROGRESS 进行中 / COMPLETED 已完成 / DISCONTINUED 已中止',
      performed_series: '已执行的序列列表',
      performed_instances: '已执行的影像实例列表',
      started_at: '检查开始时间',
      ended_at: '检查结束时间',
      created_at: '创建时间',
      updated_at: '更新时间',
    },
  },
  pacs_hl7_messages: {
    comment: 'HL7 消息收发与幂等记录',
    columns: {
      id: '主键',
      control_id: 'HL7 消息控制 ID，取自 MSH-10',
      message_type: '消息类型，如 OMG^O19 / ORM^O01 / ORU^R01',
      payload_hash: '消息体 SHA-256 摘要，用于幂等去重',
      status: '处理状态，ok 成功 / error 失败 / conflict 冲突',
      ack_code: 'ACK 响应码，AA 成功 / AE 错误 / AR 拒绝',
      ack_message: 'ACK 响应描述',
      received_at: '消息接收时间',
    },
  },
  pacs_dicom_annotation_objects: {
    comment: '批注导出的标准 DICOM 对象索引，文件本体归档在 Orthanc',
    columns: {
      id: '主键',
      object_uid: '导出对象的 SOP 实例唯一标识',
      study_uid: '所属检查的 StudyInstanceUID',
      annotation_uid: '关联的批注唯一标识，仅单批注对象填写',
      sop_class_uid: 'DICOM SOP 类 UID，如 GSPS、Enhanced SR',
      format: '导出格式，GSPS 图形标注 / SR 结构化报告',
      version: '对象版本号',
      direction: '方向，export 导出 / import 导入',
      created_by: '操作人用户 ID',
      created_at: '创建时间',
    },
  },
};

const NUMERIC_TYPE = /^(tiny|small|medium|big)?int\b|^(decimal|numeric|float|double|real|bit|year)\b/i;

/** 把 information_schema 的列定义还原成可用于 MODIFY COLUMN 的完整片段 */
function renderColumnDefinition(col, comment) {
  const type = col.COLUMN_TYPE;
  const nullable = col.IS_NULLABLE === 'YES';
  const extra = col.EXTRA || '';

  let sql = `${type} ${nullable ? 'NULL' : 'NOT NULL'}`;

  if (col.COLUMN_DEFAULT !== null) {
    const raw = String(col.COLUMN_DEFAULT);
    if (/^current_timestamp(\(\d*\))?$/i.test(raw) || /^null$/i.test(raw)) {
      sql += ` DEFAULT ${/^null$/i.test(raw) ? 'NULL' : raw}`;
    } else if (NUMERIC_TYPE.test(type)) {
      sql += ` DEFAULT ${raw}`;
    } else {
      sql += ` DEFAULT '${raw.replace(/'/g, "''")}'`;
    }
  }

  if (/on update CURRENT_TIMESTAMP/i.test(extra)) sql += ' ON UPDATE CURRENT_TIMESTAMP';
  if (/auto_increment/i.test(extra)) sql += ' AUTO_INCREMENT';

  sql += ` COMMENT '${comment.replace(/'/g, "''")}'`;
  return sql;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const database = process.env.DB_NAME;

  const statements = [];

  statements.push(
    'SET FOREIGN_KEY_CHECKS = 0',
    ...DROP_TABLES.map((table) => `DROP TABLE IF EXISTS \`${table}\``),
    'SET FOREIGN_KEY_CHECKS = 1'
  );

  for (const { table, column } of DROP_COLUMNS) {
    statements.push(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``);
  }

  // 注释依赖删表删列之后的真实结构，所以未执行时按「已删」的预期过滤，保证 dry-run 可读。
  const dropped = new Set([...DROP_TABLES, ...DROP_COLUMNS.map((item) => `${item.table}.${item.column}`)]);

  for (const [table, spec] of Object.entries(COMMENTS)) {
    const result = await getConnectionWithCharset(async (connection) => {
      const [rows] = await connection.query(
        `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`,
        [database, table]
      );
      return rows;
    });

    if (!result.length) {
      console.warn(`[跳过] 表 ${table} 不存在`);
      continue;
    }

    const columns = result.filter((col) => !dropped.has(`${table}.${col.COLUMN_NAME}`));
    const missing = columns
      .map((col) => col.COLUMN_NAME)
      .filter((name) => !spec.columns[name]);
    if (missing.length) {
      console.warn(`[警告] ${table} 有字段未定义注释：${missing.join(', ')}`);
    }

    for (const col of columns) {
      const comment = spec.columns[col.COLUMN_NAME];
      if (!comment) continue;
      statements.push(
        `ALTER TABLE \`${table}\` MODIFY COLUMN \`${col.COLUMN_NAME}\` ${renderColumnDefinition(col, comment)}`
      );
    }

    statements.push(`ALTER TABLE \`${table}\` COMMENT = '${spec.comment.replace(/'/g, "''")}'`);
  }

  if (dryRun) {
    console.log(`-- dry-run：共 ${statements.length} 条语句\n`);
    statements.forEach((sql) => console.log(`${sql};`));
    return;
  }

  await getConnectionWithCharset(async (connection) => {
    for (const sql of statements) {
      await connection.query(sql);
    }
  });
  console.log(`已执行 ${statements.length} 条语句`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
