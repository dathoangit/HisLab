#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { closePool, getConfig } from './client.js';
import {
  describeTable,
  exportCsv,
  exportJson,
  exportXlsx,
  jsonText,
  listTables,
  runSelect
} from './tools.js';

const server = new McpServer({
  name: 'his-lab',
  version: '1.0.0'
});

function ok(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: jsonText(data) }]
  };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: 'text' as const, text: jsonText({ error: message }) }],
    isError: true
  };
}

server.tool(
  'his_query',
  'Run a readonly SELECT/WITH against HIS secondary. Default LIMIT 500 (max 5000). statement_timeout 15s.',
  {
    sql: z.string().describe('SELECT or WITH query only'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(5000)
      .optional()
      .describe('Row cap (default 500, max 5000)')
  },
  async ({ sql, limit }) => {
    try {
      const result = await runSelect(sql, limit);
      return ok(result);
    } catch (error) {
      return fail(error);
    }
  }
);

server.tool(
  'his_list_tables',
  'List tables/views in HIS_PGSCHEMA (default adempiere).',
  {},
  async () => {
    try {
      const cfg = getConfig();
      const tables = await listTables();
      return ok({
        schema: cfg.schema,
        count: tables.length,
        tables
      });
    } catch (error) {
      return fail(error);
    }
  }
);

server.tool(
  'his_describe_table',
  'Describe columns for a table in HIS_PGSCHEMA.',
  {
    table: z.string().describe('Table name without schema, e.g. his_patienthistory')
  },
  async ({ table }) => {
    try {
      const cfg = getConfig();
      const columns = await describeTable(table);
      return ok({
        schema: cfg.schema,
        table,
        columns
      });
    } catch (error) {
      return fail(error);
    }
  }
);

server.tool(
  'his_export_csv',
  'Run SELECT/WITH and write CSV under exports/. Response includes absolutePath + fileName for Cursor Download.',
  {
    sql: z.string().describe('SELECT or WITH query only'),
    slug: z
      .string()
      .optional()
      .describe('Short filename slug, e.g. patients-today'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(5000)
      .optional()
      .describe('Row cap (default 500, max 5000)')
  },
  async ({ sql, slug, limit }) => {
    try {
      const result = await exportCsv(sql, slug, limit);
      return ok({
        absolutePath: result.absolutePath,
        fileName: result.fileName,
        rowCount: result.rowCount,
        bytes: result.bytes,
        fields: result.fields,
        downloadHint:
          'In Cursor Explorer: right-click the file under exports/ → Download. Or: scp user@host:' +
          result.absolutePath +
          ' .'
      });
    } catch (error) {
      return fail(error);
    }
  }
);

server.tool(
  'his_export_xlsx',
  'Run SELECT/WITH and write an Excel .xlsx under exports/. Response includes absolutePath + fileName for Cursor Download.',
  {
    sql: z.string().describe('SELECT or WITH query only'),
    slug: z
      .string()
      .optional()
      .describe('Short filename slug, e.g. patients-today'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(5000)
      .optional()
      .describe('Row cap (default 500, max 5000)')
  },
  async ({ sql, slug, limit }) => {
    try {
      const result = await exportXlsx(sql, slug, limit);
      return ok({
        absolutePath: result.absolutePath,
        fileName: result.fileName,
        rowCount: result.rowCount,
        bytes: result.bytes,
        fields: result.fields,
        downloadHint:
          'In Cursor Explorer: right-click the file under exports/ → Download. Or: scp user@host:' +
          result.absolutePath +
          ' .'
      });
    } catch (error) {
      return fail(error);
    }
  }
);

server.tool(
  'his_export_json',
  'Run SELECT/WITH and write JSON under exports/. Response includes absolutePath + fileName for Cursor Download.',
  {
    sql: z.string().describe('SELECT or WITH query only'),
    slug: z
      .string()
      .optional()
      .describe('Short filename slug, e.g. rooms-active'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(5000)
      .optional()
      .describe('Row cap (default 500, max 5000)')
  },
  async ({ sql, slug, limit }) => {
    try {
      const result = await exportJson(sql, slug, limit);
      return ok({
        absolutePath: result.absolutePath,
        fileName: result.fileName,
        rowCount: result.rowCount,
        bytes: result.bytes,
        fields: result.fields,
        downloadHint:
          'In Cursor Explorer: right-click the file under exports/ → Download. Or: scp user@host:' +
          result.absolutePath +
          ' .'
      });
    } catch (error) {
      return fail(error);
    }
  }
);

async function main(): Promise<void> {
  // Touch config early so missing .env fails fast with a clear error on stderr.
  getConfig();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

async function shutdown(): Promise<void> {
  await closePool();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('his-lab MCP failed to start:', message);
  process.exit(1);
});
