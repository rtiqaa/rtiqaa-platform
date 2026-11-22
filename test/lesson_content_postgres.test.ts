import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing lesson integration tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL lesson content persistence and authorization', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  const servers: Server[] = [];
  let baseUrl = '';
  let repository: PostgresIdentityRepository;
  let adminToken = '';
  let teacherToken = '';
  let studentToken = '';
  let unassignedTeacherToken = '';
  let otherSchoolToken = '';
  let firstLessonId = '';
  let secondLessonId = '';
  const suffix = randomUUID().replaceAll('-', '');
  const orgId = `lesson_org_${suffix}`;
  const otherOrgId = `lesson_other_${suffix}`;
  const courseId = `lesson_course_${suffix}`;
  const classroomId = `lesson_class_${suffix}`;
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET, DATABASE_URL: process.env.DATABASE_URL };

  async function startApp() {
    const app = await createApp({ identityRepository: repository });
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function request(method: string, route: string, token: string, body?: unknown) {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function tokenFor(userId: string, membershipId: string, organizationId: string, role: 'ORG_ADMIN' | 'TEACHER' | 'STUDENT') {
    const user = await repository.getUserById(userId);
    assert.ok(user);
    return generateToken(user, organizationId, role, membershipId, 'ORGANIZATION');
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-lesson-content-test-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 5 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");

    const yearId = `lesson_year_${suffix}`;
    const termId = `lesson_term_${suffix}`;
    const gradeId = `lesson_grade_${suffix}`;
    const subjectId = `lesson_subject_${suffix}`;
    const adminId = `lesson_admin_${suffix}`;
    const teacherId = `lesson_teacher_${suffix}`;
    const studentId = `lesson_student_${suffix}`;
    const unassignedId = `lesson_unassigned_${suffix}`;
    const otherTeacherId = `lesson_other_teacher_${suffix}`;
    const memberships = {
      admin: `lesson_mem_admin_${suffix}`,
      teacher: `lesson_mem_teacher_${suffix}`,
      student: `lesson_mem_student_${suffix}`,
      unassigned: `lesson_mem_unassigned_${suffix}`,
      other: `lesson_mem_other_${suffix}`,
    };

    await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3),($4,$5,$6)', [orgId, `lesson-${suffix}`, 'Lesson School', otherOrgId, `lesson-other-${suffix}`, 'Other School']);
    await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5)', [yearId, orgId, '2026-2027', '2026-09-01', '2027-06-30']);
    await pool.query('INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5,$6)', [termId, orgId, yearId, 'Term 1', '2026-09-01', '2027-01-31']);
    await pool.query('INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,$3)', [gradeId, orgId, 'Grade 8']);
    await pool.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,$4)', [classroomId, orgId, gradeId, '8-A']);
    await pool.query('INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,$3,$4)', [subjectId, orgId, 'Science', 'SCI']);
    for (const [id, organizationId, email, role, classroom] of [
      [adminId, orgId, 'lesson-admin@example.test', 'ORG_ADMIN', null],
      [teacherId, orgId, 'lesson-teacher@example.test', 'TEACHER', null],
      [studentId, orgId, 'lesson-student@example.test', 'STUDENT', classroomId],
      [unassignedId, orgId, 'lesson-unassigned@example.test', 'TEACHER', null],
      [otherTeacherId, otherOrgId, 'lesson-other@example.test', 'TEACHER', null],
    ]) {
      await pool.query('INSERT INTO users(id,organization_id,email,full_name,role,classroom_id,is_active) VALUES($1,$2,$3,$4,$5,$6,TRUE)', [id, organizationId, email, email, role, classroom]);
    }
    for (const [id, userId, organizationId, role] of [
      [memberships.admin, adminId, orgId, 'ORG_ADMIN'],
      [memberships.teacher, teacherId, orgId, 'TEACHER'],
      [memberships.student, studentId, orgId, 'STUDENT'],
      [memberships.unassigned, unassignedId, orgId, 'TEACHER'],
      [memberships.other, otherTeacherId, otherOrgId, 'TEACHER'],
    ]) {
      await pool.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES($1,$2,$3,$4,'ACTIVE')", [id, userId, organizationId, role]);
    }
    await pool.query('UPDATE organization_memberships SET classroom_id=$1 WHERE id=$2', [classroomId, memberships.student]);
    await pool.query(
      "INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status) VALUES($1,$2,$3,$4,$5,'ACTIVE')",
      [`lesson_enr_${suffix}`, orgId, studentId, classroomId, yearId],
    );
    await pool.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$7)', [courseId, orgId, subjectId, termId, teacherId, classroomId, 'Durable lessons course']);

    repository = new PostgresIdentityRepository(() => pool);
    adminToken = await tokenFor(adminId, memberships.admin, orgId, 'ORG_ADMIN');
    teacherToken = await tokenFor(teacherId, memberships.teacher, orgId, 'TEACHER');
    studentToken = await tokenFor(studentId, memberships.student, orgId, 'STUDENT');
    unassignedTeacherToken = await tokenFor(unassignedId, memberships.unassigned, orgId, 'TEACHER');
    otherSchoolToken = await tokenFor(otherTeacherId, memberships.other, otherOrgId, 'TEACHER');
    baseUrl = await startApp();
  });

  after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool().catch(() => {});
    await pool?.end();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('persists creation and editing in PostgreSQL', async () => {
    const created = await request('POST', '/lessons', teacherToken, {
      courseId,
      title: 'Persistent first lesson',
      contentHtml: '<p>Stored in PostgreSQL.</p>',
      isPublished: true,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    firstLessonId = created.body.data.id;
    const stored = await pool.query('SELECT title,content_html,is_published,order_index FROM lessons WHERE id=$1 AND organization_id=$2', [firstLessonId, orgId]);
    assert.deepEqual(stored.rows[0], { title: 'Persistent first lesson', content_html: '<p>Stored in PostgreSQL.</p>', is_published: true, order_index: 1 });

    const updated = await request('PUT', `/lessons/${firstLessonId}`, teacherToken, {
      title: 'Persistent first lesson updated',
      contentHtml: '<p>Updated durably.</p>',
      isPublished: false,
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    const durable = await pool.query('SELECT title,content_html,is_published FROM lessons WHERE id=$1', [firstLessonId]);
    assert.deepEqual(durable.rows[0], { title: 'Persistent first lesson updated', content_html: '<p>Updated durably.</p>', is_published: false });
  });

  it('survives an application restart and enforces published student visibility', async () => {
    const currentServer = servers.at(-1)!;
    currentServer.closeAllConnections();
    await new Promise<void>((resolve) => currentServer.close(() => resolve()));
    baseUrl = await startApp();

    const teacherRead = await request('GET', `/lessons/${firstLessonId}`, teacherToken);
    assert.equal(teacherRead.status, 200);
    assert.equal(teacherRead.body.data.contentHtml, '<p>Updated durably.</p>');
    const studentHidden = await request('GET', `/lessons/${firstLessonId}`, studentToken);
    assert.equal(studentHidden.status, 403);
    const published = await request('PUT', `/lessons/${firstLessonId}`, adminToken, { isPublished: true });
    assert.equal(published.status, 200);
    const studentRead = await request('GET', `/lessons/${firstLessonId}`, studentToken);
    assert.equal(studentRead.status, 200);
  });

  it('stores a complete reordered sequence atomically', async () => {
    const second = await request('POST', '/lessons', adminToken, {
      courseId,
      title: 'Persistent second lesson',
      contentHtml: '<p>Second.</p>',
      isPublished: true,
    });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    secondLessonId = second.body.data.id;
    const reordered = await request('PUT', `/lessons/course/${courseId}/order`, teacherToken, { lessonIds: [secondLessonId, firstLessonId] });
    assert.equal(reordered.status, 200, JSON.stringify(reordered.body));
    const stored = await pool.query('SELECT id,order_index FROM lessons WHERE organization_id=$1 AND course_id=$2 ORDER BY order_index', [orgId, courseId]);
    assert.deepEqual(stored.rows, [{ id: secondLessonId, order_index: 1 }, { id: firstLessonId, order_index: 2 }]);
  });

  it('enforces assignment permissions and school isolation on every operation', async () => {
    const unassignedList = await request('GET', `/lessons/course/${courseId}`, unassignedTeacherToken);
    assert.equal(unassignedList.status, 403);
    const unassignedDetail = await request('GET', `/lessons/${firstLessonId}`, unassignedTeacherToken);
    assert.equal(unassignedDetail.status, 403);
    const unassignedCreate = await request('POST', '/lessons', unassignedTeacherToken, {
      courseId,
      title: 'Forbidden creation',
      contentHtml: '<p>Must not be stored.</p>',
    });
    assert.equal(unassignedCreate.status, 403);
    const unassignedUpdate = await request('PUT', `/lessons/${firstLessonId}`, unassignedTeacherToken, { title: 'Forbidden' });
    assert.equal(unassignedUpdate.status, 403);
    const unassignedOrder = await request('PUT', `/lessons/course/${courseId}/order`, unassignedTeacherToken, { lessonIds: [secondLessonId, firstLessonId] });
    assert.equal(unassignedOrder.status, 403);
    const unassignedDelete = await request('DELETE', `/lessons/${firstLessonId}`, unassignedTeacherToken);
    assert.equal(unassignedDelete.status, 403);
    const otherSchoolList = await request('GET', `/lessons/course/${courseId}`, otherSchoolToken);
    assert.equal(otherSchoolList.status, 404);
    const otherSchoolDetail = await request('GET', `/lessons/${firstLessonId}`, otherSchoolToken);
    assert.equal(otherSchoolDetail.status, 404);
    const persisted = await pool.query('SELECT title FROM lessons WHERE id=$1', [firstLessonId]);
    assert.equal(persisted.rows[0].title, 'Persistent first lesson updated');
  });

  it('grants lesson access through an active non-primary teaching assignment and revokes it when inactive', async () => {
    const assignmentId = `lesson_assignment_${suffix}`;
    await pool.query(
      `INSERT INTO teacher_assignments(
         id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,role,weekly_hours,status
       )
       SELECT $1,c.organization_id,$2,c.id,c.subject_id,c.classroom_id,t.academic_year_id,'ASSISTANT_TEACHER',2,'ACTIVE'
       FROM courses c JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
       WHERE c.id=$3 AND c.organization_id=$4`,
      [assignmentId, `lesson_unassigned_${suffix}`, courseId, orgId],
    );

    const assignedCourses = await request('GET', '/courses', unassignedTeacherToken);
    assert.equal(assignedCourses.status, 200);
    assert.ok(assignedCourses.body.data.some((course: { id: string }) => course.id === courseId));
    const assignedList = await request('GET', `/lessons/course/${courseId}`, unassignedTeacherToken);
    assert.equal(assignedList.status, 200);
    const assignedDetail = await request('GET', `/lessons/${firstLessonId}`, unassignedTeacherToken);
    assert.equal(assignedDetail.status, 200);

    const created = await request('POST', '/lessons', unassignedTeacherToken, {
      courseId,
      title: 'Assistant teacher lesson',
      contentHtml: '<p>Managed through an active assignment.</p>',
      isPublished: false,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const updated = await request('PUT', `/lessons/${created.body.data.id}`, unassignedTeacherToken, {
      title: 'Assistant teacher lesson updated',
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    const removed = await request('DELETE', `/lessons/${created.body.data.id}`, unassignedTeacherToken);
    assert.equal(removed.status, 200);

    await pool.query("UPDATE teacher_assignments SET status='INACTIVE' WHERE id=$1", [assignmentId]);
    const revoked = await request('GET', `/lessons/course/${courseId}`, unassignedTeacherToken);
    assert.equal(revoked.status, 403);
  });
});
