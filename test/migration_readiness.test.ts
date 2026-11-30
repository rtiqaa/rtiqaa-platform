import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { getMissingMigrations, REQUIRED_MIGRATIONS, REQUIRED_MIGRATION_VERSION } from '../src/db/migrationRequirements.ts';

test('bundled required migrations match every source SQL migration', () => {
 const source = readdirSync('src/db/migrations').filter(file => file.endsWith('.sql')).sort().map(file => file.slice(0, -4));
 assert.deepEqual([...REQUIRED_MIGRATIONS], source);
 assert.equal(REQUIRED_MIGRATION_VERSION, source.at(-1));
});

test('empty and historical-only histories leave release requirements missing', () => {
 assert.deepEqual(getMissingMigrations([]), [...REQUIRED_MIGRATIONS]);
 assert.deepEqual(getMissingMigrations(['001_initial_schema']), REQUIRED_MIGRATIONS.slice(1));
});

test('latest and unknown markers cannot cover historical holes', () => {
 const history = REQUIRED_MIGRATIONS.filter(version => version !== '005_attendance_session_integrity');
 assert.deepEqual(getMissingMigrations([...history, '999_future_fixture']), ['005_attendance_session_integrity']);
 assert.ok(getMissingMigrations([REQUIRED_MIGRATION_VERSION]).includes('001_initial_schema'));
});

test('full release history tolerates insertion order, duplicates and later markers', () => {
 const history = [...REQUIRED_MIGRATIONS].reverse();
 assert.deepEqual(getMissingMigrations([...history, ...history, '999_future_fixture']), []);
 assert.equal(history[0], REQUIRED_MIGRATION_VERSION, 'input history is not mutated');
});


test('full R1 production inventory is source-parity checked and read-only', () => {
  const sql = readFileSync('scripts/sql/r1-migration-inventory-read-only.sql', 'utf8');
  const migrations = sql.split('WITH expected_migrations(version) AS (VALUES')[1]?.split(')\nSELECT e.version,')[0];
  assert.ok(migrations, 'expected migrations section is present');
  for (const version of REQUIRED_MIGRATIONS) {
    assert.ok(migrations.includes(`('${version}')`), `missing inventory marker: ${version}`);
  }
  assert.match(sql, /BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
  assert.match(sql, /to_regclass\('public\._schema_migrations'\)/);
  assert.match(sql, /app\.current_tenant_id/);
  assert.match(sql, /question_bank_policy_contract/);
  assert.match(sql, /ROLLBACK;\s*$/);
  assert.doesNotMatch(sql, /^\s*(?:INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COMMIT)\b/im);
});

test('tenant academic relationship migration protects new term writes without validating legacy rows', () => {
  const migration = readFileSync('src/db/migrations/013_tenant_relationship_integrity.sql', 'utf8');
  const schema = readFileSync('src/db/schema.sql', 'utf8');
  assert.match(migration, /FOREIGN KEY \(organization_id, academic_year_id\)/i);
  assert.match(migration, /REFERENCES academic_years \(organization_id, id\)/i);
  assert.match(migration, /NOT VALID/i);
  assert.match(migration, /DROP CONSTRAINT IF EXISTS terms_academic_year_id_fkey/i);
  assert.match(migration, /ON DELETE CASCADE/i);
  assert.match(schema, /fk_terms_academic_year_tenant/i);
  assert.match(schema, /FOREIGN KEY \(organization_id, academic_year_id\)/i);
  const inventory = readFileSync('scripts/sql/r1-migration-inventory-read-only.sql', 'utf8');
  assert.match(inventory, /cross_tenant_term_year_links/);
  assert.match(inventory, /missing_academic_year_links/);
  assert.match(inventory, /LEFT JOIN public\.academic_years year_row/);
  assert.match(inventory, /AND term_row\.organization_id <> year_row\.organization_id/);
});

test('core academic tenant migration uses scoped keys and preserves legacy rows for preflight', () => {
  const migration = readFileSync('src/db/migrations/014_academic_core_tenant_relationships.sql', 'utf8');
  const inventory = readFileSync('scripts/sql/r1-migration-inventory-read-only.sql', 'utf8');
  assert.match(migration, /uq_grade_levels_org_id/);
  assert.match(migration, /fk_classrooms_grade_level_tenant/);
  assert.match(migration, /fk_courses_teacher_membership/);
  assert.match(migration, /fk_teacher_assignments_course_tenant/);
  assert.match(migration, /fk_student_enrollments_student_membership/);
  assert.match(migration, /NOT VALID/i);
  assert.match(migration, /ON DELETE SET NULL \(academic_year_id\)/i);
  assert.match(inventory, /014_academic_core_tenant_relationships/);
  assert.match(inventory, /classroom_grade_level_mismatches/);
  assert.match(inventory, /course_teacher_membership_mismatches/);
  assert.match(inventory, /student_enrollment_membership_mismatches/);
});

test('identity and SIS profile tenant migration binds classroom, parent, student and claim relationships', () => {
  const migration = readFileSync('src/db/migrations/015_identity_sis_tenant_relationships.sql', 'utf8');
  const preflight = readFileSync('scripts/sql/015-identity-sis-tenant-preflight.sql', 'utf8');
  const inventory = readFileSync('scripts/sql/r1-migration-inventory-read-only.sql', 'utf8');
  for (const constraint of [
    'fk_users_classroom_tenant',
    'fk_memberships_classroom_tenant',
    'fk_parent_student_links_parent_membership',
    'fk_parent_student_links_student_membership',
    'fk_student_records_student_membership',
    'fk_student_profiles_grade_tenant',
    'fk_student_profiles_classroom_tenant',
    'fk_student_profiles_claimed_user_membership',
    'fk_parent_link_tokens_profile_tenant',
    'fk_parent_link_tokens_used_user_membership',
    'fk_parent_link_tokens_created_by_membership',
    'ck_memberships_no_platform_super_admin',
  ]) assert.ok(migration.includes(constraint), `missing tenant constraint: ${constraint}`);
  assert.match(migration, /NOT VALID/i);
  assert.match(migration, /ON DELETE SET NULL \(classroom_id\)/i);
  assert.match(migration, /ON DELETE SET NULL \(claimed_by_user_id\)/i);
  assert.match(preflight, /BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
  assert.match(preflight, /legacy_platform_admin_memberships/);
  assert.match(preflight, /parent_student_membership_mismatches/);
  assert.match(preflight, /student_profile_relationship_mismatches/);
  assert.match(preflight, /ROLLBACK;\s*$/);
  assert.match(inventory, /\('015_identity_sis_tenant_relationships'\)/);
  assert.ok(REQUIRED_MIGRATIONS.includes('015_identity_sis_tenant_relationships'));
});

test('PR183 activity-progress and main reading-progress migrations remain separate', () => {
  const activitySql = readFileSync('src/db/migrations/012_personal_learning_progress.sql', 'utf8');
  const readingSql = readFileSync('src/db/migrations/090_personal_learning_progress.sql', 'utf8');
  const eventSql = readFileSync('src/db/migrations/091_personal_learning_events.sql', 'utf8');
  assert.match(activitySql, /CREATE TABLE IF NOT EXISTS personal_learning_activity_progress\s*\(/i);
  assert.match(activitySql, /CREATE TABLE IF NOT EXISTS personal_learning_attempts\s*\(/i);
  assert.doesNotMatch(activitySql, /CREATE TABLE IF NOT EXISTS personal_learning_progress\s*\(/i);
  assert.match(readingSql, /CREATE TABLE IF NOT EXISTS personal_learning_progress\s*\(/i);
  assert.doesNotMatch(readingSql, /CREATE TABLE IF NOT EXISTS personal_learning_activity_progress\s*\(/i);
  assert.match(eventSql, /CREATE TABLE IF NOT EXISTS personal_learning_events\s*\(/i);
  assert.match(activitySql, /ALTER TABLE personal_learning_activity_progress FORCE ROW LEVEL SECURITY/i);
  for (const migration of ['012_personal_learning_progress', '090_personal_learning_progress', '091_personal_learning_events']) {
    assert.ok(REQUIRED_MIGRATIONS.includes(migration as (typeof REQUIRED_MIGRATIONS)[number]), migration);
  }
});
