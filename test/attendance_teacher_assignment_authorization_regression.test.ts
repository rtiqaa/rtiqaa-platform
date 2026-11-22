import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { generateToken } from '../server/platform/auth.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Attendance Blocker #2 — Teacher classroom authorization consistency via teacher_assignments', () => {
  let pglite: PGlite;
  let server: Server | undefined;
  let baseUrl: string;

  let orgAId: string;
  let orgBId: string;
  let yearAId: string;
  let otherYearAId: string;
  let classroomAId: string;
  let classroomA2Id: string;
  let subjectAId: string;
  let studentAId: string;
  let sessionAId: string;

  let adminAToken: string;
  let superAdminToken: string;
  let teacherAToken: string;
  let teacherBToken: string;
  let teacherOrgBToken: string;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_att_b2';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    // Apply 001..004 only (do NOT run migration 005)
    await pglite.exec(stripExt(fs.readFileSync('src/db/schema.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/002_universal_identity_and_sis.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/003_durable_identity.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/004_attendance_session_notes.sql', 'utf8')));
    for (const version of [
      '001_initial_schema',
      '002_universal_identity_and_sis',
      '003_durable_identity',
      '004_attendance_session_notes',
    ]) {
      await pglite.query('INSERT INTO _schema_migrations(version) VALUES ($1)', [version]);
    }

    const runQuery = async (text: string, params?: unknown[]) => {
      const normalized = text.trim().toUpperCase();
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        await pglite.exec(normalized);
        return { rows: [], rowCount: 0 };
      }
      const res = await pglite.query(text, params);
      return { rows: res.rows, rowCount: res.rows.length || (res as any).affectedRows || 0 };
    };

    (pg.Pool.prototype as any).query = function (text: string, params?: unknown[]) {
      return runQuery(text, params);
    };
    (pg.Pool.prototype as any).connect = async function () {
      return {
        query: (text: string, params?: unknown[]) => runQuery(text, params),
        release: () => {},
      };
    };
    (pg.Pool.prototype as any).end = async function () {};

    db.resetData();
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_attendance_blocker2';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be active');

    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // 1. Create Organization A and Organization B
    const schoolARes = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'School A',
        slug: `school-a-${suffix}`,
        adminName: 'Admin A',
        adminEmail: `admin-a-${suffix}@example.test`,
        password: 'Password2026!',
        countryCode: 'SA',
      }),
    });
    assert.equal(schoolARes.status, 200);
    const schoolA = await schoolARes.json();
    orgAId = schoolA.organization.id as string;
    adminAToken = schoolA.token as string;

    const schoolBRes = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'School B',
        slug: `school-b-${suffix}`,
        adminName: 'Admin B',
        adminEmail: `admin-b-${suffix}@example.test`,
        password: 'Password2026!',
        countryCode: 'SA',
      }),
    });
    assert.equal(schoolBRes.status, 200);
    const schoolB = await schoolBRes.json();
    orgBId = schoolB.organization.id as string;

    // 2. Academic Year, Grade Level, Classrooms, Subject in Organization A (NO course row!)
    const yearRes = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({ name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true }),
    });
    assert.equal(yearRes.status, 201);
    yearAId = ((await yearRes.json()).data as any).id;

    const otherYearRes = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({ name: '2025-2026', startDate: '2025-09-01', endDate: '2026-06-30', isCurrent: false }),
    });
    assert.equal(otherYearRes.status, 201);
    otherYearAId = ((await otherYearRes.json()).data as any).id;

    const gradeRes = await fetch(`${baseUrl}/academic/grades`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({ name: 'الصف الأول الثانوي', sequenceOrder: 10 }),
    });
    assert.equal(gradeRes.status, 201);
    const gradeAId = ((await gradeRes.json()).data as any).id;

    const classARes = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({ gradeLevelId: gradeAId, name: '10-A', capacity: 30 }),
    });
    assert.equal(classARes.status, 201);
    classroomAId = ((await classARes.json()).data as any).id;

    const classA2Res = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({ gradeLevelId: gradeAId, name: '10-B', capacity: 30 }),
    });
    assert.equal(classA2Res.status, 201);
    classroomA2Id = ((await classA2Res.json()).data as any).id;

    const subjectRes = await fetch(`${baseUrl}/academic/subjects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({ name: 'الرياضيات', code: `MATH-${suffix.slice(0, 4).toUpperCase()}` }),
    });
    assert.equal(subjectRes.status, 201);
    subjectAId = ((await subjectRes.json()).data as any).id;

    // 3. Create Teacher A (with ACTIVE membership and valid teacher_assignment, NO courses row)
    const teacherAId = `user_teacher_a_${suffix}`;
    const teacherAMemberId = `mem_teacher_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, $2, $3, $4, 'TEACHER', TRUE)`,
      [teacherAId, orgAId, `teacher-a-${suffix}@example.test`, 'Teacher A (Assigned)'],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [teacherAMemberId, teacherAId, orgAId],
    );
    const nowIso = new Date().toISOString();
    teacherAToken = generateToken(
      { id: teacherAId, organizationId: orgAId, email: `teacher-a-${suffix}@example.test`, fullName: 'Teacher A (Assigned)', role: 'TEACHER', isActive: true, createdAt: nowIso, updatedAt: nowIso },
      orgAId,
      'TEACHER',
      teacherAMemberId,
      'ORGANIZATION',
    );

    // Assign Teacher A to Classroom A via official POST /api/v1/academic/teacher-assignments without any courseId
    const assignRes = await fetch(`${baseUrl}/academic/teacher-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminAToken}` },
      body: JSON.stringify({
        teacherId: teacherAId,
        subjectId: subjectAId,
        classroomId: classroomAId,
        academicYearId: yearAId,
        role: 'PRIMARY_TEACHER',
        weeklyHours: 5,
        status: 'ACTIVE',
      }),
    });
    assert.equal(assignRes.status, 201, `Expected 201 creating teacher assignment, got ${assignRes.status}`);

    // Verify there are ZERO courses in Organization A
    const coursesCheck = await pglite.query<{ count: number }>('SELECT count(*)::int AS count FROM courses WHERE organization_id = $1', [orgAId]);
    assert.equal(coursesCheck.rows[0].count, 0, 'Must have zero course rows in Organization A');

    // 4. Create Teacher B in Organization A (ACTIVE membership, NO assignment and NO course)
    const teacherBId = `user_teacher_b_${suffix}`;
    const teacherBMemberId = `mem_teacher_b_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, $2, $3, $4, 'TEACHER', TRUE)`,
      [teacherBId, orgAId, `teacher-b-${suffix}@example.test`, 'Teacher B (Unassigned)'],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [teacherBMemberId, teacherBId, orgAId],
    );
    teacherBToken = generateToken(
      { id: teacherBId, organizationId: orgAId, email: `teacher-b-${suffix}@example.test`, fullName: 'Teacher B (Unassigned)', role: 'TEACHER', isActive: true, createdAt: nowIso, updatedAt: nowIso },
      orgAId,
      'TEACHER',
      teacherBMemberId,
      'ORGANIZATION',
    );

    // 5. Create Teacher in Organization B
    const teacherOrgBId = `user_teacher_orgb_${suffix}`;
    const teacherOrgBMemberId = `mem_teacher_orgb_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, $2, $3, $4, 'TEACHER', TRUE)`,
      [teacherOrgBId, orgBId, `teacher-orgb-${suffix}@example.test`, 'Teacher Org B'],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [teacherOrgBMemberId, teacherOrgBId, orgBId],
    );
    teacherOrgBToken = generateToken(
      { id: teacherOrgBId, organizationId: orgBId, email: `teacher-orgb-${suffix}@example.test`, fullName: 'Teacher Org B', role: 'TEACHER', isActive: true, createdAt: nowIso, updatedAt: nowIso },
      orgBId,
      'TEACHER',
      teacherOrgBMemberId,
      'ORGANIZATION',
    );

    // 6. Create SUPER_ADMIN token scoped to Organization A
    const superAdminId = `user_super_admin_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, $3, 'SUPER_ADMIN', TRUE)`,
      [superAdminId, `super-admin-${suffix}@example.test`, 'Platform Super Admin'],
    );
    superAdminToken = generateToken(
      { id: superAdminId, organizationId: orgAId, email: `super-admin-${suffix}@example.test`, fullName: 'Platform Super Admin', role: 'SUPER_ADMIN', isActive: true, createdAt: nowIso, updatedAt: nowIso },
      orgAId,
      'SUPER_ADMIN',
      undefined,
      'ORGANIZATION',
    );

    // 7. Create Student A in Classroom A with full SIS record & enrollment
    studentAId = `user_student_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active, classroom_id, student_id_number)
       VALUES ($1, $2, $3, $4, 'STUDENT', TRUE, $5, 'STU-1001')`,
      [studentAId, orgAId, `student-a-${suffix}@example.test`, 'Student A', classroomAId],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, 'STU-1001')`,
      [`mem_student_a_${suffix}`, studentAId, orgAId, classroomAId],
    );
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, $4, '2011-05-10', 'MALE', '2026-09-01', 'Parent A', '+966500000001', 'FATHER', 'ACTIVE')`,
      [`rec_student_a_${suffix}`, orgAId, studentAId, `NAT-${suffix}`],
    );
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, status)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
      [`enr_student_a_${suffix}`, orgAId, studentAId, classroomAId, yearAId],
    );

    // 8. Seed an OPEN class-wide attendance session for Classroom A (course_id IS NULL)
    sessionAId = `att_sess_a_${suffix}`;
    await pglite.query(
      `INSERT INTO attendance_sessions (id, organization_id, classroom_id, course_id, date, period_number, title, status, opened_by)
       VALUES ($1, $2, $3, NULL, '2026-10-15', 1, 'تحضير 10-A', 'OPEN', $4)`,
      [sessionAId, orgAId, classroomAId, teacherAId],
    );
  });

  after(async () => {
    if (server) {
      if (typeof (server as any).closeAllConnections === 'function') {
        (server as any).closeAllConnections();
      }
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closePostgresPool();
    pg.Pool.prototype.query = originalPoolQuery;
    pg.Pool.prototype.connect = originalPoolConnect;
    pg.Pool.prototype.end = originalPoolEnd;
    await pglite.close();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('Teacher A with valid teacher_assignment (and no course row) sees Classroom A in academic scope and can access/open its attendance session without 403', async () => {
    // 1. Academic scope includes Classroom A via teacher_assignments
    const classroomsRes = await fetch(`${baseUrl}/academic/classrooms`, {
      headers: { Authorization: `Bearer ${teacherAToken}` },
    });
    assert.equal(classroomsRes.status, 200);
    const classroomsBody = await classroomsRes.json();
    assert.deepEqual(
      classroomsBody.data.map((c: any) => c.id),
      [classroomAId],
      'Teacher A must see Classroom A in academic scope via teacher_assignments',
    );

    // 2. Accessing the class-wide attendance session detail for Classroom A must succeed (200 OK, NOT 403 FORBIDDEN)
    const detailRes = await fetch(`${baseUrl}/attendance/sessions/${sessionAId}`, {
      headers: { Authorization: `Bearer ${teacherAToken}` },
    });
    const detailBody = await detailRes.json();
    assert.equal(
      detailRes.status,
      200,
      `Expected Teacher A with valid teacher_assignment to access classroom attendance session (200), but got ${detailRes.status}: ${JSON.stringify(detailBody)}`,
    );
    assert.equal(detailBody.data.session.id, sessionAId);
    assert.equal(detailBody.data.session.classroomId, classroomAId);
    assert.deepEqual(
      detailBody.data.roster.map((r: any) => r.studentId),
      [studentAId],
      'Roster for Classroom A session must include enrolled Student A',
    );

    // 3. Listing classroom attendance sessions includes the session for Teacher A
    const listRes = await fetch(`${baseUrl}/attendance/sessions?classroomId=${classroomAId}`, {
      headers: { Authorization: `Bearer ${teacherAToken}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.length, 1, 'Teacher A must see the classroom session in list');
    assert.equal(listBody.data[0].id, sessionAId);

    // 4. Student attendance summary in Classroom A is accessible to Teacher A (200 OK, NOT 403 FORBIDDEN)
    const studentSummaryRes = await fetch(`${baseUrl}/attendance/student/${studentAId}`, {
      headers: { Authorization: `Bearer ${teacherAToken}` },
    });
    assert.equal(studentSummaryRes.status, 200);

    // 5. Opening a new class-wide session on unmigrated 004 DB passes 403 authorization and reaches the 503 schema gate (Blocker #1)
    const createRes = await fetch(`${baseUrl}/attendance/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherAToken}` },
      body: JSON.stringify({ classroomId: classroomAId, date: '2026-10-16', periodNumber: 1 }),
    });
    const createBody = await createRes.json();
    assert.notEqual(createRes.status, 403, 'Teacher A must NOT be rejected with 403 FORBIDDEN when opening session');
    assert.equal(createRes.status, 503, 'On unmigrated 004 DB, authorized Teacher A reaches 503 schema gate');
    assert.equal(createBody.error, 'ATTENDANCE_SCHEMA_UPGRADE_REQUIRED');
  });

  it('Teacher B without teacher_assignment or course authorization remains 403 FORBIDDEN', async () => {
    // Read session detail -> 403 FORBIDDEN
    const detailRes = await fetch(`${baseUrl}/attendance/sessions/${sessionAId}`, {
      headers: { Authorization: `Bearer ${teacherBToken}` },
    });
    const detailBody = await detailRes.json();
    assert.equal(detailRes.status, 403);
    assert.equal(detailBody.error, 'FORBIDDEN');

    // List sessions -> empty for unauthorized Teacher B
    const listRes = await fetch(`${baseUrl}/attendance/sessions?classroomId=${classroomAId}`, {
      headers: { Authorization: `Bearer ${teacherBToken}` },
    });
    assert.equal(listRes.status, 200);
    assert.deepEqual((await listRes.json()).data, []);

    // Student attendance summary -> 403 FORBIDDEN
    const studentSummaryRes = await fetch(`${baseUrl}/attendance/student/${studentAId}`, {
      headers: { Authorization: `Bearer ${teacherBToken}` },
    });
    assert.equal(studentSummaryRes.status, 403);

    // Attempt to open session for Classroom A -> 403 FORBIDDEN (authorization fails before 503 schema gate)
    const createRes = await fetch(`${baseUrl}/attendance/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherBToken}` },
      body: JSON.stringify({ classroomId: classroomAId, date: '2026-10-16', periodNumber: 2 }),
    });
    const createBody = await createRes.json();
    assert.equal(createRes.status, 403, `Expected 403 FORBIDDEN for unauthorized Teacher B, got ${createRes.status}: ${JSON.stringify(createBody)}`);
    assert.equal(createBody.error, 'FORBIDDEN');

    // Teacher A also cannot access unassigned Classroom A2 (10-B)
    const unassignedCreateRes = await fetch(`${baseUrl}/attendance/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherAToken}` },
      body: JSON.stringify({ classroomId: classroomA2Id, date: '2026-10-16', periodNumber: 1 }),
    });
    assert.equal(unassignedCreateRes.status, 403);

    // Teacher A cannot open session in a different academic year where they have no assignment
    const wrongYearCreateRes = await fetch(`${baseUrl}/attendance/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherAToken}` },
      body: JSON.stringify({ classroomId: classroomAId, date: '2025-10-16', periodNumber: 1 }),
    });
    assert.equal(wrongYearCreateRes.status, 403);
  });

  it('Teacher from another Organization (Org B) cannot access Classroom A or its attendance sessions', async () => {
    const detailRes = await fetch(`${baseUrl}/attendance/sessions/${sessionAId}`, {
      headers: { Authorization: `Bearer ${teacherOrgBToken}` },
    });
    assert.equal(detailRes.status, 404);

    const createRes = await fetch(`${baseUrl}/attendance/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherOrgBToken}` },
      body: JSON.stringify({ classroomId: classroomAId, date: '2026-10-16', periodNumber: 1 }),
    });
    assert.equal(createRes.status, 400);
    assert.equal((await createRes.json()).error, 'INVALID_CLASSROOM');
  });

  it('ORG_ADMIN and SUPER_ADMIN retain their existing classroom attendance permissions', async () => {
    for (const token of [adminAToken, superAdminToken]) {
      const detailRes = await fetch(`${baseUrl}/attendance/sessions/${sessionAId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(detailRes.status, 200);
      const detailBody = await detailRes.json();
      assert.equal(detailBody.data.session.id, sessionAId);
      assert.equal(detailBody.data.roster.length, 1);

      const createRes = await fetch(`${baseUrl}/attendance/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ classroomId: classroomA2Id, date: '2026-10-16', periodNumber: 1 }),
      });
      const createBody = await createRes.json();
      assert.notEqual(createRes.status, 403);
      assert.equal(createRes.status, 503);
      assert.equal(createBody.error, 'ATTENDANCE_SCHEMA_UPGRADE_REQUIRED');
    }
  });
});
