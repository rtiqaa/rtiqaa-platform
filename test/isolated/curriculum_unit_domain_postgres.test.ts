import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, after, it } from 'node:test';
import pg from 'pg';
import { db } from '../../server/platform/db.ts';
import { PostgresLibraryRepository, type TenantTransaction } from '../../server/platform/libraryPersistence.ts';
import type { CurriculumUnit } from '../../server/platform/types.ts';
import { curriculumUnitFixture } from '../helpers/curriculumUnitFixture.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (!connectionString) throw new Error('Disposable PostgreSQL test URL is required');
const target = new URL(connectionString);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(target.pathname)) {
  throw new Error('Unit domain regression requires an isolated loopback test database');
}
const admin = new pg.Pool({ connectionString });
const primaryFixture = curriculumUnitFixture('pg-unit-a'), foreignFixture = curriculumUnitFixture('pg-unit-b');
const pairs: Array<{ memory: CurriculumUnit; durable: CurriculumUnit }> = [];
const transaction: TenantTransaction = async (org, callback) => {
  const client = await admin.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE curriculum_unit_regression');
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [org]);
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
};
const repository = new PostgresLibraryRepository(transaction);
const projection = (units: CurriculumUnit[]) => units.map(unit => ({ title: unit.title,
  description: unit.description, orderIndex: unit.orderIndex, isPublished: unit.isPublished, courseTitle: unit.courseTitle }));

before(async () => {
  await admin.query(readFileSync(new URL('../../src/db/schema.sql', import.meta.url), 'utf8'));
  await admin.query('CREATE ROLE curriculum_unit_regression NOSUPERUSER NOBYPASSRLS');
  await admin.query('GRANT USAGE ON SCHEMA public TO curriculum_unit_regression');
  await admin.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO curriculum_unit_regression');
  await admin.query('GRANT INSERT, UPDATE, DELETE ON curriculum_units TO curriculum_unit_regression');
  await admin.query('GRANT UPDATE(title) ON courses TO curriculum_unit_regression');
  for (const fixture of [primaryFixture, foreignFixture]) {
    await admin.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [fixture.org]);
    await admin.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5)', [fixture.year.id, fixture.org, fixture.year.name, fixture.year.startDate, fixture.year.endDate]);
    await admin.query('INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5,$6)', [fixture.term.id, fixture.org, fixture.year.id, fixture.term.name, fixture.term.startDate, fixture.term.endDate]);
    await admin.query('INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,$3)', [fixture.grade.id, fixture.org, fixture.grade.name]);
    await admin.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,$4)', [fixture.classroom.id, fixture.org, fixture.grade.id, fixture.classroom.name]);
    await admin.query('INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,$3,$4)', [fixture.subject.id, fixture.org, fixture.subject.name, fixture.subject.code]);
    await admin.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$4,'TEACHER')", [fixture.teacher.id, fixture.org, fixture.teacher.email, fixture.teacher.fullName]);
    await admin.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$7)', [fixture.course.id, fixture.org, fixture.subject.id, fixture.term.id, fixture.teacher.id, fixture.classroom.id, fixture.course.title]);
  }
});
after(async () => { await admin.end(); });

it('actual PostgreSQL and memory unit lifecycles preserve CRUD, ordering and no-write rejection', async () => {
  for (const [title, orderIndex] of [['One', 2], ['Two', 9], ['Three', 5]] as const) {
    const memory = primaryFixture.create(title, orderIndex);
    const durable = await repository.createUnit({ organizationId: primaryFixture.org, courseId: primaryFixture.course.id,
      title, description: 'Synthetic unit', orderIndex, isPublished: false });
    pairs.push({ memory, durable });
  }
  const update = { title: 'Updated One', isPublished: true };
  assert.ok((db.updateUnit(pairs[0].memory.id, foreignFixture.org, update)) === undefined);
  assert.ok((await repository.updateUnit(pairs[0].durable.id, foreignFixture.org, update)) === undefined);
  db.updateUnit(pairs[0].memory.id, primaryFixture.org, update);
  await repository.updateUnit(pairs[0].durable.id, primaryFixture.org, update);
  const memoryBefore = db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org);
  const durableBefore = await repository.listUnits(primaryFixture.org, primaryFixture.course.id);
  assert.deepEqual(projection(memoryBefore), projection(durableBefore));
  assert.ok((db.reorderUnits(primaryFixture.course.id, primaryFixture.org, [pairs[0].memory.id, pairs[0].memory.id, pairs[2].memory.id])) === undefined);
  assert.ok((await repository.reorderUnits(primaryFixture.course.id, primaryFixture.org, [pairs[0].durable.id, pairs[0].durable.id, pairs[2].durable.id])) === undefined);
  assert.deepEqual(db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org), memoryBefore);
  assert.deepEqual(await repository.listUnits(primaryFixture.org, primaryFixture.course.id), durableBefore);
  db.reorderUnits(primaryFixture.course.id, primaryFixture.org, [pairs[2].memory.id, pairs[0].memory.id, pairs[1].memory.id]);
  await repository.reorderUnits(primaryFixture.course.id, primaryFixture.org, [pairs[2].durable.id, pairs[0].durable.id, pairs[1].durable.id]);
  assert.deepEqual(projection(db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org)), projection(await repository.listUnits(primaryFixture.org, primaryFixture.course.id)));
  assert.ok((await repository.getUnit(pairs[0].durable.id, foreignFixture.org)) === undefined);
  assert.deepEqual(await repository.listUnits(foreignFixture.org, primaryFixture.course.id), []);
});

it('actual PostgreSQL deletion and memory cascade unlink lessons/resources and compact remaining units', async () => {
  const pair = pairs[0];
  const lesson = db.createLesson({ organizationId: primaryFixture.org, courseId: primaryFixture.course.id, unitId: pair.memory.id,
    title: 'Linked Lesson', contentHtml: '<p>Synthetic</p>', orderIndex: 1, isPublished: true });
  const resource = db.createLibraryResource({ organizationId: primaryFixture.org, courseId: primaryFixture.course.id, unitId: pair.memory.id,
    title: 'Linked Resource', resourceType: 'DOCUMENT', format: 'pdf', uploadedBy: primaryFixture.teacher.id, visibility: 'PUBLIC_SCHOOL', status: 'PUBLISHED' });
  await admin.query("INSERT INTO lessons(id,organization_id,course_id,unit_id,title,content_html) VALUES('unit-linked-lesson',$1,$2,$3,'Linked Lesson','<p>Synthetic</p>')", [primaryFixture.org, primaryFixture.course.id, pair.durable.id]);
  await admin.query("INSERT INTO library_resources(id,organization_id,course_id,unit_id,title,resource_type,format,uploaded_by) VALUES('unit-linked-resource',$1,$2,$3,'Linked Resource','DOCUMENT','pdf',$4)", [primaryFixture.org, primaryFixture.course.id, pair.durable.id, primaryFixture.teacher.id]);
  assert.equal(db.deleteUnit(pair.memory.id, foreignFixture.org), false);
  assert.equal(await repository.deleteUnit(pair.durable.id, foreignFixture.org), false);
  assert.equal(db.deleteUnit(pair.memory.id, primaryFixture.org), true);
  assert.equal(await repository.deleteUnit(pair.durable.id, primaryFixture.org), true);
  assert.ok((db.getLessonById(lesson.id, primaryFixture.org)?.unitId) === undefined);
  assert.ok((db.getLibraryResourceById(resource.id, primaryFixture.org)?.unitId) === undefined);
  assert.equal((await admin.query("SELECT unit_id FROM lessons WHERE id='unit-linked-lesson'")).rows[0].unit_id, null);
  assert.equal((await admin.query("SELECT unit_id FROM library_resources WHERE id='unit-linked-resource'")).rows[0].unit_id, null);
  assert.deepEqual(projection(db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org)), projection(await repository.listUnits(primaryFixture.org, primaryFixture.course.id)));
  assert.deepEqual(db.getUnitsByCourse(primaryFixture.course.id, primaryFixture.org).map(unit => unit.orderIndex), [1, 2]);
});

it('actual unit RLS blocks unscoped foreign reads/writes for a non-superuser without BYPASSRLS', async () => {
  const foreign = await repository.createUnit({ organizationId: foreignFixture.org, courseId: foreignFixture.course.id, title: 'Foreign Unit', orderIndex: 1, isPublished: false });
  await transaction(primaryFixture.org, async client => {
    const role = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user');
    assert.deepEqual(role.rows, [{ rolsuper: false, rolbypassrls: false }]);
    const rows = await client.query('SELECT organization_id FROM curriculum_units');
    assert.equal(rows.rows.length, 2); assert.ok(rows.rows.every(row => row.organization_id === primaryFixture.org));
    assert.deepEqual((await client.query('UPDATE curriculum_units SET title=$1 WHERE id=$2 RETURNING id', ['Denied', foreign.id])).rows, []);
    assert.deepEqual((await client.query('DELETE FROM curriculum_units WHERE id=$1 RETURNING id', [foreign.id])).rows, []);
  });
  await assert.rejects(transaction(primaryFixture.org, client => client.query("INSERT INTO curriculum_units(id,organization_id,course_id,title) VALUES('unit-forbidden',$1,$2,'Denied')", [foreignFixture.org, foreignFixture.course.id])), { code: '42501' });
  assert.equal((await repository.getUnit(foreign.id, foreignFixture.org))?.title, 'Foreign Unit');
});

it('each engine preserves its current missing-course behavior without new validation rules', async () => {
  const memory = db.createUnit({ organizationId: primaryFixture.org, courseId: 'missing-course', title: 'Orphan', orderIndex: 1, isPublished: false });
  assert.equal(db.getUnitById(memory.id, primaryFixture.org)?.title, 'Orphan');
  await assert.rejects(repository.createUnit({ organizationId: primaryFixture.org, courseId: 'missing-course', title: 'Orphan', orderIndex: 1, isPublished: false }), /LIBRARY_COURSE_NOT_FOUND/);
});
