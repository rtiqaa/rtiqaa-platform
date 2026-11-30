-- Read-only inventory of tenant-scoped foreign-key integrity for academic data.
-- Safe to run against a production database: SELECT-only, no temp objects or writes.
-- Review output before designing or applying any constraint migration.

-- 1) Every foreign-key relationship originating in a tenant-bearing child table.
-- tenant_scoped_fk=true only when the FK explicitly maps child.organization_id
-- to parent.organization_id in the same composite constraint.
SELECT
  child_ns.nspname AS child_schema,
  child.relname AS child_table,
  fk.conname AS foreign_key,
  string_agg(child_col.attname, ', ' ORDER BY key_col.ordinality) AS child_columns,
  parent_ns.nspname AS parent_schema,
  parent.relname AS parent_table,
  string_agg(parent_col.attname, ', ' ORDER BY key_col.ordinality) AS parent_columns,
  EXISTS (
    SELECT 1
    FROM unnest(fk.conkey, fk.confkey) WITH ORDINALITY AS mapped(child_attnum, parent_attnum, ordinality)
    JOIN pg_attribute ca
      ON ca.attrelid = child.oid AND ca.attnum = mapped.child_attnum
    JOIN pg_attribute pa
      ON pa.attrelid = parent.oid AND pa.attnum = mapped.parent_attnum
    WHERE ca.attname = 'organization_id'
      AND pa.attname = 'organization_id'
  ) AS tenant_scoped_fk,
  CASE
    WHEN parent.relname = 'organizations' AND EXISTS (
      SELECT 1
      FROM unnest(fk.conkey, fk.confkey) AS mapped(child_attnum, parent_attnum)
      JOIN pg_attribute ca ON ca.attrelid = child.oid AND ca.attnum = mapped.child_attnum
      JOIN pg_attribute pa ON pa.attrelid = parent.oid AND pa.attnum = mapped.parent_attnum
      WHERE ca.attname = 'organization_id' AND pa.attname = 'id'
    ) THEN 'TENANT_ROOT_REFERENCE'
    WHEN EXISTS (
      SELECT 1
      FROM unnest(fk.conkey, fk.confkey) AS mapped(child_attnum, parent_attnum)
      JOIN pg_attribute ca ON ca.attrelid = child.oid AND ca.attnum = mapped.child_attnum
      JOIN pg_attribute pa ON pa.attrelid = parent.oid AND pa.attnum = mapped.parent_attnum
      WHERE ca.attname = 'organization_id' AND pa.attname = 'organization_id'
    ) THEN 'TENANT_SCOPED'
    ELSE 'ID_ONLY_REVIEW_REQUIRED'
  END AS integrity_status,
  fk.convalidated AS constraint_validated,
  pg_get_constraintdef(fk.oid, true) AS definition
FROM pg_constraint fk
JOIN pg_class child ON child.oid = fk.conrelid
JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
JOIN pg_class parent ON parent.oid = fk.confrelid
JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
JOIN LATERAL unnest(fk.conkey, fk.confkey) WITH ORDINALITY
  AS key_col(child_attnum, parent_attnum, ordinality) ON true
JOIN pg_attribute child_col
  ON child_col.attrelid = child.oid AND child_col.attnum = key_col.child_attnum
JOIN pg_attribute parent_col
  ON parent_col.attrelid = parent.oid AND parent_col.attnum = key_col.parent_attnum
WHERE fk.contype = 'f'
  AND child_ns.nspname = 'public'
  AND EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = child.oid AND attname = 'organization_id'
      AND attnum > 0 AND NOT attisdropped
  )
GROUP BY child_ns.nspname, child.relname, fk.conname, parent_ns.nspname,
         parent.relname, fk.convalidated, fk.oid, child.oid, parent.oid
ORDER BY integrity_status DESC, child.relname, fk.conname;

-- 2) RLS posture for tenant-bearing tables. Table owners and BYPASSRLS roles
-- require separate runtime-role verification; this query does not infer the
-- actual application connection role.
SELECT
  ns.nspname AS schema_name,
  cls.relname AS table_name,
  cls.relrowsecurity AS rls_enabled,
  cls.relforcerowsecurity AS rls_forced,
  owner_role.rolname AS table_owner,
  owner_role.rolsuper AS owner_is_superuser,
  owner_role.rolbypassrls AS owner_has_bypassrls
FROM pg_class cls
JOIN pg_namespace ns ON ns.oid = cls.relnamespace
JOIN pg_roles owner_role ON owner_role.oid = cls.relowner
WHERE cls.relkind IN ('r', 'p')
  AND ns.nspname = 'public'
  AND (
    cls.relname = 'organizations'
    OR EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = cls.oid AND attname = 'organization_id'
        AND attnum > 0 AND NOT attisdropped
    )
  )
ORDER BY cls.relname;

-- 3) Unique keys that can safely serve as tenant-aware FK targets.
-- Shows ordered key columns so reviewers can distinguish (organization_id,id)
-- from unrelated uniqueness such as id alone or (user_id,organization_id).
SELECT
  ns.nspname AS schema_name,
  cls.relname AS table_name,
  idx.relname AS index_name,
  con.conname AS constraint_name,
  array_agg(key_attribute.attname ORDER BY key_column.ordinality) AS key_columns,
  (
    bool_or(key_attribute.attname = 'organization_id')
    AND bool_or(key_attribute.attname = 'id')
  ) AS contains_organization_and_id,
  (array_agg(key_attribute.attname ORDER BY key_column.ordinality))[1:2]
    = ARRAY['organization_id', 'id']::name[] AS starts_with_organization_id_and_id,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class cls ON cls.oid = con.conrelid
JOIN pg_namespace ns ON ns.oid = cls.relnamespace
LEFT JOIN pg_class idx ON idx.oid = con.conindid
JOIN LATERAL unnest(con.conkey) WITH ORDINALITY
  AS key_column(attnum, ordinality) ON true
JOIN pg_attribute key_attribute
  ON key_attribute.attrelid = cls.oid
 AND key_attribute.attnum = key_column.attnum
WHERE con.contype IN ('p', 'u')
  AND ns.nspname = 'public'
  AND (
    cls.relname = 'organizations'
    OR EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = cls.oid AND attname = 'organization_id'
        AND attnum > 0 AND NOT attisdropped
    )
  )
GROUP BY ns.nspname, cls.relname, idx.relname, con.conname, con.oid
ORDER BY cls.relname, con.contype, con.conname;

-- 4) RLS policy definitions for every tenant-bearing table, including policy
-- command, roles, USING and WITH CHECK expressions. A table can have RLS enabled
-- but still be unsafe if its policy is absent or incomplete.
SELECT
  policy.schemaname AS schema_name,
  policy.tablename AS table_name,
  policy.policyname,
  policy.permissive,
  policy.roles,
  policy.cmd,
  policy.qual AS using_expression,
  policy.with_check AS with_check_expression
FROM pg_policies policy
WHERE policy.schemaname = 'public'
  AND (
    policy.tablename = 'organizations'
    OR EXISTS (
      SELECT 1 FROM pg_attribute attribute_row
      WHERE attribute_row.attrelid = to_regclass(format('%I.%I', policy.schemaname, policy.tablename))
        AND attribute_row.attname = 'organization_id'
        AND attribute_row.attnum > 0 AND NOT attribute_row.attisdropped
    )
  )
ORDER BY policy.tablename, policy.policyname;

-- 5) Effective role identity and table privileges for the CURRENT connection.
-- This only proves runtime posture when executed using the actual application
-- database role; running as an owner/superuser is diagnostic, not certification.
SELECT
  current_user AS current_role,
  session_user AS session_role,
  role_row.rolsuper AS is_superuser,
  role_row.rolbypassrls AS bypasses_rls,
  count(*) FILTER (WHERE has_table_privilege(current_user, cls.oid, 'SELECT')) AS tenant_tables_selectable,
  count(*) FILTER (WHERE has_table_privilege(current_user, cls.oid, 'INSERT')) AS tenant_tables_insertable,
  count(*) FILTER (WHERE has_table_privilege(current_user, cls.oid, 'UPDATE')) AS tenant_tables_updatable,
  count(*) FILTER (WHERE has_table_privilege(current_user, cls.oid, 'DELETE')) AS tenant_tables_deletable,
  count(*) FILTER (WHERE cls.relowner = role_row.oid) AS tenant_tables_owned
FROM pg_roles role_row
CROSS JOIN pg_class cls
JOIN pg_namespace ns ON ns.oid = cls.relnamespace
WHERE role_row.rolname = current_user
  AND cls.relkind IN ('r', 'p')
  AND ns.nspname = 'public'
  AND EXISTS (
    SELECT 1 FROM pg_attribute attribute_row
    WHERE attribute_row.attrelid = cls.oid
      AND attribute_row.attname = 'organization_id'
      AND attribute_row.attnum > 0 AND NOT attribute_row.attisdropped
  )
GROUP BY role_row.rolname, role_row.rolsuper, role_row.rolbypassrls;
