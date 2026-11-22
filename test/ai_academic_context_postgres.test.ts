import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import { AIContextBuilder } from '../server/platform/ai/context/contextBuilder.ts';
import { db } from '../server/platform/db.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import type { Organization, User } from '../server/platform/types.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing AI context tests outside an isolated loopback database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('Durable academic AI context and current lesson/course authorization', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let org: Organization;
  let student: User;
  let teacher: User;
  let assistant: User;
  let admin: User;
  const orgId = 'org_horizon_001';
  const courseId = 'crs_horizon_math_10a'; // A seeded memory course must never win over PostgreSQL.
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  const build = (params = {}, actor = student) => AIContextBuilder.buildContext({ user: actor, organization: org, feature: 'student_tutor', ...params });
  const forbidden = (error: unknown) => error instanceof Error && (error as Error & { statusCode?: number }).statusCode === 403;

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = productionTls.connectionString;
    db.resetData();
    pool = new pg.Pool({ connectionString, max: 3 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    // Apply existing schema fixtures only to this disposable test database.
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    for (const id of [orgId, 'other_org']) {
      await pool.query("INSERT INTO organizations(id,slug,name,country_code,timezone,locale) VALUES($1,$1,$2,'SA','Asia/Riyadh','ar')", [id, `Durable ${id}`]);
      await pool.query("INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES($1,$2,'2026','2026-09-01','2027-06-30')", [`year_${id}`, id]);
      await pool.query("INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,'Term','2026-09-01','2027-01-31')", [`term_${id}`, id, `year_${id}`]);
      await pool.query("INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,'Durable grade')", [`grade_${id}`, id]);
      await pool.query("INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,'Durable classroom')", [`class_${id}`, id, `grade_${id}`]);
      await pool.query("INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,'Durable subject','SUB')", [`subject_${id}`, id]);
    }
    await pool.query("INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES('other_class',$1,$2,'Other classroom')", [orgId, `grade_${orgId}`]);
    for (const [id, role] of [['student', 'STUDENT'], ['teacher', 'TEACHER'], ['assistant', 'TEACHER'], ['admin', 'ORG_ADMIN']]) {
      await pool.query('INSERT INTO users(id,organization_id,email,full_name,role,is_active) VALUES($1,$2,$3,$1,$4,TRUE)', [id, orgId, `${id}@example.test`, role]);
      await pool.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id) VALUES($1,$2,$3,$4,'ACTIVE',$5)", [`member_${id}`, id, orgId, role, role === 'STUDENT' ? `class_${orgId}` : null]);
    }
    for (const [id, tenant, classroom] of [[courseId, orgId, `class_${orgId}`], ['other_course', orgId, 'other_class'], ['foreign_course', 'other_org', 'class_other_org']]) {
      await pool.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$7)', [id, tenant, `subject_${tenant}`, `term_${tenant}`, 'teacher', classroom, `Durable ${id}`]);
    }
    for (const [id, course, tenant, published] of [['published', courseId, orgId, true], ['draft', courseId, orgId, false], ['mismatch', 'other_course', orgId, true], ['foreign', 'foreign_course', 'other_org', true]]) {
      await pool.query('INSERT INTO lessons(id,organization_id,course_id,title,content_html,is_published,order_index) VALUES($1,$2,$3,$1,$4,$5,1)', [id, tenant, course, `<p>Durable content ${id}</p>`, published]);
    }
    await pool.query("INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,role,status) VALUES('assignment',$1,'assistant',$2,$3,$4,$5,'ASSISTANT_TEACHER','ACTIVE')", [orgId, courseId, `subject_${orgId}`, `class_${orgId}`, `year_${orgId}`]);
    const repository = new PostgresIdentityRepository(() => pool);
    org = (await repository.getOrganizationById(orgId))!;
    student = { ...(await repository.getUserById('student'))!, classroomId: `class_${orgId}` };
    teacher = (await repository.getUserById('teacher'))!;
    assistant = (await repository.getUserById('assistant'))!;
    admin = (await repository.getUserById('admin'))!;
  });
  after(async () => {
    await closePostgresPool();
    if (pool) await pool.end();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('uses durable course, published lesson and student classroom instead of seeded memory', async () => {
    const context = await build({ courseId, lessonId: 'published' });
    assert.equal(context.course?.title, `Durable ${courseId}`);
    assert.equal(context.course?.subjectName, 'Durable subject');
    assert.equal(context.lesson?.contentHtml, '<p>Durable content published</p>');
    assert.match(context.systemInstruction, /Durable grade \(Durable classroom\)/);
    assert.doesNotMatch(context.formattedContextText, /<p>/);
    const lessonOnly = await build({ lessonId: 'published' });
    assert.equal(lessonOnly.course?.id, courseId);
  });

  it('rejects student course outside current classroom and an unpublished lesson', async () => {
    await assert.rejects(build({ courseId: 'other_course' }), forbidden);
    await assert.rejects(build({ lessonId: 'draft' }), forbidden);
    await assert.rejects(build({ courseId }, { ...student, classroomId: undefined }), forbidden);
  });

  it('rejects cross-tenant course/lesson and mismatched course/lesson even for admin', async () => {
    for (const params of [{ courseId: 'foreign_course' }, { lessonId: 'foreign' }, { courseId, lessonId: 'foreign' }, { courseId, lessonId: 'mismatch' }]) {
      await assert.rejects(build(params, admin), forbidden);
    }
  });

  it('admits primary teacher and current assistant assignment; rejects inactive or mismatched assignments', async () => {
    assert.equal((await build({ lessonId: 'draft' }, teacher)).lesson?.id, 'draft');
    assert.equal((await build({ courseId, lessonId: 'draft' }, assistant)).lesson?.id, 'draft');
    for (const mutation of ["status='INACTIVE'", "classroom_id='other_class'", "academic_year_id=NULL", "course_id='other_course'"]) {
      await pool.query(`UPDATE teacher_assignments SET ${mutation} WHERE id='assignment'`);
      await assert.rejects(build({ courseId }, assistant), forbidden);
      await pool.query("UPDATE teacher_assignments SET status='ACTIVE',classroom_id=$1,academic_year_id=$2,course_id=$3 WHERE id='assignment'", [`class_${orgId}`, `year_${orgId}`, courseId]);
    }
  });

  it('keeps parent context general and admin limited to current institution', async () => {
    const parent = { ...student, role: 'PARENT' as const };
    const general = await build({}, parent);
    assert.equal(general.course, undefined);
    assert.equal(general.lesson, undefined);
    await assert.rejects(build({ lessonId: 'published' }, parent), forbidden);
    assert.equal((await build({ courseId: 'other_course' }, admin)).course?.id, 'other_course');
  });

  it('does not leak a classroom or grade belonging to another tenant', async () => {
    const context = await build({}, { ...student, classroomId: 'class_other_org' });
    assert.doesNotMatch(context.systemInstruction, /المرحلة\/الصف:/);
  });

  it('fails closed when the PostgreSQL runtime pool fails, despite seeded memory data', async () => {
    await getPostgresPool()!.end();
    await assert.rejects(build({ courseId }));
  });
});
