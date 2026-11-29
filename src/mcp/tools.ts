import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import {
  EXPORTS_DIR,
  getConfig,
  queryReadonly,
  type HisConfig
} from './client.js';

/** Statement-start keywords that must never run (belt-and-suspenders; pool also uses BEGIN READ ONLY). */
const FORBIDDEN_PREFIX_PATTERN =
  /^(INSERT|UPDATE|DELETE|MERGE|UPSERT|REPLACE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|COPY|CALL|DO|EXECUTE|VACUUM|ANALYZE|REINDEX|CLUSTER|LOAD|LISTEN|NOTIFY|LOCK|CHECKPOINT|REFRESH|REASSIGN|DISCARD|SECURITY)\b/i;

export type QueryResultPayload = {
  rowCount: number;
  fields: string[];
  rows: Record<string, unknown>[];
  appliedLimit: number;
  truncatedHint: string;
};

export type ExportResultPayload = {
  absolutePath: string;
  fileName: string;
  rowCount: number;
  bytes: number;
  fields: string[];
};

export type ScenarioParam = {
  name: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'contract';
  required: boolean;
  default?: string;
};

export type ParamBind = {
  params: ScenarioParam[];
  values: Record<string, unknown>;
};

const PARAM_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER_FIND = /\{\{([a-z][a-z0-9_]*)\}\}/g;

function stripSqlNoise(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function assertReadonlySelect(sql: string): string {
  const cleaned = stripSqlNoise(sql);
  if (!cleaned) {
    throw new Error('SQL is empty.');
  }

  if (FORBIDDEN_PREFIX_PATTERN.test(cleaned)) {
    throw new Error(
      'Rejected: only SELECT / WITH (readonly) queries are allowed. Write/DDL statements are blocked.'
    );
  }

  if (!/^(WITH|SELECT)\b/i.test(cleaned)) {
    throw new Error('Rejected: SQL must start with SELECT or WITH.');
  }

  const withoutTrailingSemi = cleaned.replace(/;+\s*$/, '');
  if (withoutTrailingSemi.includes(';')) {
    throw new Error('Rejected: multiple statements are not allowed.');
  }

  return withoutTrailingSemi;
}

export function resolveLimit(
  requested: number | undefined,
  cfg: HisConfig = getConfig()
): number {
  const value = requested === undefined ? cfg.defaultLimit : requested;
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid limit=${value}. Expected integer >= 1.`);
  }
  if (value > cfg.maxLimit) {
    throw new Error(`limit=${value} exceeds max ${cfg.maxLimit}.`);
  }
  return value;
}

export function wrapWithLimit(sql: string, limit: number): string {
  return `SELECT * FROM (${sql}) AS his_lab_q LIMIT ${limit}`;
}

function serializeCell(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('base64');
  }
  return value;
}

function serializeRows(
  rows: Record<string, unknown>[]
): Record<string, unknown>[] {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      out[key] = serializeCell(value);
    }
    return out;
  });
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Date
        ? value.toISOString()
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(fields: string[], rows: Record<string, unknown>[]): string {
  const header = fields.map(csvEscape).join(',');
  const lines = rows.map((row) =>
    fields.map((field) => csvEscape(row[field])).join(',')
  );
  return [header, ...lines].join('\n') + (lines.length ? '\n' : '');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function timestampSlug(now = new Date()): string {
  return (
    `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}` +
    `-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
  );
}

export function sanitizeSlug(slug: string | undefined): string {
  const raw = (slug || 'export').trim().toLowerCase();
  const cleaned = raw
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'export';
}

export function parseScenarioParams(value: unknown): ScenarioParam[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error('params must be an array.');
  }
  const seen = new Set<string>();
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`params[${index}] is invalid.`);
    }
    const row = item as Record<string, unknown>;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const label = typeof row.label === 'string' ? row.label.trim() : '';
    const type = row.type;
    const required = row.required === true;
    const defaultValue =
      typeof row.default === 'string'
        ? row.default
        : row.default === undefined || row.default === null
          ? undefined
          : String(row.default);
    if (!PARAM_NAME_PATTERN.test(name)) {
      throw new Error(
        `params[${index}].name must match [a-z][a-z0-9_]* (got "${name}").`
      );
    }
    if (seen.has(name)) {
      throw new Error(`Duplicate param name: ${name}`);
    }
    seen.add(name);
    if (!label || label.length > 80) {
      throw new Error(`params[${index}].label is required (max 80 characters).`);
    }
    if (type !== 'text' && type !== 'number' && type !== 'date' && type !== 'contract') {
      throw new Error(`params[${index}].type must be text, number, date, or contract.`);
    }
    if (defaultValue !== undefined && defaultValue.length > 200) {
      throw new Error(`params[${index}].default must be 200 characters or fewer.`);
    }
    const param: ScenarioParam = { name, label, type, required };
    if (defaultValue !== undefined) {
      param.default = defaultValue;
    }
    return param;
  });
}

function coerceParamValue(
  param: ScenarioParam,
  raw: unknown
): string | number | null {
  const empty =
    raw === undefined ||
    raw === null ||
    (typeof raw === 'string' && raw.trim() === '');
  if (empty) {
    if (param.required) {
      throw new Error(`Thiếu tham số bắt buộc: ${param.label} (${param.name}).`);
    }
    return null;
  }
  if (param.type === 'number' || param.type === 'contract') {
    const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(value)) {
      throw new Error(
        param.type === 'contract'
          ? `Chưa chọn hợp đồng cho “${param.label}”.`
          : `Tham số ${param.name} phải là số.`
      );
    }
    return value;
  }
  const text = String(raw).trim();
  if (param.type === 'date') {
    if (!DATE_PATTERN.test(text)) {
      throw new Error(`Tham số ${param.name} phải có dạng YYYY-MM-DD.`);
    }
    return text;
  }
  if (text.length > 500) {
    throw new Error(`Tham số ${param.name} dài quá 500 ký tự.`);
  }
  return text;
}

export function bindScenarioParams(
  sql: string,
  params: ScenarioParam[],
  values: Record<string, unknown>
): { sql: string; values: unknown[] } {
  let bound = sql;
  const pgValues: unknown[] = [];

  for (const param of params) {
    const token = `{{${param.name}}}`;
    const coerced = coerceParamValue(param, values[param.name]);
    if (!bound.includes(token)) {
      continue;
    }
    const index = pgValues.length + 1;
    pgValues.push(coerced);
    bound = bound.split(token).join(`$${index}`);
  }

  const leftover = [...bound.matchAll(PLACEHOLDER_FIND)].map((match) => match[0]);
  if (leftover.length > 0) {
    throw new Error(
      `Placeholder chưa khai báo trong params: ${[...new Set(leftover)].join(', ')}.`
    );
  }

  return { sql: bound, values: pgValues };
}

function sqlHasPlaceholders(sql: string): boolean {
  return /\{\{[a-z][a-z0-9_]*\}\}/.test(sql);
}

function prepareBoundSql(
  sql: string,
  bind?: ParamBind
): { sql: string; values: unknown[] } {
  const templateSql = assertReadonlySelect(sql);
  const bound = bind
    ? bindScenarioParams(templateSql, bind.params, bind.values)
    : { sql: templateSql, values: [] as unknown[] };
  if (!bind && sqlHasPlaceholders(bound.sql)) {
    throw new Error(
      'SQL có {{placeholder}} nhưng chưa có bộ params. Dùng kịch bản đã lưu hoặc bỏ placeholder.'
    );
  }
  return bound;
}

export async function runSelect(
  sql: string,
  limit?: number,
  bind?: ParamBind
): Promise<QueryResultPayload> {
  const bound = prepareBoundSql(sql, bind);
  const appliedLimit = resolveLimit(limit);
  const wrapped = wrapWithLimit(bound.sql, appliedLimit);
  const result = await queryReadonly(wrapped, bound.values);
  const fields = result.fields.map((f) => f.name);
  const rows = serializeRows(result.rows as Record<string, unknown>[]);

  return {
    rowCount: rows.length,
    fields,
    rows,
    appliedLimit,
    truncatedHint:
      rows.length >= appliedLimit
        ? `Result capped at LIMIT ${appliedLimit}. Raise limit (max ${getConfig().maxLimit}) or add filters.`
        : ''
  };
}

export async function countSelect(
  sql: string,
  bind?: ParamBind
): Promise<{ total: number }> {
  const bound = prepareBoundSql(sql, bind);
  const counted = `SELECT COUNT(*)::int AS total FROM (${bound.sql}) AS his_lab_count`;
  const result = await queryReadonly<{ total: number }>(counted, bound.values);
  const total = Number(result.rows[0]?.total ?? 0);
  if (!Number.isFinite(total)) {
    throw new Error('Không đọc được tổng số dòng.');
  }
  return { total };
}

export async function searchContracts(
  query: string,
  limit = 30
): Promise<{ his_contract_id: string; name: string }[]> {
  const q = query.trim();
  if (!q) {
    return [];
  }
  if (q.length > 120) {
    throw new Error('Từ khóa tìm hợp đồng dài quá 120 ký tự.');
  }
  const applied = Math.min(Math.max(1, limit), 50);
  const result = await queryReadonly<{ his_contract_id: string; name: string }>(
    `SELECT his_contract_id::text AS his_contract_id, name
     FROM his_contract
     WHERE isactive = 'Y'
       AND isdeleted = 'N'
       AND name ILIKE '%' || $1 || '%'
     ORDER BY name
     LIMIT ${applied}`,
    [q]
  );
  return result.rows;
}

export async function listTables(): Promise<
  { table_schema: string; table_name: string; table_type: string }[]
> {
  const cfg = getConfig();
  const result = await queryReadonly<{
    table_schema: string;
    table_name: string;
    table_type: string;
  }>(
    `SELECT table_schema, table_name, table_type
     FROM information_schema.tables
     WHERE table_schema = $1
     ORDER BY table_name`,
    [cfg.schema]
  );
  return result.rows;
}

export async function describeTable(tableName: string): Promise<
  {
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
    character_maximum_length: number | null;
  }[]
> {
  const name = tableName.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(
      'Invalid table name. Use a simple identifier (letters, digits, underscore).'
    );
  }

  const cfg = getConfig();
  const result = await queryReadonly<{
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
    character_maximum_length: number | null;
  }>(
    `SELECT column_name, data_type, is_nullable, column_default, character_maximum_length
     FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2
     ORDER BY ordinal_position`,
    [cfg.schema, name]
  );

  if (result.rows.length === 0) {
    throw new Error(`Table not found in schema ${cfg.schema}: ${name}`);
  }

  return result.rows;
}

function excelCell(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  return JSON.stringify(value);
}

export async function toXlsxBuffer(
  fields: string[],
  rows: Record<string, unknown>[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('data');
  if (fields.length > 0) {
    sheet.addRow(fields);
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) {
      sheet.addRow(fields.map((field) => excelCell(row[field])));
    }
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: Math.max(rows.length, 1) + 1, column: fields.length }
    };
  }
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

async function writeExport(
  extension: 'csv' | 'json' | 'xlsx',
  slug: string | undefined,
  body: string | Buffer
): Promise<{ absolutePath: string; fileName: string; bytes: number }> {
  await mkdir(EXPORTS_DIR, { recursive: true });
  const fileName = `${timestampSlug()}_${sanitizeSlug(slug)}.${extension}`;
  const absolutePath = resolve(EXPORTS_DIR, fileName);
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  await writeFile(absolutePath, buffer);
  return { absolutePath, fileName, bytes: buffer.byteLength };
}

export async function exportCsv(
  sql: string,
  slug?: string,
  limit?: number,
  bind?: ParamBind
): Promise<ExportResultPayload> {
  const payload = await runSelect(sql, limit, bind);
  const body = toCsv(payload.fields, payload.rows);
  const file = await writeExport('csv', slug, body);
  return {
    ...file,
    rowCount: payload.rowCount,
    fields: payload.fields
  };
}

export async function exportXlsx(
  sql: string,
  slug?: string,
  limit?: number,
  bind?: ParamBind
): Promise<ExportResultPayload> {
  const payload = await runSelect(sql, limit, bind);
  const body = await toXlsxBuffer(payload.fields, payload.rows);
  const file = await writeExport('xlsx', slug, body);
  return {
    ...file,
    rowCount: payload.rowCount,
    fields: payload.fields
  };
}

export async function exportJson(
  sql: string,
  slug?: string,
  limit?: number,
  bind?: ParamBind
): Promise<ExportResultPayload> {
  const payload = await runSelect(sql, limit, bind);
  const body = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      rowCount: payload.rowCount,
      fields: payload.fields,
      rows: payload.rows
    },
    null,
    2
  );
  const file = await writeExport('json', slug, body);
  return {
    ...file,
    rowCount: payload.rowCount,
    fields: payload.fields
  };
}

export function jsonText(data: unknown): string {
  return JSON.stringify(data, null, 2);
}
