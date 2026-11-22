import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository, type IdentityConnection, type IdentityPool } from '../server/platform/identity/postgresRepository.ts';
import { createStudentEnrollment, createStudentRecord, getStudentPersistenceError } from '../server/platform/studentPersistence.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { emailService, type AccountSetupEmailParams } from '../server/platform/emailService.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing student enrollment integration tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL atomic student registration and enrollment', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let repository: PostgresIdentityRepository;
  let baseUrl = '';
  const servers: Server[] = [];
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, AUTH_SECRET: process.env.AUTH_SECRET, DATABASE_URL: process.env.DATABASE_URL };
  const suffix = randomUUID().replaceAll('-', '');
  const orgA = `student_a_${suffix}`;
  const orgB = `student_b_${suffix}`;
  const orgNoCurrent = `student_c_${suffix}`;
  const yearA = `year_a_${suffix}`;
  const yearB = `year_b_${suffix}`;
  const classA = `class_a_${suffix}`;
  const classA2 = `class_a2_${suffix}`;
  const classB = `class_b_${suffix}`;
  const classNoCurrent = `class_c_${suffix}`;
  const tokens = new Map<string, string>();
  const admins = new Map<string, string>();
  let fixtureNumber = 0;
  const key = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const studentBody = (extra: Record<string, unknown> = {}) => ({
    email: `student-${++fixtureNumber}-${suffix}@example.test`,
    fullName: `Fixture student ${fixtureNumber}`,
    nationalId: `national-${fixtureNumber}-${suffix}`,
    dateOfBirth: '2012-02-10', gender: 'FEMALE',
    emergencyContactName: 'Fixture guardian', emergencyContactPhone: '+966500000001',
    emergencyContactRelationship: 'GUARDIAN', admissionDate: '2026-09-01',
    classroomId: classA, academicYearId: yearA, ...extra,
  });

  async function startApp(repo = repository) {
    const app = await createApp({ identityRepository: repo });
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function request(method: 'GET' | 'POST' | 'PUT', route: string, body?: unknown, orgId = orgA, base = baseUrl) {
    const response = await fetch(`${base}${route}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.get(orgId)}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function counts() {
    const result = await pool.query(`SELECT
      (SELECT count(*)::integer FROM users) AS users,
      (SELECT count(*)::integer FROM organization_memberships) AS memberships,
      (SELECT count(*)::integer FROM student_records) AS records,
      (SELECT count(*)::integer FROM student_enrollments) AS enrollments`);
    return result.rows[0];
  }

  async function assertNoStudentWrite(input: { email: string }, beforeCount: Record<string, number>) {
    assert.deepEqual(await counts(), beforeCount, 'failed registration must roll back all four durable entities');
    assert.equal((await pool.query('SELECT id FROM users WHERE email=$1', [input.email])).rowCount, 0);
  }

  async function createStudent(extra: Record<string, unknown> = {}, orgId = orgA) {
    const input = studentBody(extra);
    const response = await request('POST', '/students', input, orgId);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.success, true);
    return { input, data: response.body.data, id: response.body.data.student.id as string };
  }

  async function assertDurableStudent(id: string, nationalId: string, classroomId = classA, academicYearId = yearA, orgId = orgA) {
    const result = await pool.query(`SELECT u.id,u.email,m.role,m.status AS membership_status,m.classroom_id AS membership_classroom,
      r.national_id,r.date_of_birth::text,e.classroom_id AS enrollment_classroom,e.academic_year_id
      FROM users u JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=$2
      JOIN student_records r ON r.student_id=u.id AND r.organization_id=$2
      JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id=$2
      WHERE u.id=$1`, [id, orgId]);
    assert.equal(result.rowCount, 1, 'user, membership, SIS record, and enrollment must all be durable');
    assert.equal(result.rows[0].role, 'STUDENT');
    assert.equal(result.rows[0].membership_status, 'ACTIVE');
    assert.equal(result.rows[0].membership_classroom, classroomId);
    assert.equal(result.rows[0].enrollment_classroom, classroomId);
    assert.equal(result.rows[0].academic_year_id, academicYearId);
    assert.equal(result.rows[0].national_id, nationalId);
    assert.equal(result.rows[0].date_of_birth, '2012-02-10');
    const detail = await request('GET', `/students/${id}`, undefined, orgId);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.student.classroomId, classroomId);
    assert.equal(detail.body.data.record.nationalId, nationalId);
    assert.equal(detail.body.data.record.dateOfBirth, '2012-02-10');
    assert.equal(detail.body.data.enrollments.length, 1);
    assert.equal(detail.body.data.enrollments[0].classroomId, classroomId);
    assert.equal(detail.body.data.enrollments[0].academicYearId, academicYearId);
    const directory = await request('GET', `/students?classroomId=${classroomId}`, undefined, orgId);
    assert.equal(directory.status, 200, JSON.stringify(directory.body));
    const item = directory.body.data.find((student: { id: string }) => student.id === id);
    assert.ok(item, 'the durable student must be visible in the classroom directory');
    assert.equal(item.nationalId, nationalId);
    assert.equal(item.classroomId, classroomId);
    assert.ok(item.classroomName);
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-student-enrollment-regression-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 5 });
    repository = new PostgresIdentityRepository(() => pool);
    // This destructive reset is restricted by the named loopback test DB guard above.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");
    for (const [orgId, label, current, yearId, classroomId] of [
      [orgA, 'a', true, yearA, classA], [orgB, 'b', true, yearB, classB],
      [orgNoCurrent, 'c', false, `year_c_${suffix}`, classNoCurrent],
    ] as const) {
      await pool.query('INSERT INTO organizations(id,slug,name) VALUES ($1,$2,$3)', [orgId, `enrollment-${label}-${suffix}`, `Fixture school ${label}`]);
      await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,$6)', [yearId, orgId, '2026-2027', '2026-09-01', '2027-06-30', current]);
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
      admins.set(orgId, adminId);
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

  it('issues setup only after SIS entities commit and preserves registration when delivery fails', async (t) => {
    let observedCommittedState = false;
    const delivery = t.mock.method(emailService, 'sendAccountSetupEmail', async (params: AccountSetupEmailParams) => {
      const state = await pool.query(`SELECT u.id FROM users u
        JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=$2
        JOIN student_records r ON r.student_id=u.id AND r.organization_id=$2
        JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id=$2
        JOIN password_reset_tokens p ON p.user_id=u.id
        WHERE u.email=$1`, [params.to, orgA]);
      observedCommittedState = state.rowCount === 1;
      return { success: false, error: 'ISOLATED_DELIVERY_FAILURE' };
    });
    try {
      const input = studentBody();
      const result = await request('POST', '/students', input);
      assert.equal(result.status, 201, JSON.stringify(result.body));
      assert.equal(result.body.setupDelivery, 'FAILED');
      assert.equal(result.body.data.student.credentialStatus, 'SETUP_REQUIRED');
      assert.equal(observedCommittedState, true, 'a separate connection must see committed entities before email');
      assert.equal(delivery.mock.callCount(), 1);
      await assertDurableStudent(result.body.data.student.id, input.nationalId);
    } finally { delivery.mock.restore(); }
  });

  it('rejected SIS registration never sends setup mail', async (t) => {
    const delivery = t.mock.method(emailService, 'sendAccountSetupEmail', async () => ({ success: true }));
    try {
      const input = studentBody({ classroomId: classB });
      const beforeCount = await counts();
      const result = await request('POST', '/students', input);
      assert.equal(result.status, 400);
      assert.equal(delivery.mock.callCount(), 0);
      await assertNoStudentWrite(input, beforeCount);
    } finally { delivery.mock.restore(); }
  });

  it('POST persists all four student entities and directory/detail read them after a pool restart', async () => {
    const beforeCount = await counts();
    const student = await createStudent();
    const afterCount = await counts();
    for (const table of ['users', 'memberships', 'records', 'enrollments']) assert.equal(afterCount[table], beforeCount[table] + 1);
    assert.equal(student.data.record.studentId, student.id);
    assert.equal(student.data.enrollment.studentId, student.id);
    await closePostgresPool();
    await assertDurableStudent(student.id, student.input.nationalId);
    assert.equal((await pool.query('SELECT nationality FROM student_records WHERE student_id=$1 AND organization_id=$2', [student.id, orgA])).rows[0].nationality, null);
    assert.equal(student.data.record.nationality, undefined, 'registration must not invent a nationality');
    const dossier = await request('GET', `/students/${student.id}/dossier`);
    assert.equal(dossier.status, 200, JSON.stringify(dossier.body));
    assert.equal(dossier.body.data.student.id, student.id);
    assert.equal(dossier.body.data.record.nationalId, student.input.nationalId);
    assert.equal(dossier.body.data.record.nationality, undefined);
    assert.equal(dossier.body.data.enrollments.length, 1);
    assert.equal(dossier.body.data.currentEnrollment.classroomId, classA);
    assert.equal(dossier.body.data.currentEnrollment.academicYearId, yearA);
  });

  it('registration without classroom or academic year persists identity, membership, and SIS without an enrollment', async (t) => {
    for (const optionalId of [undefined, '']) {
      await t.test(optionalId === undefined ? 'omitted optional IDs' : 'browser form empty optional IDs', async () => {
        const beforeCount = await counts();
        const student = await createStudent({ classroomId: optionalId, academicYearId: optionalId });
        const afterCount = await counts();
        for (const table of ['users', 'memberships', 'records']) assert.equal(afterCount[table], beforeCount[table] + 1);
        assert.equal(afterCount.enrollments, beforeCount.enrollments);
        assert.equal(student.data.enrollment, undefined);
        const stored = await pool.query(`SELECT m.classroom_id,r.national_id FROM organization_memberships m
          JOIN student_records r ON r.student_id=m.user_id AND r.organization_id=m.organization_id
          WHERE m.user_id=$1 AND m.organization_id=$2`, [student.id, orgA]);
        assert.deepEqual(stored.rows, [{ classroom_id: null, national_id: student.input.nationalId }]);
        const detail = await request('GET', `/students/${student.id}`);
        assert.equal(detail.status, 200, JSON.stringify(detail.body));
        assert.equal(detail.body.data.student.classroomId, undefined);
        assert.equal(detail.body.data.record.nationalId, student.input.nationalId);
        assert.deepEqual(detail.body.data.enrollments, []);
      });
    }
  });

  it('POST without an explicit year uses the durable current academic year', async (t) => {
    for (const academicYearId of [undefined, '']) {
      await t.test(academicYearId === undefined ? 'omitted year' : 'browser form empty year', async () => {
        const student = await createStudent({ academicYearId });
        assert.equal(student.data.enrollment.academicYearId, yearA);
        await assertDurableStudent(student.id, student.input.nationalId);
      });
    }
  });

  it('missing or cross-tenant enrollment references return 400 without any identity or SIS writes', async (t) => {
    for (const fixture of [
      { label: 'missing classroom', extra: { classroomId: undefined }, org: orgA, error: 'INVALID_CLASSROOM' },
      { label: 'unknown classroom', extra: { classroomId: key('missing') }, org: orgA, error: 'INVALID_CLASSROOM' },
      { label: 'another tenant classroom', extra: { classroomId: classB }, org: orgA, error: 'INVALID_CLASSROOM' },
      { label: 'another tenant academic year', extra: { academicYearId: yearB }, org: orgA, error: 'INVALID_ACADEMIC_YEAR' },
      { label: 'unknown academic year', extra: { academicYearId: key('missing') }, org: orgA, error: 'INVALID_ACADEMIC_YEAR' },
      { label: 'no current academic year', extra: { classroomId: classNoCurrent, academicYearId: undefined }, org: orgNoCurrent, error: 'INVALID_ACADEMIC_YEAR' },
    ]) {
      await t.test(fixture.label, async () => {
        const input = studentBody(fixture.extra);
        const beforeCount = await counts();
        const response = await request('POST', '/students', input, fixture.org);
        assert.equal(response.status, 400, JSON.stringify(response.body));
        assert.equal(response.body.error, fixture.error);
        await assertNoStudentWrite(input, beforeCount);
      });
    }
  });

  it('national IDs are unique within the school while the same national ID is allowed in another tenant', async () => {
    const original = await createStudent();
    const duplicate = studentBody({ nationalId: original.input.nationalId });
    const beforeCount = await counts();
    const denied = await request('POST', '/students', duplicate);
    assert.equal(denied.status, 400, JSON.stringify(denied.body));
    assert.equal(denied.body.error, 'NATIONAL_ID_EXISTS');
    await assertNoStudentWrite(duplicate, beforeCount);
    const elsewhere = await createStudent({ nationalId: original.input.nationalId, classroomId: classB, academicYearId: yearB }, orgB);
    await assertDurableStudent(elsewhere.id, original.input.nationalId, classB, yearB, orgB);
  });

  it('a real PostgreSQL SIS date failure after identity insertion rolls back user, membership, record, and enrollment', async (t) => {
    let insertedStudentId: string | undefined;
    let insertedMembershipId: string | undefined;
    const trackedPool: IdentityPool = {
      query: pool.query.bind(pool),
      connect: async () => {
        const client = await pool.connect();
        const originalQuery = client.query.bind(client) as (...args: unknown[]) => Promise<pg.QueryResult>;
        t.mock.method(client, 'query', async (...args: unknown[]) => {
          const statement = typeof args[0] === 'string' ? args[0] : '';
          const result = await originalQuery(...args);
          if (/^\s*INSERT INTO users\b/i.test(statement)) insertedStudentId = result.rows[0]?.id;
          if (/^\s*INSERT INTO organization_memberships\b/i.test(statement)) insertedMembershipId = result.rows[0]?.id;
          return result;
        });
        return client;
      },
    };
    const failureBase = await startApp(new PostgresIdentityRepository(() => trackedPool));
    // The format is accepted by the route, but PostgreSQL rejects this impossible calendar date with 22008.
    const input = studentBody({ dateOfBirth: '2026-02-30' });
    const beforeCount = await counts();
    try {
      const response = await request('POST', '/students', input, orgA, failureBase);
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal(response.body.error, 'INVALID_DATE');
      assert.ok(insertedStudentId, 'identity INSERT must actually finish before the SIS failure');
      assert.ok(insertedMembershipId, 'membership INSERT must actually finish before the SIS failure');
    } finally {
      t.mock.restoreAll();
    }
    await assertNoStudentWrite(input, beforeCount);
    assert.equal((await pool.query('SELECT id FROM organization_memberships WHERE user_id=$1', [insertedStudentId])).rowCount, 0);
  });

  it('an enrollment constraint failure after all four INSERTs rolls back the entire registration', async (t) => {
    const inserted = new Map<string, string>();
    const trackedPool: IdentityPool = {
      query: pool.query.bind(pool),
      connect: async () => {
        const client = await pool.connect();
        const originalQuery = client.query.bind(client) as (...args: unknown[]) => Promise<pg.QueryResult>;
        t.mock.method(client, 'query', async (...args: unknown[]) => {
          const statement = typeof args[0] === 'string' ? args[0] : '';
          const result = await originalQuery(...args);
          const table = /^\s*INSERT INTO (users|organization_memberships|student_records|student_enrollments)\b/i.exec(statement)?.[1];
          if (table) inserted.set(table, result.rows[0].id);
          if (table === 'student_enrollments') {
            assert.ok(Array.isArray(args[1]));
            // Use a new row ID so the second real INSERT hits the student/year constraint, not the primary key.
            const duplicateArgs = [...args];
            duplicateArgs[1] = [key('duplicate'), ...args[1].slice(1)];
            await originalQuery(...duplicateArgs);
          }
          return result;
        });
        return client;
      },
    };
    const failureBase = await startApp(new PostgresIdentityRepository(() => trackedPool));
    const input = studentBody();
    const beforeCount = await counts();
    try {
      const response = await request('POST', '/students', input, orgA, failureBase);
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.equal(response.body.error, 'ENROLLMENT_EXISTS');
      assert.deepEqual([...inserted.keys()].sort(), ['organization_memberships', 'student_enrollments', 'student_records', 'users']);
    } finally {
      t.mock.restoreAll();
    }
    await assertNoStudentWrite(input, beforeCount);
    const studentId = inserted.get('users');
    for (const table of ['organization_memberships', 'student_records', 'student_enrollments']) {
      const keyColumn = table === 'organization_memberships' ? 'user_id' : 'student_id';
      assert.equal((await pool.query(`SELECT id FROM ${table} WHERE ${keyColumn}=$1`, [studentId])).rowCount, 0);
    }
  });

  it('an existing universal identity is invited without creating school membership, SIS record, or enrollment', async () => {
    const input = studentBody();
    const globalId = key('global');
    await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES ($1,NULL,$2,$3,$4)', [globalId, input.email, 'Existing universal identity', 'PENDING']);
    const beforeCount = await counts();
    const response = await request('POST', '/students', input);
    assert.equal(response.status, 202, JSON.stringify(response.body));
    assert.equal(response.body.data.status, 'INVITED');
    assert.deepEqual(await counts(), beforeCount);
    assert.equal((await pool.query('SELECT id FROM invitations WHERE organization_id=$1 AND email=$2', [orgA, input.email])).rowCount, 1);
    assert.equal(await repository.getMembership(globalId, orgA), undefined);
    assert.equal((await repository.getUserById(globalId))?.role, 'PENDING');
  });


  it('completes an accepted existing-account invitation through profile editing and persists after restart', async () => {
    const input = studentBody();
    const globalId = key('accepted_global');
    // Existing-account invitation acceptance requires verified email ownership.
    await pool.query('INSERT INTO users(id,organization_id,email,full_name,role,email_verified) VALUES ($1,NULL,$2,$3,$4,TRUE)',
      [globalId, input.email, 'Verified account name', 'PENDING']);
    const invite = await request('POST', '/students', input);
    assert.equal(invite.status, 202, JSON.stringify(invite.body));
    const globalUser = await repository.getUserById(globalId);
    assert.ok(globalUser);
    const joinResponse = await fetch(baseUrl + '/auth/join-school', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + generateToken(globalUser, undefined, undefined, undefined, 'PERSONAL') },
      body: JSON.stringify({ inviteCode: invite.body.data.inviteCode }),
    });
    assert.equal(joinResponse.status, 200, JSON.stringify(await joinResponse.json()));
    assert.equal((await repository.getMembership(globalId, orgA))?.role, 'STUDENT');
    assert.equal((await pool.query('SELECT id FROM student_records WHERE student_id=$1', [globalId])).rowCount, 0);
    const beforeCount = await counts();
    const incomplete = await request('PUT', '/students/' + globalId + '/profile', { medicalConditions: 'Only optional data' });
    assert.equal(incomplete.status, 400);
    assert.equal(incomplete.body.error, 'STUDENT_RECORD_REQUIRED');
    assert.deepEqual(await counts(), beforeCount);
    const fields = {
      nationalId: input.nationalId, dateOfBirth: input.dateOfBirth, gender: input.gender,
      emergencyContactName: input.emergencyContactName, emergencyContactPhone: input.emergencyContactPhone,
      classroomId: classA, academicYearId: yearA,
    };
    const invalidPlacement = await request('PUT', '/students/' + globalId + '/profile', { ...fields, classroomId: classB });
    assert.equal(invalidPlacement.status, 400, JSON.stringify(invalidPlacement.body));
    assert.deepEqual(await counts(), beforeCount, 'failed placement must roll back the newly created SIS record');
    assert.equal((await repository.getMembership(globalId, orgA))?.classroomId, classA);
    const saved = await request('PUT', '/students/' + globalId + '/profile', fields);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const afterCount = await counts();
    assert.equal(afterCount.users, beforeCount.users);
    assert.equal(afterCount.memberships, beforeCount.memberships);
    assert.equal(afterCount.records, beforeCount.records + 1);
    assert.equal(afterCount.enrollments, beforeCount.enrollments + 1);
    assert.equal((await repository.getUserById(globalId))?.fullName, 'Verified account name');
    assert.equal((await repository.getUserById(globalId))?.role, 'PENDING');
    const denied = await request('PUT', '/students/' + globalId + '/profile', fields, orgB);
    assert.equal(denied.status, 404);
    assert.deepEqual(await counts(), afterCount);
    await closePostgresPool();
    await pool.end();
    pool = new pg.Pool({ connectionString, max: 5 });
    repository = new PostgresIdentityRepository(() => pool);
    baseUrl = await startApp(repository);
    await assertDurableStudent(globalId, input.nationalId);
  });

  it('the membership classroom appears in contextual identity and the existing attendance roster API', async () => {
    const student = await createStudent();
    // A universal user's legacy classroom must not override the authoritative school membership.
    await pool.query('UPDATE users SET classroom_id=NULL WHERE id=$1', [student.id]);
    const contextual = await repository.getUserById(student.id, orgA);
    assert.equal(contextual?.classroomId, classA);
    await assertDurableStudent(student.id, student.input.nationalId);
    const sessionId = key('session');
    await pool.query('INSERT INTO attendance_sessions(id,organization_id,classroom_id,date,status,opened_by) VALUES ($1,$2,$3,$4,$5,$6)', [sessionId, orgA, classA, '2026-10-12', 'OPEN', admins.get(orgA)]);
    const attendance = await request('GET', `/attendance/sessions/${sessionId}`);
    assert.equal(attendance.status, 200, JSON.stringify(attendance.body));
    assert.ok(attendance.body.data.roster.some((item: { studentId: string }) => item.studentId === student.id));
  });

  it('profile updates atomically keep the record, membership classroom, and active enrollment consistent', async () => {
    const student = await createStudent();
    const nextNationalId = `updated-${suffix}-${++fixtureNumber}`;
    const response = await request('PUT', `/students/${student.id}/profile`, { nationalId: nextNationalId, classroomId: classA2, studentIdNumber: 'CLASS-8B-001', medicalConditions: 'Fixture condition' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    await assertDurableStudent(student.id, nextNationalId, classA2);
    const stored = await pool.query('SELECT m.student_id_number,r.medical_conditions FROM organization_memberships m JOIN student_records r ON r.student_id=m.user_id AND r.organization_id=m.organization_id WHERE m.user_id=$1 AND m.organization_id=$2', [student.id, orgA]);
    assert.equal(stored.rows[0].student_id_number, 'CLASS-8B-001');
    assert.equal(stored.rows[0].medical_conditions, 'Fixture condition');
    const conflict = await createStudent();
    const denied = await request('PUT', `/students/${student.id}/profile`, { nationalId: conflict.input.nationalId, classroomId: classA, studentIdNumber: 'REJECTED-NUMBER', medicalConditions: 'Rejected condition' });
    assert.equal(denied.status, 400, JSON.stringify(denied.body));
    assert.equal(denied.body.error, 'NATIONAL_ID_EXISTS');
    await assertDurableStudent(student.id, nextNationalId, classA2);
    const unchanged = await pool.query('SELECT m.student_id_number,r.medical_conditions FROM organization_memberships m JOIN student_records r ON r.student_id=m.user_id AND r.organization_id=m.organization_id WHERE m.user_id=$1 AND m.organization_id=$2', [student.id, orgA]);
    assert.deepEqual(unchanged.rows, stored.rows, 'rejected profile updates must not partially change membership or SIS fields');
    const badDate = await request('PUT', `/students/${student.id}/profile`, { dateOfBirth: '2026-02-30', classroomId: classA, studentIdNumber: 'REJECTED-NUMBER', medicalConditions: 'Rejected condition' });
    assert.equal(badDate.status, 400, JSON.stringify(badDate.body));
    assert.equal(badDate.body.error, 'INVALID_DATE');
    await assertDurableStudent(student.id, nextNationalId, classA2);
    const afterFailure = await pool.query('SELECT m.student_id_number,r.medical_conditions FROM organization_memberships m JOIN student_records r ON r.student_id=m.user_id AND r.organization_id=m.organization_id WHERE m.user_id=$1 AND m.organization_id=$2', [student.id, orgA]);
    assert.deepEqual(afterFailure.rows, stored.rows, 'database errors must roll back membership and SIS edits together');
  });

  it('classroom changes preserve historical enrollment classrooms and clearing placement transfers active enrollment', async () => {
    const student = await createStudent();
    const oldYearId = key('oldyear');
    await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,FALSE)', [oldYearId, orgA, '2025-2026', '2025-09-01', '2026-06-30']);
    await pool.query('INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status) VALUES ($1,$2,$3,$4,$5,$6)', [key('historical'), orgA, student.id, classA, oldYearId, 'ACTIVE']);
    const moved = await request('PUT', `/students/${student.id}/profile`, { classroomId: classA2, academicYearId: yearA });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const history = await pool.query('SELECT classroom_id,status FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 AND academic_year_id=$3', [orgA, student.id, oldYearId]);
    assert.deepEqual(history.rows, [{ classroom_id: classA, status: 'TRANSFERRED' }]);
    const placement = await pool.query('SELECT classroom_id,status FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 AND academic_year_id=$3', [orgA, student.id, yearA]);
    assert.deepEqual(placement.rows, [{ classroom_id: classA2, status: 'ACTIVE' }]);
    assert.equal((await repository.getUserById(student.id, orgA))?.classroomId, classA2);
    const cleared = await request('PUT', `/students/${student.id}/profile`, { classroomId: null });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.equal((await repository.getUserById(student.id, orgA))?.classroomId, undefined);
    const enrollmentRows = await pool.query('SELECT classroom_id,status FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 ORDER BY academic_year_id', [orgA, student.id]);
    assert.equal(enrollmentRows.rowCount, 2);
    assert.ok(enrollmentRows.rows.every((row) => row.status === 'TRANSFERRED'));
    assert.ok(enrollmentRows.rows.some((row) => row.classroom_id === classA));
    assert.ok(enrollmentRows.rows.some((row) => row.classroom_id === classA2));
    const detail = await request('GET', `/students/${student.id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.student.classroomId, undefined);
    assert.equal(detail.body.data.record.nationalId, student.input.nationalId);
  });

  it('withdrawal clears placement and explicit reactivation reuses the annual enrollment', async () => {
    const student = await createStudent();
    const state = async () => (await pool.query(`SELECT r.status AS record_status,m.status AS membership_status,
      m.classroom_id,e.status AS enrollment_status,e.classroom_id AS enrollment_classroom
      FROM student_records r JOIN organization_memberships m ON m.user_id=r.student_id AND m.organization_id=r.organization_id
      JOIN student_enrollments e ON e.student_id=r.student_id AND e.organization_id=r.organization_id
      WHERE r.student_id=$1 AND r.organization_id=$2`, [student.id, orgA])).rows[0];
    const withdrawn = await request('POST', `/students/${student.id}/status-transition`, { newStatus: 'WITHDRAWN', reason: 'Fixture withdrawal', effectiveDate: '2026-10-12' });
    assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
    assert.deepEqual(await state(), { record_status: 'WITHDRAWN', membership_status: 'SUSPENDED', classroom_id: null, enrollment_status: 'TRANSFERRED', enrollment_classroom: classA });
    assert.equal((await repository.getUserById(student.id, orgA))?.isActive, false);
    const active = await request('POST', `/students/${student.id}/status-transition`, { newStatus: 'ACTIVE', reason: 'Fixture reactivation', effectiveDate: '2026-10-13', classroomId: classA, academicYearId: yearA });
    assert.equal(active.status, 200, JSON.stringify(active.body));
    assert.deepEqual(await state(), { record_status: 'ACTIVE', membership_status: 'ACTIVE', classroom_id: classA, enrollment_status: 'ACTIVE', enrollment_classroom: classA });
    assert.equal((await repository.getUserById(student.id, orgA))?.isActive, true);
    const placed = await request('PUT', `/students/${student.id}/profile`, { classroomId: classA2, academicYearId: yearA });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    assert.deepEqual(await state(), { record_status: 'ACTIVE', membership_status: 'ACTIVE', classroom_id: classA2, enrollment_status: 'ACTIVE', enrollment_classroom: classA2 });
    await assertDurableStudent(student.id, student.input.nationalId, classA2);
  });

  it('promotion saves a new year and rolls back earlier students when a later student already has the target enrollment', async () => {
    const nextYear = key('nextyear');
    await pool.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,FALSE)', [nextYear, orgA, '2027-2028', '2027-09-01', '2028-06-30']);
    const student = await createStudent();
    const beforeCount = await counts();
    const promoted = await request('POST', '/students/promote-batch', { studentIds: [student.id], targetClassroomId: classA2, targetAcademicYearId: nextYear, reason: 'Fixture promotion' });
    assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
    assert.equal(promoted.body.data.promotedCount, 1);
    assert.deepEqual(promoted.body.data.studentIds, [student.id]);
    assert.equal((await counts()).enrollments, beforeCount.enrollments + 1);
    assert.equal((await repository.getUserById(student.id, orgA))?.classroomId, classA2);
    const enrollments = await pool.query('SELECT classroom_id,academic_year_id,status FROM student_enrollments WHERE organization_id=$1 AND student_id=$2', [orgA, student.id]);
    assert.equal(enrollments.rowCount, 2);
    assert.deepEqual(enrollments.rows.find((row) => row.academic_year_id === yearA), { classroom_id: classA, academic_year_id: yearA, status: 'GRADUATED' });
    assert.deepEqual(enrollments.rows.find((row) => row.academic_year_id === nextYear), { classroom_id: classA2, academic_year_id: nextYear, status: 'ACTIVE' });
    const detail = await request('GET', `/students/${student.id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.enrollments.length, 2);
    assert.equal(detail.body.data.record.status, 'ACTIVE');
    assert.equal(detail.body.data.record.statusReason, 'Fixture promotion');
    const first = await createStudent();
    const alreadyPlaced = await createStudent({ classroomId: classA2, academicYearId: nextYear });
    const batchBefore = await counts();
    const rejected = await request('POST', '/students/promote-batch', { studentIds: [first.id, alreadyPlaced.id], targetClassroomId: classA2, targetAcademicYearId: nextYear, reason: 'Rejected whole batch' });
    assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
    assert.equal(rejected.body.error, 'ENROLLMENT_EXISTS');
    assert.deepEqual(await counts(), batchBefore);
    await assertDurableStudent(first.id, first.input.nationalId);
    await assertDurableStudent(alreadyPlaced.id, alreadyPlaced.input.nationalId, classA2, nextYear);
    const firstRecord = await request('GET', `/students/${first.id}`);
    assert.equal(firstRecord.body.data.record.statusReason, undefined, 'the first student record change must roll back with the later conflict');
    assert.equal(firstRecord.body.data.enrollments[0].status, 'ACTIVE');
  });

  it('a second student/year enrollment is rejected by the actual PostgreSQL unique constraint', async () => {
    const student = await createStudent();
    const beforeCount = await counts();
    await assert.rejects(repository.transaction(async (_tx, query) => {
      assert.ok(query);
      await createStudentEnrollment(query, { organizationId: orgA, studentId: student.id, classroomId: classA2, academicYearId: yearA });
    }, orgA), (error: unknown) => {
      const mapped = getStudentPersistenceError(error);
      return mapped?.code === 'ENROLLMENT_EXISTS' && mapped.status === 409;
    });
    assert.deepEqual(await counts(), beforeCount);
    await assertDurableStudent(student.id, student.input.nationalId);
    const denied = await request('POST', '/students/promote-batch', { studentIds: [student.id], targetClassroomId: classA2, targetAcademicYearId: yearA, reason: 'Duplicate year regression' });
    assert.equal(denied.status, 409, JSON.stringify(denied.body));
    assert.equal(denied.body.error, 'ENROLLMENT_EXISTS');
    assert.deepEqual(await counts(), beforeCount);
    await assertDurableStudent(student.id, student.input.nationalId);
  });

  it('nested identity/SIS work uses one backend and one BEGIN, and a captured query capability expires after commit', async (t) => {
    let beginCount = 0;
    const trackedPool: IdentityPool = {
      query: pool.query.bind(pool),
      connect: async () => {
        const client = await pool.connect();
        const originalQuery = client.query.bind(client) as (...args: unknown[]) => Promise<pg.QueryResult>;
        t.mock.method(client, 'query', async (...args: unknown[]) => {
          if (typeof args[0] === 'string' && /^BEGIN\b/i.test(args[0])) beginCount++;
          return originalQuery(...args);
        });
        return client;
      },
    };
    const repo = new PostgresIdentityRepository(() => trackedPool);
    let captured: IdentityConnection | undefined;
    let nestedCaptured: IdentityConnection | undefined;
    let capturedRepository: PostgresIdentityRepository | undefined;
    try {
      await repo.transaction(async (tx, query) => {
        assert.ok(query);
        captured = query;
        capturedRepository = tx;
        const outerPid = (await query.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        const created = await tx.createUser({ organizationId: orgA, email: `nested-${suffix}@example.test`, fullName: 'Nested transaction fixture', role: 'STUDENT', classroomId: classA, isActive: true });
        assert.ok(created.id);
        await tx.transaction(async (_nestedTx, nestedQuery) => {
          assert.ok(nestedQuery);
          nestedCaptured = nestedQuery;
          assert.equal((await nestedQuery.query('SELECT pg_backend_pid() AS pid')).rows[0].pid, outerPid);
          await createStudentRecord(nestedQuery, { organizationId: orgA, studentId: created.id, nationalId: `nested-${suffix}`, dateOfBirth: '2012-02-10', gender: 'FEMALE', admissionDate: '2026-09-01', emergencyContactName: 'Fixture guardian', emergencyContactPhone: '+966500000002', emergencyContactRelationship: 'GUARDIAN' });
          await createStudentEnrollment(nestedQuery, { organizationId: orgA, studentId: created.id, classroomId: classA, academicYearId: yearA });
          assert.equal((await nestedQuery.query('SELECT pg_backend_pid() AS pid')).rows[0].pid, outerPid);
        });
        await assert.rejects(async () => nestedCaptured!.query('SELECT 1'), /IDENTITY_TRANSACTION_CLOSED/);
        assert.equal((await query.query('SELECT pg_backend_pid() AS pid')).rows[0].pid, outerPid);
      });
      assert.equal(beginCount, 1, 'nested identity writes must share the outer transaction');
      assert.ok(captured && nestedCaptured);
      await assert.rejects(async () => captured!.query('SELECT 1'), /IDENTITY_TRANSACTION_CLOSED/);
      await assert.rejects(async () => nestedCaptured!.query('SELECT 1'), /IDENTITY_TRANSACTION_CLOSED/);
      await assert.rejects(async () => capturedRepository!.getUserById(admins.get(orgA)!), /IDENTITY_TRANSACTION_CLOSED/);
    } finally {
      t.mock.restoreAll();
    }
  });
});
