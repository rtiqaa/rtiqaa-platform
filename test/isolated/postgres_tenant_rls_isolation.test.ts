import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { withTenantClient, closePostgresPool, getPostgresPool } from '../../src/db/postgres.ts';

/**
 * PostgreSQL Tenant Row-Level Security (RLS) & Multi-User Isolation Regression Suite
 *
 * Operational Requirements:
 * - Requires a real, isolated PostgreSQL 17 instance with table creation & role administration privileges.
 * - Targeted environment: CI isolated test container (via scripts/test-identity-postgres.mjs --rls)
 *   or an isolated test database provided in RTIQA_IDENTITY_TEST_DATABASE_URL / TEST_DATABASE_URL.
 *
 * Verification Bounds:
 * - In-process PGlite WASM runs as a single unprivileged engine and does not enforce PostgreSQL
 *   role-based owner bypass or BYPASSRLS semantics.
 * - This test will NOT silently pass or silently skip when PostgreSQL is absent; it fails with an
 *   explicit configuration diagnostic describing the missing isolated database requirement.
 * - Tests the ACTUAL withTenantClient implementation from src/db/postgres.ts under a non-owner
 *   runtime application role without BYPASSRLS.
 */

const testDatabaseUrl =
  process.env.RTIQA_IDENTITY_TEST_DATABASE_URL ||
  process.env.TEST_DATABASE_URL;

const testRoleName = 'rtiqa_test_app_user';
const testRolePassword = 'TestAppRoleSecretPassword2026!';

const buildRoleConnectionUrl = (adminUrl: string, role: string, pass: string): string => {
  const parsed = new URL(adminUrl);
  parsed.username = role;
  parsed.password = pass;
  return parsed.toString();
};

describe('PostgreSQL Tenant Isolation, RLS Policies, and Connection Pool Scope', () => {
  let adminPool: pg.Pool | undefined;
  let savedDatabaseUrl: string | undefined;

  const orgAlpha = 'org_alpha_test_fixture';
  const orgBeta = 'org_beta_test_fixture';
  const yearAlpha = 'year_alpha_test_fixture';
  const yearBeta = 'year_beta_test_fixture';

  before(async () => {
    if (!testDatabaseUrl) {
      throw new Error(
        'POSTGRES_TEST_DATABASE_REQUIRED: True PostgreSQL tenant RLS multi-user isolation ' +
        'cannot be proven without an isolated PostgreSQL instance and dedicated non-owner role. ' +
        'Run via scripts/test-identity-postgres.mjs --rls or set RTIQA_IDENTITY_TEST_DATABASE_URL.'
      );
    }

    const parsedUrl = new URL(testDatabaseUrl);
    // Safety guard: ensure target is strictly an isolated test database on loopback
    const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(parsedUrl.hostname);
    const isTestDb = parsedUrl.pathname.toLowerCase().includes('test');
    if (!isLoopback || !isTestDb) {
      throw new Error(
        'SAFETY_GUARD_REJECTION: Test database URL must target an isolated loopback test database (e.g. 127.0.0.1:*/...test). ' +
        `Refusing to execute role and schema operations against host: "${parsedUrl.hostname}".`
      );
    }

    adminPool = new pg.Pool({ connectionString: testDatabaseUrl, max: 2 });

    // 0. Initialize empty test database schema and RLS policies
    await adminPool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const file of [
      'src/db/schema.sql',
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
    ]) {
      const content = fs.readFileSync(file, 'utf8');
      await adminPool.query(content);
    }
    await adminPool.query(
      "INSERT INTO _schema_migrations (version) VALUES ('001_initial_schema'), ('002_universal_identity_and_sis'), ('003_durable_identity')"
    );

    // 1. Clean previous fixture data if present
    await adminPool.query(
      'DELETE FROM academic_years WHERE id IN ($1, $2)',
      [yearAlpha, yearBeta]
    );
    await adminPool.query(
      'DELETE FROM organizations WHERE id IN ($1, $2)',
      [orgAlpha, orgBeta]
    );

    // 2. Insert test organizations and fixtures under admin connection
    await adminPool.query(
      'INSERT INTO organizations (id, slug, name) VALUES ($1, $1, $1), ($2, $2, $2) ON CONFLICT (id) DO NOTHING',
      [orgAlpha, orgBeta]
    );

    await adminPool.query(
      "INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current) " +
      "VALUES ($1, $2, 'Alpha Year', '2026-09-01', '2027-06-01', TRUE), " +
      "       ($3, $4, 'Beta Year', '2026-09-01', '2027-06-01', TRUE) " +
      "ON CONFLICT (id) DO NOTHING",
      [yearAlpha, orgAlpha, yearBeta, orgBeta]
    );

    // 3. Create dedicated non-superuser, non-owner application role without BYPASSRLS
    await adminPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${testRoleName}') THEN
          CREATE ROLE ${testRoleName} WITH LOGIN PASSWORD '${testRolePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        ELSE
          ALTER ROLE ${testRoleName} WITH NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
    `);

    // 4. Grant runtime schema and table permissions
    await adminPool.query(`
      GRANT USAGE ON SCHEMA public TO ${testRoleName};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${testRoleName};
    `);

    // 5. Switch actual application pool in src/db/postgres.ts to the runtime app role
    await closePostgresPool();
    savedDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = buildRoleConnectionUrl(testDatabaseUrl, testRoleName, testRolePassword);
  });

  after(async () => {
    try {
      await closePostgresPool();
      if (savedDatabaseUrl !== undefined) {
        process.env.DATABASE_URL = savedDatabaseUrl;
      } else {
        delete process.env.DATABASE_URL;
      }
    } finally {
      if (adminPool) {
        try {
          await adminPool.query(
            'DELETE FROM academic_years WHERE id IN ($1, $2)',
            [yearAlpha, yearBeta]
          ).catch(() => undefined);
          await adminPool.query(
            'DELETE FROM organizations WHERE id IN ($1, $2)',
            [orgAlpha, orgBeta]
          ).catch(() => undefined);
          await adminPool.query(`DROP OWNED BY ${testRoleName}; DROP ROLE IF EXISTS ${testRoleName};`).catch(() => undefined);
        } finally {
          await adminPool.end().catch(() => undefined);
        }
      }
    }
  });

  describe('1. Non-Owner Application Role with withTenantClient and RLS Enforced', () => {
    it('prevents reading data from another organization under app tenant context', async () => {
      // Uses the ACTUAL withTenantClient from src/db/postgres.ts
      await withTenantClient(orgAlpha, async (client) => {
        const result = await client.query('SELECT * FROM academic_years');
        const rows = result.rows;

        // Must see Org Alpha data
        assert.ok(rows.some((r) => r.id === yearAlpha));
        // Must NOT see Org Beta data
        assert.equal(rows.some((r) => r.id === yearBeta), false);
      });
    });

    it('prevents writing or inserting rows for a foreign organization under app tenant context', async () => {
      // Uses the ACTUAL withTenantClient from src/db/postgres.ts
      await assert.rejects(
        withTenantClient(orgAlpha, async (client) => {
          await client.query(
            "INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current) " +
            "VALUES ('year_forged_beta', $1, 'Forged Beta', '2026-09-01', '2027-06-01', FALSE)",
            [orgBeta]
          );
        }),
        (err: unknown) => {
          // PostgreSQL RLS WITH CHECK policy violation code: 42501
          const pgErr = err as { code?: string; message?: string };
          return pgErr.code === '42501' || /row-level security/i.test(pgErr.message || '');
        }
      );
    });

    it('prevents any read access to tenant tables when tenant context is empty or unset', async () => {
      // Uses the ACTUAL withTenantClient from src/db/postgres.ts with empty tenant
      await withTenantClient('', async (client) => {
        const result = await client.query('SELECT * FROM academic_years');
        assert.equal(result.rows.length, 0);
      });
    });

    it('enforces RLS and a policy on every tenant-bearing table in the installed schema', async () => {
      const currentPool = getPostgresPool();
      assert.ok(currentPool);
      const client = await currentPool.connect();
      try {
        const result = await client.query(`
          SELECT
            cls.relname AS table_name,
            cls.relrowsecurity AS rls_enabled,
            cls.relforcerowsecurity AS rls_forced,
            count(policy.policyname)::integer AS policy_count
          FROM pg_class cls
          JOIN pg_namespace ns ON ns.oid = cls.relnamespace
          LEFT JOIN pg_policies policy
            ON policy.schemaname = ns.nspname
           AND policy.tablename = cls.relname
          WHERE cls.relkind IN ('r', 'p')
            AND ns.nspname = 'public'
            AND (
              cls.relname = 'organizations'
              OR EXISTS (
                SELECT 1 FROM pg_attribute attribute_row
                WHERE attribute_row.attrelid = cls.oid
                  AND attribute_row.attname = 'organization_id'
                  AND attribute_row.attnum > 0
                  AND NOT attribute_row.attisdropped
              )
            )
          GROUP BY cls.relname, cls.relrowsecurity, cls.relforcerowsecurity
          ORDER BY cls.relname
        `);
        assert.ok(result.rows.length >= 30, 'The tenant RLS catalog must cover the full platform schema');
        const unsafe = result.rows.filter(
          (row) => row.rls_enabled !== true || Number(row.policy_count) < 1,
        );
        assert.deepEqual(
          unsafe,
          [],
          `Every tenant-bearing table must enable RLS and define a policy: ${JSON.stringify(unsafe)}`,
        );
      } finally {
        client.release();
      }
    });

    it('runs the application pool as a non-owner role without superuser or BYPASSRLS privileges', async () => {
      const currentPool = getPostgresPool();
      assert.ok(currentPool);
      const result = await currentPool.query(`
        SELECT
          current_user AS role_name,
          role_row.rolsuper AS is_superuser,
          role_row.rolbypassrls AS bypasses_rls,
          count(cls.oid) FILTER (WHERE cls.relowner = role_row.oid)::integer AS owned_tenant_tables
        FROM pg_roles role_row
        LEFT JOIN pg_class cls
          ON cls.relkind IN ('r', 'p')
         AND cls.relnamespace = 'public'::regnamespace
         AND EXISTS (
           SELECT 1 FROM pg_attribute attribute_row
           WHERE attribute_row.attrelid = cls.oid
             AND attribute_row.attname = 'organization_id'
             AND attribute_row.attnum > 0
             AND NOT attribute_row.attisdropped
         )
        WHERE role_row.rolname = current_user
        GROUP BY role_row.rolname, role_row.rolsuper, role_row.rolbypassrls
      `);
      assert.equal(result.rows.length, 1);
      assert.equal(result.rows[0].is_superuser, false);
      assert.equal(result.rows[0].bypasses_rls, false);
      assert.equal(Number(result.rows[0].owned_tenant_tables), 0);
    });

    it('clears tenant context on connection reuse after COMMIT', async () => {
      // 1. Transaction A sets Org Alpha and commits using withTenantClient
      await withTenantClient(orgAlpha, async (client) => {
        const res = await client.query("SELECT current_setting('app.current_tenant_id', true) AS tid");
        assert.equal(res.rows[0].tid, orgAlpha);
      });

      // 2. Next query checking out connection without tenant context must find it empty
      const currentPool = getPostgresPool();
      assert.ok(currentPool);
      const client = await currentPool.connect();
      try {
        const res = await client.query("SELECT current_setting('app.current_tenant_id', true) AS tid");
        assert.equal(res.rows[0].tid || '', '');

        const dataRes = await client.query('SELECT * FROM academic_years');
        assert.equal(dataRes.rows.length, 0);
      } finally {
        client.release();
      }
    });

    it('clears tenant context on connection reuse after ROLLBACK', async () => {
      // 1. Transaction A sets Org Alpha and fails / rolls back
      await assert.rejects(
        withTenantClient(orgAlpha, async (client) => {
          await client.query('SELECT 1');
          throw new Error('Simulated transaction failure to trigger rollback');
        })
      );

      // 2. Next query checking out connection must find tenant context clean
      const currentPool = getPostgresPool();
      assert.ok(currentPool);
      const client = await currentPool.connect();
      try {
        const res = await client.query("SELECT current_setting('app.current_tenant_id', true) AS tid");
        assert.equal(res.rows[0].tid || '', '');

        const dataRes = await client.query('SELECT * FROM academic_years');
        assert.equal(dataRes.rows.length, 0);
      } finally {
        client.release();
      }
    });
  });

  describe('2. Table Owner / Superuser Bypass Documentation Evidence', () => {
    it('demonstrates that table owner connection bypasses RLS without FORCE ROW LEVEL SECURITY', async () => {
      assert.ok(adminPool, 'Admin pool must be initialized');

      // Helper for admin connection simulation
      const client = await adminPool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [orgAlpha]);
        const result = await client.query('SELECT * FROM academic_years WHERE id = $1', [yearBeta]);
        await client.query('COMMIT');

        // The table owner can see yearBeta despite current_tenant_id being orgAlpha!
        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].id, yearBeta);
      } finally {
        client.release();
      }
    });
  });
});
