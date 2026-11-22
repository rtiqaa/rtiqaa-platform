import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, after, it } from 'node:test';
import pg from 'pg';
import { db } from '../../server/platform/db.ts';
import { PostgresLibraryRepository, type TenantTransaction } from '../../server/platform/libraryPersistence.ts';
import type { LibraryResource } from '../../server/platform/types.ts';

// Run only through scripts/test-identity-postgres.mjs against its disposable DB.
const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (!connectionString) throw new Error('Disposable PostgreSQL test URL is required');
const target = new URL(connectionString);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(target.pathname)) {
  throw new Error('Refusing library regression outside an isolated loopback test database');
}
const pool = new pg.Pool({ connectionString, max: 2 });
const tenantA = 'library-read-pg-a';
const tenantB = 'library-read-pg-b';
const resources: LibraryResource[] = [];
const transaction: TenantTransaction = async (organizationId, callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE library_read_regression');
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [organizationId]);
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
};
const repository = new PostgresLibraryRepository(transaction);

before(async () => {
  // Unmodified repository DDL, applied only to the new container's empty test DB.
  await pool.query(readFileSync(new URL('../../src/db/schema.sql', import.meta.url), 'utf8'));
  await pool.query('CREATE ROLE library_read_regression NOSUPERUSER NOBYPASSRLS');
  await pool.query('GRANT USAGE ON SCHEMA public TO library_read_regression');
  await pool.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO library_read_regression');
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1),($2,$2,$2)', [tenantA, tenantB]);
  await pool.query(`INSERT INTO users(id,organization_id,email,full_name,role) VALUES
    ('library-teacher-a',$1,'library-a@example.test','Fixture A','TEACHER'),
    ('library-teacher-b',$2,'library-b@example.test','Fixture B','TEACHER')`, [tenantA, tenantB]);
  for (const [organizationId, title, resourceType, views, date] of [
    [tenantA, 'Synthetic Algebra', 'DOCUMENT', 4, '2026-01-01T00:00:00Z'],
    [tenantA, 'Synthetic Video', 'VIDEO', 2, '2026-01-02T00:00:00Z'],
    [tenantB, 'Foreign Algebra', 'DOCUMENT', 99, '2026-01-03T00:00:00Z'],
  ] as const) {
    const resource = db.createLibraryResource({ organizationId, title, resourceType, format: 'pdf',
      uploadedBy: organizationId === tenantA ? 'library-teacher-a' : 'library-teacher-b',
      visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED', tags: ['synthetic'] });
    Object.assign(resource, { viewCount: views, downloadCount: 1, completionCount: 1, createdAt: date });
    resources.push(resource);
    await pool.query(`INSERT INTO library_resources
      (id,organization_id,title,resource_type,format,uploaded_by,visibility,status,tags,view_count,download_count,completion_count,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13)`,
    [resource.id, organizationId, title, resourceType, resource.format, resource.uploadedBy,
      resource.visibility, resource.status, JSON.stringify(resource.tags), views, 1, 1, date]);
  }
});
after(async () => { await pool.end(); });

it('PostgreSQL library reads and extracted memory reads retain tenant scope, search and ordering', async () => {
  const expected = [resources[1].id, resources[0].id];
  assert.deepEqual((await repository.listResources(tenantA)).map(item => item.id), expected);
  assert.deepEqual(db.getLibraryResources(tenantA).map(item => item.id), expected);
  const filter = { search: '  ALGEBRA  ', resourceType: 'DOCUMENT' as const };
  assert.deepEqual((await repository.listResources(tenantA, filter)).map(item => item.id), [resources[0].id]);
  assert.deepEqual(db.getLibraryResources(tenantA, filter).map(item => item.id), [resources[0].id]);
  assert.ok((await repository.getResource(resources[2].id, tenantA)) === undefined);
  assert.deepEqual(await repository.listResources(tenantB, { search: 'Synthetic Algebra' }), []);
});

it('PostgreSQL and memory library statistics exclude other tenants and retain totals/type counts', async () => {
  const expected = { totalResources: 2, totalViews: 6, totalDownloads: 2, totalCompletions: 2,
    byType: { DOCUMENT: 1, PRESENTATION: 0, SPREADSHEET: 0, IMAGE: 0, VIDEO: 1, AUDIO: 0, EXTERNAL_LINK: 0, INTERACTIVE: 0 },
    bySubject: [], byGrade: [] };
  assert.deepEqual(await repository.getStats(tenantA), expected);
  assert.deepEqual(db.getLibraryStats(tenantA), expected);
  assert.deepEqual(await repository.getStats('library-empty'), db.getLibraryStats('library-empty'));
});

it('actual PostgreSQL RLS restricts unscoped library SELECT under a non-superuser without BYPASSRLS', async () => {
  await transaction(tenantA, async client => {
    const role = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    assert.deepEqual(role.rows, [{ rolsuper: false, rolbypassrls: false }]);
    const rows = await client.query('SELECT id FROM library_resources ORDER BY created_at DESC');
    assert.deepEqual(rows.rows.map(row => row.id), [resources[1].id, resources[0].id]);
    const foreign = await client.query('SELECT id FROM library_resources WHERE organization_id = $1', [tenantB]);
    assert.deepEqual(foreign.rows, []);
  });
});

it('actual PostgreSQL and memory apply the same course and grade visibility without crossing tenants', async () => {
  await pool.query(`INSERT INTO academic_years(id,organization_id,name,start_date,end_date)
    VALUES ('parity-year',$1,'Parity year','2030-01-01','2030-12-31')`, [tenantA]);
  await pool.query(`INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date)
    VALUES ('parity-term',$1,'parity-year','Parity term','2030-01-01','2030-12-31')`, [tenantA]);
  await pool.query(`INSERT INTO grade_levels(id,organization_id,name) VALUES
    ('parity-grade-a',$1,'Grade A'), ('parity-grade-b',$1,'Grade B')`, [tenantA]);
  await pool.query(`INSERT INTO classrooms(id,organization_id,grade_level_id,name)
    VALUES ('parity-classroom',$1,'parity-grade-a','Classroom')`, [tenantA]);
  await pool.query(`INSERT INTO subjects(id,organization_id,name,code)
    VALUES ('parity-subject',$1,'Subject','PARITY')`, [tenantA]);
  await pool.query(`INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title)
    VALUES ('parity-course',$1,'parity-subject','parity-term','library-teacher-a','parity-classroom','Course')`, [tenantA]);

  const cases = [
    { title: 'Parity marker matching', courseId: 'parity-course', gradeLevelId: 'parity-grade-a' },
    { title: 'Parity marker other grade', courseId: 'parity-course', gradeLevelId: 'parity-grade-b' },
    { title: 'Parity marker general' },
  ];
  for (const item of cases) {
    const resource = db.createLibraryResource({
      organizationId: tenantA, resourceType: 'DOCUMENT', format: 'pdf', uploadedBy: 'library-teacher-a',
      visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED', ...item,
    });
    await pool.query(`INSERT INTO library_resources
      (id,organization_id,title,resource_type,format,uploaded_by,visibility,status,course_id,grade_level_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [resource.id, tenantA, resource.title, resource.resourceType, resource.format, resource.uploadedBy,
      resource.visibility, resource.status, resource.courseId ?? null, resource.gradeLevelId ?? null]);
  }
  const foreign = db.createLibraryResource({
    organizationId: tenantB, title: 'Parity marker foreign', resourceType: 'DOCUMENT', format: 'pdf',
    uploadedBy: 'library-teacher-b', visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED',
  });
  await pool.query(`INSERT INTO library_resources
    (id,organization_id,title,resource_type,format,uploaded_by,visibility,status)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
  [foreign.id, tenantB, foreign.title, foreign.resourceType, foreign.format, foreign.uploadedBy, foreign.visibility, foreign.status]);

  for (const role of ['STUDENT', 'PARENT']) {
    const filter = {
      role, search: 'Parity marker', enrolledCourseIds: ['parity-course'],
      enrolledGradeLevelIds: ['parity-grade-a'], hasActiveEnrollment: true,
    };
    const names = (items: LibraryResource[]) => items.map(item => item.title).sort();
    const expected = ['Parity marker general', 'Parity marker matching'];
    assert.deepEqual(names(db.getLibraryResources(tenantA, filter)), expected);
    assert.deepEqual(names(await repository.listResources(tenantA, filter)), expected);
    assert.deepEqual(names(await repository.listResources(tenantB, filter)), ['Parity marker foreign']);
    assert.deepEqual(await repository.listResources(tenantA, { ...filter, hasActiveEnrollment: false }), []);
  }
  // Two enrolled grades must not authorize a course/grade combination that no child has.
  const pairedFilter = {
    role: 'PARENT',
    search: 'Parity marker',
    enrolledCourseIds: ['parity-course'],
    enrolledGradeLevelIds: ['parity-grade-a', 'parity-grade-b'],
    courseGradePairs: [['parity-course', 'parity-grade-a']] as Array<[string, string]>,
    hasActiveEnrollment: true,
  };
  const pairedTitles = (items: LibraryResource[]) => items.map((item) => item.title).sort();
  assert.deepEqual(pairedTitles(db.getLibraryResources(tenantA, pairedFilter)),
    ['Parity marker general', 'Parity marker matching']);
  assert.deepEqual(pairedTitles(await repository.listResources(tenantA, pairedFilter)),
    ['Parity marker general', 'Parity marker matching']);
  assert.deepEqual(pairedTitles(await repository.listResources(tenantB, pairedFilter)),
    ['Parity marker foreign']);

});
