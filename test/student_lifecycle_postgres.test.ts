import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository, type IdentityPool } from '../server/platform/identity/postgresRepository.ts';
import { createStudentEnrollment, getStudentPersistenceError } from '../server/platform/studentPersistence.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing student lifecycle integration tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL student lifecycle, placement, and durable history', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let repository: PostgresIdentityRepository;
  let baseUrl = '';
  const servers: Server[] = [];
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET, DATABASE_URL: process.env.DATABASE_URL };
  const suffix = randomUUID().replaceAll('-', '');
  const orgA = `life_a_${suffix}`;
  const orgB = `life_b_${suffix}`;
  const yearA = `year_a_${suffix}`;
  const yearB = `year_b_${suffix}`;
  const classA = `class_a_${suffix}`;
  const classA2 = `class_a2_${suffix}`;
  const classB = `class_b_${suffix}`;
  const tokens = new Map<string, string>();
  const key = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
  let fixtureNumber = 0;
  type Student = { id: string; enrollmentId: string; token: string };

  async function startApp(repo = repository) {
    const app = await createApp({ identityRepository: repo });
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function request(method: 'GET' | 'POST' | 'PUT', route: string, body?: unknown, options: { orgId?: string; token?: string; base?: string } = {}) {
    const response = await fetch(`${options.base ?? baseUrl}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.token ?? tokens.get(options.orgId ?? orgA)}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function createStudent(orgId = orgA): Promise<Student> {
    const response = await request('POST', '/students', {
      email: `lifecycle-${++fixtureNumber}-${suffix}@example.test`, fullName: `Lifecycle fixture ${fixtureNumber}`,
      nationalId: `national-${fixtureNumber}-${suffix}`, dateOfBirth: '2012-02-10', gender: 'FEMALE',
      emergencyContactName: 'Fixture guardian', emergencyContactPhone: '+966500000001',
      admissionDate: '2026-09-01', classroomId: orgId === orgA ? classA : classB,
      academicYearId: orgId === orgA ? yearA : yearB,
    }, { orgId });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const id = response.body.data.student.id;
    const globalUser = await repository.getUserById(id);
    const membership = await repository.getMembership(id, orgId);
    assert.ok(globalUser && membership);
    return { id, enrollmentId: response.body.data.enrollment.id, token: generateToken(globalUser, orgId, 'STUDENT', membership.id, 'ORGANIZATION') };
  }

  async function transition(student: Student, newStatus: string, extra: Record<string, unknown> = {}) {
    const response = await request('POST', `/students/${student.id}/status-transition`, {
      newStatus, reason: `Fixture ${newStatus}`, effectiveDate: '2026-10-12', ...extra,
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response;
  }

  async function state(id: string, orgId = orgA) {
    const result = await pool.query(`SELECT u.is_active AS global_active,r.status AS sis_status,r.graduation_date::text,
      m.status AS membership_status,m.classroom_id,e.id AS enrollment_id,e.classroom_id AS enrollment_classroom,
      e.academic_year_id,e.status AS enrollment_status,e.enrolled_at
      FROM users u JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=$2
      JOIN student_records r ON r.student_id=u.id AND r.organization_id=$2
      LEFT JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id=$2
      WHERE u.id=$1 ORDER BY e.academic_year_id,e.id`, [id, orgId]);
    return result.rows;
  }

  async function assertCurrent(student: Student, expected: { sis: string; membership: string; classroom: string | null; enrollment: string }) {
    const rows = await state(student.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].global_active, true, 'school lifecycle changes must preserve global account activity');
    assert.equal(rows[0].sis_status, expected.sis);
    assert.equal(rows[0].membership_status, expected.membership);
    assert.equal(rows[0].classroom_id, expected.classroom);
    assert.equal(rows[0].enrollment_id, student.enrollmentId, 'same-year lifecycle changes must reuse the canonical enrollment');
    assert.equal(rows[0].enrollment_status, expected.enrollment);
    const detail = await request('GET', `/students/${student.id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.record.status, expected.sis);
    assert.equal(detail.body.data.student.classroomId ?? null, expected.classroom);
    assert.equal(detail.body.data.enrollments[0].id, student.enrollmentId);
    assert.equal(detail.body.data.enrollments[0].status, expected.enrollment);
  }

  async function snapshot(id: string) {
    const [users, memberships, records, enrollments, events, audits] = await Promise.all([
      pool.query('SELECT * FROM users WHERE id=$1', [id]),
      pool.query('SELECT * FROM organization_memberships WHERE user_id=$1 ORDER BY id', [id]),
      pool.query('SELECT * FROM student_records WHERE student_id=$1 ORDER BY id', [id]),
      pool.query('SELECT * FROM student_enrollments WHERE student_id=$1 ORDER BY id', [id]),
      pool.query('SELECT * FROM student_lifecycle_events WHERE student_id=$1 ORDER BY id', [id]),
      pool.query(`SELECT * FROM audit_logs WHERE details->>'studentId'=$1 OR resource_id=$1 OR resource_id IN (SELECT id FROM student_records WHERE student_id=$1) ORDER BY id`, [id]),
    ]);
    return { users: users.rows, memberships: memberships.rows, records: records.rows, enrollments: enrollments.rows, events: events.rows, audits: audits.rows };
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-student-lifecycle-regression-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 5 });
    repository = new PostgresIdentityRepository(() => pool);
    // Existing schema only, in the disposable database checked above. No deployment migration is run.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");
    for (const [orgId, label, yearId, classroomId] of [[orgA, 'a', yearA, classA], [orgB, 'b', yearB, classB]] as const) {
      await pool.query('INSERT INTO organizations(id,slug,name) VALUES ($1,$2,$3)', [orgId, `lifecycle-${label}-${suffix}`, `Lifecycle school ${label}`]);
      await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,TRUE)', [yearId, orgId, '2026-2027', '2026-09-01', '2027-06-30']);
      const gradeId = key('grade');
      await pool.query('INSERT INTO grade_levels(id,organization_id,name) VALUES ($1,$2,$3)', [gradeId, orgId, 'Grade 8']);
      await pool.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [classroomId, orgId, gradeId, '8-A']);
      if (orgId === orgA) await pool.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)', [classA2, orgId, gradeId, '8-B']);
      const adminId = key('admin');
      const membershipId = key('mem');
      await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES ($1,$2,$3,$4,$5)', [adminId, orgId, `${adminId}@example.test`, 'Fixture administrator', 'ORG_ADMIN']);
      await pool.query('INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES ($1,$2,$3,$4,$5)', [membershipId, adminId, orgId, 'ORG_ADMIN', 'ACTIVE']);
      const admin = await repository.getUserById(adminId);
      assert.ok(admin);
      tokens.set(orgId, generateToken(admin, orgId, 'ORG_ADMIN', membershipId, 'ORGANIZATION'));
    }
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

  it('suspension removes student access while reactivation and probation reuse the remembered same-year enrollment', async () => {
    const student = await createStudent();
    const otherMembership = key('mem');
    await pool.query('INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES ($1,$2,$3,$4,$5)', [otherMembership, student.id, orgB, 'TEACHER', 'ACTIVE']);
    const otherBefore = (await pool.query('SELECT * FROM organization_memberships WHERE id=$1', [otherMembership])).rows;
    const globalUser = await repository.getUserById(student.id);
    assert.ok(globalUser);
    const teacherToken = generateToken(globalUser, orgB, 'TEACHER', otherMembership, 'ORGANIZATION');
    await transition(student, 'SUSPENDED');
    await assertCurrent(student, { sis: 'SUSPENDED', membership: 'SUSPENDED', classroom: classA, enrollment: 'SUSPENDED' });
    const blocked = await request('GET', `/students/${student.id}`, undefined, { token: student.token });
    assert.equal(blocked.status, 403, JSON.stringify(blocked.body));
    assert.equal((await request('GET', '/courses', undefined, { token: teacherToken })).status, 200);
    await transition(student, 'ACTIVE');
    await assertCurrent(student, { sis: 'ACTIVE', membership: 'ACTIVE', classroom: classA, enrollment: 'ACTIVE' });
    assert.equal((await request('GET', `/students/${student.id}`, undefined, { token: student.token })).status, 200);
    await transition(student, 'PROBATION');
    await assertCurrent(student, { sis: 'PROBATION', membership: 'ACTIVE', classroom: classA, enrollment: 'ACTIVE' });
    assert.deepEqual((await pool.query('SELECT * FROM organization_memberships WHERE id=$1', [otherMembership])).rows, otherBefore);
  });

  it('a status-only probation change preserves active annual placement after the current year changes', async () => {
    const student = await createStudent();
    const nextYear = key('newcurrent');
    const beforeEnrollment = (await pool.query('SELECT id,classroom_id,academic_year_id,status,enrolled_at FROM student_enrollments WHERE student_id=$1 AND organization_id=$2', [student.id, orgA])).rows;
    await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,TRUE)', [nextYear, orgA, '2027-2028', '2027-09-01', '2028-06-30']);
    await pool.query('UPDATE academic_years SET is_current=FALSE WHERE id=$1', [yearA]);
    try {
      await transition(student, 'PROBATION');
      await assertCurrent(student, { sis: 'PROBATION', membership: 'ACTIVE', classroom: classA, enrollment: 'ACTIVE' });
      assert.deepEqual((await pool.query('SELECT id,classroom_id,academic_year_id,status,enrolled_at FROM student_enrollments WHERE student_id=$1 AND organization_id=$2', [student.id, orgA])).rows, beforeEnrollment, 'changing lifecycle status must not perform an implicit promotion or replace admission history');
      const beforeRejectedPlacement = await snapshot(student.id);
      await assert.rejects(repository.transaction(async (_tx, query) => {
        await createStudentEnrollment(query, { organizationId: orgA, studentId: student.id, classroomId: classA2, academicYearId: nextYear });
      }, orgA), (error: unknown) => {
        const mapped = getStudentPersistenceError(error);
        return mapped?.code === 'ACTIVE_PLACEMENT_EXISTS' && mapped.status === 409;
      });
      assert.deepEqual(await snapshot(student.id), beforeRejectedPlacement, 'a second active year must not create enrollment, placement, or history writes');
    } finally {
      await pool.query('UPDATE academic_years SET is_current=FALSE WHERE id=$1', [nextYear]);
      await pool.query('UPDATE academic_years SET is_current=TRUE WHERE id=$1', [yearA]);
    }
  });

  it('terminal SIS states clear placement and preserve the annual enrollment classroom, year, and admission history', async (t) => {
    for (const terminal of ['WITHDRAWN', 'TRANSFERRED', 'GRADUATED']) {
      await t.test(terminal, async () => {
        const student = await createStudent();
        const beforeState = (await state(student.id))[0];
        await transition(student, terminal);
        await assertCurrent(student, { sis: terminal, membership: 'SUSPENDED', classroom: null, enrollment: terminal === 'GRADUATED' ? 'GRADUATED' : 'TRANSFERRED' });
        const stored = (await state(student.id))[0];
        assert.equal(stored.enrollment_classroom, classA);
        assert.equal(stored.academic_year_id, yearA);
        assert.deepEqual(stored.enrolled_at, beforeState.enrolled_at);
        assert.equal(stored.graduation_date, terminal === 'GRADUATED' ? '2026-10-12' : null);
        const beforeResume = await snapshot(student.id);
        const denied = await request('POST', `/students/${student.id}/status-transition`, { newStatus: 'ACTIVE', reason: 'Ambiguous terminal resume' });
        assert.equal(denied.status, 409, JSON.stringify(denied.body));
        assert.equal(denied.body.error, 'PLACEMENT_REQUIRED');
        assert.deepEqual(await snapshot(student.id), beforeResume);
      });
    }
  });

  it('implicit reactivation rejects missing current year, stale history, and ambiguous placement without auto-promotion', async (t) => {
    for (const fixture of ['missing', 'stale', 'ambiguous']) {
      await t.test(fixture, async () => {
        const student = await createStudent();
        await transition(student, 'SUSPENDED');
        let extraYear: string | undefined;
        if (fixture === 'missing') await pool.query('UPDATE academic_years SET is_current=FALSE WHERE id=$1', [yearA]);
        else {
          extraYear = key('fixtureyear');
          await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,$6)', [extraYear, orgA, 'Fixture alternate year', '2027-09-01', '2028-06-30', fixture === 'ambiguous']);
          if (fixture === 'stale') await pool.query('UPDATE student_enrollments SET academic_year_id=$1 WHERE student_id=$2 AND organization_id=$3', [extraYear, student.id, orgA]);
          else await pool.query('INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status) VALUES ($1,$2,$3,$4,$5,$6)', [key('ambiguous'), orgA, student.id, classA, extraYear, 'SUSPENDED']);
        }
        const beforeResume = await snapshot(student.id);
        try {
          const denied = await request('POST', `/students/${student.id}/status-transition`, { newStatus: 'ACTIVE', reason: 'No guessed placement' });
          assert.equal(denied.status, 409, JSON.stringify(denied.body));
          assert.equal(denied.body.error, 'PLACEMENT_REQUIRED');
          assert.deepEqual(await snapshot(student.id), beforeResume);
        } finally {
          if (fixture === 'missing') await pool.query('UPDATE academic_years SET is_current=TRUE WHERE id=$1', [yearA]);
          if (extraYear) await pool.query('UPDATE academic_years SET is_current=FALSE WHERE id=$1', [extraYear]);
        }
      });
    }
  });

  it('terminal reactivation requires explicit placement and allows an intentional unplaced active student', async () => {
    const placed = await createStudent();
    await transition(placed, 'WITHDRAWN');
    await transition(placed, 'ACTIVE', { classroomId: classA2, academicYearId: yearA });
    await assertCurrent(placed, { sis: 'ACTIVE', membership: 'ACTIVE', classroom: classA2, enrollment: 'ACTIVE' });
    const unplaced = await createStudent();
    await transition(unplaced, 'TRANSFERRED');
    await transition(unplaced, 'ACTIVE', { classroomId: null });
    await assertCurrent(unplaced, { sis: 'ACTIVE', membership: 'ACTIVE', classroom: null, enrollment: 'TRANSFERRED' });
    assert.equal((await state(unplaced.id))[0].enrollment_classroom, classA);
  });

  it('activation cannot enable a global inactive account or bypass pending/invited membership', async (t) => {
    for (const fixture of ['inactive-global', 'PENDING', 'INVITED']) {
      await t.test(fixture, async () => {
        const student = await createStudent();
        await transition(student, 'SUSPENDED');
        if (fixture === 'inactive-global') await pool.query('UPDATE users SET is_active=FALSE WHERE id=$1', [student.id]);
        else await pool.query('UPDATE organization_memberships SET status=$1 WHERE user_id=$2 AND organization_id=$3', [fixture, student.id, orgA]);
        const beforeResume = await snapshot(student.id);
        const denied = await request('POST', `/students/${student.id}/status-transition`, { newStatus: 'ACTIVE', reason: 'Invalid activation', classroomId: classA, academicYearId: yearA });
        assert.equal(denied.status, fixture === 'inactive-global' ? 409 : 400, JSON.stringify(denied.body));
        assert.equal(denied.body.error, fixture === 'inactive-global' ? 'INACTIVE_STUDENT_ACCOUNT' : 'INVALID_STUDENT_MEMBERSHIP');
        assert.deepEqual(await snapshot(student.id), beforeResume);
      });
    }
  });

  it('lifecycle and profile placement reject foreign classroom/year and another tenant student without writes', async (t) => {
    const student = await createStudent();
    await transition(student, 'SUSPENDED');
    const profileStudent = await createStudent();
    for (const method of ['POST', 'PUT'] as const) {
      for (const fixture of [
        { label: 'foreign classroom', classroomId: classB, academicYearId: yearA, error: 'INVALID_CLASSROOM' },
        { label: 'foreign year', classroomId: classA, academicYearId: yearB, error: 'INVALID_ACADEMIC_YEAR' },
      ]) {
        await t.test(`${method} ${fixture.label}`, async () => {
          const target = method === 'POST' ? student : profileStudent;
          const beforeWrite = await snapshot(target.id);
          const response = await request(method, `/students/${target.id}/${method === 'POST' ? 'status-transition' : 'profile'}`, { newStatus: 'ACTIVE', reason: 'Foreign placement', classroomId: fixture.classroomId, academicYearId: fixture.academicYearId });
          assert.equal(response.status, 400, JSON.stringify(response.body));
          assert.equal(response.body.error, fixture.error);
          assert.deepEqual(await snapshot(target.id), beforeWrite);
        });
      }
    }
    const foreignStudent = await createStudent(orgB);
    const beforeWrite = await snapshot(foreignStudent.id);
    for (const method of ['POST', 'PUT'] as const) {
      const response = await request(method, `/students/${foreignStudent.id}/${method === 'POST' ? 'status-transition' : 'profile'}`, { newStatus: 'ACTIVE', reason: 'Wrong tenant', classroomId: classA, academicYearId: yearA });
      assert.equal(response.status, 404, JSON.stringify(response.body));
      assert.equal(response.body.error, 'STUDENT_NOT_FOUND');
      assert.deepEqual(await snapshot(foreignStudent.id), beforeWrite);
    }
  });

  it('same-year profile transfer reuses enrollment and preserves durable before/after placement history after pool restart', async () => {
    const student = await createStudent();
    const beforeHistory = await snapshot(student.id);
    const response = await request('PUT', `/students/${student.id}/profile`, { classroomId: classA2, academicYearId: yearA });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    await assertCurrent(student, { sis: 'ACTIVE', membership: 'ACTIVE', classroom: classA2, enrollment: 'ACTIVE' });
    const saved = await snapshot(student.id);
    assert.equal(saved.enrollments.length, 1);
    assert.equal(saved.events.length, beforeHistory.events.length + 1);
    assert.equal(saved.audits.length, beforeHistory.audits.length + 1);
    const change = saved.audits.find((audit) => !beforeHistory.audits.some((previous) => previous.id === audit.id));
    assert.ok(change);
    assert.equal(change.details.studentId, student.id);
    assert.ok(change.details.before && change.details.after);
    assert.deepEqual(change.details.before.membership, { status: 'ACTIVE', classroomId: classA });
    assert.deepEqual(change.details.after.membership, { status: 'ACTIVE', classroomId: classA2 });
    assert.equal(change.details.before.record.id, saved.records[0].id);
    assert.equal(change.details.before.record.status, 'ACTIVE');
    assert.equal(change.details.after.record.status, 'ACTIVE');
    assert.equal(change.details.before.globalIsActive, true);
    assert.equal(change.details.after.globalIsActive, true);
    assert.equal(change.details.placementIntent, 'PLACED');
    const enrollmentSnapshot = (enrollments: Array<{ id: string; classroomId: string; academicYearId: string; status: string }>) => enrollments.map(({ id, classroomId, academicYearId, status }) => ({ id, classroomId, academicYearId, status }));
    assert.deepEqual(enrollmentSnapshot(change.details.before.enrollments), [{ id: student.enrollmentId, classroomId: classA, academicYearId: yearA, status: 'ACTIVE' }]);
    assert.deepEqual(enrollmentSnapshot(change.details.after.enrollments), [{ id: student.enrollmentId, classroomId: classA2, academicYearId: yearA, status: 'ACTIVE' }]);
    const event = saved.events.find((item) => item.id === change.details.lifecycleEventId);
    assert.ok(event, 'the audit snapshot must link to a durable lifecycle event');
    assert.equal(event.previous_status, 'ACTIVE');
    assert.equal(event.new_status, 'ACTIVE');
    await closePostgresPool();
    await pool.end();
    pool = new pg.Pool({ connectionString, max: 5 });
    repository = new PostgresIdentityRepository(() => pool);
    const coldBase = await startApp();
    const dossier = await request('GET', `/students/${student.id}/dossier`, undefined, { base: coldBase });
    assert.equal(dossier.status, 200, JSON.stringify(dossier.body));
    assert.equal(dossier.body.data.student.classroomId, classA2);
    assert.equal(dossier.body.data.enrollments[0].id, student.enrollmentId);
    assert.ok(dossier.body.data.lifecycleHistory.some((event: { id: string }) => event.id === change.details.lifecycleEventId));
    assert.ok(Array.isArray(dossier.body.data.placementHistory));
    const placement = dossier.body.data.placementHistory.find((entry: { id: string }) => entry.id === change.id);
    assert.ok(placement, 'the exact prior same-year classroom must remain visible in durable dossier history');
    assert.equal(placement.lifecycleEventId, event.id);
    assert.equal(placement.before.membership.classroomId, classA);
    assert.equal(placement.after.membership.classroomId, classA2);
    assert.deepEqual(enrollmentSnapshot(placement.before.enrollments), enrollmentSnapshot(change.details.before.enrollments));
    assert.deepEqual(enrollmentSnapshot(placement.after.enrollments), enrollmentSnapshot(change.details.after.enrollments));
    assert.deepEqual(await snapshot(student.id), saved);
  });

  it('concurrent placements and reactivations retain one canonical active annual enrollment', async () => {
    const student = await createStudent();
    const placements = await Promise.all([classA, classA2].map((classroomId) => request('PUT', `/students/${student.id}/profile`, { classroomId, academicYearId: yearA })));
    for (const response of placements) assert.equal(response.status, 200, JSON.stringify(response.body));
    let rows = await state(student.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].enrollment_id, student.enrollmentId);
    assert.equal(rows[0].enrollment_status, 'ACTIVE');
    assert.equal(rows[0].classroom_id, rows[0].enrollment_classroom);
    await transition(student, 'SUSPENDED');
    const reactivations = await Promise.all([classA, classA2].map((classroomId) => request('POST', `/students/${student.id}/status-transition`, { newStatus: 'ACTIVE', reason: 'Concurrent resume', classroomId, academicYearId: yearA })));
    for (const response of reactivations) assert.equal(response.status, 200, JSON.stringify(response.body));
    rows = await state(student.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].enrollment_id, student.enrollmentId);
    assert.equal(rows[0].membership_status, 'ACTIVE');
    assert.equal(rows[0].classroom_id, rows[0].enrollment_classroom);
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM student_enrollments WHERE student_id=$1 AND organization_id=$2 AND status='ACTIVE'", [student.id, orgA])).rows[0].count, 1);
  });

  it('a late durable audit failure rolls back record, membership, enrollment, event, and audit changes', async (t) => {
    const student = await createStudent();
    const beforeWrite = await snapshot(student.id);
    const updatedTables = new Set<string>();
    const trackedPool: IdentityPool = {
      query: pool.query.bind(pool),
      connect: async () => {
        const client = await pool.connect();
        const originalQuery = client.query.bind(client) as (...args: unknown[]) => Promise<pg.QueryResult>;
        t.mock.method(client, 'query', async (...args: unknown[]) => {
          const statement = typeof args[0] === 'string' ? args[0] : '';
          if (/^\s*INSERT INTO audit_logs\b/i.test(statement)) return originalQuery('SELECT make_date(2026,2,30)');
          const result = await originalQuery(...args);
          const table = /^\s*UPDATE (student_records|organization_memberships|student_enrollments)\b/i.exec(statement)?.[1];
          if (table && result.rowCount) updatedTables.add(table);
          return result;
        });
        return client;
      },
    };
    const failureBase = await startApp(new PostgresIdentityRepository(() => trackedPool));
    try {
      const response = await request('POST', `/students/${student.id}/status-transition`, { newStatus: 'SUSPENDED', reason: 'Rollback audit failure', effectiveDate: '2026-10-12' }, { base: failureBase });
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal(response.body.error, 'INVALID_DATE');
      assert.deepEqual([...updatedTables].sort(), ['organization_memberships', 'student_enrollments', 'student_records']);
    } finally {
      t.mock.restoreAll();
    }
    assert.deepEqual(await snapshot(student.id), beforeWrite);
    await assertCurrent(student, { sis: 'ACTIVE', membership: 'ACTIVE', classroom: classA, enrollment: 'ACTIVE' });
  });
});
