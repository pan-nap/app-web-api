// 查看全库表结构与字段注释，用于迁移后复查注释是否补齐。
//
// 用法：node scripts/db/inspectSchema.js [--brief]
//   --brief 只输出表清单与空注释统计
import 'dotenv/config';
import { pool } from '../../src/config/database.js';

const brief = process.argv.includes('--brief');

const run = async () => {
  const database = process.env.DB_NAME;
  const [tables] = await pool.query(
    `SELECT TABLE_NAME AS name, TABLE_ROWS AS \`rows\`, TABLE_COMMENT AS comment
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
     ORDER BY TABLE_NAME`,
    [database]
  );

  let emptyTableComments = 0;
  let emptyColumnComments = 0;

  for (const table of tables) {
    const [columns] = await pool.query(
      `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA,
              COLUMN_KEY, COLUMN_COMMENT
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
       ORDER BY ORDINAL_POSITION`,
      [database, table.name]
    );

    if (!table.comment) emptyTableComments += 1;
    const blank = columns.filter((column) => !column.COLUMN_COMMENT);
    emptyColumnComments += blank.length;

    if (brief) continue;

    console.log(`\n=== ${table.name}  rows~${table.rows}  comment="${table.comment}"  (${columns.length} 列)`);
    columns.forEach((column, index) => {
      const fallback = column.COLUMN_DEFAULT === null ? 'NULL' : JSON.stringify(column.COLUMN_DEFAULT);
      console.log(
        `${String(index + 1).padStart(2)}. ${column.COLUMN_NAME} | ${column.COLUMN_TYPE} | ` +
        `${column.IS_NULLABLE} | def=${fallback} | extra=${column.EXTRA || '-'} | ` +
        `key=${column.COLUMN_KEY || '-'} | comment="${column.COLUMN_COMMENT}"`
      );
    });
    if (blank.length) console.log(`  !! 无注释字段：${blank.map((column) => column.COLUMN_NAME).join(', ')}`);
  }

  console.log(`\n共 ${tables.length} 张表；无表注释 ${emptyTableComments} 张；无字段注释 ${emptyColumnComments} 个`);
  await pool.end();
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
