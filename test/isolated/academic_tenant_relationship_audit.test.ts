import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { after, before, describe, it } from 'node:test';

const databaseUrl = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
let pool: pg.Pool | undefined;

describe('Academic tenant relationship catalog audit (read-only PostgreSQL)', () => {
  before(async () => {
    assert.ok(databaseUrl, 'An isolated PostgreSQL test database URL is required');
    const target = new URL(databaseUrl);
    assert.ok(
      ['127.0.0.1', 'localhost', '::1'].includes(target.hostname) &&
        target.pathname.toLowerCase().includes('test'),
      `Refusing catalog audit against a non-loopback or non-test database: ${target.hostname}`,
    );
    pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
    await pool.query('SELECT 1');

    // Build the catalog fixture only inside the disposable loopback test database.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const file of [
      'src/db/schema.sql',
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
    ]) {
      await pool.query(fs.readFileSync(file, 'utf8'));
    }
  });

  after(async () => {
    await pool?.end();
  });

  it('executes every catalog query in a read-only transaction and returns expected academic evidence', async () => {
    assert.ok(pool);
    const sql = fs.readFileSync('scripts/sql/academic-tenant-relationship-audit.sql', 'utf8');
    const statements = sql
      .replace(/^\s*--.*$/gm, '')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    assert.equal(statements.length, 5, 'The audit must contain five read-only catalog queries');

    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      const results = [];
      for (const statement of statements) {
        results.push(await client.query(statement));
      }

      const [foreignKeys, rlsTables, uniqueKeys, policies, runtimeRole] = results;
      assert.ok(
        foreignKeys.rows.some(
          (row) => row.child_table === 'terms' &&
            row.parent_table === 'academic_years' &&
            row.tenant_scoped_fk === false &&
            row.integrity_status === 'ID_ONLY_REVIEW_REQUIRED',
        ),
        'The audit must identify the legacy terms-to-academic_years ID-only relationship',
      );
      assert.ok(
        rlsTables.rows.some(
          (row) => row.table_name === 'academic_years' &&
            typeof row.rls_enabled === 'boolean' &&
            typeof row.rls_forced === 'boolean',
        ),
        'The audit must report RLS posture for academic_years',
      );
      assert.ok(
        uniqueKeys.rows.some(
          (row) => row.table_name === 'organization_memberships' &&
            row.constraint_name === 'uq_memberships_user_org',
        ),
        'The audit must expose the composite membership key used for tenant-bound actor references',
      );

      assert.ok(
        foreignKeys.rows.some(
          (row) => row.child_table === 'terms' &&
            row.parent_table === 'organizations' &&
            row.integrity_status === 'TENANT_ROOT_REFERENCE',
        ),
        'The audit must distinguish organization-root references from tenant-scoped entity references',
      );
      assert.ok(
        policies.rows.some(
          (row) => row.table_name === 'academic_years' &&
            row.cmd === 'ALL' &&
            Boolean(row.using_expression) &&
            Boolean(row.with_check_expression),
        ),
        'The audit must expose both USING and WITH CHECK policy expressions',
      );
      assert.equal(runtimeRole.rows.length, 1, 'The audit must report the effective database role');
      assert.equal(typeof runtimeRole.rows[0].is_superuser, 'boolean');
      assert.equal(typeof runtimeRole.rows[0].bypasses_rls, 'boolean');

      const policyTables = new Set(policies.rows.map((row) => row.table_name));
      const missingPolicies = rlsTables.rows
        .filter((row) => !policyTables.has(row.table_name))
        .map((row) => row.table_name);
      assert.deepEqual(missingPolicies, [], 'Every tenant-bearing table must have a catalog-visible RLS policy');

      const relationshipCounts = foreignKeys.rows.reduce(
        (counts, row) => {
          counts[row.integrity_status] = (counts[row.integrity_status] || 0) + 1;
          return counts;
        },
        {} as Record<string, number>,
      );
      console.log('[tenant-relationship-postgres-audit]', JSON.stringify({
        foreignKeyCount: foreignKeys.rows.length,
        relationshipCounts,
        unvalidatedForeignKeys: foreignKeys.rows.filter((row) => row.constraint_validated !== true).length,
        tenantTables: rlsTables.rows.length,
        policyCount: policies.rows.length,
        uniqueKeysWithOrganizationAndId: uniqueKeys.rows.filter((row) => row.contains_organization_and_id).length,
        idOnlyRelationships: foreignKeys.rows
          .filter((row) => row.integrity_status === 'ID_ONLY_REVIEW_REQUIRED')
          .map((row) => ({
            child: row.child_table,
            foreignKey: row.foreign_key,
            parent: row.parent_table,
            childColumns: row.child_columns,
            parentColumns: row.parent_columns,
          })),
        runtimeRole: runtimeRole.rows[0],
      }));
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });
});
