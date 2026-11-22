import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import type { MembershipStatus, UserRole } from '../server/platform/types.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

// Schema resets are allowed only in the runner's explicitly named loopback test DB.
const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing course teacher integration tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL course teacher assignment integrity', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  const servers: Server[] = [];
  let baseUrl = '';
  let adminToken = '';
  let teacherToken = '';
  let assistantTeacherToken = '';
  let studentToken = '';
  let initialTeacherId = '';
  let academicYearId = '';
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET, DATABASE_URL: process.env.DATABASE_URL };
  const suffix = randomUUID().replaceAll('-', '');
  const orgId = `course_org_${suffix}`;
  const otherOrgId = `other_org_${suffix}`;
  const subjectId = `subject_${suffix}`;
  const termId = `term_${suffix}`;
  const classroomId = `class_${suffix}`;
  const unassignedSubjectId = `unassigned_subject_${suffix}`;
  const unassignedClassroomId = `unassigned_class_${suffix}`;
  const otherYearId = `other_year_${suffix}`;
  const otherTermId = `other_term_${suffix}`;
  const otherSubjectId = `other_subject_${suffix}`;
  const otherClassroomId = `other_class_${suffix}`;
  const otherCourseId = `other_course_${suffix}`;
  type Target = { label: string; teacherId: string; teacherName: string };
  const validTargets: Target[] = [];
  const invalidTargets: Target[] = [];

  async function user(label: string, options: {
    primaryOrg?: string | null;
    legacyRole?: UserRole;
    membershipRole?: UserRole;
    membershipStatus?: MembershipStatus;
    membershipOrg?: string;
    active?: boolean;
  } = {}): Promise<Target> {
    const teacherId = `user_${randomUUID().replaceAll('-', '')}`;
    const teacherName = `Fixture ${label}`;
    await pool.query(
      'INSERT INTO users (id, organization_id, email, full_name, role, is_active) VALUES ($1,$2,$3,$4,$5,$6)',
      [teacherId, options.primaryOrg === undefined ? orgId : options.primaryOrg, `${teacherId}@example.test`, teacherName, options.legacyRole ?? 'TEACHER', options.active ?? true],
    );
    if (options.membershipRole) {
      await pool.query(
        'INSERT INTO organization_memberships (id, user_id, organization_id, role, status) VALUES ($1,$2,$3,$4,$5)',
        [`mem_${randomUUID().replaceAll('-', '')}`, teacherId, options.membershipOrg ?? orgId, options.membershipRole, options.membershipStatus ?? 'ACTIVE'],
      );
    }
    return { label, teacherId, teacherName };
  }

  async function request(method: 'GET' | 'POST' | 'PUT' | 'DELETE', route: string, body?: unknown, token = adminToken, base = baseUrl) {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function startApp(repository: PostgresIdentityRepository) {
    const application = await createApp({ identityRepository: repository });
    const server = await new Promise<Server>((resolve) => {
      const listening = application.listen(0, '127.0.0.1', () => resolve(listening));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  const courseBody = (teacherId: string) => ({ subjectId, termId, classroomId, title: 'Teacher assignment regression', teacherId });

  async function newCourse() {
    const courseId = `course_${randomUUID().replaceAll('-', '')}`;
    await pool.query(
      'INSERT INTO courses (id, organization_id, subject_id, term_id, classroom_id, teacher_id, title) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [courseId, orgId, subjectId, termId, classroomId, initialTeacherId, 'Original course'],
    );
    return courseId;
  }

  async function assertStoredTeacher(courseId: string, teacherId: string, teacherName?: string, title?: string) {
    const stored = await pool.query('SELECT teacher_id,title FROM courses WHERE id=$1 AND organization_id=$2', [courseId, orgId]);
    assert.equal(stored.rows[0]?.teacher_id, teacherId, 'the durable teacherId must match');
    const read = await request('GET', `/courses/${courseId}`);
    assert.equal(read.status, 200);
    assert.equal(read.body.data.teacherId, teacherId, 'GET must read back the saved assignment');
    if (title) {
      assert.equal(stored.rows[0]?.title, title, 'a rejected assignment must not change other course fields');
      assert.equal(read.body.data.title, title);
    }
    if (teacherName) {
      assert.equal(read.body.data.teacherName, teacherName);
      const list = await request('GET', '/courses');
      assert.equal(list.status, 200);
      assert.equal(list.body.data.find((course: { id: string }) => course.id === courseId)?.teacherName, teacherName);
    }
  }

  async function courseCount() {
    return (await pool.query('SELECT count(*)::integer AS count FROM courses WHERE organization_id=$1', [orgId])).rows[0].count;
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-course-teacher-regression-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 5 });
    // Apply existing schema only to the disposable fixture, never to a deployment DB.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");
    await pool.query('INSERT INTO organizations (id,slug,name) VALUES ($1,$2,$3),($4,$5,$6)', [orgId, `course-${suffix}`, 'Course school', otherOrgId, `other-${suffix}`, 'Other school']);
    const yearId = `year_${suffix}`;
    academicYearId = yearId;
    const gradeId = `grade_${suffix}`;
    await pool.query('INSERT INTO academic_years (id,organization_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5)', [yearId, orgId, '2026-2027', '2026-09-01', '2027-06-30']);
    await pool.query('INSERT INTO terms (id,organization_id,academic_year_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5,$6)', [termId, orgId, yearId, 'Term 1', '2026-09-01', '2027-01-31']);
    await pool.query('INSERT INTO grade_levels (id,organization_id,name) VALUES ($1,$2,$3)', [gradeId, orgId, 'Grade 8']);
    await pool.query('INSERT INTO classrooms (id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [classroomId, orgId, gradeId, '8-A']);
    await pool.query('INSERT INTO subjects (id,organization_id,name,code) VALUES ($1,$2,$3,$4)', [subjectId, orgId, 'Science', 'SCI']);
    await pool.query('INSERT INTO classrooms (id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [unassignedClassroomId, orgId, gradeId, '8-C']);
    await pool.query('INSERT INTO subjects (id,organization_id,name,code) VALUES ($1,$2,$3,$4)', [unassignedSubjectId, orgId, 'Unassigned subject', 'UNASSIGNED']);
    const admin = await user('admin', { legacyRole: 'ORG_ADMIN', membershipRole: 'ORG_ADMIN' });
    initialTeacherId = (await user('original teacher', { membershipRole: 'TEACHER' })).teacherId;
    await pool.query('INSERT INTO academic_years (id,organization_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5)', [otherYearId, otherOrgId, '2026-2027', '2026-09-01', '2027-06-30']);
    await pool.query('INSERT INTO terms (id,organization_id,academic_year_id,name,start_date,end_date) VALUES ($1,$2,$3,$4,$5,$6)', [otherTermId, otherOrgId, otherYearId, 'Term 1', '2026-09-01', '2027-01-31']);
    await pool.query('INSERT INTO grade_levels (id,organization_id,name) VALUES ($1,$2,$3)', [`other_grade_${suffix}`, otherOrgId, 'Grade 8']);
    await pool.query('INSERT INTO classrooms (id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [otherClassroomId, otherOrgId, `other_grade_${suffix}`, '8-B']);
    await pool.query('INSERT INTO subjects (id,organization_id,name,code) VALUES ($1,$2,$3,$4)', [otherSubjectId, otherOrgId, 'Other science', 'OTHER-SCI']);
    await pool.query(
      'INSERT INTO courses (id,organization_id,subject_id,term_id,classroom_id,teacher_id,title) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [otherCourseId, otherOrgId, otherSubjectId, otherTermId, otherClassroomId, initialTeacherId, 'Other tenant course'],
    );
    validTargets.push(
      await user('same-school teacher', { membershipRole: 'TEACHER' }),
      await user('school administrator', { legacyRole: 'ORG_ADMIN', membershipRole: 'ORG_ADMIN' }),
      await user('teacher with another primary school and student legacy role', { primaryOrg: otherOrgId, legacyRole: 'STUDENT', membershipRole: 'TEACHER' }),
      await user('teacher without a primary school and guest legacy role', { primaryOrg: null, legacyRole: 'GUEST', membershipRole: 'TEACHER' }),
    );
    for (const role of ['STUDENT', 'PARENT', 'SUPER_ADMIN'] as const) {
      invalidTargets.push(await user(`local ${role} membership`, { legacyRole: 'TEACHER', membershipRole: role }));
    }
    invalidTargets.push(
      await user('no membership despite matching primary school', { legacyRole: 'TEACHER' }),
      await user('teacher only in another tenant', { primaryOrg: otherOrgId, membershipOrg: otherOrgId, membershipRole: 'TEACHER' }),
      await user('inactive global user', { membershipRole: 'TEACHER', active: false }),
    );
    const wrongLocalRole = await user('teacher elsewhere with local student membership', { primaryOrg: otherOrgId, membershipRole: 'STUDENT' });
    await pool.query('INSERT INTO organization_memberships (id,user_id,organization_id,role,status) VALUES ($1,$2,$3,$4,$5)', [`mem_${randomUUID().replaceAll('-', '')}`, wrongLocalRole.teacherId, otherOrgId, 'TEACHER', 'ACTIVE']);
    invalidTargets.push(wrongLocalRole);
    for (const status of ['PENDING', 'PENDING_APPROVAL', 'INVITED', 'SUSPENDED', 'REVOKED'] as const) {
      invalidTargets.push(await user(`${status} teaching membership`, { membershipRole: 'TEACHER', membershipStatus: status }));
    }
    invalidTargets.push({ label: 'nonexistent user', teacherId: `missing_${suffix}`, teacherName: '' });
    const repository = new PostgresIdentityRepository(() => pool);
    const adminUser = await repository.getUserById(admin.teacherId);
    const membership = await repository.getMembership(admin.teacherId, orgId);
    assert.ok(adminUser && membership);
    adminToken = generateToken(adminUser, orgId, 'ORG_ADMIN', membership.id, 'ORGANIZATION');
    const teacherUser = await repository.getUserById(initialTeacherId);
    const teacherMembership = await repository.getMembership(initialTeacherId, orgId);
    assert.ok(teacherUser && teacherMembership);
    teacherToken = generateToken(teacherUser, orgId, 'TEACHER', teacherMembership.id, 'ORGANIZATION');
    const assistantUser = await repository.getUserById(validTargets[0].teacherId);
    const assistantMembership = await repository.getMembership(validTargets[0].teacherId, orgId);
    assert.ok(assistantUser && assistantMembership);
    assistantTeacherToken = generateToken(assistantUser, orgId, 'TEACHER', assistantMembership.id, 'ORGANIZATION');
    const studentTarget = invalidTargets.find((target) => target.label === 'local STUDENT membership');
    assert.ok(studentTarget);
    const studentUser = await repository.getUserById(studentTarget.teacherId);
    const studentMembership = await repository.getMembership(studentTarget.teacherId, orgId);
    assert.ok(studentUser && studentMembership);
    studentToken = generateToken(studentUser, orgId, 'STUDENT', studentMembership.id, 'ORGANIZATION');
    baseUrl = await startApp(repository);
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

  it('PUT accepts active teaching memberships independently of the primary school and legacy role', async (t) => {
    for (const target of validTargets) {
      await t.test(target.label, async () => {
        const courseId = await newCourse();
        const response = await request('PUT', `/courses/${courseId}`, { teacherId: target.teacherId });
        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.equal(response.body.success, true);
        assert.equal(response.body.data.teacherId, target.teacherId);
        await assertStoredTeacher(courseId, target.teacherId, target.teacherName);
      });
    }
  });

  it('PUT rejects users without an active teaching membership and leaves the stored assignment unchanged', async (t) => {
    for (const target of invalidTargets) {
      await t.test(target.label, async () => {
        const courseId = await newCourse();
        const response = await request('PUT', `/courses/${courseId}`, { teacherId: target.teacherId, title: 'Rejected title change' });
        assert.equal(response.status, 400, JSON.stringify(response.body));
        assert.equal(response.body.success, false);
        assert.equal(response.body.error, 'INVALID_TEACHER');
        await assertStoredTeacher(courseId, initialTeacherId, undefined, 'Original course');
      });
    }
  });

  it('POST applies the same teaching eligibility rule and writes only accepted courses', async (t) => {
    for (const target of validTargets) {
      await t.test(`accepts ${target.label}`, async () => {
        const response = await request('POST', '/courses', courseBody(target.teacherId));
        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.equal(response.body.success, true);
        await assertStoredTeacher(response.body.data.id, target.teacherId, target.teacherName);
      });
    }
    for (const target of invalidTargets) {
      await t.test(`rejects ${target.label}`, async () => {
        const beforeCount = await courseCount();
        const response = await request('POST', '/courses', courseBody(target.teacherId));
        assert.equal(response.status, 400, JSON.stringify(response.body));
        assert.equal(response.body.success, false);
        assert.equal(response.body.error, 'INVALID_TEACHER');
        assert.equal(await courseCount(), beforeCount, 'a rejected assignment must not insert a course');
      });
    }
  });

  it('the persistence boundary also rejects invalid teachers without a partial write', async (t) => {
    for (const target of invalidTargets) {
      await t.test(target.label, async () => {
        const courseId = await newCourse();
        const beforeCount = await courseCount();
        await assert.rejects(academicPersistence.updateCourse(courseId, orgId, { teacherId: target.teacherId, title: 'Rejected title change' }), /INVALID_TEACHER/);
        await assertStoredTeacher(courseId, initialTeacherId, undefined, 'Original course');
        await assert.rejects(academicPersistence.createCourse({ organizationId: orgId, ...courseBody(target.teacherId) }), /INVALID_TEACHER/);
        assert.equal(await courseCount(), beforeCount);
      });
    }
  });

  it('malformed explicit teacher IDs return 400 and cannot write course changes', async (t) => {
    for (const teacherId of ['', null, false, 0, 42, [], {}]) {
      await t.test(JSON.stringify(teacherId), async () => {
        const courseId = await newCourse();
        const update = await request('PUT', `/courses/${courseId}`, { teacherId, title: 'Rejected title change' });
        assert.equal(update.status, 400, JSON.stringify(update.body));
        assert.equal(update.body.error, 'INVALID_TEACHER');
        await assertStoredTeacher(courseId, initialTeacherId, undefined, 'Original course');
        const beforeCount = await courseCount();
        const create = await request('POST', '/courses', { ...courseBody(initialTeacherId), teacherId });
        assert.equal(create.status, 400, JSON.stringify(create.body));
        assert.equal(create.body.error, 'INVALID_TEACHER');
        assert.equal(await courseCount(), beforeCount);
      });
    }
  });

  it('title-only admin edits preserve the teacher and a teacher reassignment attempt fails atomically', async () => {
    const courseId = await newCourse();
    const edit = await request('PUT', `/courses/${courseId}`, { title: 'Edited title' });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    await assertStoredTeacher(courseId, initialTeacherId, undefined, 'Edited title');
    const teacherEdit = await request('PUT', `/courses/${courseId}`, { teacherId: validTargets[0].teacherId, title: 'Teacher title edit' }, teacherToken);
    assert.equal(teacherEdit.status, 403, JSON.stringify(teacherEdit.body));
    await assertStoredTeacher(courseId, initialTeacherId, undefined, 'Edited title');
  });

  it('a membership that becomes suspended after route validation returns 400 from POST and PUT without writing', async (t) => {
    const targetIds = new Set<string>();
    class MembershipChangesRepository extends PostgresIdentityRepository {
      override async getMembership(userId: string, organizationId: string) {
        const membership = await super.getMembership(userId, organizationId);
        if (membership && targetIds.delete(userId)) {
          // Only the assignment target changes; the authenticated admin stays authorized.
          await pool.query('UPDATE organization_memberships SET status=$1 WHERE user_id=$2 AND organization_id=$3', ['SUSPENDED', userId, organizationId]);
        }
        return membership;
      }
    }
    const raceBase = await startApp(new MembershipChangesRepository(() => pool));
    for (const method of ['PUT', 'POST'] as const) {
      await t.test(method, async () => {
        const target = await user(`race ${method} teacher`, { membershipRole: 'TEACHER' });
        targetIds.add(target.teacherId);
        const courseId = await newCourse();
        const beforeCount = await courseCount();
        const response = await request(method, method === 'PUT' ? `/courses/${courseId}` : '/courses', method === 'PUT' ? { teacherId: target.teacherId, title: 'Rejected title change' } : courseBody(target.teacherId), adminToken, raceBase);
        assert.equal(response.status, 400, JSON.stringify(response.body));
        assert.equal(response.body.error, 'INVALID_TEACHER');
        assert.equal(targetIds.has(target.teacherId), false, 'the route must have read the target membership before persistence');
        await assertStoredTeacher(courseId, initialTeacherId, undefined, 'Original course');
        assert.equal(await courseCount(), beforeCount);
      });
    }
  });

  it('concurrent deactivation and membership suspension wait until the real assignment transaction commits', async (t) => {
    const target = await user('concurrent teacher', { membershipRole: 'TEACHER' });
    const courseId = await newCourse();
    const academicPool = getPostgresPool();
    assert.ok(academicPool);
    const assignmentClient = await academicPool.connect();
    const userClient = await pool.connect();
    const membershipClient = await pool.connect();
    let reachedUpdate!: () => void;
    let resumeUpdate!: () => void;
    const atUpdate = new Promise<void>((resolve) => { reachedUpdate = resolve; });
    const resume = new Promise<void>((resolve) => { resumeUpdate = resolve; });
    const originalQuery = assignmentClient.query.bind(assignmentClient) as (...args: unknown[]) => Promise<pg.QueryResult>;
    let assignment: ReturnType<typeof academicPersistence.updateCourse> | undefined;
    try {
      // Intercept only the course write, after the actual eligibility query has acquired its locks.
      t.mock.method(assignmentClient, 'query', async (...args: unknown[]) => {
        if (typeof args[0] === 'string' && /^UPDATE courses\b/i.test(args[0])) {
          reachedUpdate();
          await resume;
        }
        return originalQuery(...args);
      });
      t.mock.method(academicPool, 'connect', async () => assignmentClient);
      assignment = academicPersistence.updateCourse(courseId, orgId, { teacherId: target.teacherId });
      await Promise.race([
        atUpdate,
        assignment.then(() => { throw new Error('The assignment completed before the course-write barrier'); }),
      ]);
      await Promise.all([
        userClient.query("SET lock_timeout = '250ms'"),
        membershipClient.query("SET lock_timeout = '250ms'"),
      ]);
      const lockTimeout = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '55P03';
      await Promise.all([
        assert.rejects(userClient.query('UPDATE users SET is_active=false WHERE id=$1', [target.teacherId]), lockTimeout),
        assert.rejects(membershipClient.query('UPDATE organization_memberships SET status=$1 WHERE user_id=$2 AND organization_id=$3', ['SUSPENDED', target.teacherId, orgId]), lockTimeout),
      ]);
      resumeUpdate();
      const updated = await assignment;
      assert.equal(updated?.teacherId, target.teacherId);
      t.mock.restoreAll();
      await assertStoredTeacher(courseId, target.teacherId, target.teacherName);
      // The same real updates become possible once assignment commit releases the locks.
      assert.equal((await userClient.query('UPDATE users SET is_active=false WHERE id=$1', [target.teacherId])).rowCount, 1);
      assert.equal((await membershipClient.query('UPDATE organization_memberships SET status=$1 WHERE user_id=$2 AND organization_id=$3', ['SUSPENDED', target.teacherId, orgId])).rowCount, 1);
      const status = await pool.query('SELECT u.is_active,m.status FROM users u JOIN organization_memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.organization_id=$2', [target.teacherId, orgId]);
      assert.equal(status.rows[0].is_active, false);
      assert.equal(status.rows[0].status, 'SUSPENDED');
    } finally {
      resumeUpdate();
      await assignment?.catch(() => {});
      t.mock.restoreAll();
      if (!assignment) assignmentClient.release();
      await Promise.all([
        userClient.query('RESET lock_timeout'),
        membershipClient.query('RESET lock_timeout'),
      ]).finally(() => {
        userClient.release();
        membershipClient.release();
      });
    }
  });

  it('persists teaching assignments and exposes only the teacher permitted course scope', async () => {
    const courseId = await newCourse();
    const created = await request('POST', '/academic/teacher-assignments', {
      teacherId: validTargets[0].teacherId,
      courseId,
      subjectId,
      classroomId,
      academicYearId,
      role: 'ASSISTANT_TEACHER',
      weeklyHours: 5,
      status: 'ACTIVE',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const assignmentId = created.body.data.id;
    const stored = await pool.query('SELECT * FROM teacher_assignments WHERE id=$1 AND organization_id=$2', [assignmentId, orgId]);
    assert.equal(stored.rowCount, 1);
    assert.equal(stored.rows[0].teacher_id, validTargets[0].teacherId);
    assert.equal(stored.rows[0].course_id, courseId);
    assert.equal(stored.rows[0].academic_year_id, academicYearId);

    await closePostgresPool();
    const ownAssignments = await request('GET', '/academic/teacher-assignments', undefined, assistantTeacherToken);
    assert.equal(ownAssignments.status, 200, JSON.stringify(ownAssignments.body));
    assert.deepEqual(ownAssignments.body.data.map((item: { id: string }) => item.id), [assignmentId]);
    const courses = await request('GET', '/courses', undefined, assistantTeacherToken);
    assert.equal(courses.status, 200, JSON.stringify(courses.body));
    assert.ok(courses.body.data.some((course: { id: string }) => course.id === courseId));
    const course = await request('GET', `/courses/${courseId}`, undefined, assistantTeacherToken);
    assert.equal(course.status, 200, JSON.stringify(course.body));
    const visibleSubjects = await request('GET', '/academic/subjects', undefined, assistantTeacherToken);
    assert.deepEqual(visibleSubjects.body.data.map((item: { id: string }) => item.id), [subjectId]);
    const hiddenSubject = await request('GET', `/academic/subjects/${unassignedSubjectId}`, undefined, assistantTeacherToken);
    assert.equal(hiddenSubject.status, 403);
    const visibleClassrooms = await request('GET', '/academic/classrooms', undefined, assistantTeacherToken);
    assert.deepEqual(visibleClassrooms.body.data.map((item: { id: string }) => item.id), [classroomId]);
    const hiddenClassroom = await request('GET', `/academic/classrooms/${unassignedClassroomId}`, undefined, assistantTeacherToken);
    assert.equal(hiddenClassroom.status, 403);

    const studentRead = await request('GET', '/academic/teacher-assignments', undefined, studentToken);
    assert.equal(studentRead.status, 403);
    const primaryTeacherRead = await request('GET', '/academic/teacher-assignments', undefined, teacherToken);
    assert.equal(primaryTeacherRead.status, 200);
    assert.ok(primaryTeacherRead.body.data.every((item: { teacherId: string }) => item.teacherId === initialTeacherId));
  });

  it('manages tenant subjects with deterministic validation and conflicts', async () => {
    const blank = await request('POST', '/academic/subjects', { name: '  ', code: '  ' });
    assert.equal(blank.status, 400);
    assert.equal(blank.body.error, 'NAME_AND_CODE_REQUIRED');
    const duplicate = await request('POST', '/academic/subjects', { name: 'Duplicate science', code: 'sci' });
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));
    assert.equal(duplicate.body.error, 'SUBJECT_CODE_EXISTS');
    const updated = await request('PUT', `/academic/subjects/${unassignedSubjectId}`, {
      name: 'Updated elective', code: 'ELECTIVE', description: 'Durable subject update',
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.data.code, 'ELECTIVE');
    await closePostgresPool();
    const restored = await request('GET', `/academic/subjects/${unassignedSubjectId}`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.data.name, 'Updated elective');
  });

  it('rejects inactive, cross-tenant and course-inconsistent assignments without partial writes', async () => {
    const courseId = await newCourse();
    const before = Number((await pool.query('SELECT count(*) AS count FROM teacher_assignments WHERE organization_id=$1', [orgId])).rows[0].count);
    const cases = [
      { expected: 'INVALID_TEACHER', body: { teacherId: invalidTargets.find((target) => target.label === 'inactive global user')!.teacherId, courseId, subjectId, classroomId, academicYearId } },
      { expected: 'INVALID_COURSE', body: { teacherId: validTargets[0].teacherId, courseId: otherCourseId, subjectId, classroomId, academicYearId } },
      { expected: 'ASSIGNMENT_COURSE_MISMATCH', body: { teacherId: validTargets[0].teacherId, courseId, subjectId: otherSubjectId, classroomId, academicYearId } },
      { expected: 'INVALID_ASSIGNMENT_ROLE', body: { teacherId: validTargets[0].teacherId, courseId, subjectId, classroomId, academicYearId, role: 'CO_TEACHER' } },
    ];
    for (const item of cases) {
      const response = await request('POST', '/academic/teacher-assignments', item.body);
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal(response.body.error, item.expected);
    }
    const afterCount = Number((await pool.query('SELECT count(*) AS count FROM teacher_assignments WHERE organization_id=$1', [orgId])).rows[0].count);
    assert.equal(afterCount, before);
  });

  it('enforces course-management RBAC on the server', async () => {
    const beforeCount = await courseCount();
    const create = await request('POST', '/courses', courseBody(validTargets[0].teacherId), teacherToken);
    assert.equal(create.status, 200, JSON.stringify(create.body));
    assert.equal(create.body.data.teacherId, initialTeacherId, 'a teacher cannot assign a new course to another user');
    assert.equal(await courseCount(), beforeCount + 1);
    const courseId = await newCourse();
    const structuralEdit = await request('PUT', `/courses/${courseId}`, { subjectId: unassignedSubjectId }, teacherToken);
    assert.equal(structuralEdit.status, 403, JSON.stringify(structuralEdit.body));
    const stored = await pool.query('SELECT subject_id FROM courses WHERE id=$1', [courseId]);
    assert.equal(stored.rows[0].subject_id, subjectId);
  });

  it('serializes concurrent assignment creation and prevents duplicate active grants', async () => {
    const courseId = await newCourse();
    const body = {
      teacherId: validTargets[0].teacherId,
      courseId,
      subjectId,
      classroomId,
      academicYearId,
      role: 'SUBSTITUTE',
      weeklyHours: 2,
      status: 'ACTIVE',
    };
    const responses = await Promise.all([
      request('POST', '/academic/teacher-assignments', body),
      request('POST', '/academic/teacher-assignments', body),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.equal(responses.find((response) => response.status === 409)?.body.error, 'DUPLICATE_ASSIGNMENT');
    const stored = await pool.query(
      `SELECT id FROM teacher_assignments WHERE organization_id=$1 AND teacher_id=$2 AND course_id=$3
       AND role='SUBSTITUTE' AND status='ACTIVE'`,
      [orgId, validTargets[0].teacherId, courseId],
    );
    assert.equal(stored.rowCount, 1);
  });

  it('updates and deletes an assignment durably while fail-closing tenant access', async () => {
    const courseId = await newCourse();
    const created = await request('POST', '/academic/teacher-assignments', {
      teacherId: validTargets[0].teacherId,
      courseId,
      subjectId,
      classroomId,
      academicYearId,
      role: 'ASSISTANT_TEACHER',
      weeklyHours: 3,
      status: 'ACTIVE',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const assignmentId = created.body.data.id;
    const updated = await request('PUT', `/academic/teacher-assignments/${assignmentId}`, { weeklyHours: 7, status: 'INACTIVE' });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.data.weeklyHours, 7);
    assert.equal(updated.body.data.status, 'INACTIVE');
    const hiddenCourse = await request('GET', `/courses/${courseId}`, undefined, assistantTeacherToken);
    assert.equal(hiddenCourse.status, 403);

    const crossTenant = await academicPersistence.getTeacherAssignmentById(assignmentId, otherOrgId);
    assert.equal(crossTenant, undefined);
    const removed = await request('DELETE', `/academic/teacher-assignments/${assignmentId}`);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal((await pool.query('SELECT 1 FROM teacher_assignments WHERE id=$1', [assignmentId])).rowCount, 0);
  });
});
