import { closePool } from '../src/mcp/client.js';
import { exportCsv, exportXlsx, listTables } from '../src/mcp/tools.js';

async function main(): Promise<void> {
  const tables = await listTables();
  console.log(`his_list_tables: ${tables.length} tables/views`);
  console.log(
    'sample:',
    tables
      .slice(0, 5)
      .map((t) => t.table_name)
      .join(', ')
  );

  const exported = await exportCsv(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = current_schema()
     ORDER BY table_name
     LIMIT 5`,
    'smoke-tables',
    5
  );

  console.log('his_export_csv:');
  console.log(`  absolutePath=${exported.absolutePath}`);
  console.log(`  fileName=${exported.fileName}`);
  console.log(`  rowCount=${exported.rowCount}`);
  console.log(`  bytes=${exported.bytes}`);

  const xlsx = await exportXlsx(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = current_schema()
     ORDER BY table_name
     LIMIT 5`,
    'smoke-tables',
    5
  );

  console.log('his_export_xlsx:');
  console.log(`  absolutePath=${xlsx.absolutePath}`);
  console.log(`  fileName=${xlsx.fileName}`);
  console.log(`  rowCount=${xlsx.rowCount}`);
  console.log(`  bytes=${xlsx.bytes}`);
}

main()
  .then(async () => {
    await closePool();
  })
  .catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error('smoke failed:', message);
    await closePool();
    process.exit(1);
  });
