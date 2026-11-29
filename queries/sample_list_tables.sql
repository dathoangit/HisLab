-- Readonly sample: first 20 tables in current search_path schema
SELECT table_schema, table_name, table_type
FROM information_schema.tables
WHERE table_schema = current_schema()
ORDER BY table_name
LIMIT 20;
