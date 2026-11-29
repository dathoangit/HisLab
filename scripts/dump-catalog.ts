/**
 * Dump HIS (produce / adempiere) organization metadata for fast local lookup.
 * Schema-only — no patient row samples.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { closePool, getConfig, PROJECT_ROOT, queryReadonly } from '../src/mcp/client.js';

const OUT_DIR = resolve(PROJECT_ROOT, 'notes/catalog');

type SchemaRow = { schema_name: string };
type DbRow = { datname: string; size: string };
type TableRow = {
  table_schema: string;
  table_name: string;
  table_type: string;
  approx_rows: number | null;
  total_bytes: string | null;
  total_pretty: string | null;
};
type ColumnRow = {
  table_name: string;
  column_name: string;
  ordinal_position: number;
  data_type: string;
  udt_name: string;
  is_nullable: string;
  column_default: string | null;
  character_maximum_length: number | null;
  numeric_precision: number | null;
  numeric_scale: number | null;
};
type IndexRow = {
  table_name: string;
  index_name: string;
  is_unique: boolean;
  is_primary: boolean;
  index_def: string;
};
type FkRow = {
  constraint_name: string;
  table_name: string;
  column_name: string;
  foreign_table_name: string;
  foreign_column_name: string;
};

function prefixOf(name: string): string {
  const i = name.indexOf('_');
  if (i <= 0) return name;
  return name.slice(0, i);
}

async function writeJson(name: string, data: unknown): Promise<void> {
  const path = resolve(OUT_DIR, name);
  await writeFile(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log('wrote', path);
}

async function writeText(name: string, body: string): Promise<void> {
  const path = resolve(OUT_DIR, name);
  await writeFile(path, body, 'utf8');
  console.log('wrote', path);
}

async function main(): Promise<void> {
  const cfg = getConfig();
  await mkdir(OUT_DIR, { recursive: true });
  const capturedAt = new Date().toISOString();

  const version = await queryReadonly<{ version: string }>('SELECT version() AS version');
  const schemas = await queryReadonly<SchemaRow>(
    `SELECT nspname AS schema_name
     FROM pg_namespace
     WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'
     ORDER BY 1`
  );

  let databases: DbRow[] = [];
  try {
    const dbRes = await queryReadonly<DbRow>(
      `SELECT d.datname,
              pg_size_pretty(pg_database_size(d.datname)) AS size
       FROM pg_database d
       WHERE d.datistemplate = false
       ORDER BY pg_database_size(d.datname) DESC`
    );
    databases = dbRes.rows;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('skip database sizes:', message);
  }

  const tables = await queryReadonly<TableRow>(
    `SELECT
       n.nspname AS table_schema,
       c.relname AS table_name,
       CASE c.relkind
         WHEN 'r' THEN 'BASE TABLE'
         WHEN 'v' THEN 'VIEW'
         WHEN 'm' THEN 'MATERIALIZED VIEW'
         WHEN 'f' THEN 'FOREIGN TABLE'
         WHEN 'p' THEN 'PARTITIONED TABLE'
         ELSE c.relkind::text
       END AS table_type,
       CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples::bigint END AS approx_rows,
       pg_total_relation_size(c.oid)::text AS total_bytes,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS total_pretty
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1
       AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
     ORDER BY c.relkind, c.relname`,
    [cfg.schema]
  );

  const columns = await queryReadonly<ColumnRow>(
    `SELECT table_name, column_name, ordinal_position, data_type, udt_name,
            is_nullable, column_default, character_maximum_length,
            numeric_precision, numeric_scale
     FROM information_schema.columns
     WHERE table_schema = $1
     ORDER BY table_name, ordinal_position`,
    [cfg.schema]
  );

  const indexes = await queryReadonly<IndexRow>(
    `SELECT
       t.relname AS table_name,
       i.relname AS index_name,
       ix.indisunique AS is_unique,
       ix.indisprimary AS is_primary,
       pg_get_indexdef(ix.indexrelid) AS index_def
     FROM pg_index ix
     JOIN pg_class t ON t.oid = ix.indrelid
     JOIN pg_class i ON i.oid = ix.indexrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = $1
     ORDER BY t.relname, i.relname`,
    [cfg.schema]
  );

  const fks = await queryReadonly<FkRow>(
    `SELECT
       tc.constraint_name,
       tc.table_name,
       kcu.column_name,
       ccu.table_name AS foreign_table_name,
       ccu.column_name AS foreign_column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
     JOIN information_schema.constraint_column_usage ccu
       ON ccu.constraint_name = tc.constraint_name
      AND ccu.table_schema = tc.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY'
       AND tc.table_schema = $1
     ORDER BY tc.table_name, tc.constraint_name, kcu.ordinal_position`,
    [cfg.schema]
  );

  const baseTables = tables.rows.filter((t) => t.table_type === 'BASE TABLE');
  const views = tables.rows.filter((t) => t.table_type !== 'BASE TABLE');
  const hisTables = baseTables.filter((t) => t.table_name.startsWith('his_'));
  const adTables = baseTables.filter((t) => t.table_name.startsWith('ad_'));

  const byPrefix = new Map<string, number>();
  for (const t of baseTables) {
    const p = prefixOf(t.table_name);
    byPrefix.set(p, (byPrefix.get(p) || 0) + 1);
  }
  const prefixes = [...byPrefix.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([prefix, count]) => ({ prefix, count }));

  const topByRows = [...baseTables]
    .filter((t) => t.approx_rows != null)
    .sort((a, b) => Number(b.approx_rows) - Number(a.approx_rows))
    .slice(0, 40);

  const topBySize = [...baseTables]
    .filter((t) => t.total_bytes != null)
    .sort((a, b) => Number(b.total_bytes) - Number(a.total_bytes))
    .slice(0, 40);

  const columnsByTable: Record<string, ColumnRow[]> = {};
  for (const col of columns.rows) {
    (columnsByTable[col.table_name] ||= []).push(col);
  }

  const meta = {
    capturedAt,
    source: {
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      schema: cfg.schema,
      note: 'HIS secondary readonly — same as MedLable / core-backup'
    },
    postgresVersion: version.rows[0]?.version,
    counts: {
      schemas: schemas.rows.length,
      databasesOnInstance: databases.length,
      relationsInSchema: tables.rows.length,
      baseTables: baseTables.length,
      viewsAndOther: views.length,
      hisPrefixTables: hisTables.length,
      adPrefixTables: adTables.length,
      columns: columns.rows.length,
      indexes: indexes.rows.length,
      foreignKeys: fks.rows.length
    },
    conventions: {
      softDelete: 'isdeleted Y/N',
      softActive: 'isactive Y/N',
      audit: ['created', 'createdby', 'updated', 'updatedby', 'ad_client_id', 'ad_org_id'],
      pkPattern: '{table}_id (numeric)',
      uuidPattern: '{table}_uu',
      changelog: 'adempiere.ad_changelog (watermark for core-backup CDC)'
    },
    backupContext: {
      project: '/var/www/core-backup-worker-BE',
      profile: 'adempiere',
      fullLayout: 'runs/<runId>/produce/{full,append,cdc}/*.csv.zst',
      appendOnlyTables: [
        'ad_changelog',
        'ad_issue',
        'ad_session',
        'ad_pinstance',
        'ad_pinstance_para',
        'ad_recentitem',
        'his_sign_history',
        'his_sms'
      ],
      docs: [
        '/var/www/core-backup-worker-BE/docs/backup-databases.md',
        '/var/www/core-backup-worker-BE/docs/his-database.md'
      ]
    }
  };

  await writeJson('meta.json', meta);
  await writeJson('databases.json', databases);
  await writeJson('schemas.json', schemas.rows);
  await writeJson('tables.json', tables.rows);
  await writeJson('columns.json', columns.rows);
  await writeJson('columns-by-table.json', columnsByTable);
  await writeJson('indexes.json', indexes.rows);
  await writeJson('foreign-keys.json', fks.rows);
  await writeJson('prefixes.json', prefixes);
  await writeJson('top-tables-by-rows.json', topByRows);
  await writeJson('top-tables-by-size.json', topBySize);

  const md = `# HIS catalog — organization snapshot

Captured: **${capturedAt}**  
Source: \`${cfg.host}:${cfg.port}/${cfg.database}\` schema \`${cfg.schema}\` (readonly secondary)

> Schema/metadata only. No patient row samples.

## Quick facts

| Metric | Value |
| --- | --- |
| Postgres | ${(version.rows[0]?.version || '').slice(0, 80)} |
| Base tables | ${baseTables.length} |
| Views / other | ${views.length} |
| \`his_*\` tables | ${hisTables.length} |
| \`ad_*\` tables | ${adTables.length} |
| Columns | ${columns.rows.length} |
| Indexes | ${indexes.rows.length} |
| Declared FKs | ${fks.rows.length} |

## How core-backup treats this DB

- Project: \`/var/www/core-backup-worker-BE\`
- Profile: **adempiere** on database **produce**, schema **adempiere**
- Full dump: all readable tables → \`full/<schema>.<table>.csv.zst\`
- Append-only (ID watermark): \`ad_changelog\`, \`ad_issue\`, \`ad_session\`, \`ad_pinstance*\`, \`ad_recentitem\`, \`his_sign_history\`, \`his_sms\`
- Incremental CDC: from \`ad_changelog\` → \`cdc/patch_*.csv.zst\` (full current row) + \`cdc/deletes_*.csv.zst\`
- Details: \`docs/backup-databases.md\`, \`docs/his-database.md\` in core-backup

## Naming conventions (ADempiere)

- Soft delete: \`isdeleted\` (\`Y\`/\`N\`); active: \`isactive\` (\`Y\`/\`N\`)
- Audit: \`created\`, \`createdby\`, \`updated\`, \`updatedby\`, \`ad_client_id\`, \`ad_org_id\`
- PK: \`{table}_id\` (numeric); UUID: \`{table}_uu\`
- Prefer filters on indexed ids/dates — avoid full scan on huge fact tables

## Table prefixes (base tables)

| Prefix | Count |
| --- | ---: |
${prefixes
  .slice(0, 30)
  .map((p) => `| \`${p.prefix}_\` | ${p.count} |`)
  .join('\n')}

## Largest tables by approx rows (pg_class.reltuples)

| Table | ≈ rows | size |
| --- | ---: | --- |
${topByRows
  .slice(0, 25)
  .map(
    (t) =>
      `| \`${t.table_name}\` | ${Number(t.approx_rows).toLocaleString('en-US')} | ${t.total_pretty} |`
  )
  .join('\n')}

## Largest tables by disk

| Table | size | ≈ rows |
| --- | --- | ---: |
${topBySize
  .slice(0, 25)
  .map(
    (t) =>
      `| \`${t.table_name}\` | ${t.total_pretty} | ${
        t.approx_rows == null ? '—' : Number(t.approx_rows).toLocaleString('en-US')
      } |`
  )
  .join('\n')}

## Files in this folder

| File | Content |
| --- | --- |
| \`meta.json\` | Connection + counts + backup context |
| \`tables.json\` | All relations + approx rows + size |
| \`columns.json\` / \`columns-by-table.json\` | Full column inventory |
| \`indexes.json\` | Index definitions |
| \`foreign-keys.json\` | Declared FKs (ADempiere often under-declares) |
| \`prefixes.json\` | Prefix histogram |
| \`top-tables-*.json\` | Rankings |

## How to use with MCP

1. Open this overview / \`tables.json\` / \`columns-by-table.json\` locally in Explorer.
2. Ask Cursor: describe table X / export filtered rows via \`his_describe_table\` / \`his_export_csv\`.
3. Re-dump anytime: \`yarn catalog\`

## Related docs elsewhere

- MedLable: \`/var/www/MedLable/docs/HIS_DB_*.md\` (MedLabel-focused)
- core-backup: \`/var/www/core-backup-worker-BE/docs/his-database.md\`
`;

  await writeText('README.md', md);
  await writeText(
    'CAPTURED_AT.txt',
    `${capturedAt}\n${cfg.host}:${cfg.port}/${cfg.database}.${cfg.schema}\n`
  );
}

main()
  .then(async () => {
    await closePool();
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.message : error);
    await closePool();
    process.exit(1);
  });
