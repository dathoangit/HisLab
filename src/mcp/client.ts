import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const projectRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

dotenv.config({
  path: resolve(projectRoot, '.env'),
  override: true,
  quiet: true
});

export const PROJECT_ROOT = projectRoot;
export const EXPORTS_DIR = resolve(projectRoot, 'exports');

export type HisConfig = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  schema: string;
  statementTimeoutMs: number;
  defaultLimit: number;
  maxLimit: number;
};

let pool: pg.Pool | null = null;
let config: HisConfig | null = null;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required env: ${name}`);
  }
  return value;
}

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`Invalid ${name}="${raw}". Expected a positive integer.`);
  }
  return n;
}

export function getConfig(): HisConfig {
  if (config) {
    return config;
  }

  config = {
    host: requireEnv('HIS_PGHOST'),
    port: positiveInt('HIS_PGPORT', 5432),
    database: requireEnv('HIS_PGDATABASE'),
    user: requireEnv('HIS_PGUSER'),
    password: requireEnv('HIS_PGPASSWORD'),
    schema: process.env.HIS_PGSCHEMA || 'adempiere',
    statementTimeoutMs: positiveInt('HIS_STATEMENT_TIMEOUT_MS', 15_000),
    defaultLimit: positiveInt('HIS_DEFAULT_LIMIT', 500),
    maxLimit: positiveInt('HIS_MAX_LIMIT', 5000)
  };

  return config;
}

export function getPool(): pg.Pool {
  if (pool) {
    return pool;
  }

  const cfg = getConfig();
  pool = new pg.Pool({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    max: 2,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    options: `-c statement_timeout=${cfg.statementTimeoutMs} -c search_path=${cfg.schema},public`
  });

  pool.on('error', (error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error('his-lab pool error:', message);
  });

  return pool;
}

export async function closePool(): Promise<void> {
  if (!pool) {
    return;
  }
  await pool.end();
  pool = null;
}

export async function queryReadonly<T extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<pg.QueryResult<T>> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN READ ONLY');
    try {
      const result = await client.query<T>(sql, params);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    client.release();
  }
}
