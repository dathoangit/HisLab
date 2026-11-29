import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PROJECT_ROOT } from '../mcp/client.js';
import {
  assertReadonlySelect,
  parseScenarioParams,
  resolveLimit,
  sanitizeSlug,
  type ScenarioParam
} from '../mcp/tools.js';

export type Scenario = {
  id: string;
  title: string;
  note: string;
  sql: string;
  limit: number;
  params: ScenarioParam[];
  updatedAt: string;
};

type ScenarioFile = {
  scenarios: Scenario[];
};

const FILE = resolve(PROJECT_ROOT, 'queries/scenarios.json');

let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function asScenario(value: unknown): Scenario {
  if (!value || typeof value !== 'object') {
    throw new Error('Scenario record is invalid.');
  }
  const row = value as Record<string, unknown>;
  const id = sanitizeSlug(typeof row.id === 'string' ? row.id : '');
  const title = typeof row.title === 'string' ? row.title.trim() : '';
  const note = typeof row.note === 'string' ? row.note.trim() : '';
  const sql = typeof row.sql === 'string' ? row.sql : '';
  const limit = typeof row.limit === 'number' ? row.limit : Number(row.limit);
  if (!title || title.length > 80) {
    throw new Error('Title is required and must be 80 characters or fewer.');
  }
  if (note.length > 280) {
    throw new Error('Note must be 280 characters or fewer.');
  }
  const safeSql = assertReadonlySelect(sql);
  const appliedLimit = resolveLimit(limit);
  const params = parseScenarioParams(row.params);
  return {
    id,
    title,
    note,
    sql: safeSql,
    limit: appliedLimit,
    params,
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : new Date().toISOString()
  };
}

async function readAll(): Promise<Scenario[]> {
  try {
    const raw = await readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw) as ScenarioFile;
    if (!Array.isArray(parsed.scenarios)) {
      return [];
    }
    return parsed.scenarios.map((row) => asScenario(row));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

export function listScenarios(): Promise<Scenario[]> {
  return enqueue(() => readAll());
}

export function getScenario(id: string): Promise<Scenario> {
  return enqueue(async () => {
    const scenarios = await readAll();
    const scenario = scenarios.find((item) => item.id === id);
    if (!scenario) {
      throw new Error(`Scenario not found: ${id}`);
    }
    return scenario;
  });
}
