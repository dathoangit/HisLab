import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { basename, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, EXPORTS_DIR, getConfig } from '../mcp/client.js';
import {
  countSelect,
  exportXlsx,
  runSelect,
  searchContracts,
  type ScenarioParam
} from '../mcp/tools.js';
import { getScenario, listScenarios } from './store.js';

const publicDir = resolve(fileURLToPath(new URL('.', import.meta.url)), 'public');
const sessions = new Set<string>();
const cookieName = 'hislab';
const EXPORT_NAME_PATTERN = /^\d{8}-\d{6}_[a-z0-9._-]+\.(csv|json|xlsx)$/i;
const SCREEN_ROWS = 100;

const staticFiles: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' }
};

const mimeByExt: Record<string, string> = {
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

function isAllowedUiHost(host: string): boolean {
  if (host === '127.0.0.1' || host === 'localhost' || host === '0.0.0.0') {
    return true;
  }
  const parts = host.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function uiConfig() {
  const host = process.env.HIS_LAB_UI_HOST || '127.0.0.1';
  const port = Number(process.env.HIS_LAB_UI_PORT || 8787);
  const token = process.env.HIS_LAB_UI_TOKEN || '';
  if (!token || token === 'change-me') {
    throw new Error('Set HIS_LAB_UI_TOKEN in .env before starting the UI.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid HIS_LAB_UI_PORT=${process.env.HIS_LAB_UI_PORT}.`);
  }
  if (!isAllowedUiHost(host)) {
    throw new Error(
      'HIS_LAB_UI_HOST must be loopback, 0.0.0.0, or a private LAN IP (10/8, 172.16/12, 192.168/16). Do not bind a public internet address.'
    );
  }
  return { host, port, token, lan: host !== '127.0.0.1' && host !== 'localhost' };
}

function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

function sessionFrom(req: IncomingMessage): string {
  const header = req.headers.cookie || '';
  const parts = header.split(';');
  for (const part of parts) {
    const [name, ...rest] = part.trim().split('=');
    if (name === cookieName) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return '';
}

function isAuthed(req: IncomingMessage): boolean {
  const session = sessionFrom(req);
  return session.length > 0 && sessions.has(session);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.end(payload);
}

function sendText(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { error: message });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 512_000) {
      throw new Error('Body is larger than 512 KB.');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) {
    return {};
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON object expected.');
  }
  return parsed as Record<string, unknown>;
}

function textField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  return typeof value === 'string' ? value : '';
}

function valuesField(body: Record<string, unknown>): Record<string, unknown> {
  const raw = body.values;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  return raw as Record<string, unknown>;
}

async function sendStatic(res: ServerResponse, pathname: string): Promise<void> {
  const item = staticFiles[pathname];
  if (!item) {
    sendText(res, 404, 'Not found.');
    return;
  }
  const filePath = resolve(publicDir, item.file);
  const body = await readFile(filePath);
  res.writeHead(200, {
    'content-type': item.type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.end(body);
}

async function sendWorkbook(
  res: ServerResponse,
  sql: string,
  limit: number | undefined,
  slug: string,
  bind?: { params: ScenarioParam[]; values: Record<string, unknown> }
): Promise<void> {
  const file = await exportXlsx(sql, slug, limit, bind);
  res.writeHead(200, {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="${file.fileName}"`,
    'content-length': String(file.bytes),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  createReadStream(file.absolutePath).pipe(res);
}

function resolveExportPath(fileName: string): string {
  if (!EXPORT_NAME_PATTERN.test(fileName)) {
    throw new Error('Tên file export không hợp lệ.');
  }
  const absolutePath = resolve(EXPORTS_DIR, basename(fileName));
  const root = resolve(EXPORTS_DIR) + sep;
  if (!absolutePath.startsWith(root) && absolutePath !== resolve(EXPORTS_DIR)) {
    throw new Error('Đường dẫn export không hợp lệ.');
  }
  if (basename(absolutePath) !== fileName) {
    throw new Error('Tên file export không hợp lệ.');
  }
  return absolutePath;
}

async function listExportFiles(): Promise<
  { fileName: string; bytes: number; mtime: string }[]
> {
  let names: string[] = [];
  try {
    names = await readdir(EXPORTS_DIR);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const rows: { fileName: string; bytes: number; mtime: string; mtimeMs: number }[] =
    [];
  for (const name of names) {
    if (!EXPORT_NAME_PATTERN.test(name)) {
      continue;
    }
    const absolutePath = resolve(EXPORTS_DIR, name);
    const info = await stat(absolutePath);
    if (!info.isFile()) {
      continue;
    }
    rows.push({
      fileName: name,
      bytes: info.size,
      mtime: info.mtime.toISOString(),
      mtimeMs: info.mtimeMs
    });
  }
  rows.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return rows.map(({ fileName, bytes, mtime }) => ({ fileName, bytes, mtime }));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const path = url.pathname;
  const method = req.method || 'GET';
  const cfg = uiConfig();

  if (method === 'GET' && staticFiles[path]) {
    await sendStatic(res, path);
    return;
  }

  if (method === 'POST' && path === '/api/session') {
    const body = await readJson(req);
    const token = textField(body, 'token');
    if (!sameSecret(token, cfg.token)) {
      sendText(res, 401, 'Token không đúng.');
      return;
    }
    const session = randomBytes(32).toString('base64url');
    sessions.add(session);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': `${cookieName}=${encodeURIComponent(session)}; HttpOnly; SameSite=Lax; Path=/`
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (method === 'DELETE' && path === '/api/session') {
    sessions.delete(sessionFrom(req));
    res.writeHead(204, {
      'set-cookie': `${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
    });
    res.end();
    return;
  }

  if (!path.startsWith('/api/')) {
    sendText(res, 404, 'Not found.');
    return;
  }

  if (!isAuthed(req)) {
    sendText(res, 401, 'Đăng nhập để dùng bàn kịch bản.');
    return;
  }

  const his = getConfig();

  if (method === 'GET' && path === '/api/session') {
    sendJson(res, 200, {
      ok: true,
      schema: his.schema,
      defaultLimit: his.defaultLimit,
      maxLimit: his.maxLimit
    });
    return;
  }

  if (method === 'GET' && path === '/api/scenarios') {
    sendJson(res, 200, { scenarios: await listScenarios() });
    return;
  }

  if (method === 'GET' && path === '/api/contracts') {
    const q = url.searchParams.get('q') || '';
    const contracts = await searchContracts(q);
    sendJson(res, 200, { contracts, query: q.trim() });
    return;
  }

  if (method === 'GET' && path === '/api/exports') {
    sendJson(res, 200, { files: await listExportFiles() });
    return;
  }

  const exportMatch = path.match(/^\/api\/exports\/([^/]+)$/);
  if (exportMatch && method === 'GET') {
    const fileName = decodeURIComponent(exportMatch[1]);
    const absolutePath = resolveExportPath(fileName);
    const info = await stat(absolutePath);
    const type = mimeByExt[extname(fileName).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'content-type': type,
      'content-disposition': `attachment; filename="${fileName}"`,
      'content-length': String(info.size),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    });
    createReadStream(absolutePath).pipe(res);
    return;
  }

  const scenarioRunMatch = path.match(
    /^\/api\/scenarios\/([a-z0-9][a-z0-9._-]{0,63})\/(run|xlsx|count)$/
  );
  if (scenarioRunMatch && method === 'POST') {
    const scenario = await getScenario(scenarioRunMatch[1]);
    const body = await readJson(req);
    const bind = {
      params: scenario.params,
      values: valuesField(body)
    };
    if (scenarioRunMatch[2] === 'count') {
      const counted = await countSelect(scenario.sql, bind);
      sendJson(res, 200, {
        total: counted.total,
        scenarioId: scenario.id
      });
      return;
    }
    if (scenarioRunMatch[2] === 'run') {
      const result = await runSelect(scenario.sql, scenario.limit, bind);
      sendJson(res, 200, {
        rowCount: result.rowCount,
        fields: result.fields,
        rows: result.rows.slice(0, SCREEN_ROWS),
        appliedLimit: result.appliedLimit,
        truncatedHint: result.truncatedHint,
        previewRows: Math.min(result.rowCount, SCREEN_ROWS),
        scenarioId: scenario.id
      });
      return;
    }
    await sendWorkbook(res, scenario.sql, scenario.limit, scenario.id, bind);
    return;
  }

  sendText(res, 404, 'Not found.');
}

async function main(): Promise<void> {
  const cfg = uiConfig();
  getConfig();
  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (!res.headersSent) {
        sendText(res, 400, message);
      } else {
        res.end();
      }
    });
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => resolveListen());
  });

  console.log(`his-lab ui http://${cfg.host}:${cfg.port}`);
  if (cfg.lan) {
    console.log('Bound for LAN. Token: HIS_LAB_UI_TOKEN. Keep this off the public internet.');
  } else {
    console.log('Token: HIS_LAB_UI_TOKEN in .env. Loopback only.');
  }

  const shutdown = async () => {
    server.close();
    await closePool();
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('his-lab ui failed:', message);
  process.exit(1);
});
