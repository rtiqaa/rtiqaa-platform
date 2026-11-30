-- Read-only inventory of tenant-scoped foreign-key integrity for academic data.
-- Safe to run against a production database: SELECT-only, no temp objects or writes.
-- Review output before designing or applying any constraint migration.

-- 1) Child -> parent relationships where both tables carry organization_id.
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
    WHEN EXISTS (
      SELECT 1
      FROM unnest(fk.conkey, fk.confkey) WITH ORDINALITY AS mapped(child_attnum, parent_attnum, ordinality)
      JOIN pg_attribute ca
        ON ca.attrelid = child.oid AND ca.attnum = mapped.child_attnum
      JOIN pg_attribute pa
        ON pa.attrelid = parent.oid AND pa.attnum = mapped.parent_attnum
      WHERE ca.attname = 'organization_id'
        AND pa.attname = 'organization_id'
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
  AND EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = parent.oid AND attname = 'organization_id'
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
  AND EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = cls.oid AND attname = 'organization_id'
      AND attnum > 0 AND NOT attisdropped
  )
ORDER BY cls.relname;

-- 3) Existing unique keys suitable as composite FK targets.
-- A candidate target must have a unique/primary key whose ordered columns
-- include (organization_id, id); uniqueness of id alone is not a substitute
-- for an explicit tenant-scoped referenced key.
SELECT
  ns.nspname AS schema_name,
  cls.relname AS table_name,
  idx.relname AS index_name,
  con.conname AS constraint_name,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class cls ON cls.oid = con.conrelid
JOIN pg_namespace ns ON ns.oid = cls.relnamespace
LEFT JOIN pg_class idx ON idx.oid = con.conindid
WHERE con.contype IN ('p', 'u')
  AND ns.nspname = 'public'
  AND EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = cls.oid AND attname = 'organization_id'
      AND attnum > 0 AND NOT attisdropped
  )
ORDER BY cls.relname, con.contype, con.conname;
