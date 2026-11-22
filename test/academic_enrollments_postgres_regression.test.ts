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
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Academic enrollments persistence in PostgreSQL and memory fallback (Blocker #2)', () => {
  let pglite: PGlite;
  let server: Server | undefined;
  let baseUrl: string;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    await pglite.exec(stripExt(fs.readFileSync('src/db/schema.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/002_universal_identity_and_sis.sql', 'utf8')));
    await pglite.exec(stripExt(fs.readFileSync('src/db/migrations/003_durable_identity.sql', 'utf8')));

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

  it('persists academic enrollment in PostgreSQL and prevents cross-tenant or duplicate enrollments', async () => {
    await closePostgresPool();
    db.resetData();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_enrollment_regression';

    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // 1. Register School A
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
    const orgAId = schoolA.organization.id as string;
    const tokenA = schoolA.token as string;

    // 2. Register School B (for isolation)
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
    const orgBId = schoolB.organization.id as string;
    const tokenB = schoolB.token as string;

    // 3. Setup academic entities in Org A
    const yearA1Res = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true }),
    });
    assert.equal(yearA1Res.status, 201);
    const yearA1Id = (await yearA1Res.json()).data.id as string;

    const gradeARes = await fetch(`${baseUrl}/academic/grades`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ name: 'Grade 1', sequenceOrder: 1 }),
    });
    assert.equal(gradeARes.status, 201);
    const gradeAId = (await gradeARes.json()).data.id as string;

    const classA1Res = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ academicYearId: yearA1Id, gradeLevelId: gradeAId, name: '1-A', capacity: 25 }),
    });
    assert.equal(classA1Res.status, 201);
    const classA1Id = (await classA1Res.json()).data.id as string;

    // Second year and class in Org A
    const yearA2Res = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ name: '2027-2028', startDate: '2027-09-01', endDate: '2028-06-30', isCurrent: false }),
    });
    assert.equal(yearA2Res.status, 201);
    const yearA2Id = (await yearA2Res.json()).data.id as string;

    const classA2Res = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ academicYearId: yearA2Id, gradeLevelId: gradeAId, name: '2-A', capacity: 25 }),
    });
    assert.equal(classA2Res.status, 201);
    const classA2Id = (await classA2Res.json()).data.id as string;

    // 4. Setup academic entities in Org B
    const yearBRes = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ name: '2026-2027 B', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true }),
    });
    assert.equal(yearBRes.status, 201);
    const yearBId = (await yearBRes.json()).data.id as string;

    const gradeBRes = await fetch(`${baseUrl}/academic/grades`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ name: 'Grade 1 B', sequenceOrder: 1 }),
    });
    assert.equal(gradeBRes.status, 201);
    const gradeBId = (await gradeBRes.json()).data.id as string;

    const classBRes = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ academicYearId: yearBId, gradeLevelId: gradeBId, name: '1-B', capacity: 25 }),
    });
    assert.equal(classBRes.status, 201);
    const classBId = (await classBRes.json()).data.id as string;

    // 5. Create student in Org A (with initial placement in classA1, yearA1)
    const studentARes = await fetch(`${baseUrl}/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        email: `student-a-${suffix}@example.test`,
        fullName: 'Student A',
        nationalId: `NAT-A-${suffix}`,
        dateOfBirth: '2015-05-10',
        gender: 'FEMALE',
        emergencyContactName: 'Parent A',
        emergencyContactPhone: '+966500000001',
        academicYearId: yearA1Id,
        classroomId: classA1Id,
      }),
    });
    assert.equal(studentARes.status, 201);
    const studentAId = (await studentARes.json()).data.student.id as string;

    // 6. Test Blocker #2: CREATE enrollment in Year A2 via POST /api/v1/academic/enrollments
    // Close previous active placement first so transition to year A2 is clean
    await pglite.query(
      `UPDATE student_enrollments SET status = 'TRANSFERRED' WHERE organization_id = $1 AND student_id = $2`,
      [orgAId, studentAId],
    );

    const enrollRes = await fetch(`${baseUrl}/academic/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        studentId: studentAId,
        classroomId: classA2Id,
        academicYearId: yearA2Id,
        rollNumber: 'RO-201',
        status: 'ACTIVE',
      }),
    });

    const enrollBody = await enrollRes.json();
    assert.equal(
      enrollRes.status,
      201,
      `Expected 201 Created from POST /academic/enrollments on PostgreSQL, got ${enrollRes.status}: ${JSON.stringify(enrollBody)}`,
    );
    assert.equal(enrollBody.success, true);
    assert.equal(enrollBody.data.studentId, studentAId);
    assert.equal(enrollBody.data.classroomId, classA2Id);
    assert.equal(enrollBody.data.academicYearId, yearA2Id);

    const enrollmentId = enrollBody.data.id as string;

    // Verify enrollment is persisted in PostgreSQL student_enrollments table
    const pgEnrollCheck = await pglite.query<{ id: string; status: string; roll_number: string }>(
      'SELECT id, status, roll_number FROM student_enrollments WHERE id = $1 AND organization_id = $2',
      [enrollmentId, orgAId],
    );
    assert.equal(pgEnrollCheck.rows.length, 1, 'Enrollment must exist in PostgreSQL student_enrollments table');
    assert.equal(pgEnrollCheck.rows[0].status, 'ACTIVE');

    // Verify organization_memberships.classroom_id is updated in PostgreSQL
    const pgMemCheck = await pglite.query<{ classroom_id: string }>(
      'SELECT classroom_id FROM organization_memberships WHERE organization_id = $1 AND user_id = $2',
      [orgAId, studentAId],
    );
    assert.equal(pgMemCheck.rows[0]?.classroom_id, classA2Id, 'Membership classroom_id must be updated in PostgreSQL');

    // 7. Test Duplicate Enrollment prevention in the same year
    const dupRes = await fetch(`${baseUrl}/academic/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        studentId: studentAId,
        classroomId: classA2Id,
        academicYearId: yearA2Id,
        rollNumber: 'RO-202',
      }),
    });
    assert.equal(dupRes.status, 409, 'Duplicate enrollment in the same year must return 409');

    // 8. Test Tenant Isolation
    // 8a. Org A cannot use Org B's classroom
    const crossClassRes = await fetch(`${baseUrl}/academic/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        studentId: studentAId,
        classroomId: classBId,
        academicYearId: yearA2Id,
      }),
    });
    assert.equal(crossClassRes.status, 400, 'Cross-tenant classroom must return 400');

    // 8b. Org A cannot use Org B's academic year
    const crossYearRes = await fetch(`${baseUrl}/academic/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        studentId: studentAId,
        classroomId: classA2Id,
        academicYearId: yearBId,
      }),
    });
    assert.equal(crossYearRes.status, 400, 'Cross-tenant academic year must return 400');

    // 9. Test UPDATE enrollment
    const updateRes = await fetch(`${baseUrl}/academic/enrollments/${enrollmentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        status: 'TRANSFERRED',
        rollNumber: 'RO-201-UPDATED',
      }),
    });
    assert.equal(updateRes.status, 200);
    const updateBody = await updateRes.json();
    assert.equal(updateBody.data.status, 'TRANSFERRED');

    const pgUpdateCheck = await pglite.query<{ status: string; roll_number: string }>(
      'SELECT status, roll_number FROM student_enrollments WHERE id = $1 AND organization_id = $2',
      [enrollmentId, orgAId],
    );
    assert.equal(pgUpdateCheck.rows[0]?.status, 'TRANSFERRED');
    assert.equal(pgUpdateCheck.rows[0]?.roll_number, 'RO-201-UPDATED');

    // 10. Test DELETE enrollment
    const deleteRes = await fetch(`${baseUrl}/academic/enrollments/${enrollmentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(deleteRes.status, 200);

    const pgDeleteCheck = await pglite.query<{ id: string }>(
      'SELECT id FROM student_enrollments WHERE id = $1 AND organization_id = $2',
      [enrollmentId, orgAId],
    );
    assert.equal(pgDeleteCheck.rows.length, 0, 'Deleted enrollment must no longer exist in PostgreSQL');
  });

  it('falls back to in-memory persistence when PostgreSQL is not configured', async () => {
    if (server) {
      if (typeof (server as any).closeAllConnections === 'function') {
        (server as any).closeAllConnections();
      }
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closePostgresPool();
    delete process.env.DATABASE_URL;
    db.resetData();

    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;

    // Login default demo admin
    const loginRes = await fetch(`${baseUrl}/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: 'admin', tenantSlug: 'horizon' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    // Create a new year
    const yearRes = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: '2028-2029 Memory', startDate: '2028-09-01', endDate: '2029-06-30' }),
    });
    assert.equal(yearRes.status, 201);
    const yearId = (await yearRes.json()).data.id;

    // Get classroom and student from memory
    const classrooms = (await (await fetch(`${baseUrl}/academic/classrooms`, { headers: { Authorization: `Bearer ${token}` } })).json()).data;
    const students = (await (await fetch(`${baseUrl}/users?role=STUDENT`, { headers: { Authorization: `Bearer ${token}` } })).json()).data;
    assert.ok(classrooms.length > 0);
    assert.ok(students.length > 0);

    const enrollRes = await fetch(`${baseUrl}/academic/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        studentId: students[0].id,
        classroomId: classrooms[0].id,
        academicYearId: yearId,
        rollNumber: 'MEM-101',
      }),
    });
    assert.equal(enrollRes.status, 201);
    const enrId = (await enrollRes.json()).data.id;

    const updateRes = await fetch(`${baseUrl}/academic/enrollments/${enrId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'TRANSFERRED' }),
    });
    assert.equal(updateRes.status, 200);

    const deleteRes = await fetch(`${baseUrl}/academic/enrollments/${enrId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deleteRes.status, 200);
  });
});
