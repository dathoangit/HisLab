# Prompt dựng MCP — dán vào Agent khi mở /var/www/his-lab

Tạo MCP readonly trong project này (folder đã có sẵn).

## Mục tiêu
- Hỏi ad-hoc trong Cursor (Remote SSH) → query HIS readonly → ghi file vào exports/
- Mỗi lần export: trả absolute path + fileName để Download về máy local
- Chỉ mình tôi dùng. Không API/UI. Không ghi HIS.

## Cần có
- package.json (yarn), .env.example, .env, .gitignore
- src/mcp/index.ts, client.ts, tools.ts
- Tools: his_query, his_list_tables, his_describe_table, his_export_csv, his_export_json
- his_query: SELECT/WITH only; reject write/DDL; LIMIT mặc định 500 (max 5000); statement_timeout 15s
- Export ghi exports/<YYYYMMDD-HHMMSS>_<slug>.csv|json; response gồm absolutePath, fileName, rowCount, bytes

## HIS secondary
HIS_PGHOST=172.16.16.23
HIS_PGPORT=5432
HIS_PGDATABASE=produce
HIS_PGUSER=his_stpaul
HIS_PGPASSWORD=... (copy từ /var/www/MedLable/.env PGPASSWORD bằng Node, không source bash)
HIS_PGSCHEMA=adempiere
chmod 600 .env — không commit

## Tech
@modelcontextprotocol/sdk + pg + TypeScript; yarn mcp (stdio)
Hướng dẫn gắn MCP Cursor + README tiếng Việt (cách Download file về máy)

## Kiểm tra
yarn install; thử list_tables / export nhỏ; xác nhận absolute path trong exports/
