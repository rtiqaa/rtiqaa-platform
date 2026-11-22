import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import express from 'express';
import pg from 'pg';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { providerRegistry } from '../server/platform/ai/gateway/registry.ts';
import { AIRateLimiterService } from '../server/platform/ai/limits/rateLimiter.ts';
import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../server/platform/ai/types.ts';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { AcademicAnalyticsContent } from '../src/platform/components/AcademicAnalyticsPanel.tsx';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Gradebook Blocker #3 — PostgreSQL Analytics + Student Dossier + AI Grade Data Integration (TDD)', () => {
  let pglite: PGlite;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;

  let orgAId: string;
  let orgBId: string;
  let yearAId: string;
  let yearBId: string;
  let termAId: string;
  let termBId: string;
  let classroomA1Id: string;
  let classroomA2Id: string;
  let classroomB1Id: string;
  let subjectA1Id: string;
  let subjectA2Id: string;
  let subjectB1Id: string;
  let courseA1Id: string;
  let courseA2Id: string;
  let courseB1Id: string;

  let adminAId: string;
  let adminBId: string;
  let teacherA1Id: string;
  let teacherA2Id: string;
  let teacherB1Id: string;

  // Students
  let studentUniversalId: string; // Enrolled in Classroom A1 (Org A, membership.classroom_id = NULL) AND Classroom B1 (Org B)
  let studentZeroA1Id: string;    // Enrolled in Classroom A1 (Org A, membership.classroom_id = stale classA2Id), has score = 0
  let studentUngradedA1Id: string; // Enrolled in Classroom A1 (Org A), has NO grades at all
  let studentScopedA2Id: string;   // Enrolled in Classroom A2 (Org A), taught by teacherA2 only

  // Parents
  let parentLinkedAId: string;     // Linked to studentUniversalId in Org A
  let parentUnlinkedAId: string;   // Not linked to studentUniversalId in Org A

  // Evaluations
  let assessmentA1Id: string;      // Course A1 PUBLISHED max 100
  let assignmentA1Id: string;      // Course A1 max 100
  let assignmentZeroA1Id: string;  // Course A1 max 100 (for score = 0 test)
  let assessmentA2Id: string;      // Course A2 PUBLISHED max 100
  let assessmentB1Id: string;      // Course B1 PUBLISHED max 100

  const tokens: Record<string, string> = {};

  function makeOrgToken(
    userId: string,
    orgId: string,
    role: 'TEACHER' | 'STUDENT' | 'PARENT' | 'ORG_ADMIN',
    memId: string,
  ): string {
    return generateToken(
      { id: userId, email: `${userId}@example.test`, fullName: userId, role, isActive: true, createdAt: '', updatedAt: '' },
      orgId,
      role,
      memId,
      'ORGANIZATION',
    );
  }

  async function apiRequest(
    method: string,
    path: string,
    token: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json };
  }

  async function withCapturedAI<T>(
    work: (calls: AIProviderGenerateOptions[]) => Promise<T>,
  ): Promise<T> {
    const originalProvider = providerRegistry.getProvider('gemini');
    const calls: AIProviderGenerateOptions[] = [];
    const mockProvider: AIProvider = {
      name: 'gemini',
      async generateContent(options: AIProviderGenerateOptions): Promise<AIProviderResult> {
        calls.push(options);
        return {
          text: 'Mocked AI response for Gradebook Blocker #3',
          inputTokens: 12,
          outputTokens: 18,
          model: 'test-gemini',
          provider: 'mock',
          latencyMs: 1,
        };
      },
    };
    providerRegistry.registerProvider(mockProvider);
    AIRateLimiterService.resetAll();
    try {
      return await work(calls);
    } finally {
      providerRegistry.registerProvider(originalProvider);
    }
  }

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_gb_b3';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_gradebook_blocker3';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = Math.random().toString(36).slice(2, 8);
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearAId = `year_a_${suffix}`;
    yearBId = `year_b_${suffix}`;
    termAId = `term_a_${suffix}`;
    termBId = `term_b_${suffix}`;
    classroomA1Id = `class_a1_${suffix}`;
    classroomA2Id = `class_a2_${suffix}`;
    classroomB1Id = `class_b1_${suffix}`;
    subjectA1Id = `subj_a1_${suffix}`;
    subjectA2Id = `subj_a2_${suffix}`;
    subjectB1Id = `subj_b1_${suffix}`;
    courseA1Id = `course_a1_${suffix}`;
    courseA2Id = `course_a2_${suffix}`;
    courseB1Id = `course_b1_${suffix}`;

    adminAId = `usr_adm_a_${suffix}`;
    adminBId = `usr_adm_b_${suffix}`;
    teacherA1Id = `usr_tch_a1_${suffix}`;
    teacherA2Id = `usr_tch_a2_${suffix}`;
    teacherB1Id = `usr_tch_b1_${suffix}`;

    studentUniversalId = `usr_stu_univ_${suffix}`;
    studentZeroA1Id = `usr_stu_zero_${suffix}`;
    studentUngradedA1Id = `usr_stu_ungr_${suffix}`;
    studentScopedA2Id = `usr_stu_a2_${suffix}`;

    parentLinkedAId = `usr_par_lnk_${suffix}`;
    parentUnlinkedAId = `usr_par_unl_${suffix}`;

    assessmentA1Id = `ass_a1_${suffix}`;
    assignmentA1Id = `asg_a1_${suffix}`;
    assignmentZeroA1Id = `asg_zero_a1_${suffix}`;
    assessmentA2Id = `ass_a2_${suffix}`;
    assessmentB1Id = `ass_b1_${suffix}`;

    // 1. Organizations
    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'مدرسة الارتقاء أ', TRUE), ($3, $4, 'مدرسة الارتقاء ب', TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );

    // 2. Academic years, terms, grade levels, classrooms, subjects
    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE),
              ($3, $4, '2026-2027', '2026-09-01', '2027-06-30', TRUE)`,
      [yearAId, orgAId, yearBId, orgBId],
    );
    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date)
       VALUES ($1, $2, $3, 'الفصل الأول', '2026-09-01', '2027-01-31'),
              ($4, $5, $6, 'الفصل الأول', '2026-09-01', '2027-01-31')`,
      [termAId, orgAId, yearAId, termBId, orgBId, yearBId],
    );
    const gradeAId = `gl_a_${suffix}`;
    const gradeBId = `gl_b_${suffix}`;
    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف العاشر', 10), ($3, $4, 'الصف العاشر', 10)`,
      [gradeAId, orgAId, gradeBId, orgBId],
    );
    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10/أ', 30),
              ($4, $2, $3, '10/ب', 30),
              ($5, $6, $7, '10/ب-مؤسسة2', 30)`,
      [classroomA1Id, orgAId, gradeAId, classroomA2Id, classroomB1Id, orgBId, gradeBId],
    );
    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات المتقدمة', 'MATH101'),
              ($3, $2, 'الفيزياء الحديثة', 'PHYS102'),
              ($4, $5, 'علوم الحاسب', 'CS101')`,
      [subjectA1Id, orgAId, subjectA2Id, subjectB1Id, orgBId],
    );

    // 3. Users & Memberships
    const usersToInsert = [
      [adminAId, orgAId, `admin-a-${suffix}@example.test`, 'مدير مدرسة أ', 'ORG_ADMIN'],
      [adminBId, orgBId, `admin-b-${suffix}@example.test`, 'مدير مدرسة ب', 'ORG_ADMIN'],
      [teacherA1Id, orgAId, `t-a1-${suffix}@example.test`, 'معلم الرياضيات أ1', 'TEACHER'],
      [teacherA2Id, orgAId, `t-a2-${suffix}@example.test`, 'معلم الفيزياء أ2', 'TEACHER'],
      [teacherB1Id, orgBId, `t-b1-${suffix}@example.test`, 'معلم الحاسب ب1', 'TEACHER'],
      [studentUniversalId, orgAId, `stu-univ-${suffix}@example.test`, 'طالب الهوية الموحدة', 'STUDENT'],
      [studentZeroA1Id, orgAId, `stu-zero-${suffix}@example.test`, 'طالب درجة الصفر', 'STUDENT'],
      [studentUngradedA1Id, orgAId, `stu-ungr-${suffix}@example.test`, 'طالب بدون تقييمات', 'STUDENT'],
      [studentScopedA2Id, orgAId, `stu-a2-${suffix}@example.test`, 'طالب فصل أ2', 'STUDENT'],
      [parentLinkedAId, orgAId, `par-lnk-${suffix}@example.test`, 'ولي أمر مرتبط', 'PARENT'],
      [parentUnlinkedAId, orgAId, `par-unl-${suffix}@example.test`, 'ولي أمر غير مرتبط', 'PARENT'],
    ] as const;

    for (const [id, orgId, email, fullName, role] of usersToInsert) {
      await pglite.query(
        `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
         VALUES ($1, $2, $3, $4, $5, TRUE)`,
        [id, orgId, email, fullName, role],
      );
    }

    // Memberships:
    // Note: studentUniversalId has classroom_id = NULL in Org A (testing Enrollment as Source of Truth)
    // and studentZeroA1Id has stale classroom_id = classroomA2Id in Org A while enrolled in classroomA1Id!
    const membershipsToInsert = [
      [`mem_adm_a_${suffix}`, adminAId, orgAId, 'ORG_ADMIN', null, null],
      [`mem_adm_b_${suffix}`, adminBId, orgBId, 'ORG_ADMIN', null, null],
      [`mem_t_a1_${suffix}`, teacherA1Id, orgAId, 'TEACHER', null, null],
      [`mem_t_a2_${suffix}`, teacherA2Id, orgAId, 'TEACHER', null, null],
      [`mem_t_b1_${suffix}`, teacherB1Id, orgBId, 'TEACHER', null, null],
      [`mem_stu_univ_a_${suffix}`, studentUniversalId, orgAId, 'STUDENT', null, 'STU-UNIV-A'],
      [`mem_stu_univ_b_${suffix}`, studentUniversalId, orgBId, 'STUDENT', null, 'STU-UNIV-B'],
      [`mem_stu_zero_a_${suffix}`, studentZeroA1Id, orgAId, 'STUDENT', classroomA2Id, 'STU-ZERO-A'],
      [`mem_stu_ungr_a_${suffix}`, studentUngradedA1Id, orgAId, 'STUDENT', null, 'STU-UNGR-A'],
      [`mem_stu_a2_${suffix}`, studentScopedA2Id, orgAId, 'STUDENT', classroomA2Id, 'STU-A2'],
      [`mem_par_lnk_${suffix}`, parentLinkedAId, orgAId, 'PARENT', null, null],
      [`mem_par_unl_${suffix}`, parentUnlinkedAId, orgAId, 'PARENT', null, null],
    ] as const;

    for (const [memId, userId, orgId, role, classId, studentNum] of membershipsToInsert) {
      await pglite.query(
        `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
         VALUES ($1, $2, $3, $4, 'ACTIVE', $5, $6)`,
        [memId, userId, orgId, role, classId, studentNum],
      );
      tokens[`${userId}:${orgId}`] = makeOrgToken(userId, orgId, role as any, memId);
    }

    // 4. Student Records & Active Student Enrollments (Source of Truth)
    const enrollmentsToInsert = [
      [studentUniversalId, orgAId, classroomA1Id, yearAId],
      [studentUniversalId, orgBId, classroomB1Id, yearBId],
      [studentZeroA1Id, orgAId, classroomA1Id, yearAId],
      [studentUngradedA1Id, orgAId, classroomA1Id, yearAId],
      [studentScopedA2Id, orgAId, classroomA2Id, yearAId],
    ] as const;

    let seq = 0;
    for (const [stuId, orgId, classId, yrId] of enrollmentsToInsert) {
      seq++;
      await pglite.query(
        `INSERT INTO student_records (
           id, organization_id, student_id, national_id, date_of_birth, gender,
           admission_date, status, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship
         ) VALUES ($1, $2, $3, $4, '2011-04-10', 'MALE', '2025-09-01', 'ACTIVE', 'Emergency', '0500000000', 'FATHER')`,
        [`rec_${stuId}_${orgId}`, orgId, stuId, `NAT_${suffix}_${seq}`],
      );
      await pglite.query(
        `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, status)
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
        [`enr_${stuId}_${orgId}`, orgId, stuId, classId, yrId],
      );
    }

    // 5. Parent link in Org A
    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id, relationship)
       VALUES ($1, $2, $3, $4, 'FATHER')`,
      [`psl_${suffix}`, orgAId, parentLinkedAId, studentUniversalId],
    );

    // 6. Courses
    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'الرياضيات المتقدمة - 10/أ'),
              ($7, $2, $8, $4, $9, $10, 'الفيزياء الحديثة - 10/ب'),
              ($11, $12, $13, $14, $15, $16, 'علوم الحاسب - ب1')`,
      [
        courseA1Id, orgAId, subjectA1Id, termAId, teacherA1Id, classroomA1Id,
        courseA2Id, subjectA2Id, teacherA2Id, classroomA2Id,
        courseB1Id, orgBId, subjectB1Id, termBId, teacherB1Id, classroomB1Id,
      ],
    );

    // 7. Assessments & Assignments in PostgreSQL ONLY
    await pglite.query(
      `INSERT INTO assessments (
         id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id,
         title, category, max_score, weight_percentage, due_date, status, created_by
       ) VALUES
         ($1, $2, $3, $4, $5, $6, $7, 'اختبار الرياضيات النصفي', 'MIDTERM', 100, 50, '2026-10-15T10:00:00.000Z', 'PUBLISHED', $8),
         ($9, $2, $10, $11, $12, $6, $7, 'اختبار الفيزياء النصفي', 'MIDTERM', 100, 100, '2026-10-16T10:00:00.000Z', 'PUBLISHED', $13),
         ($14, $15, $16, $17, $18, $19, $20, 'اختبار الحاسب النصفي', 'MIDTERM', 100, 100, '2026-10-17T10:00:00.000Z', 'PUBLISHED', $21)`,
      [
        assessmentA1Id, orgAId, courseA1Id, subjectA1Id, classroomA1Id, termAId, yearAId, teacherA1Id,
        assessmentA2Id, courseA2Id, subjectA2Id, classroomA2Id, teacherA2Id,
        assessmentB1Id, orgBId, courseB1Id, subjectB1Id, classroomB1Id, termBId, yearBId, teacherB1Id,
      ],
    );

    await pglite.query(
      `INSERT INTO assessment_grades (id, organization_id, assessment_id, student_id, score, feedback, graded_by)
       VALUES
         ($1, $2, $3, $4, 90, 'ممتاز في الاختبار', $5),
         ($6, $2, $7, $8, 82, 'جيد جدًا في الفيزياء', $9),
         ($10, $11, $12, $4, 45, 'يحتاج لمراجعة في مؤسسة ب', $13)`,
      [
        `gr_a1_${suffix}`, orgAId, assessmentA1Id, studentUniversalId, teacherA1Id,
        `gr_a2_${suffix}`, courseA2Id && assessmentA2Id, studentScopedA2Id, teacherA2Id,
        `gr_b1_${suffix}`, orgBId, assessmentB1Id, teacherB1Id,
      ],
    );

    await pglite.query(
      `INSERT INTO assignments (id, organization_id, course_id, title, description, due_date, max_score)
       VALUES
         ($1, $2, $3, 'واجب التفاضل والتكامل', 'حل التمارين', '2026-10-20T23:59:00.000Z', 100),
         ($4, $2, $3, 'واجب الجبر الخطي', 'حل المسائل', '2026-10-22T23:59:00.000Z', 100)`,
      [assignmentA1Id, orgAId, courseA1Id, assignmentZeroA1Id],
    );

    await pglite.query(
      `INSERT INTO submissions (id, organization_id, assignment_id, student_id, submission_text, score, teacher_feedback, submitted_at, graded_at)
       VALUES
         ($1, $2, $3, $4, 'إجابة الطالب الموحد', 98, 'حل نموذجي', '2026-10-19T12:00:00.000Z', '2026-10-20T12:00:00.000Z'),
         ($5, $2, $6, $7, 'إجابة غير صحيحة', 0, 'درجة صفر حقيقية', '2026-10-21T12:00:00.000Z', '2026-10-22T12:00:00.000Z')`,
      [
        `sub_univ_${suffix}`, orgAId, assignmentA1Id, studentUniversalId,
        `sub_zero_${suffix}`, assignmentZeroA1Id, studentZeroA1Id,
      ],
    );

    // 8. Seed contradictory fake data in in-memory db.ts for Scenario K (PostgreSQL must always win!)
    const fakeAssId = `mem_fake_ass_${suffix}`;
    const fakeGrId = `mem_fake_gr_${suffix}`;
    (db as any).assessments.set(fakeAssId, {
      id: fakeAssId,
      organizationId: orgAId,
      courseId: courseA1Id,
      title: 'اختبار وهمي في الذاكرة',
      category: 'QUIZ',
      maxScore: 100,
      weightPercentage: 100,
      status: 'PUBLISHED',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    (db as any).assessmentGrades.set(fakeGrId, {
      id: fakeGrId,
      organizationId: orgAId,
      assessmentId: fakeAssId,
      studentId: studentUniversalId,
      score: 11,
      percentage: 11,
      gradedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const app = express();
    app.use(express.json());
    app.use('/api/v1', platformApiRouter);
    server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
    (pg.Pool.prototype as any).query = originalPoolQuery;
    (pg.Pool.prototype as any).connect = originalPoolConnect;
    (pg.Pool.prototype as any).end = originalPoolEnd;
    if (pglite) {
      await pglite.close();
    }
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('Scenarios A, B, C, F, K & L: ORG_ADMIN Dashboard Analytics reads Assessment Grades + Graded Assignments + score=0 + Enrollment scope from PostgreSQL (ignoring db.ts memory) and renders cleanly in AcademicAnalyticsContent', async () => {
    const res = await apiRequest('GET', '/dashboard/analytics', tokens[`${adminAId}:${orgAId}`]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const data = res.body.data;

    assert.equal(data.totalStudentsCount, 4);
    assert.equal(data.evaluatedStudentsCount, 3, 'Must count all 3 evaluated students in PostgreSQL including score=0 and membership.classroom_id=NULL');
    assert.equal(data.averageGpa, 59);

    assert.equal(data.topPerformersCount, 1);
    assert.equal(data.topPerformers[0].studentId, studentUniversalId);
    assert.equal(data.topPerformers[0].gpaPercent, 94);

    assert.equal(data.atRiskCount, 1);
    assert.equal(data.atRiskStudents[0].studentId, studentZeroA1Id);
    assert.equal(data.atRiskStudents[0].gpaPercent, 0);

    const courseA1Perf = data.coursePerformance.find((c: any) => c.courseId === courseA1Id);
    const courseA2Perf = data.coursePerformance.find((c: any) => c.courseId === courseA2Id);
    assert.ok(courseA1Perf, 'Course A1 must be present in coursePerformance');
    assert.equal(courseA1Perf.gradedItemsCount, 3, 'Course A1 must count both assessment_grades and graded submissions');
    assert.equal(courseA1Perf.averageScore, 63);

    assert.ok(courseA2Perf, 'Course A2 must be present in coursePerformance');
    assert.equal(courseA2Perf.gradedItemsCount, 1);
    assert.equal(courseA2Perf.averageScore, 82);

    const markup = renderToStaticMarkup(React.createElement(AcademicAnalyticsContent, { analytics: data, locale: 'en' }));
    assert.ok(markup.includes('59%'), 'Rendered analytics panel must show 59% average GPA');
    assert.ok(markup.includes('3 / 4'), 'Rendered analytics panel must show 3 / 4 evaluated students');
    assert.ok(markup.includes('طالب درجة الصفر'), 'Rendered analytics panel must show at-risk student with score=0');
  });

  it('Scenario G (Analytics): TEACHER Dashboard Analytics is strictly scoped to the teacher’s own courses and enrolled students', async () => {
    const res = await apiRequest('GET', '/dashboard/analytics', tokens[`${teacherA1Id}:${orgAId}`]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const data = res.body.data;

    assert.equal(data.totalStudentsCount, 3, 'Teacher A1 must only see the 3 students enrolled in Classroom A1');
    assert.equal(data.evaluatedStudentsCount, 2, 'Teacher A1 must only see the 2 evaluated students in Course A1');
    assert.equal(data.averageGpa, 47, 'Average of 94% and 0% is 47%');
    assert.equal(data.coursePerformance.length, 1, 'Teacher A1 must only see Course A1 in coursePerformance');
    assert.equal(data.coursePerformance[0].courseId, courseA1Id);
    assert.equal(data.coursePerformance[0].gradedItemsCount, 3);
  });

  it('Scenarios D, E, F & G (Dossier): Student Dossier matches Gradebook performance (Assessment + Assignment), respects Enrollment scope when membership.classroom_id is NULL/stale, handles ungraded students honestly, and enforces Teacher scope', async () => {
    const gbRes = await apiRequest(
      'GET',
      `/gradebook/student/${studentUniversalId}/performance`,
      tokens[`${teacherA1Id}:${orgAId}`],
    );
    assert.equal(gbRes.status, 200, JSON.stringify(gbRes.body));
    assert.equal(gbRes.body.data.overallGpaPercent, 94);
    assert.equal(gbRes.body.data.enrolledCoursesCount, 1);

    const dossierRes = await apiRequest(
      'GET',
      `/students/${studentUniversalId}/dossier`,
      tokens[`${teacherA1Id}:${orgAId}`],
    );
    assert.equal(dossierRes.status, 200, JSON.stringify(dossierRes.body));
    const dossier = dossierRes.body.data;
    assert.equal(dossier.currentEnrollment?.classroomId, classroomA1Id, 'currentEnrollment must resolve from ACTIVE student_enrollments even when membership.classroom_id is NULL');
    assert.equal(dossier.academicStats.enrolledCoursesCount, 1, 'enrolledCoursesCount must use ACTIVE student_enrollments');
    assert.equal(dossier.academicStats.averageScore, 94, 'Dossier averageScore must match Gradebook overallGpaPercent (94%) including assessment_grades + submissions');
    assert.equal(dossier.academicStats.submissionsCount, 2, 'Dossier completed/submitted count must include graded assessments and submissions');

    const ungradedDossierRes = await apiRequest(
      'GET',
      `/students/${studentUngradedA1Id}/dossier`,
      tokens[`${teacherA1Id}:${orgAId}`],
    );
    assert.equal(ungradedDossierRes.status, 200, JSON.stringify(ungradedDossierRes.body));
    assert.equal(ungradedDossierRes.body.data.academicStats.enrolledCoursesCount, 1);
    assert.equal(ungradedDossierRes.body.data.academicStats.submissionsCount, 0);
    assert.equal(ungradedDossierRes.body.data.academicStats.averageScore, 0);

    const outOfScopeDossier = await apiRequest(
      'GET',
      `/students/${studentScopedA2Id}/dossier`,
      tokens[`${teacherA1Id}:${orgAId}`],
    );
    assert.equal(outOfScopeDossier.status, 403, 'Teacher A1 must not access dossier of student in Classroom A2');
  });

  it('Scenarios F, G, H & K (AI Parent Advisor): uses PostgreSQL Gradebook performance, enforces Parent link and Teacher scope, and never uses stale db.ts memory', async () => {
    await withCapturedAI(async (calls) => {
      const res = await apiRequest(
        'POST',
        '/ai/parent-advisor',
        tokens[`${parentLinkedAId}:${orgAId}`],
        { studentId: studentUniversalId, question: 'كيف مستوى ابني في الرياضيات؟' },
      );
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(calls.length, 1);
      const prompt = calls[0].prompt;
      assert.ok(prompt.includes('94%'), `Expected PostgreSQL GPA 94% in prompt, got: ${prompt}`);
      assert.ok(prompt.includes('التقدير: A'), `Expected letterGrade A in prompt, got: ${prompt}`);
      assert.ok(prompt.includes('عدد المواد المسجل بها: 1'), `Expected enrolledCoursesCount 1 in prompt, got: ${prompt}`);
      assert.ok(!prompt.includes('11%'), 'Must never use fake memory grade (11%)');
    });

    await withCapturedAI(async (calls) => {
      const res = await apiRequest(
        'POST',
        '/ai/parent-advisor',
        tokens[`${parentUnlinkedAId}:${orgAId}`],
        { studentId: studentUniversalId, question: 'كيف مستوى هذا الطالب؟' },
      );
      assert.equal(res.status, 403);
      assert.equal(calls.length, 0);
    });

    await withCapturedAI(async (calls) => {
      const okRes = await apiRequest(
        'POST',
        '/ai/parent-advisor',
        tokens[`${teacherA1Id}:${orgAId}`],
        { studentId: studentUniversalId, question: 'ما خطة دعم الطالب؟' },
      );
      assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
      assert.equal(calls.length, 1);
      assert.ok(calls[0].prompt.includes('94%'));

      const deniedRes = await apiRequest(
        'POST',
        '/ai/parent-advisor',
        tokens[`${teacherA1Id}:${orgAId}`],
        { studentId: studentScopedA2Id, question: 'طالب خارج نطاقي' },
      );
      assert.equal(deniedRes.status, 403, 'Out-of-scope teacher must be denied 403 on parent-advisor');
      assert.equal(calls.length, 1, 'AI provider must not be called for out-of-scope teacher');
    });
  });

  it('Scenarios F, G, I & K (AI Recommendations): uses PostgreSQL Gradebook performance and courses, and enforces Student, Parent, and Teacher authorization', async () => {
    await withCapturedAI(async (calls) => {
      const res = await apiRequest(
        'POST',
        '/ai/recommendations',
        tokens[`${studentUniversalId}:${orgAId}`],
        {},
      );
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(calls.length, 1);
      const prompt = calls[0].prompt;
      assert.ok(prompt.includes('94%'), `Expected 94% in recommendations prompt, got: ${prompt}`);
      assert.ok(prompt.includes('الرياضيات المتقدمة - 10/أ: 94% (A)'), `Expected course title and grade in prompt, got: ${prompt}`);
    });

    await withCapturedAI(async (calls) => {
      const okRes = await apiRequest(
        'POST',
        '/ai/recommendations',
        tokens[`${teacherA1Id}:${orgAId}`],
        { studentId: studentUniversalId },
      );
      assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
      assert.equal(calls.length, 1);

      const deniedRes = await apiRequest(
        'POST',
        '/ai/recommendations',
        tokens[`${teacherA1Id}:${orgAId}`],
        { studentId: studentScopedA2Id },
      );
      assert.equal(deniedRes.status, 403, 'Out-of-scope teacher must be denied 403 on recommendations');
      assert.equal(calls.length, 1);
    });
  });

  it('Scenario J (Multi-Tenant Isolation): Universal Identity student has completely isolated Analytics, Dossier, and AI grades between Org A (94%) and Org B (45%)', async () => {
    const analyticsB = await apiRequest('GET', '/dashboard/analytics', tokens[`${adminBId}:${orgBId}`]);
    assert.equal(analyticsB.status, 200, JSON.stringify(analyticsB.body));
    assert.equal(analyticsB.body.data.totalStudentsCount, 1);
    assert.equal(analyticsB.body.data.evaluatedStudentsCount, 1);
    assert.equal(analyticsB.body.data.averageGpa, 45);
    assert.equal(analyticsB.body.data.atRiskCount, 1);
    assert.equal(analyticsB.body.data.atRiskStudents[0].studentId, studentUniversalId);
    assert.equal(analyticsB.body.data.atRiskStudents[0].gpaPercent, 45);

    const dossierB = await apiRequest(
      'GET',
      `/students/${studentUniversalId}/dossier`,
      tokens[`${adminBId}:${orgBId}`],
    );
    assert.equal(dossierB.status, 200, JSON.stringify(dossierB.body));
    assert.equal(dossierB.body.data.academicStats.enrolledCoursesCount, 1);
    assert.equal(dossierB.body.data.academicStats.averageScore, 45);

    await withCapturedAI(async (calls) => {
      const recB = await apiRequest(
        'POST',
        '/ai/recommendations',
        tokens[`${studentUniversalId}:${orgBId}`],
        {},
      );
      assert.equal(recB.status, 200, JSON.stringify(recB.body));
      assert.equal(calls.length, 1);
      assert.ok(calls[0].prompt.includes('45%'), `Expected Org B 45% in prompt, got: ${calls[0].prompt}`);
      assert.ok(calls[0].prompt.includes('علوم الحاسب - ب1: 45% (F)'), `Expected Org B course in prompt, got: ${calls[0].prompt}`);
      assert.ok(!calls[0].prompt.includes('الرياضيات المتقدمة'), 'Must never leak Org A course into Org B AI prompt');
    });
  });
});
