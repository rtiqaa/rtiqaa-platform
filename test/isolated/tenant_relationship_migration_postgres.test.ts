import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

const databaseUrl = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;

test('tenant-scoped academic year FK preserves legacy rows but rejects new cross-tenant term links', { concurrency: false }, async () => {
  assert.ok(databaseUrl, 'An isolated PostgreSQL test database URL is required');
  const target = new URL(databaseUrl);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(target.hostname) &&
      target.pathname.toLowerCase().includes('test'),
    `Refusing tenant integrity migration test against non-test database: ${target.hostname}`,
  );

  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  const suffix = randomUUID().replace(/-/g, '');
  const orgA = `tenant_fk_a_${suffix}`;
  const orgB = `tenant_fk_b_${suffix}`;
  const yearA = `year_fk_a_${suffix}`;
  const yearB = `year_fk_b_${suffix}`;
  const legacyTerm = `term_fk_legacy_${suffix}`;
  const rejectedTerm = `term_fk_rejected_${suffix}`;
  const validTerm = `term_fk_valid_${suffix}`;
  const validBTerm = `term_fk_valid_b_${suffix}`;

  try {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(fs.readFileSync('src/db/schema.sql', 'utf8'));

    // Simulate the pre-013 schema, including its unsafe ID-only cascade,
    // then retain one legacy cross-tenant row.
    await pool.query('ALTER TABLE terms DROP CONSTRAINT fk_terms_academic_year_tenant');
    await pool.query(
      'ALTER TABLE terms ADD CONSTRAINT terms_academic_year_id_fkey FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE',
    );
    await pool.query(
      'INSERT INTO organizations (id, slug, name) VALUES ($1,$2,$3),($4,$5,$6)',
      [orgA, `slug-a-${suffix}`, 'Tenant A', orgB, `slug-b-${suffix}`, 'Tenant B'],
    );
    await pool.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date)
       VALUES ($1,$2,'Year A','2026-01-01','2026-12-31'),
              ($3,$4,'Year B','2026-01-01','2026-12-31')`,
      [yearA, orgA, yearB, orgB],
    );
    await pool.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date)
       VALUES ($1,$2,$3,'Legacy cross-tenant term','2026-01-01','2026-06-30')`,
      [legacyTerm, orgA, yearB],
    );

    await pool.query(fs.readFileSync('src/db/migrations/013_tenant_relationship_integrity.sql', 'utf8'));

    const constraint = await pool.query(
      `SELECT convalidated
       FROM pg_constraint
       WHERE conrelid = 'terms'::regclass
         AND conname = 'fk_terms_academic_year_tenant'`,
    );
    assert.equal(constraint.rows.length, 1);
    assert.equal(constraint.rows[0].convalidated, false, 'Legacy rows must not be silently validated during rollout');
    const oldCascade = await pool.query(
      `SELECT 1 FROM pg_constraint
       WHERE conrelid = 'terms'::regclass
         AND conname = 'terms_academic_year_id_fkey'`,
    );
    assert.equal(oldCascade.rowCount, 0, 'The ID-only cascading foreign key must be removed');

    await assert.rejects(
      pool.query(
        `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date)
         VALUES ($1,$2,$3,'Rejected cross-tenant term','2026-01-01','2026-06-30')`,
        [rejectedTerm, orgA, yearB],
      ),
      (error: unknown) => (error as { code?: string }).code === '23503',
    );

    await pool.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date)
       VALUES ($1,$2,$3,'Valid tenant term','2026-01-01','2026-06-30')`,
      [validTerm, orgA, yearA],
    );
    await pool.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date)
       VALUES ($1,$2,$3,'Valid tenant B term','2026-01-01','2026-06-30')`,
      [validBTerm, orgB, yearB],
    );

    const legacy = await pool.query('SELECT id FROM terms WHERE id = $1 AND organization_id = $2', [legacyTerm, orgA]);
    assert.equal(legacy.rowCount, 1, 'The NOT VALID rollout must preserve existing rows for explicit remediation');
    const valid = await pool.query('SELECT id FROM terms WHERE id = $1 AND organization_id = $2', [validTerm, orgA]);
    assert.equal(valid.rowCount, 1);

    const crossTenantPreflight = await pool.query(`
      SELECT
        count(*) FILTER (WHERE year_row.id IS NULL)::integer AS missing_links,
        count(*) FILTER (
          WHERE year_row.id IS NOT NULL
            AND term_row.organization_id <> year_row.organization_id
        )::integer AS cross_tenant_links
      FROM terms term_row
      LEFT JOIN academic_years year_row ON year_row.id = term_row.academic_year_id
    `);
    assert.equal(crossTenantPreflight.rows[0].missing_links, 0);
    assert.equal(crossTenantPreflight.rows[0].cross_tenant_links, 1);

    // Deleting tenant B's year must not cascade-delete tenant A's legacy term.
    await pool.query('DELETE FROM academic_years WHERE id = $1 AND organization_id = $2', [yearB, orgB]);
    const preservedLegacy = await pool.query(
      'SELECT academic_year_id FROM terms WHERE id = $1 AND organization_id = $2',
      [legacyTerm, orgA],
    );
    assert.equal(preservedLegacy.rowCount, 1);
    assert.equal(preservedLegacy.rows[0].academic_year_id, yearB);
    const orphanPreflight = await pool.query(`
      SELECT count(*) FILTER (WHERE year_row.id IS NULL)::integer AS missing_links
      FROM terms term_row
      LEFT JOIN academic_years year_row ON year_row.id = term_row.academic_year_id
    `);
    assert.equal(orphanPreflight.rows[0].missing_links, 1, 'The preflight must expose the orphaned legacy link after its old parent is removed');
    const deletedSameTenantTerm = await pool.query('SELECT id FROM terms WHERE id = $1', [validBTerm]);
    assert.equal(deletedSameTenantTerm.rowCount, 0, 'Same-tenant cascade behavior must remain intact');
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[orgA, orgB]]).catch(() => undefined);
    await pool.end();
  }
});
