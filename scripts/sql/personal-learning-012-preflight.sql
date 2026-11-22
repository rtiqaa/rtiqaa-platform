-- Diagnostic inventory only. Review every result with the release runbook.
-- Run with ON_ERROR_STOP against an explicitly selected database/schema.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';

SELECT current_schema() AS target_schema,
       current_setting('transaction_read_only') AS transaction_read_only,
       rolname AS database_role, rolsuper, rolbypassrls
FROM pg_roles WHERE rolname = current_user;

-- Fail closed if search_path or a temporary table resolves another schema's ledger.
DO $$
BEGIN
 IF to_regclass('_schema_migrations') IS DISTINCT FROM (
   SELECT c.oid FROM pg_class AS c
   JOIN pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = current_schema() AND c.relname = '_schema_migrations'
 ) OR to_regclass('_schema_migrations') IS NULL THEN
  RAISE EXCEPTION 'Migration ledger missing from selected schema or shadowed';
 END IF;
END;
$$;

-- Missing ledger is an error, not permission to bootstrap this database.
SELECT expected.version, actual.version IS NOT NULL AS recorded
FROM (VALUES ('011_content_publication'), ('012_personal_learning_progress')) AS expected(version)
LEFT JOIN _schema_migrations AS actual USING (version)
ORDER BY expected.version;

SELECT expected.table_name, c.oid IS NOT NULL AS present,
       c.relkind, c.relrowsecurity, c.relforcerowsecurity
FROM (VALUES ('users'), ('published_content_items'), ('content_rights'),
             ('published_content_versions'), ('personal_learning_activity_progress'),
             ('personal_learning_attempts')) AS expected(table_name)
LEFT JOIN pg_namespace AS n ON n.nspname = current_schema()
LEFT JOIN pg_class AS c ON c.relnamespace = n.oid AND c.relname = expected.table_name
ORDER BY expected.table_name;

SELECT table_name, column_name, data_type, character_maximum_length, is_nullable
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND table_name IN ('users', 'published_content_versions',
                     'personal_learning_activity_progress', 'personal_learning_attempts')
ORDER BY table_name, ordinal_position;

SELECT c.relname AS relation_label, con.conname, con.contype, con.convalidated,
       referenced_namespace.nspname AS referenced_schema, referenced_table.relname AS referenced_table,
       pg_get_constraintdef(con.oid) AS constraint_definition
FROM pg_constraint AS con
JOIN pg_class AS c ON c.oid = con.conrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
LEFT JOIN pg_class AS referenced_table ON referenced_table.oid = con.confrelid
LEFT JOIN pg_namespace AS referenced_namespace ON referenced_namespace.oid = referenced_table.relnamespace
WHERE n.nspname = current_schema()
  AND c.relname IN ('users', 'published_content_versions',
                    'personal_learning_activity_progress', 'personal_learning_attempts')
ORDER BY c.relname, con.conname;

SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = current_schema()
  AND tablename IN ('personal_learning_activity_progress', 'personal_learning_attempts')
ORDER BY tablename, policyname;
ROLLBACK;
