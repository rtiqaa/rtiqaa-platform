import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';

import { createApp } from '../server.ts';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { providerRegistry } from '../server/platform/ai/gateway/registry.ts';
import { AIRateLimiterService } from '../server/platform/ai/limits/rateLimiter.ts';
import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../server/platform/ai/types.ts';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Attendance Blocker #3B — AI Routes Authoritative PostgreSQL Attendance Summary', () => {
  let pglite: PGlite;
  let server: Server;
  let baseUrl = '';

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const orgAId = `org_ai_att_a_${suffix}`;
  const orgASlug = `ai-att-a-${suffix}`;
  const orgBId = `org_ai_att_b_${suffix}`;
  const orgBSlug = `ai-att-b-${suffix}`;

  const yearAId = `yr_ai_att_a_${suffix}`;
  const termAId = `trm_ai_att_a_${suffix}`;
  const gradeAId = `grd_ai_att_a_${suffix}`;
  const subjectAId = `sub_ai_att_a_${suffix}`;
  const classroomAId = `cls_ai_att_a_${suffix}`;
  const courseAId = `crs_ai_att_a_${suffix}`;

  const adminAId = `usr_admin_a_${suffix}`;
  const teacherAId = `usr_teacher_a_${suffix}`;
  const parentLinkedAId = `usr_parent_linked_a_${suffix}`;
  const parentUnlinkedAId = `usr_parent_unlinked_a_${suffix}`;
  const studentAId = `usr_student_a_${suffix}`;
  const otherStudentAId = `usr_other_student_a_${suffix}`;
  const adminBId = `usr_admin_b_${suffix}`;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'ai-attendance-postgres-regression-secret-32chars';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    // Apply base schema + 002..004 only (do NOT run migration 005 or 007)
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
    AIRateLimiterService.resetAll();
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_attendance_blocker3b';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const passwordHash = 'test_hash_not_used_for_jwt';

    // Create Organization A and Organization B in PostgreSQL
    await pglite.query(
      `INSERT INTO organizations (id, name, slug, is_active)
       VALUES ($1, $2, $3, TRUE),
              ($4, $5, $6, TRUE)`,
      [orgAId, 'مدرسة الذكاء الأصيل أ', orgASlug, orgBId, 'مدرسة العزل ب', orgBSlug],
    );

    // Mirror organizations into in-memory db Map only so non-attendance helpers (e.g. AI usage) work
    (db as any).organizations.set(orgAId, {
      id: orgAId,
      name: 'مدرسة الذكاء الأصيل أ',
      slug: orgASlug,
      subscriptionTier: 'ENTERPRISE',
      maxStudents: 1000,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    (db as any).organizations.set(orgBId, {
      id: orgBId,
      name: 'مدرسة العزل ب',
      slug: orgBSlug,
      subscriptionTier: 'ENTERPRISE',
      maxStudents: 1000,
      isActive: true,
      createdAt: new Date().toISOString(),
    });

    // Create academic structure in PostgreSQL for Organization A
    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '1447-1448', '2026-09-01', '2027-06-30', TRUE)`,
      [yearAId, orgAId],
    );
    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, $3, 'الفصل الأول', '2026-09-01', '2027-01-15', TRUE)`,
      [termAId, orgAId, yearAId],
    );
    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف الأول الثانوي', 10)`,
      [gradeAId, orgAId],
    );
    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات', 'MATH10')`,
      [subjectAId, orgAId],
    );
    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10/أ', 30)`,
      [classroomAId, orgAId, gradeAId],
    );

    // Create users in PostgreSQL (Universal Identity: organization_id = NULL)
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, password_hash, full_name, role, is_active)
       VALUES
         ($1, NULL, $2, $3, 'مدير مدرسة أ', 'ORG_ADMIN', TRUE),
         ($4, NULL, $5, $3, 'معلم مدرسة أ', 'TEACHER', TRUE),
         ($6, NULL, $7, $3, 'ولي أمر مرتبط', 'PARENT', TRUE),
         ($8, NULL, $9, $3, 'ولي أمر غير مرتبط', 'PARENT', TRUE),
         ($10, NULL, $11, $3, 'خالد بن وليد', 'STUDENT', TRUE),
         ($12, NULL, $13, $3, 'طالب آخر أ', 'STUDENT', TRUE),
         ($14, NULL, $15, $3, 'مدير مدرسة ب', 'ORG_ADMIN', TRUE)`,
      [
        adminAId, `admin.a.${suffix}@example.com`, passwordHash,
        teacherAId, `teacher.a.${suffix}@example.com`,
        parentLinkedAId, `parent.linked.${suffix}@example.com`,
        parentUnlinkedAId, `parent.unlinked.${suffix}@example.com`,
        studentAId, `student.a.${suffix}@example.com`,
        otherStudentAId, `student.other.${suffix}@example.com`,
        adminBId, `admin.b.${suffix}@example.com`,
      ],
    );

    // Create active memberships in PostgreSQL
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES
         ($1, $2, $3, 'ORG_ADMIN', 'ACTIVE', NULL, NULL),
         ($4, $5, $3, 'TEACHER', 'ACTIVE', NULL, NULL),
         ($6, $7, $3, 'PARENT', 'ACTIVE', NULL, NULL),
         ($8, $9, $3, 'PARENT', 'ACTIVE', NULL, NULL),
         ($10, $11, $3, 'STUDENT', 'ACTIVE', $12, 'STU-3B-001'),
         ($13, $14, $3, 'STUDENT', 'ACTIVE', $12, 'STU-3B-002'),
         ($15, $16, $17, 'ORG_ADMIN', 'ACTIVE', NULL, NULL)`,
      [
        `mem_admin_a_${suffix}`, adminAId, orgAId,
        `mem_teacher_a_${suffix}`, teacherAId,
        `mem_parent_linked_${suffix}`, parentLinkedAId,
        `mem_parent_unlinked_${suffix}`, parentUnlinkedAId,
        `mem_student_a_${suffix}`, studentAId, classroomAId,
        `mem_other_student_a_${suffix}`, otherStudentAId,
        `mem_admin_b_${suffix}`, adminBId, orgBId,
      ],
    );

    // Link parentLinkedAId -> studentAId in PostgreSQL
    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id, relationship, is_emergency_contact)
       VALUES ($1, $2, $3, $4, 'FATHER', TRUE)`,
      [`psl_${suffix}`, orgAId, parentLinkedAId, studentAId],
    );

    // Create course in PostgreSQL
    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'الرياضيات المتقدمة')`,
      [courseAId, orgAId, subjectAId, termAId, teacherAId, classroomAId],
    );

    // Record 4 authoritative attendance records in PostgreSQL for studentA:
    // 3 PRESENT + 1 ABSENT => authoritative PostgreSQL attendanceRate = 75%
    const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'];
    const statuses = ['PRESENT', 'PRESENT', 'PRESENT', 'ABSENT'] as const;
    for (let i = 0; i < dates.length; i++) {
      const sessId = `att_sess_${i}_${suffix}`;
      await pglite.query(
        `INSERT INTO attendance_sessions (id, organization_id, classroom_id, course_id, date, period_number, title, status, opened_by)
         VALUES ($1, $2, $3, $4, $5, 1, $6, 'COMPLETED', $7)`,
        [sessId, orgAId, classroomAId, courseAId, dates[i], `حصة ${i + 1}`, teacherAId],
      );
      await pglite.query(
        `INSERT INTO attendance_records (id, organization_id, session_id, course_id, classroom_id, student_id, recorded_by, date, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [`att_rec_${i}_${suffix}`, orgAId, sessId, courseAId, classroomAId, studentAId, teacherAId, dates[i], statuses[i]],
      );
    }

    // Deliberately put a DIFFERENT attendance record in in-memory db Map for studentA:
    // 1 ABSENT out of 1 total => in-memory attendanceRate = 0%
    const memAttId = `mem_only_att_${suffix}`;
    (db as any).attendanceRecords.set(memAttId, {
      id: memAttId,
      organizationId: orgAId,
      classroomId: classroomAId,
      courseId: courseAId,
      studentId: studentAId,
      recordedBy: teacherAId,
      date: '2026-10-05',
      status: 'ABSENT',
      createdAt: new Date().toISOString(),
    });

    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
    pg.Pool.prototype.query = originalPoolQuery;
    pg.Pool.prototype.connect = originalPoolConnect;
    pg.Pool.prototype.end = originalPoolEnd;
    if (pglite) await pglite.close();
    for (const key of envKeys) {
      const val = savedEnv[key];
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  function authHeaders(params: {
    userId: string;
    email: string;
    role: 'ORG_ADMIN' | 'TEACHER' | 'PARENT' | 'STUDENT';
    organizationId: string;
    membershipId: string;
    tenantSlug: string;
  }) {
    const now = new Date().toISOString();
    const token = generateToken(
      {
        id: params.userId,
        email: params.email,
        fullName: params.userId,
        role: params.role,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      params.organizationId,
      params.role,
      params.membershipId,
      'ORGANIZATION',
    );
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'x-tenant-slug': params.tenantSlug,
    };
  }

  async function withCapturedPrompt<T>(
    work: (getCapturedPrompts: () => string[]) => Promise<T>,
  ): Promise<T> {
    const originalProvider = providerRegistry.getProvider('gemini');
    const capturedPrompts: string[] = [];
    const mockProvider: AIProvider = {
      name: 'gemini',
      async generateContent(options: AIProviderGenerateOptions): Promise<AIProviderResult> {
        capturedPrompts.push(options.prompt);
        return {
          text: 'توصية تحليلية مبنية على سجل الحضور في قاعدة البيانات',
          inputTokens: 12,
          outputTokens: 18,
          model: 'test-model',
          provider: 'mock',
          latencyMs: 1,
        };
      },
    };
    providerRegistry.registerProvider(mockProvider);
    try {
      return await work(() => capturedPrompts);
    } finally {
      providerRegistry.registerProvider(originalProvider);
    }
  }

  test('POST /api/v1/ai/parent-advisor reads authoritative PostgreSQL attendance summary (75%) instead of divergent in-memory db (0%)', async () => {
    // Verify precondition: Memory has 0% while PostgreSQL has 75%
    const memorySummary = db.getAttendanceSummaryForStudent(studentAId, orgAId);
    assert.equal(memorySummary.attendanceRate, 0, 'Precondition: in-memory db has divergent 0% attendanceRate');

    const pgSummary = await academicPersistence.getAttendanceSummaryForStudent(studentAId, orgAId);
    assert.equal(pgSummary.attendanceRate, 75, 'Precondition: PostgreSQL has authoritative 75% attendanceRate');

    const parentHeaders = authHeaders({
      userId: parentLinkedAId,
      email: `parent.linked.${suffix}@example.com`,
      role: 'PARENT',
      organizationId: orgAId,
      membershipId: `mem_parent_linked_${suffix}`,
      tenantSlug: orgASlug,
    });

    await withCapturedPrompt(async (getCapturedPrompts) => {
      const response = await fetch(`${baseUrl}/ai/parent-advisor`, {
        method: 'POST',
        headers: parentHeaders,
        body: JSON.stringify({
          studentId: studentAId,
          question: 'ما مستوى التزام ابني بالحضور؟',
          includePerformance: true,
        }),
      });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));

      const prompts = getCapturedPrompts();
      assert.equal(prompts.length, 1);
      assert.match(
        prompts[0],
        /نسبة الحضور:\s*75%/,
        `Expected parent-advisor prompt to include PostgreSQL attendanceRate (75%), but got:\n${prompts[0]}`,
      );
      assert.doesNotMatch(
        prompts[0],
        /نسبة الحضور:\s*0%/,
        'parent-advisor must not use divergent in-memory attendanceRate (0%) when PostgreSQL is configured',
      );
    });
  });

  test('POST /api/v1/ai/recommendations reads authoritative PostgreSQL attendance summary (75%) instead of divergent in-memory db (0%)', async () => {
    const studentHeaders = authHeaders({
      userId: studentAId,
      email: `student.a.${suffix}@example.com`,
      role: 'STUDENT',
      organizationId: orgAId,
      membershipId: `mem_student_a_${suffix}`,
      tenantSlug: orgASlug,
    });

    await withCapturedPrompt(async (getCapturedPrompts) => {
      const response = await fetch(`${baseUrl}/ai/recommendations`, {
        method: 'POST',
        headers: studentHeaders,
        body: JSON.stringify({}),
      });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));

      const prompts = getCapturedPrompts();
      assert.equal(prompts.length, 1);
      assert.match(
        prompts[0],
        /نسبة الحضور:\s*75%/,
        `Expected recommendations prompt to include PostgreSQL attendanceRate (75%), but got:\n${prompts[0]}`,
      );
      assert.doesNotMatch(
        prompts[0],
        /نسبة الحضور:\s*0%/,
        'recommendations must not use divergent in-memory attendanceRate (0%) when PostgreSQL is configured',
      );
    });
  });

  test('prevents another organization or unauthorized user from reading student attendance via AI routes', async () => {
    const unlinkedParentHeaders = authHeaders({
      userId: parentUnlinkedAId,
      email: `parent.unlinked.${suffix}@example.com`,
      role: 'PARENT',
      organizationId: orgAId,
      membershipId: `mem_parent_unlinked_${suffix}`,
      tenantSlug: orgASlug,
    });

    const otherStudentHeaders = authHeaders({
      userId: otherStudentAId,
      email: `student.other.${suffix}@example.com`,
      role: 'STUDENT',
      organizationId: orgAId,
      membershipId: `mem_other_student_a_${suffix}`,
      tenantSlug: orgASlug,
    });

    const orgBAdminHeaders = authHeaders({
      userId: adminBId,
      email: `admin.b.${suffix}@example.com`,
      role: 'ORG_ADMIN',
      organizationId: orgBId,
      membershipId: `mem_admin_b_${suffix}`,
      tenantSlug: orgBSlug,
    });

    await withCapturedPrompt(async (getCapturedPrompts) => {
      // 1. Unlinked parent in Organization A cannot access studentA via parent-advisor or recommendations
      const unlinkedAdvisorRes = await fetch(`${baseUrl}/ai/parent-advisor`, {
        method: 'POST',
        headers: unlinkedParentHeaders,
        body: JSON.stringify({ studentId: studentAId, question: 'اختبار صلاحيات ولي أمر غير مرتبط' }),
      });
      assert.equal(unlinkedAdvisorRes.status, 403);

      const unlinkedRecRes = await fetch(`${baseUrl}/ai/recommendations`, {
        method: 'POST',
        headers: unlinkedParentHeaders,
        body: JSON.stringify({ studentId: studentAId }),
      });
      assert.equal(unlinkedRecRes.status, 403);

      // 2. Another student in Organization A cannot access studentA via parent-advisor or recommendations
      const studentAdvisorRes = await fetch(`${baseUrl}/ai/parent-advisor`, {
        method: 'POST',
        headers: otherStudentHeaders,
        body: JSON.stringify({ studentId: studentAId, question: 'اختبار صلاحيات طالب آخر' }),
      });
      assert.equal(studentAdvisorRes.status, 403);

      const studentRecRes = await fetch(`${baseUrl}/ai/recommendations`, {
        method: 'POST',
        headers: otherStudentHeaders,
        body: JSON.stringify({ studentId: studentAId }),
      });
      assert.equal(studentRecRes.status, 403);

      // 3. Organization B Admin cannot access Organization A student via parent-advisor or recommendations
      const crossOrgAdvisorRes = await fetch(`${baseUrl}/ai/parent-advisor`, {
        method: 'POST',
        headers: orgBAdminHeaders,
        body: JSON.stringify({ studentId: studentAId, question: 'محاولة قراءة طالب مؤسسة أخرى' }),
      });
      assert.equal(crossOrgAdvisorRes.status, 404);

      const crossOrgRecRes = await fetch(`${baseUrl}/ai/recommendations`, {
        method: 'POST',
        headers: orgBAdminHeaders,
        body: JSON.stringify({ studentId: studentAId }),
      });
      assert.equal(crossOrgRecRes.status, 404);

      // AI provider must never have been invoked for any unauthorized/cross-tenant request
      assert.equal(getCapturedPrompts().length, 0);
    });
  });
});
