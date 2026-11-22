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
import { generateToken } from '../server/platform/auth.ts';
import { listParentStudentLinks, createParentStudentLink } from '../server/platform/parentLinkPersistence.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Parent dashboard & parent-student links PostgreSQL persistence (Blocker #3)', () => {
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

  it('Case A: Parent dashboard reflects real student performance from PostgreSQL (not 0 from Memory)', async () => {
    await closePostgresPool();
    db.resetData();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_parent_regression';

    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // 1. Register School
    const schoolRes = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolName: 'Parent Test School',
        slug: `parent-school-${suffix}`,
        adminName: 'School Principal',
        adminEmail: `principal-${suffix}@example.test`,
        password: 'Password2026!',
        countryCode: 'SA',
      }),
    });
    assert.equal(schoolRes.status, 200);
    const school = await schoolRes.json();
    const orgId = school.organization.id as string;
    const adminToken = school.token as string;

    // 2. Setup Year, Term, Grade, Classroom, Subject, Teacher, Course
    const yearRes = await fetch(`${baseUrl}/academic/years`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true }),
    });
    assert.equal(yearRes.status, 201);
    const yearId = (await yearRes.json()).data.id as string;

    const termRes = await fetch(`${baseUrl}/academic/terms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ academicYearId: yearId, name: 'Term 1', startDate: '2026-09-01', endDate: '2027-01-15', isCurrent: true }),
    });
    assert.equal(termRes.status, 201);
    const termId = (await termRes.json()).data.id as string;

    const gradeRes = await fetch(`${baseUrl}/academic/grades`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Grade 5', sequenceOrder: 5 }),
    });
    assert.equal(gradeRes.status, 201);
    const gradeId = (await gradeRes.json()).data.id as string;

    const classRes = await fetch(`${baseUrl}/academic/classrooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ academicYearId: yearId, gradeLevelId: gradeId, name: '5-A', capacity: 25 }),
    });
    assert.equal(classRes.status, 201);
    const classId = (await classRes.json()).data.id as string;

    const subjectRes = await fetch(`${baseUrl}/academic/subjects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Mathematics', code: `MATH-${suffix}` }),
    });
    assert.equal(subjectRes.status, 201);
    const subjectId = (await subjectRes.json()).data.id as string;

    // Create teacher
    const teacherId = `usr_teach_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, email, full_name, role, is_active) VALUES ($1, $2, $3, 'TEACHER', true)`,
      [teacherId, `teacher-${suffix}@example.test`, 'Math Teacher'],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, role, status) VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [`mem_t_${suffix}`, orgId, teacherId],
    );

    const courseRes = await fetch(`${baseUrl}/courses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        subjectId,
        termId,
        classroomId: classId,
        teacherId,
        title: 'Math 5-A',
      }),
    });
    assert.equal(courseRes.status, 200);
    const courseId = (await courseRes.json()).data.id as string;

    // 3. Create Student
    const studentRes = await fetch(`${baseUrl}/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        email: `student-${suffix}@example.test`,
        fullName: 'Learner One',
        nationalId: `NAT-${suffix}`,
        dateOfBirth: '2014-03-20',
        gender: 'MALE',
        emergencyContactName: 'Parent Guardian',
        emergencyContactPhone: '+966500000099',
        academicYearId: yearId,
        classroomId: classId,
      }),
    });
    assert.equal(studentRes.status, 201);
    const studentId = (await studentRes.json()).data.student.id as string;

    // 4. Create an assessment and record a grade in PostgreSQL
    const assessmentId = `asmt_${suffix}`;
    await pglite.query(
      `INSERT INTO assessments (id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id, title, category, max_score, weight_percentage, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Math Midterm', 'EXAM', 100, 40, 'PUBLISHED', $8)`,
      [assessmentId, orgId, courseId, subjectId, classId, termId, yearId, teacherId],
    );
    await pglite.query(
      `INSERT INTO assessment_grades (id, organization_id, assessment_id, student_id, score, graded_by)
       VALUES ($1, $2, $3, $4, 92, $5)`,
      [`grd_${suffix}`, orgId, assessmentId, studentId, teacherId],
    );

    // 5. Create Parent user and link to Student
    const parentId = `usr_par_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, email, full_name, role, is_active) VALUES ($1, $2, $3, 'PARENT', true)`,
      [parentId, `parent-${suffix}@example.test`, 'Parent Guardian'],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, role, status) VALUES ($1, $2, $3, 'PARENT', 'ACTIVE')`,
      [`mem_p_${suffix}`, orgId, parentId],
    );

    const linkRes = await fetch(`${baseUrl}/academic/parent-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        parentId,
        studentId,
        relationship: 'FATHER',
        isEmergencyContact: true,
      }),
    });
    assert.equal(linkRes.status, 201);

    // 6. Generate token for Parent and call GET /api/v1/dashboard/stats
    const parentToken = generateToken(
      {
        id: parentId,
        email: `parent-${suffix}@example.test`,
        fullName: 'Parent Guardian',
        role: 'PARENT',
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      orgId,
      'PARENT',
      `mem_p_${suffix}`,
      'ORGANIZATION',
    );

    const statsRes = await fetch(`${baseUrl}/dashboard/stats`, {
      headers: { Authorization: `Bearer ${parentToken}` },
    });
    assert.equal(statsRes.status, 200);
    const statsBody = await statsRes.json();
    assert.equal(statsBody.success, true);
    assert.equal(statsBody.data.role, 'PARENT');
    assert.equal(statsBody.data.linkedChildrenCount, 1);

    const childSummary = statsBody.data.children[0];
    assert.equal(childSummary.studentId, studentId);

    // This assertion MUST FAIL before fix (because performance was read from in-memory db returning 0 / empty courses)
    // and MUST PASS after fix with real PostgreSQL data.
    assert.ok(
      childSummary.activeCoursesCount > 0,
      `Expected activeCoursesCount > 0 from PostgreSQL, got ${childSummary.activeCoursesCount}`,
    );
    assert.equal(
      childSummary.gpaPercent,
      92,
      `Expected gpaPercent = 92 from PostgreSQL, got ${childSummary.gpaPercent}`,
    );
    assert.equal(childSummary.letterGrade, 'A');
  });

  it('Case B: parentLinkPersistence resolves parentName and studentName when users.organization_id is NULL (Universal Identity)', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const orgId = `org_univ_${suffix}`;

    await pglite.query(
      `INSERT INTO organizations (id, name, slug) VALUES ($1, 'Universal Identity Org', $2)`,
      [orgId, `univ-${suffix}`],
    );

    // Create parent and student with NULL organization_id (Universal Identity contract)
    const parentId = `usr_univ_p_${suffix}`;
    const studentId = `usr_univ_s_${suffix}`;

    await pglite.query(
      `INSERT INTO users (id, email, full_name, role, is_active, organization_id)
       VALUES ($1, $2, 'Global Father User', 'PARENT', true, NULL)`,
      [parentId, `global-parent-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO users (id, email, full_name, role, is_active, organization_id)
       VALUES ($1, $2, 'Global Student User', 'STUDENT', true, NULL)`,
      [studentId, `global-student-${suffix}@example.test`],
    );

    // Active memberships in the organization
    await pglite.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, role, status) VALUES ($1, $2, $3, 'PARENT', 'ACTIVE')`,
      [`mem_up_${suffix}`, orgId, parentId],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, role, status) VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE')`,
      [`mem_us_${suffix}`, orgId, studentId],
    );

    // Create parent-student link
    const link = await createParentStudentLink({
      organizationId: orgId,
      parentId,
      studentId,
      relationship: 'FATHER',
      isEmergencyContact: true,
    });

    // BEFORE fix: link.parentName and link.studentName are undefined because users.organization_id was checked!
    // AFTER fix: link.parentName and link.studentName must be populated.
    assert.equal(
      link.parentName,
      'Global Father User',
      `Expected parentName 'Global Father User', got '${link.parentName}'`,
    );
    assert.equal(
      link.studentName,
      'Global Student User',
      `Expected studentName 'Global Student User', got '${link.studentName}'`,
    );

    // Also verify listing links
    const links = await listParentStudentLinks(orgId, { parentId });
    assert.equal(links.length, 1);
    assert.equal(
      links[0].parentName,
      'Global Father User',
      `Expected list parentName 'Global Father User', got '${links[0].parentName}'`,
    );
    assert.equal(
      links[0].studentName,
      'Global Student User',
      `Expected list studentName 'Global Student User', got '${links[0].studentName}'`,
    );
  });
});
