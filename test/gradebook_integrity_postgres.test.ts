import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { gradebookPersistence, getGradebookPersistenceError } from '../server/platform/gradebookPersistence.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing gradebook integration tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL durable gradebook integrity, authorization, and atomic grading', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let repository: PostgresIdentityRepository;
  let baseUrl = '';
  const servers: Server[] = [];
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET, DATABASE_URL: process.env.DATABASE_URL };
  const suffix = randomUUID().replaceAll('-', '');
  const key = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const orgA = `grade_a_${suffix}`;
  const orgB = `grade_b_${suffix}`;
  const yearA = key('year');
  const yearA2 = key('year');
  const yearB = key('year');
  const termA = key('term');
  const termA2 = key('term');
  const termB = key('term');
  const classA = key('class');
  const classA2 = key('class');
  const classB = key('class');
  const subjectA = key('subject');
  const subjectA2 = key('subject');
  const subjectB = key('subject');
  type Actor = { id: string; membershipId: string; token: string };
  type Student = Actor & { enrollmentId: string; recordId: string };
  let adminA: Actor;
  let adminB: Actor;
  let ownerA: Actor;
  let ownerB: Actor;
  let unrelatedTeacher: Actor;

  async function startApp(repo = repository) {
    const app = await createApp({ identityRepository: repo });
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function request(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', route: string, body?: unknown, options: { actor?: Actor; base?: string; rawBody?: string } = {}) {
    const response = await fetch(`${options.base ?? baseUrl}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${(options.actor ?? adminA).token}` },
      ...(body === undefined && options.rawBody === undefined ? {} : { body: options.rawBody ?? JSON.stringify(body) }),
    });
    const text = await response.text();
    let result: any;
    try { result = JSON.parse(text); } catch { result = { raw: text }; }
    return { status: response.status, body: result };
  }

  function assertDenied(response: { status: number; body: unknown }) {
    assert.ok(response.status >= 400 && response.status < 500, `Expected a deterministic 4xx response: ${response.status} ${JSON.stringify(response.body)}`);
  }

  async function actor(role: 'ORG_ADMIN' | 'TEACHER' | 'STUDENT' | 'PARENT', orgId = orgA, classroomId?: string): Promise<Actor> {
    const id = key(role.toLowerCase());
    const membershipId = key('membership');
    await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES ($1,$2,$3,$4,$5)', [id, orgId, `${id}@example.test`, `Gradebook ${role} ${id}`, role]);
    await pool.query('INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id,student_id_number) VALUES ($1,$2,$3,$4,$5,$6,$7)', [membershipId, id, orgId, role, 'ACTIVE', classroomId ?? null, role === 'STUDENT' ? `school-${id}` : null]);
    const user = await repository.getUserById(id);
    assert.ok(user);
    return { id, membershipId, token: generateToken(user, orgId, role, membershipId, 'ORGANIZATION') };
  }

  async function student(options: { orgId?: string; classroomId?: string; academicYearId?: string; sisStatus?: string; membershipStatus?: string; enrollmentStatus?: string; globalActive?: boolean; noRecord?: boolean; noEnrollment?: boolean } = {}): Promise<Student> {
    const orgId = options.orgId ?? orgA;
    const classroomId = options.classroomId ?? (orgId === orgA ? classA : classB);
    const academicYearId = options.academicYearId ?? (orgId === orgA ? yearA : yearB);
    const user = await actor('STUDENT', orgId, classroomId);
    const recordId = key('sis');
    const enrollmentId = key('enrollment');
    if (!options.noRecord) {
      await pool.query(`INSERT INTO student_records(id,organization_id,student_id,national_id,date_of_birth,gender,admission_date,status,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,nationality)
        VALUES ($1,$2,$3,$4,'2012-01-01','FEMALE','2026-09-01',$5,'Fixture guardian','+967777000001','GUARDIAN',NULL)`, [recordId, orgId, user.id, `national-${user.id}`, options.sisStatus ?? 'ACTIVE']);
    }
    if (!options.noEnrollment) {
      await pool.query('INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status) VALUES ($1,$2,$3,$4,$5,$6)', [enrollmentId, orgId, user.id, classroomId, academicYearId, options.enrollmentStatus ?? 'ACTIVE']);
    }
    if (options.membershipStatus) await pool.query('UPDATE organization_memberships SET status=$2 WHERE id=$1', [user.membershipId, options.membershipStatus]);
    if (options.globalActive === false) await pool.query('UPDATE users SET is_active=FALSE WHERE id=$1', [user.id]);
    return { ...user, recordId, enrollmentId };
  }

  async function course(orgId = orgA, teacherId = orgId === orgA ? ownerA.id : ownerB.id) {
    const id = key('course');
    await pool.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, orgId, orgId === orgA ? subjectA : subjectB, orgId === orgA ? termA : termB, teacherId, orgId === orgA ? classA : classB, `Durable course ${id}`]);
    return id;
  }

  async function assignment(teacherId: string, courseId: string, extra: { status?: string; classroomId?: string; academicYearId?: string; subjectId?: string } = {}) {
    const id = key('allocation');
    await pool.query('INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,role,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, orgA, teacherId, courseId, extra.subjectId ?? subjectA, extra.classroomId ?? classA, extra.academicYearId ?? yearA, 'ASSISTANT_TEACHER', extra.status ?? 'ACTIVE']);
    return id;
  }

  async function assessment(courseId?: string, extra: Record<string, unknown> = {}, options: { actor?: Actor; base?: string } = {}) {
    const response = await request('POST', '/gradebook/assessments', { title: key('evaluation'), courseId: courseId ?? await course(), maxScore: 20, weightPercentage: 35, category: 'QUIZ', status: 'PUBLISHED', ...extra }, options);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.data;
  }

  async function grade(id: string, grades: unknown[], options: { actor?: Actor; base?: string } = {}) {
    return request('POST', `/gradebook/assessments/${id}/grades`, { grades }, options);
  }

  async function snapshot(assessmentId: string) {
    const [assessments, grades, audits] = await Promise.all([
      pool.query('SELECT * FROM assessments WHERE id=$1 ORDER BY id', [assessmentId]),
      pool.query('SELECT * FROM assessment_grades WHERE assessment_id=$1 ORDER BY id', [assessmentId]),
      pool.query('SELECT * FROM audit_logs WHERE resource_id=$1 ORDER BY id', [assessmentId]),
    ]);
    return { assessments: assessments.rows, grades: grades.rows, audits: audits.rows };
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-gradebook-regression-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 8 });
    repository = new PostgresIdentityRepository(() => pool);
    // Existing schema only, in the guarded disposable database. No 004 or deployment migration.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");
    for (const [orgId, yearId, termId, classroomId, subjectId, label] of [[orgA, yearA, termA, classA, subjectA, 'a'], [orgB, yearB, termB, classB, subjectB, 'b']] as const) {
      await pool.query('INSERT INTO organizations(id,slug,name) VALUES ($1,$2,$3)', [orgId, `gradebook-${label}-${suffix}`, `Gradebook school ${label}`]);
      await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,TRUE)', [yearId, orgId, '2026-2027', '2026-09-01', '2027-06-30']);
      await pool.query('INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,$6,TRUE)', [termId, orgId, yearId, 'Term 1', '2026-09-01', '2026-12-31']);
      const gradeId = key('level');
      await pool.query('INSERT INTO grade_levels(id,organization_id,name) VALUES ($1,$2,$3)', [gradeId, orgId, 'Grade 8']);
      await pool.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [classroomId, orgId, gradeId, '8-A']);
      await pool.query('INSERT INTO subjects(id,organization_id,name,code) VALUES ($1,$2,$3,$4)', [subjectId, orgId, 'Mathematics', `math-${label}`]);
      if (orgId === orgA) await pool.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [classA2, orgId, gradeId, '8-B']);
    }
    await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5)', [yearA2, orgA, '2027-2028', '2027-09-01', '2028-06-30']);
    await pool.query('INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5,$6)', [termA2, orgA, yearA2, 'Future term', '2027-09-01', '2027-12-31']);
    await pool.query('INSERT INTO subjects(id,organization_id,name,code) VALUES ($1,$2,$3,$4)', [subjectA2, orgA, 'Science', 'science-a']);
    adminA = await actor('ORG_ADMIN');
    adminB = await actor('ORG_ADMIN', orgB);
    ownerA = await actor('TEACHER');
    ownerB = await actor('TEACHER', orgB);
    unrelatedTeacher = await actor('TEACHER');
    baseUrl = await startApp();
  });

  after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool().catch(() => {});
    await pool?.end();
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('assessment create, read-after-write, list, update, and ungraded deletion persist in PostgreSQL', async () => {
    const courseId = await course();
    const created = await assessment(courseId, { title: key('roundtrip'), maxScore: 40.5, weightPercentage: 25.25 });
    assert.equal(created.courseId, courseId);
    assert.equal(created.classroomId, classA);
    assert.equal(created.termId, termA);
    assert.equal(created.academicYearId, yearA);
    assert.equal(created.maxScore, 40.5);
    assert.equal(created.weightPercentage, 25.25);
    const stored = (await pool.query('SELECT * FROM assessments WHERE id=$1', [created.id])).rows[0];
    assert.equal(stored.organization_id, orgA);
    assert.equal(Number(stored.max_score), 40.5);
    assert.equal((await request('GET', `/gradebook/assessments/${created.id}`)).body.data.title, created.title);
    const list = await request('GET', `/gradebook/assessments?courseId=${courseId}`);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data.map((row: { id: string }) => row.id), [created.id]);
    const updated = await request('PATCH', `/gradebook/assessments/${created.id}`, { title: 'Updated durable quiz', description: 'SQL round trip', maxScore: 50, weightPercentage: 0 });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal((await request('GET', `/gradebook/assessments/${created.id}`)).body.data.maxScore, 50);
    const deleted = await request('DELETE', `/gradebook/assessments/${created.id}`);
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM assessments WHERE id=$1', [created.id])).rows[0].count, 0);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM assessment_grades WHERE assessment_id=$1', [created.id])).rows[0].count, 0);
    assert.equal((await request('GET', `/gradebook/assessments/${created.id}`)).status, 404);
  });

  it('a graded assessment cannot be deleted by authorized, unauthorized, or cross-tenant actors', async () => {
    const courseId = await course();
    const target = await student();
    const created = await assessment(courseId);
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 17.5, feedback: 'Keep this history' }])).status, 200);
    const before = await snapshot(created.id);

    const unauthorized = await request('DELETE', `/gradebook/assessments/${created.id}`, undefined, { actor: unrelatedTeacher });
    assert.equal(unauthorized.status, 403, JSON.stringify(unauthorized.body));
    assert.deepEqual(await snapshot(created.id), before);

    const crossTenant = await request('DELETE', `/gradebook/assessments/${created.id}`, undefined, { actor: adminB });
    assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
    assert.deepEqual(await snapshot(created.id), before);

    for (const authorized of [ownerA, adminA]) {
      const rejected = await request('DELETE', `/gradebook/assessments/${created.id}`, undefined, { actor: authorized });
      assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
      assert.equal(rejected.body.error, 'ASSESSMENT_HAS_GRADES');
      assert.match(rejected.body.message, /حذف/);
      assert.deepEqual(await snapshot(created.id), before);
    }
  });

  it('assessment references must belong to the tenant and match the canonical course', async (t) => {
    const courseId = await course();
    const foreignCourse = await course(orgB);
    const invalidRefs = [
      ['foreign course', { courseId: foreignCourse }], ['foreign classroom', { classroomId: classB }],
      ['foreign subject', { subjectId: subjectB }], ['foreign term', { termId: termB }],
      ['foreign year', { academicYearId: yearB }], ['different same-tenant classroom', { classroomId: classA2 }],
      ['different same-tenant subject', { subjectId: subjectA2 }], ['different same-tenant term', { termId: termA2 }],
      ['different same-tenant year', { academicYearId: yearA2 }],
    ] as const;
    for (const [name, changes] of invalidRefs) {
      await t.test(name, async () => {
        const before = (await pool.query('SELECT id FROM assessments ORDER BY id')).rows;
        const rejected = await request('POST', '/gradebook/assessments', { title: key('invalidref'), courseId, maxScore: 20, ...changes });
        assertDenied(rejected);
        assert.deepEqual((await pool.query('SELECT id FROM assessments ORDER BY id')).rows, before);
      });
    }
    const created = await assessment(courseId);
    const before = await snapshot(created.id);
    assertDenied(await request('PATCH', `/gradebook/assessments/${created.id}`, { classroomId: classB }));
    assert.deepEqual(await snapshot(created.id), before);
  });

  it('strict assessment numbers, enums, ownership fields, and duplicate titles fail without writes', async (t) => {
    const courseId = await course();
    const cases = [
      ['zero maximum', { maxScore: 0 }], ['negative maximum', { maxScore: -1 }],
      ['string maximum', { maxScore: '20' }], ['null maximum', { maxScore: null }],
      ['maximum beyond PostgreSQL precision', { maxScore: 10000 }], ['maximum extra decimals', { maxScore: 20.001 }],
      ['negative weight', { weightPercentage: -1 }], ['weight above 100', { weightPercentage: 100.01 }],
      ['string weight', { weightPercentage: '10' }], ['weight extra decimals', { weightPercentage: 10.001 }],
      ['invalid status', { status: 'OPEN' }],
      ['blank title', { title: '   ' }],
    ] as const;
    for (const [name, fields] of cases) {
      await t.test(name, async () => {
        const before = (await pool.query('SELECT id FROM assessments ORDER BY id')).rows;
        assertDenied(await request('POST', '/gradebook/assessments', { title: key('numbers'), courseId, maxScore: 20, ...fields }));
        assert.deepEqual((await pool.query('SELECT id FROM assessments ORDER BY id')).rows, before);
      });
    }
    const created = await assessment(courseId);
    const before = await snapshot(created.id);
    assertDenied(await request('PATCH', `/gradebook/assessments/${created.id}`, { organizationId: orgB, createdBy: unrelatedTeacher.id }));
    assert.deepEqual(await snapshot(created.id), before);
    const duplicate = await request('POST', '/gradebook/assessments', { title: created.title, courseId, maxScore: 20 });
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));
  });

  it('course owner and a matching active assignment have authority; createdBy alone cannot retain it', async () => {
    const courseId = await course();
    const target = await student();
    const fromAdmin = await assessment(courseId);
    assert.equal((await grade(fromAdmin.id, [{ studentId: target.id, score: 10 }], { actor: ownerA })).status, 200);
    assert.equal((await request('GET', `/gradebook/assessments/${fromAdmin.id}/grades`, undefined, { actor: ownerA })).status, 200);
    const assistant = await actor('TEACHER');
    const allocationId = await assignment(assistant.id, courseId);
    const fromAssistant = await assessment(courseId, {}, { actor: assistant });
    assert.equal((await request('PATCH', `/gradebook/assessments/${fromAdmin.id}`, { description: 'Active assistant' }, { actor: assistant })).status, 200);
    assert.equal((await grade(fromAssistant.id, [{ studentId: target.id, score: 11 }], { actor: assistant })).status, 200);
    await pool.query("UPDATE teacher_assignments SET status='INACTIVE' WHERE id=$1", [allocationId]);
    const before = await snapshot(fromAssistant.id);
    for (const [method, path, body] of [
      ['GET', `/gradebook/assessments/${fromAssistant.id}`, undefined],
      ['GET', `/gradebook/assessments/${fromAssistant.id}/grades`, undefined],
      ['POST', `/gradebook/assessments/${fromAssistant.id}/grades`, { grades: [{ studentId: target.id, score: 5 }] }],
      ['PATCH', `/gradebook/assessments/${fromAssistant.id}`, { title: 'CreatedBy bypass' }],
      ['DELETE', `/gradebook/assessments/${fromAssistant.id}`, undefined],
      ['GET', `/gradebook/?courseId=${courseId}`, undefined],
      ['GET', `/gradebook/export-csv?courseId=${courseId}`, undefined],
    ] as const) assertDenied(await request(method, path, body, { actor: assistant }));
    assert.deepEqual(await snapshot(fromAssistant.id), before);
    const list = await request('GET', `/gradebook/assessments?courseId=${courseId}`, undefined, { actor: assistant });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data, []);
  });

  it('inactive and mismatched teaching assignments grant no read or grading authority', async (t) => {
    const courseId = await course();
    const created = await assessment(courseId);
    const target = await student();
    for (const [name, extra] of [
      ['inactive assignment', { status: 'INACTIVE' }], ['wrong classroom', { classroomId: classA2 }],
      ['wrong academic year', { academicYearId: yearA2 }], ['wrong subject', { subjectId: subjectA2 }],
    ] as const) {
      await t.test(name, async () => {
        const teacher = await actor('TEACHER');
        await assignment(teacher.id, courseId, extra);
        const before = await snapshot(created.id);
        assertDenied(await request('GET', `/gradebook/assessments/${created.id}`, undefined, { actor: teacher }));
        assertDenied(await grade(created.id, [{ studentId: target.id, score: 5 }], { actor: teacher }));
        assert.deepEqual(await snapshot(created.id), before);
      });
    }
    for (const state of ['SUSPENDED', 'PENDING', 'REVOKED', 'INACTIVE_USER', 'WRONG_ROLE']) {
      await t.test(`active assignment with invalid teacher ${state}`, async () => {
        const teacher = await actor('TEACHER');
        await assignment(teacher.id, courseId);
        if (state === 'INACTIVE_USER') await pool.query('UPDATE users SET is_active=FALSE WHERE id=$1', [teacher.id]);
        else if (state === 'WRONG_ROLE') await pool.query("UPDATE organization_memberships SET role='STUDENT' WHERE id=$1", [teacher.membershipId]);
        else await pool.query('UPDATE organization_memberships SET status=$2 WHERE id=$1', [teacher.membershipId, state]);
        const before = await snapshot(created.id);
        assertDenied(await request('GET', `/gradebook/assessments/${created.id}`, undefined, { actor: teacher }));
        assertDenied(await grade(created.id, [{ studentId: target.id, score: 5 }], { actor: teacher }));
        assert.deepEqual(await snapshot(created.id), before);
      });
    }
  });

  it('rosters require active identity, student membership, eligible SIS, matching active enrollment and school year', async (t) => {
    const created = await assessment();
    const active = await student();
    const probation = await student({ sisStatus: 'PROBATION' });
    const excluded: Student[] = [];
    const cases = [
      ['globally inactive', { globalActive: false }], ['suspended membership', { membershipStatus: 'SUSPENDED' }],
      ['revoked membership', { membershipStatus: 'REVOKED' }], ['pending membership', { membershipStatus: 'PENDING' }],
      ['suspended SIS', { sisStatus: 'SUSPENDED' }], ['withdrawn SIS', { sisStatus: 'WITHDRAWN' }],
      ['transferred SIS', { sisStatus: 'TRANSFERRED' }], ['graduated SIS', { sisStatus: 'GRADUATED' }],
      ['suspended enrollment', { enrollmentStatus: 'SUSPENDED' }], ['transferred enrollment', { enrollmentStatus: 'TRANSFERRED' }],
      ['graduated enrollment', { enrollmentStatus: 'GRADUATED' }], ['other classroom', { classroomId: classA2 }],
      ['other academic year', { academicYearId: yearA2 }], ['no SIS record', { noRecord: true }], ['no enrollment', { noEnrollment: true }],
    ] as const;
    for (const [name, options] of cases) {
      await t.test(name, async () => {
        const target = await student(options);
        excluded.push(target);
        const before = await snapshot(created.id);
        assertDenied(await grade(created.id, [{ studentId: active.id, score: 12 }, { studentId: target.id, score: 8 }]));
        assert.deepEqual(await snapshot(created.id), before, 'all entries must roll back when any student is ineligible');
      });
    }
    const membershipMismatch = await student();
    await pool.query('UPDATE organization_memberships SET classroom_id=$2 WHERE id=$1', [membershipMismatch.membershipId, classA2]);
    const nullMembershipClassroom = await student();
    await pool.query('UPDATE organization_memberships SET classroom_id=NULL WHERE id=$1', [nullMembershipClassroom.membershipId]);
    const foreign = await student({ orgId: orgB });
    excluded.push(foreign);
    const wrongRole = await student();
    await pool.query("UPDATE organization_memberships SET role='TEACHER' WHERE id=$1", [wrongRole.membershipId]);
    excluded.push(wrongRole);
    const result = await request('GET', `/gradebook/assessments/${created.id}/grades`);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const ids = result.body.data.roster.map((row: { studentId: string }) => row.studentId);
    assert.ok(ids.includes(active.id));
    assert.ok(ids.includes(probation.id));
    assert.ok(ids.includes(membershipMismatch.id), 'stale membership.classroom_id must not block a student with valid ACTIVE enrollment');
    assert.ok(ids.includes(nullMembershipClassroom.id), 'NULL membership.classroom_id must not block a student with valid ACTIVE enrollment');
    for (const target of excluded) assert.ok(!ids.includes(target.id), `Ineligible student leaked into roster: ${target.id}`);
    assert.equal((await grade(created.id, [{ studentId: active.id, score: 0 }, { studentId: probation.id, score: 20 }, { studentId: membershipMismatch.id, score: 15 }, { studentId: nullMembershipClassroom.id, score: 18 }])).status, 200);
  });

  it('score inputs are strict finite numbers within bounds and two-decimal PostgreSQL precision', async (t) => {
    const created = await assessment();
    const target = await student();
    const first = await grade(created.id, [{ studentId: target.id, score: 10.25 }]);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const cases = [
      ['negative', -0.01], ['above maximum', 20.01], ['numeric string', '10'], ['blank string', ''],
      ['null', null], ['boolean', true], ['array', [10]], ['object', { value: 10 }], ['extra decimals', 10.001],
    ] as const;
    for (const [name, score] of cases) {
      await t.test(name, async () => {
        const before = await snapshot(created.id);
        assertDenied(await grade(created.id, [{ studentId: target.id, score }]));
        assert.deepEqual(await snapshot(created.id), before);
      });
    }
    await t.test('non-finite JSON exponent', async () => {
      const before = await snapshot(created.id);
      assertDenied(await request('POST', `/gradebook/assessments/${created.id}/grades`, undefined, { rawBody: `{"grades":[{"studentId":"${target.id}","score":1e999}]}` }));
      assert.deepEqual(await snapshot(created.id), before);
    });
    for (const score of [0, 20, 10.01]) {
      const result = await grade(created.id, [{ studentId: target.id, score }]);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(Number((await pool.query('SELECT score FROM assessment_grades WHERE assessment_id=$1 AND student_id=$2', [created.id, target.id])).rows[0].score), score);
    }
  });

  it('invalid legacy stored maxima never authorize a grade write', async (t) => {
    const target = await student();
    for (const maximum of ['0', '-20', 'NaN']) {
      await t.test(maximum, async () => {
        const created = await assessment();
        try {
          await pool.query('UPDATE assessments SET max_score=$2::numeric WHERE id=$1', [created.id, maximum]);
          const before = await snapshot(created.id);
          const result = await grade(created.id, [{ studentId: target.id, score: 10 }]);
          assert.equal(result.status, 400, JSON.stringify(result.body));
          assert.equal(result.body.error, 'INVALID_MAX_SCORE');
          assert.deepEqual(await snapshot(created.id), before);
        } finally {
          await pool.query('UPDATE assessments SET max_score=20 WHERE id=$1', [created.id]);
        }
      });
    }
  });

  it('batch validation rejects unknown or foreign students, duplicate entries, and missing scores without partial upserts', async (t) => {
    const created = await assessment();
    const target = await student();
    const foreign = await student({ orgId: orgB });
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 8 }])).status, 200);
    const cases = [
      ['unknown student', [{ studentId: target.id, score: 15 }, { studentId: key('unknown'), score: 10 }]],
      ['foreign student', [{ studentId: target.id, score: 15 }, { studentId: foreign.id, score: 10 }]],
      ['duplicate student', [{ studentId: target.id, score: 15 }, { studentId: target.id, score: 10 }]],
      ['missing score', [{ studentId: target.id }]], ['empty batch', []], ['null entry', [null]],
    ] as const;
    for (const [name, grades] of cases) {
      await t.test(name, async () => {
        const before = await snapshot(created.id);
        assertDenied(await grade(created.id, [...grades]));
        assert.deepEqual(await snapshot(created.id), before);
      });
    }
    const before = await snapshot(created.id);
    assertDenied(await grade(created.id, [{ studentId: target.id, score: 19 }, { studentId: foreign.id, score: -1 }]));
    assert.deepEqual(await snapshot(created.id), before);
  });

  it('direct durable grading rejects non-finite JavaScript numbers without modifying persisted grades', async (t) => {
    const created = await assessment();
    const target = await student();
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 8 }])).status, 200);
    for (const [name, score] of [['NaN', Number.NaN], ['positive Infinity', Number.POSITIVE_INFINITY], ['negative Infinity', Number.NEGATIVE_INFINITY]] as const) {
      await t.test(name, async () => {
        const before = await snapshot(created.id);
        await assert.rejects(gradebookPersistence.recordGrades(created.id, orgA, { id: adminA.id, email: `${adminA.id}@example.test`, role: 'ORG_ADMIN' }, [{ studentId: target.id, score }]), (error: unknown) => {
          const mapped = getGradebookPersistenceError(error);
          return !!mapped && mapped.httpStatus >= 400 && mapped.httpStatus < 500;
        });
        assert.deepEqual(await snapshot(created.id), before);
      });
    }
  });

  it('durable upsert preserves grade ID and records the current grader and grading time', async () => {
    const courseId = await course();
    const created = await assessment(courseId);
    const target = await student();
    const first = await grade(created.id, [{ studentId: target.id, score: 5, feedback: 'Initial assessment' }], { actor: ownerA });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const firstStored = (await pool.query('SELECT * FROM assessment_grades WHERE assessment_id=$1 AND student_id=$2', [created.id, target.id])).rows[0];
    assert.equal(firstStored.graded_by, ownerA.id);
    await pool.query("UPDATE assessment_grades SET graded_at='2000-01-01' WHERE id=$1", [firstStored.id]);
    const assistant = await actor('TEACHER');
    await assignment(assistant.id, courseId);
    const revised = await grade(created.id, [{ studentId: target.id, score: 17.25, feedback: 'Reviewed durable score' }], { actor: assistant });
    assert.equal(revised.status, 200, JSON.stringify(revised.body));
    const saved = (await pool.query('SELECT * FROM assessment_grades WHERE assessment_id=$1 AND student_id=$2', [created.id, target.id])).rows;
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, firstStored.id);
    assert.equal(saved[0].graded_by, assistant.id);
    assert.equal(Number(saved[0].score), 17.25);
    assert.equal(saved[0].feedback, 'Reviewed durable score');
    assert.ok(saved[0].graded_at.getTime() > Date.UTC(2000, 0, 1));
    const roster = await request('GET', `/gradebook/assessments/${created.id}/grades`);
    const row = roster.body.data.roster.find((entry: { studentId: string }) => entry.studentId === target.id);
    assert.equal(row.score, 17.25);
    assert.equal(row.status, 'GRADED');
    assert.ok(row.gradedAt);
    assert.ok(row.gradedByName.includes(assistant.id));
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 16 }])).status, 200);
    let feedback = (await pool.query('SELECT id,feedback FROM assessment_grades WHERE assessment_id=$1 AND student_id=$2', [created.id, target.id])).rows[0];
    assert.equal(feedback.id, firstStored.id);
    assert.equal(feedback.feedback, 'Reviewed durable score', 'omitting feedback must preserve existing feedback');
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 14, feedback: '' }])).status, 200);
    feedback = (await pool.query('SELECT id,feedback FROM assessment_grades WHERE assessment_id=$1 AND student_id=$2', [created.id, target.id])).rows[0];
    assert.equal(feedback.id, firstStored.id);
    assert.equal(feedback.feedback, null, 'explicit empty feedback must clear the saved comment');
  });

  it('a late PostgreSQL audit failure rolls back every upsert and audit in the grading batch', async (t) => {
    const created = await assessment();
    const first = await student();
    const second = await student();
    assert.equal((await grade(created.id, [{ studentId: first.id, score: 5 }])).status, 200);
    const before = await snapshot(created.id);
    let attemptedUpserts = 0;
    const gradebookPool = getPostgresPool();
    assert.ok(gradebookPool, 'gradebook persistence must use the guarded durable test pool');
    const originalConnect = gradebookPool.connect.bind(gradebookPool);
    t.mock.method(gradebookPool, 'connect', async () => {
      const client = await originalConnect();
      const originalQuery = client.query.bind(client) as (...args: unknown[]) => Promise<pg.QueryResult>;
      t.mock.method(client, 'query', async (...args: unknown[]) => {
        const statement = typeof args[0] === 'string' ? args[0] : '';
        if (/^\s*INSERT INTO audit_logs\b/i.test(statement)) return originalQuery('SELECT make_date(2026,2,30)');
        const result = await originalQuery(...args);
        if (/^\s*INSERT INTO assessment_grades\b/i.test(statement) && result.rowCount) attemptedUpserts += result.rowCount;
        return result;
      });
      return client;
    });
    try {
      const rejected = await grade(created.id, [{ studentId: first.id, score: 18 }, { studentId: second.id, score: 12 }]);
      assert.ok(rejected.status >= 400, JSON.stringify(rejected.body));
      assert.equal(attemptedUpserts, 2, 'failure must occur after SQL has attempted both grade writes');
    } finally {
      t.mock.restoreAll();
    }
    assert.deepEqual(await snapshot(created.id), before, 'both insert and update must roll back with the failed audit');
    const reread = await request('GET', `/gradebook/assessments/${created.id}/grades`);
    assert.equal(reread.body.data.roster.find((row: { studentId: string }) => row.studentId === first.id).score, 5);
    assert.equal(reread.body.data.roster.find((row: { studentId: string }) => row.studentId === second.id).status, 'UNGRADED');
  });

  it('DRAFT, CLOSED, and ARCHIVED cannot be graded; only administrators explicitly reopen closed assessments', async (t) => {
    const target = await student();
    for (const status of ['DRAFT', 'CLOSED', 'ARCHIVED']) {
      await t.test(status, async () => {
        const created = await assessment(undefined, { status });
        const before = await snapshot(created.id);
        assertDenied(await grade(created.id, [{ studentId: target.id, score: 10 }]));
        assert.deepEqual(await snapshot(created.id), before);
        if (status !== 'DRAFT') {
          assertDenied(await request('PATCH', `/gradebook/assessments/${created.id}`, { status: 'PUBLISHED' }, { actor: ownerA }));
          assert.deepEqual(await snapshot(created.id), before);
          const reopened = await request('PATCH', `/gradebook/assessments/${created.id}`, { status: 'PUBLISHED' });
          assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
          assert.equal((await grade(created.id, [{ studentId: target.id, score: 10 }], { actor: ownerA })).status, 200);
        }
      });
    }
  });

  it('student and linked parent visibility is restricted to own placement and published or closed assessments', async () => {
    const courseId = await course();
    const own = await student();
    const peer = await student();
    const outsideClass = await student({ classroomId: classA2 });
    const draft = await assessment(courseId, { status: 'DRAFT' });
    const published = await assessment(courseId, { status: 'PUBLISHED' });
    const closed = await assessment(courseId, { status: 'CLOSED' });
    const archived = await assessment(courseId, { status: 'ARCHIVED' });
    const visibleIds = [published.id, closed.id].sort();
    const studentList = await request('GET', `/gradebook/assessments?courseId=${courseId}`, undefined, { actor: own });
    assert.equal(studentList.status, 200, JSON.stringify(studentList.body));
    assert.deepEqual(studentList.body.data.map((row: { id: string }) => row.id).sort(), visibleIds);
    for (const created of [draft, archived]) assertDenied(await request('GET', `/gradebook/assessments/${created.id}`, undefined, { actor: own }));
    assert.equal((await request('GET', `/gradebook/assessments/${published.id}`, undefined, { actor: own })).status, 200);
    assert.equal((await request('GET', `/gradebook/assessments/${closed.id}`, undefined, { actor: own })).status, 200);
    assertDenied(await request('GET', `/gradebook/assessments/${published.id}`, undefined, { actor: outsideClass }));
    assertDenied(await request('GET', `/gradebook/assessments/${published.id}/grades`, undefined, { actor: own }));
    assertDenied(await request('GET', `/gradebook/student/${peer.id}/performance`, undefined, { actor: own }));
    const ownGrades = await request('GET', `/gradebook/my-grades?studentId=${peer.id}`, undefined, { actor: own });
    assert.equal(ownGrades.status, 200, JSON.stringify(ownGrades.body));
    assert.equal(ownGrades.body.data.studentId, own.id, 'query parameter cannot replace authenticated student identity');
    const ownItems = ownGrades.body.data.courses.flatMap((item: { assessments: Array<{ assessmentId: string }> }) => item.assessments.map((entry) => entry.assessmentId));
    assert.ok(ownItems.includes(published.id));
    assert.ok(ownItems.includes(closed.id));
    assert.ok(!ownItems.includes(draft.id));
    assert.ok(!ownItems.includes(archived.id));
    const parent = await actor('PARENT');
    const unlinkedParent = await actor('PARENT');
    await pool.query('INSERT INTO parent_student_links(id,organization_id,parent_id,student_id,relationship) VALUES ($1,$2,$3,$4,$5)', [key('link'), orgA, parent.id, own.id, 'GUARDIAN']);
    assert.equal((await request('GET', `/gradebook/student/${own.id}/performance`, undefined, { actor: parent })).status, 200);
    const parentGrades = await request('GET', `/gradebook/my-grades?studentId=${own.id}`, undefined, { actor: parent });
    assert.equal(parentGrades.status, 200, JSON.stringify(parentGrades.body));
    assert.equal(parentGrades.body.data.studentId, own.id);
    const parentList = await request('GET', `/gradebook/assessments?courseId=${courseId}`, undefined, { actor: parent });
    assert.equal(parentList.status, 200, JSON.stringify(parentList.body));
    assert.deepEqual(parentList.body.data.map((row: { id: string }) => row.id).sort(), visibleIds);
    assert.equal((await request('GET', `/gradebook/assessments/${published.id}`, undefined, { actor: parent })).status, 200);
    assertDenied(await request('GET', `/gradebook/my-grades?studentId=${peer.id}`, undefined, { actor: parent }));
    assertDenied(await request('GET', `/gradebook/student/${own.id}/performance`, undefined, { actor: unlinkedParent }));
    assertDenied(await request('GET', `/gradebook/my-grades?studentId=${own.id}`, undefined, { actor: unlinkedParent }));
    assertDenied(await request('GET', `/gradebook/assessments/${draft.id}`, undefined, { actor: parent }));
  });

  it('all staff reads and cross-tenant writes enforce tenant and course authority', async () => {
    const courseId = await course();
    const created = await assessment(courseId);
    const target = await student();
    const foreign = await student({ orgId: orgB });
    const before = await snapshot(created.id);
    for (const [method, path, body] of [
      ['GET', `/gradebook/assessments/${created.id}`, undefined], ['GET', `/gradebook/assessments/${created.id}/grades`, undefined],
      ['GET', `/gradebook/?courseId=${courseId}`, undefined], ['GET', `/gradebook/export-csv?courseId=${courseId}`, undefined],
      ['POST', `/gradebook/assessments/${created.id}/grades`, { grades: [{ studentId: target.id, score: 10 }] }],
      ['PATCH', `/gradebook/assessments/${created.id}`, { title: 'Cross-tenant title' }], ['DELETE', `/gradebook/assessments/${created.id}`, undefined],
    ] as const) assertDenied(await request(method, path, body, { actor: adminB }));
    for (const path of [`/gradebook/assessments/${created.id}`, `/gradebook/assessments/${created.id}/grades`, `/gradebook/?courseId=${courseId}`, `/gradebook/export-csv?courseId=${courseId}`, `/gradebook/student/${target.id}/performance`, `/gradebook/my-grades?studentId=${target.id}`]) {
      assertDenied(await request('GET', path, undefined, { actor: unrelatedTeacher }));
    }
    assertDenied(await request('GET', `/gradebook/student/${foreign.id}/performance`));
    assertDenied(await request('GET', `/gradebook/my-grades?studentId=${foreign.id}`));
    assertDenied(await grade(created.id, [{ studentId: foreign.id, score: 10 }]));
    assert.deepEqual(await snapshot(created.id), before);
    const foreignList = await request('GET', `/gradebook/assessments?courseId=${courseId}`, undefined, { actor: adminB });
    assert.equal(foreignList.status, 200, JSON.stringify(foreignList.body));
    assert.deepEqual(foreignList.body.data, []);
  });

  it('global SUPER_ADMIN operates on a selected school without inventing a school membership', async () => {
    const id = key('superadmin');
    await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES ($1,$2,$3,$4,$5)', [id, orgA, `${id}@example.test`, 'Global gradebook administrator', 'SUPER_ADMIN']);
    const user = await repository.getUserById(id);
    assert.ok(user);
    const administrator = { id, membershipId: '', token: generateToken(user, orgB, 'SUPER_ADMIN', undefined, 'ORGANIZATION') };
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM organization_memberships WHERE user_id=$1', [id])).rows[0].count, 0);
    const foreignCourse = await course(orgB);
    const target = await student({ orgId: orgB });
    const created = await assessment(foreignCourse, {}, { actor: administrator });
    assert.equal(created.organizationId, orgB);
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 12 }], { actor: administrator })).status, 200);
    assert.equal((await request('GET', `/gradebook/assessments/${created.id}/grades`, undefined, { actor: administrator })).status, 200);
    assert.equal((await request('PATCH', `/gradebook/assessments/${created.id}`, { status: 'CLOSED' }, { actor: administrator })).status, 200);
    assert.equal((await request('PATCH', `/gradebook/assessments/${created.id}`, { status: 'PUBLISHED' }, { actor: administrator })).status, 200);
    const before = await snapshot(created.id);
    assertDenied(await request('PATCH', `/gradebook/assessments/${created.id}`, { classroomId: classA }, { actor: administrator }));
    assert.deepEqual(await snapshot(created.id), before);
  });

  it('an unplaced student gets an empty personal performance rather than all school courses', async () => {
    const target = await student({ noEnrollment: true });
    await pool.query('UPDATE organization_memberships SET classroom_id=NULL WHERE id=$1', [target.membershipId]);
    const own = await request('GET', '/gradebook/my-grades', undefined, { actor: target });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.equal(own.body.data.studentId, target.id);
    assert.deepEqual(own.body.data.courses, []);
    assert.equal(own.body.data.totalAssessmentsCount, 0);
    const list = await request('GET', '/gradebook/assessments', undefined, { actor: target });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.data, []);
  });

  it('linked parents retain recorded history after withdrawal without exposing pending work in the old placement', async () => {
    const courseId = await course();
    const target = await student();
    const parent = await actor('PARENT');
    const linkId = key('link');
    await pool.query('INSERT INTO parent_student_links(id,organization_id,parent_id,student_id,relationship) VALUES ($1,$2,$3,$4,$5)', [linkId, orgA, parent.id, target.id, 'GUARDIAN']);
    const recorded = await assessment(courseId);
    const pending = await assessment(courseId);
    assert.equal((await grade(recorded.id, [{ studentId: target.id, score: 13 }])).status, 200);
    await pool.query("UPDATE student_records SET status='WITHDRAWN' WHERE id=$1", [target.recordId]);
    await pool.query("UPDATE organization_memberships SET status='SUSPENDED',classroom_id=NULL WHERE id=$1", [target.membershipId]);
    await pool.query("UPDATE student_enrollments SET status='TRANSFERRED' WHERE id=$1", [target.enrollmentId]);
    const performance = await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: parent });
    assert.equal(performance.status, 200, JSON.stringify(performance.body));
    const history = performance.body.data.courses.find((item: { courseId: string }) => item.courseId === courseId);
    assert.ok(history);
    assert.deepEqual(history.assessments.map((item: { assessmentId: string }) => item.assessmentId), [recorded.id]);
    assert.ok(!history.assessments.some((item: { assessmentId: string }) => item.assessmentId === pending.id));
    assert.equal(history.earnedPoints, 13);
    assert.equal(history.maxPossiblePoints, 20);
    const currentWork = await request('GET', `/gradebook/assessments?courseId=${courseId}`, undefined, { actor: parent });
    assert.equal(currentWork.status, 200, JSON.stringify(currentWork.body));
    assert.deepEqual(currentWork.body.data, []);
    const roster = await request('GET', `/gradebook/assessments/${recorded.id}/grades`);
    assert.ok(!roster.body.data.roster.some((item: { studentId: string }) => item.studentId === target.id));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM assessment_grades WHERE assessment_id=$1 AND student_id=$2', [recorded.id, target.id])).rows[0].count, 1);

    for (const status of ['PENDING', 'REVOKED']) {
      await pool.query('UPDATE organization_memberships SET status=$1 WHERE id=$2', [status, target.membershipId]);
      assert.equal((await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: parent })).status, 403, status);
    }
    await pool.query("UPDATE organization_memberships SET status='SUSPENDED',role='PARENT' WHERE id=$1", [target.membershipId]);
    assert.equal((await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: parent })).status, 403);
    await pool.query("UPDATE organization_memberships SET role='STUDENT' WHERE id=$1", [target.membershipId]);

    await pool.query("UPDATE organization_memberships SET status='SUSPENDED' WHERE id=$1", [parent.membershipId]);
    assert.equal((await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: parent })).status, 403);
    await pool.query("UPDATE organization_memberships SET status='ACTIVE' WHERE id=$1", [parent.membershipId]);
    assert.equal((await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: parent })).status, 200);

    const removed = await request('DELETE', `/academic/parent-links/${linkId}`);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal((await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: parent })).status, 403);
  });

  it('concurrent batch upserts produce one durable grade per assessment and student', async () => {
    const created = await assessment();
    const first = await student();
    const second = await student();
    const responses = await Promise.all([
      grade(created.id, [{ studentId: first.id, score: 4 }, { studentId: second.id, score: 6 }]),
      grade(created.id, [{ studentId: second.id, score: 15 }, { studentId: first.id, score: 18 }]),
    ]);
    for (const response of responses) assert.equal(response.status, 200, JSON.stringify(response.body));
    const rows = (await pool.query('SELECT student_id,score FROM assessment_grades WHERE assessment_id=$1 ORDER BY student_id', [created.id])).rows;
    assert.equal(rows.length, 2);
    assert.equal(new Set(rows.map((row) => row.student_id)).size, 2);
    const firstScore = Number(rows.find((row) => row.student_id === first.id).score);
    const secondScore = Number(rows.find((row) => row.student_id === second.id).score);
    assert.ok((firstScore === 4 && secondScore === 6) || (firstScore === 18 && secondScore === 15), 'batches must commit as wholes rather than interleave student writes');
  });

  it('closing concurrently with grading serializes, and no later grade can alter the closed assessment', async () => {
    const created = await assessment();
    const target = await student();
    const [saved, closed] = await Promise.all([
      grade(created.id, [{ studentId: target.id, score: 18 }]),
      request('PATCH', `/gradebook/assessments/${created.id}`, { status: 'CLOSED' }),
    ]);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.ok(saved.status === 200 || (saved.status >= 400 && saved.status < 500), JSON.stringify(saved.body));
    const after = await snapshot(created.id);
    assert.equal(after.assessments[0].status, 'CLOSED');
    assert.equal(after.grades.length, saved.status === 200 ? 1 : 0);
    assertDenied(await grade(created.id, [{ studentId: target.id, score: 1 }]));
    assert.deepEqual(await snapshot(created.id), after);
  });

  it('a legitimate legacy nullable academic year derives the course year and can be healed without changing existing grades', async () => {
    const courseId = await course();
    const target = await student();
    const created = await assessment(courseId);
    await pool.query('UPDATE assessments SET academic_year_id=NULL WHERE id=$1', [created.id]);
    const roster = await request('GET', `/gradebook/assessments/${created.id}/grades`);
    assert.equal(roster.status, 200, JSON.stringify(roster.body));
    assert.ok(roster.body.data.roster.some((row: { studentId: string }) => row.studentId === target.id));
    assert.equal((await grade(created.id, [{ studentId: target.id, score: 12 }])).status, 200);
    const before = await snapshot(created.id);
    const changed = await request('PATCH', `/gradebook/assessments/${created.id}`, { title: 'Healed legacy academic year' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const after = await snapshot(created.id);
    assert.equal(after.assessments[0].academic_year_id, yearA);
    assert.deepEqual(after.grades, before.grades, 'normalizing the omitted legacy year must not change a durable grade');
    assertDenied(await request('PATCH', `/gradebook/assessments/${created.id}`, { academicYearId: yearA2 }));
    assert.deepEqual(await snapshot(created.id), after);
  });

  it('defined inconsistent assessment references and a subsequently moved course are rejected before roster reads or grading', async (t) => {
    for (const [name, column, value] of [
      ['different classroom', 'classroom_id', classA2], ['different subject', 'subject_id', subjectA2],
      ['different term', 'term_id', termA2], ['different year', 'academic_year_id', yearA2],
      ['foreign classroom', 'classroom_id', classB],
    ] as const) {
      await t.test(name, async () => {
        const created = await assessment();
        const target = await student();
        // These are known fixture column names, not request input. Existing single-column FKs permit legacy inconsistency.
        await pool.query(`UPDATE assessments SET ${column}=$2 WHERE id=$1`, [created.id, value]);
        try {
          const before = await snapshot(created.id);
          assertDenied(await request('GET', `/gradebook/assessments/${created.id}`));
          assertDenied(await request('GET', `/gradebook/assessments/${created.id}/grades`));
          assertDenied(await grade(created.id, [{ studentId: target.id, score: 10 }]));
          assert.deepEqual(await snapshot(created.id), before);
        } finally {
          await pool.query('UPDATE assessments SET subject_id=$2,classroom_id=$3,term_id=$4,academic_year_id=$5 WHERE id=$1', [created.id, subjectA, classA, termA, yearA]);
        }
      });
    }
    await t.test('course moved after assessment creation', async () => {
      const courseId = await course();
      const created = await assessment(courseId);
      const newPlacement = await student({ classroomId: classA2 });
      await pool.query('UPDATE courses SET classroom_id=$2 WHERE id=$1', [courseId, classA2]);
      try {
        const before = await snapshot(created.id);
        assertDenied(await request('GET', `/gradebook/assessments/${created.id}/grades`));
        assertDenied(await grade(created.id, [{ studentId: newPlacement.id, score: 10 }]));
        assert.deepEqual(await snapshot(created.id), before);
      } finally {
        await pool.query('UPDATE courses SET classroom_id=$2 WHERE id=$1', [courseId, classA]);
      }
    });
  });

  it('durable matrix and performance survive a new repository and pool, preserve weights, and total graded items only', async () => {
    const courseId = await course();
    const target = await student();
    const graded = await assessment(courseId, { maxScore: 20, weightPercentage: 80 });
    const pending = await assessment(courseId, { maxScore: 100, weightPercentage: 20 });
    assert.equal((await grade(graded.id, [{ studentId: target.id, score: 15 }])).status, 200);
    const gradedAssignment = key('homework');
    const pendingAssignment = key('homework');
    for (const [id, maximum] of [[gradedAssignment, 10], [pendingAssignment, 30]] as const) {
      await pool.query('INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, orgA, courseId, `Durable homework ${id}`, 'Direct durable fixture', maximum, '2027-01-01']);
    }
    await pool.query('INSERT INTO submissions(id,organization_id,assignment_id,student_id,score,teacher_feedback,graded_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [key('submission'), orgA, gradedAssignment, target.id, 8, 'Durable feedback', '2026-10-12']);
    await pool.query('INSERT INTO submissions(id,organization_id,assignment_id,student_id) VALUES ($1,$2,$3,$4)', [key('submission'), orgA, pendingAssignment, target.id]);
    const before = await snapshot(graded.id);
    await closePostgresPool();
    await pool.end();
    pool = new pg.Pool({ connectionString, max: 8 });
    repository = new PostgresIdentityRepository(() => pool);
    baseUrl = await startApp(repository);
    const reread = await request('GET', `/gradebook/assessments/${graded.id}`);
    assert.equal(reread.status, 200, JSON.stringify(reread.body));
    assert.equal(reread.body.data.weightPercentage, 80);
    const matrix = await request('GET', `/gradebook/?courseId=${courseId}`);
    assert.equal(matrix.status, 200, JSON.stringify(matrix.body));
    assert.equal(matrix.body.data.assessments.length, 4);
    assert.equal(matrix.body.data.assessments.find((item: { id: string }) => item.id === graded.id).weightPercentage, 80);
    assert.equal(matrix.body.data.assessments.find((item: { id: string }) => item.id === pending.id).weightPercentage, 20);
    const row = matrix.body.data.students.find((item: { studentId: string }) => item.studentId === target.id);
    assert.ok(row);
    assert.equal(row.scores[graded.id].score, 15);
    assert.equal(row.scores[gradedAssignment].score, 8);
    assert.equal(row.scores[pending.id].status, 'PENDING');
    assert.equal(row.scores[pendingAssignment].status, 'PENDING');
    assert.equal(row.totalEarned, 23);
    assert.equal(row.totalMax, 30, 'ungraded items must not change the existing graded-points denominator');
    assert.equal(row.percentage, 76.7, 'weightPercentage remains metadata; no new weighted formula');
    const csv = await request('GET', `/gradebook/export-csv?courseId=${courseId}`);
    assert.equal(csv.status, 200, JSON.stringify(csv.body));
    assert.ok(csv.body.csv.includes(target.id));
    assert.ok(csv.body.csv.includes('76.7%'));
    const performance = await request('GET', `/gradebook/student/${target.id}/performance`, undefined, { actor: target });
    assert.equal(performance.status, 200, JSON.stringify(performance.body));
    const coursePerformance = performance.body.data.courses.find((item: { courseId: string }) => item.courseId === courseId);
    assert.equal(coursePerformance.earnedPoints, 23);
    assert.equal(coursePerformance.maxPossiblePoints, 30);
    assert.equal(coursePerformance.percentage, 76.7);
    assert.equal(coursePerformance.gradedAssessments, 2);
    assert.equal(coursePerformance.pendingAssessments, 2);
    assert.deepEqual(await snapshot(graded.id), before);
  });
});
