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
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { QuizzesListPage } from '../src/platform/pages/QuizzesListPage.tsx';
import { QuizAuthorPage } from '../src/platform/pages/QuizAuthorPage.tsx';
import type { Assessment, Course } from '../src/platform/types.ts';
import type { AuthorQuestion, StaffDraftDto } from '../shared/quizContracts.ts';

const envKeys = [
  'NODE_ENV',
  'DATABASE_URL',
  'PGHOST',
  'PGDATABASE',
  'PGUSER',
  'PGPASSWORD',
  'PGPORT',
  'AUTH_SECRET',
  'ONLINE_ASSESSMENTS_ENABLED',
] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Online Assessments / Electronic Exams End-to-End Completion Suite', () => {
  let pglite: PGlite;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl = '';

  let orgAId = '';
  let orgBId = '';
  let yearAId = '';
  let yearBId = '';
  let termAId = '';
  let termBId = '';
  let classroomA1Id = '';
  let classroomA2Id = '';
  let classroomB1Id = '';
  let subjectA1Id = '';
  let subjectA2Id = '';
  let subjectB1Id = '';
  let courseA1Id = '';
  let courseA2Id = '';
  let courseB1Id = '';

  let adminAId = '';
  let teacherA1Id = '';
  let teacherA2Id = '';
  let studentA1Id = '';
  let studentA2Id = '';
  let studentOtherClassId = '';
  let parentA1Id = '';
  let adminBId = '';
  let studentB1Id = '';

  let adminAToken = '';
  let teacherA1Token = '';
  let teacherA2Token = '';
  let studentA1Token = '';
  let studentA2Token = '';
  let studentOtherClassToken = '';
  let parentA1Token = '';
  let adminBToken = '';
  let studentB1Token = '';

  function makeToken(userId: string, email: string, role: any, organizationId: string, membershipId: string) {
    return generateToken(
      { id: userId, email, fullName: email, role, isActive: true } as any,
      organizationId,
      role,
      membershipId,
      'ORGANIZATION',
    );
  }

  async function api(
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

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_online_exams';
    process.env.ONLINE_ASSESSMENTS_ENABLED = 'true';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_online_exams_completion';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = Math.random().toString(36).slice(2, 8);
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearAId = `year_a_${suffix}`;
    yearBId = `year_b_${suffix}`;
    termAId = `term_a_${suffix}`;
    termBId = `term_b_${suffix}`;
    const levelAId = `lvl_a_${suffix}`;
    const levelBId = `lvl_b_${suffix}`;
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
    teacherA1Id = `usr_t1_a_${suffix}`;
    teacherA2Id = `usr_t2_a_${suffix}`;
    studentA1Id = `usr_s1_a_${suffix}`;
    studentA2Id = `usr_s2_a_${suffix}`;
    studentOtherClassId = `usr_so_a_${suffix}`;
    parentA1Id = `usr_p1_a_${suffix}`;
    adminBId = `usr_adm_b_${suffix}`;
    studentB1Id = `usr_s1_b_${suffix}`;

    adminAToken = makeToken(adminAId, 'admin@orga.edu', 'ORG_ADMIN', orgAId, `mem_adm_a_${suffix}`);
    teacherA1Token = makeToken(teacherA1Id, 't1@orga.edu', 'TEACHER', orgAId, `mem_t1_a_${suffix}`);
    teacherA2Token = makeToken(teacherA2Id, 't2@orga.edu', 'TEACHER', orgAId, `mem_t2_a_${suffix}`);
    studentA1Token = makeToken(studentA1Id, 's1@orga.edu', 'STUDENT', orgAId, `mem_s1_a_${suffix}`);
    studentA2Token = makeToken(studentA2Id, 's2@orga.edu', 'STUDENT', orgAId, `mem_s2_a_${suffix}`);
    studentOtherClassToken = makeToken(studentOtherClassId, 'so@orga.edu', 'STUDENT', orgAId, `mem_so_a_${suffix}`);
    parentA1Token = makeToken(parentA1Id, 'p1@orga.edu', 'PARENT', orgAId, `mem_p1_a_${suffix}`);
    adminBToken = makeToken(adminBId, 'admin@orgb.edu', 'ORG_ADMIN', orgBId, `mem_adm_b_${suffix}`);
    studentB1Token = makeToken(studentB1Id, 's1@orgb.edu', 'STUDENT', orgBId, `mem_s1_b_${suffix}`);

    await pglite.query(
      `INSERT INTO organizations (id, name, slug, is_active)
       VALUES ($1, 'مدرسة ارتقاء أ', $2, TRUE),
              ($3, 'مدرسة ارتقاء ب', $4, TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );

    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2025-2026', '2025-09-01', '2026-06-30', TRUE),
              ($3, $4, '2025-2026', '2025-09-01', '2026-06-30', TRUE)`,
      [yearAId, orgAId, yearBId, orgBId],
    );

    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, $3, 'الفصل الأول', '2025-09-01', '2026-01-31', TRUE),
              ($4, $5, $6, 'الفصل الأول', '2025-09-01', '2026-01-31', TRUE)`,
      [termAId, orgAId, yearAId, termBId, orgBId, yearBId],
    );

    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name)
       VALUES ($1, $2, 'الصف العاشر'),
              ($3, $4, 'الصف العاشر')`,
      [levelAId, orgAId, levelBId, orgBId],
    );

    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10-A', 30),
              ($4, $2, $3, '10-B', 30),
              ($5, $6, $7, '10-B1', 30)`,
      [classroomA1Id, orgAId, levelAId, classroomA2Id, classroomB1Id, orgBId, levelBId],
    );

    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات', 'MATH10'),
              ($3, $2, 'الفيزياء', 'PHYS10'),
              ($4, $5, 'الكيمياء', 'CHEM10')`,
      [subjectA1Id, orgAId, subjectA2Id, subjectB1Id, orgBId],
    );

    // Note: studentA1 has organization_id = NULL on users (Universal Identity user)
    // and NULL classroom_id on organization_memberships, proving student_enrollments is authoritative.
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, $2, 'admin@orga.edu', 'مدير أ', 'ORG_ADMIN', TRUE),
              ($3, $2, 't1@orga.edu', 'المعلم الأول', 'TEACHER', TRUE),
              ($4, $2, 't2@orga.edu', 'المعلم الثاني', 'TEACHER', TRUE),
              ($5, NULL, 's1@orga.edu', 'الطالب الأول', 'STUDENT', TRUE),
              ($6, $2, 's2@orga.edu', 'الطالب الثاني', 'STUDENT', TRUE),
              ($7, $2, 'so@orga.edu', 'طالب شعبة أخرى', 'STUDENT', TRUE),
              ($8, $2, 'p1@orga.edu', 'ولي الأمر الأول', 'PARENT', TRUE),
              ($9, $10, 'admin@orgb.edu', 'مدير ب', 'ORG_ADMIN', TRUE),
              ($11, $10, 's1@orgb.edu', 'طالب ب', 'STUDENT', TRUE)`,
      [
        adminAId,
        orgAId,
        teacherA1Id,
        teacherA2Id,
        studentA1Id,
        studentA2Id,
        studentOtherClassId,
        parentA1Id,
        adminBId,
        orgBId,
        studentB1Id,
      ],
    );

    // Deliberately set studentA1 membership classroom_id to NULL and studentOtherClass membership classroom_id to classroomA1Id
    // while their ACTIVE student_enrollments are in classroomA1Id and classroomA2Id respectively.
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, is_default)
       VALUES ($1, $2, $3, 'ORG_ADMIN', 'ACTIVE', NULL, TRUE),
              ($4, $5, $3, 'TEACHER', 'ACTIVE', NULL, TRUE),
              ($6, $7, $3, 'TEACHER', 'ACTIVE', NULL, TRUE),
              ($8, $9, $3, 'STUDENT', 'ACTIVE', NULL, TRUE),
              ($10, $11, $3, 'STUDENT', 'ACTIVE', $12, TRUE),
              ($13, $14, $3, 'STUDENT', 'ACTIVE', $12, TRUE),
              ($15, $16, $3, 'PARENT', 'ACTIVE', NULL, TRUE),
              ($17, $18, $19, 'ORG_ADMIN', 'ACTIVE', NULL, TRUE),
              ($20, $21, $19, 'STUDENT', 'ACTIVE', $22, TRUE)`,
      [
        `mem_adm_a_${suffix}`,
        adminAId,
        orgAId,
        `mem_t1_a_${suffix}`,
        teacherA1Id,
        `mem_t2_a_${suffix}`,
        teacherA2Id,
        `mem_s1_a_${suffix}`,
        studentA1Id,
        `mem_s2_a_${suffix}`,
        studentA2Id,
        classroomA1Id,
        `mem_so_a_${suffix}`,
        studentOtherClassId,
        `mem_p1_a_${suffix}`,
        parentA1Id,
        `mem_adm_b_${suffix}`,
        adminBId,
        orgBId,
        `mem_s1_b_${suffix}`,
        studentB1Id,
        classroomB1Id,
      ],
    );

    await pglite.query(
      `INSERT INTO student_records (
         id, organization_id, student_id, national_id, date_of_birth, gender,
         admission_date, status, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship
       )
       VALUES ($1, $2, $3, $3, '2010-01-01', 'MALE', '2025-09-01', 'ACTIVE', 'ولي أمر', '+967777000001', 'GUARDIAN'),
              ($4, $2, $5, $5, '2010-01-01', 'MALE', '2025-09-01', 'ACTIVE', 'ولي أمر', '+967777000002', 'GUARDIAN'),
              ($6, $2, $7, $7, '2010-01-01', 'MALE', '2025-09-01', 'ACTIVE', 'ولي أمر', '+967777000003', 'GUARDIAN'),
              ($8, $9, $10, $10, '2010-01-01', 'MALE', '2025-09-01', 'ACTIVE', 'ولي أمر', '+967777000004', 'GUARDIAN')`,
      [
        `sr_1_${suffix}`,
        orgAId,
        studentA1Id,
        `sr_2_${suffix}`,
        studentA2Id,
        `sr_o_${suffix}`,
        studentOtherClassId,
        `sr_b_${suffix}`,
        orgBId,
        studentB1Id,
      ],
    );

    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, status)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE'),
              ($6, $2, $7, $4, $5, 'ACTIVE'),
              ($8, $2, $9, $10, $5, 'ACTIVE'),
              ($11, $12, $13, $14, $15, 'ACTIVE')`,
      [
        `enr_s1_${suffix}`,
        orgAId,
        studentA1Id,
        classroomA1Id,
        yearAId,
        `enr_s2_${suffix}`,
        studentA2Id,
        `enr_so_${suffix}`,
        studentOtherClassId,
        classroomA2Id,
        `enr_sb_${suffix}`,
        orgBId,
        studentB1Id,
        classroomB1Id,
        yearBId,
      ],
    );

    await pglite.query(
      `INSERT INTO parent_student_links (id, organization_id, parent_id, student_id)
       VALUES ($1, $2, $3, $4)`,
      [`psl_1_${suffix}`, orgAId, parentA1Id, studentA1Id],
    );

    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'الرياضيات المتقدمة 10-A'),
              ($7, $2, $8, $4, $9, $6, 'الفيزياء 10-A'),
              ($10, $11, $12, $13, $14, $15, 'الكيمياء 10-B1')`,
      [
        courseA1Id,
        orgAId,
        subjectA1Id,
        termAId,
        teacherA1Id,
        classroomA1Id,
        courseA2Id,
        subjectA2Id,
        teacherA2Id,
        courseB1Id,
        orgBId,
        subjectB1Id,
        termBId,
        adminBId,
        classroomB1Id,
      ],
    );

    const app = express();
    app.use(express.json());
    app.use('/api/v1', platformApiRouter);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
    pg.Pool.prototype.query = originalPoolQuery;
    pg.Pool.prototype.connect = originalPoolConnect;
    pg.Pool.prototype.end = originalPoolEnd;
    if (pglite) await pglite.close();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it('1. Full Auto-Graded Exam Lifecycle: create -> configure settings -> author MCQ/TF -> publish -> student start/save/submit -> auto-grade (including score=0) -> Gradebook integration without duplicate grades', async () => {
    // Step 1: Teacher creates DRAFT exam
    const createRes = await api('POST', '/gradebook/assessments', teacherA1Token, {
      courseId: courseA1Id,
      title: 'الاختبار الإلكتروني الأول (تصحيح آلي)',
      category: 'QUIZ',
      maxScore: 8,
      status: 'DRAFT',
      description: 'مسودة أولية',
    });
    assert.equal(createRes.status, 201);
    const examId = createRes.body.data.id as string;
    assert.equal(createRes.body.data.status, 'DRAFT');

    // Step 2: Teacher configures exam settings while in DRAFT (updates maxScore to 10, sets future deadline & description)
    const futureDeadline = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    const configRes = await api('PATCH', `/gradebook/assessments/${examId}`, teacherA1Token, {
      title: 'الاختبار الإلكتروني الأول - الوحدة الأولى',
      category: 'EXAM',
      maxScore: 10,
      dueDate: futureDeadline,
      description: 'يرجى الإجابة على جميع الأسئلة الموضوعية بدقة',
    });
    assert.equal(configRes.status, 200);
    assert.equal(configRes.body.data.maxScore, 10);
    assert.equal(configRes.body.data.category, 'EXAM');

    // Step 3: Teacher authors questions (MCQ 6 pts + TRUE_FALSE 4 pts = 10 pts)
    const questions: AuthorQuestion[] = [
      {
        id: 'q_mcq_1',
        kind: 'MCQ',
        position: 0,
        prompt: 'ما ناتج 5 × 6 ؟',
        points: 6,
        options: [
          { id: 'opt_a', text: '25' },
          { id: 'opt_b', text: '30' },
          { id: 'opt_c', text: '35' },
        ],
        correctOptionId: 'opt_b',
      },
      {
        id: 'q_tf_1',
        kind: 'TRUE_FALSE',
        position: 1,
        prompt: 'العدد 2 هو عدد أولي زوجي.',
        points: 4,
        correctAnswer: true,
      },
    ];

    const draftSaveRes = await api('PUT', `/quizzes/assessments/${examId}/draft`, teacherA1Token, {
      expectedDraftRevision: 0,
      questions,
    });
    assert.equal(draftSaveRes.status, 200);
    assert.equal(draftSaveRes.body.data.draftRevision, 1);
    assert.equal(draftSaveRes.body.data.editable, true);

    // Step 4: Teacher publishes exam
    const publishRes = await api('POST', `/quizzes/assessments/${examId}/publish`, teacherA1Token, {
      expectedDraftRevision: 1,
    });
    assert.equal(publishRes.status, 200);
    assert.equal(publishRes.body.data.publishedRevision, 1);
    assert.equal(publishRes.body.data.editable, false);

    // Step 5: Eligibility check via student_enrollments
    // studentA1 has NULL membership.classroom_id but ACTIVE student_enrollments in classroomA1Id -> MUST see exam
    const availS1 = await api('GET', '/quizzes/available', studentA1Token);
    assert.equal(availS1.status, 200);
    assert.ok(availS1.body.data.items.some((item: any) => item.assessmentId === examId));

    // studentOtherClass has membership.classroom_id = classroomA1Id (stale) but ACTIVE student_enrollments in classroomA2Id -> MUST NOT see exam
    const availOther = await api('GET', '/quizzes/available', studentOtherClassToken);
    assert.equal(availOther.status, 200);
    assert.ok(!availOther.body.data.items.some((item: any) => item.assessmentId === examId));

    // Step 6: studentA1 starts attempt, saves correct answers, and submits -> auto-graded 10/10
    const startS1 = await api('POST', `/quizzes/assessments/${examId}/attempt`, studentA1Token);
    assert.equal(startS1.status, 200);
    const attemptS1Id = startS1.body.data.id as string;
    assert.equal(startS1.body.data.status, 'IN_PROGRESS');
    // Answer key must never leak to student
    assert.doesNotMatch(JSON.stringify(startS1.body.data), /correctOptionId|correctAnswer/);

    // Re-calling startAttempt returns the same attempt (1 attempt limit enforced)
    const resumeS1 = await api('POST', `/quizzes/assessments/${examId}/attempt`, studentA1Token);
    assert.equal(resumeS1.status, 200);
    assert.equal(resumeS1.body.data.id, attemptS1Id);

    const saveAnsS1 = await api('PUT', `/quizzes/attempts/${attemptS1Id}/answers`, studentA1Token, {
      expectedAnswerRevision: 0,
      answers: [
        { questionId: 'q_mcq_1', value: 'opt_b' },
        { questionId: 'q_tf_1', value: true },
      ],
    });
    assert.equal(saveAnsS1.status, 200);
    assert.equal(saveAnsS1.body.data.answerRevision, 1);

    const submitS1 = await api('POST', `/quizzes/attempts/${attemptS1Id}/submit`, studentA1Token, {
      expectedAnswerRevision: 1,
    });
    assert.equal(submitS1.status, 200);
    assert.equal(submitS1.body.data.status, 'GRADED');
    assert.equal(submitS1.body.data.result.score, 10);
    assert.equal(submitS1.body.data.result.maxScore, 10);
    assert.equal(submitS1.body.data.result.gradingSource, 'QUIZ_AUTO');

    // Step 7: studentA2 starts attempt, answers everything wrong -> auto-graded score = 0 (real graded score!)
    const startS2 = await api('POST', `/quizzes/assessments/${examId}/attempt`, studentA2Token);
    assert.equal(startS2.status, 200);
    const attemptS2Id = startS2.body.data.id as string;

    const saveAnsS2 = await api('PUT', `/quizzes/attempts/${attemptS2Id}/answers`, studentA2Token, {
      expectedAnswerRevision: 0,
      answers: [
        { questionId: 'q_mcq_1', value: 'opt_a' },
        { questionId: 'q_tf_1', value: false },
      ],
    });
    assert.equal(saveAnsS2.status, 200);

    const submitS2 = await api('POST', `/quizzes/attempts/${attemptS2Id}/submit`, studentA2Token, {
      expectedAnswerRevision: 1,
    });
    assert.equal(submitS2.status, 200);
    assert.equal(submitS2.body.data.status, 'GRADED');
    assert.equal(submitS2.body.data.result.score, 0);
    assert.equal(submitS2.body.data.result.maxScore, 10);
    assert.equal(submitS2.body.data.result.gradingSource, 'QUIZ_AUTO');

    // Verify listAvailable returns score=0 and maxScore=10 for studentA2
    const availS2After = await api('GET', '/quizzes/available', studentA2Token);
    assert.equal(availS2After.status, 200);
    const s2Item = availS2After.body.data.items.find((i: any) => i.assessmentId === examId);
    assert.ok(s2Item);
    assert.equal(s2Item.status, 'GRADED');
    assert.equal(s2Item.score, 0);
    assert.equal(s2Item.maxScore, 10);

    // Step 8: Verify PostgreSQL persistence in assessment_grades & Gradebook integration (no duplicates)
    const gradeRows = await pglite.query<{ student_id: string; score: string; grading_source: string; quiz_attempt_id: string }>(
      `SELECT student_id, score, grading_source, quiz_attempt_id
       FROM assessment_grades WHERE organization_id = $1 AND assessment_id = $2 ORDER BY student_id`,
      [orgAId, examId],
    );
    assert.equal(gradeRows.rows.length, 2, 'Exactly 1 grade row per student without duplicates');

    const matrixRes = await api('GET', `/gradebook?courseId=${courseA1Id}`, teacherA1Token);
    assert.equal(matrixRes.status, 200);
    const s1MatrixRow = matrixRes.body.data.students.find((s: any) => s.studentId === studentA1Id);
    const s2MatrixRow = matrixRes.body.data.students.find((s: any) => s.studentId === studentA2Id);
    assert.equal(s1MatrixRow.scores[examId].score, 10);
    assert.equal(s1MatrixRow.scores[examId].status, 'GRADED');
    assert.equal(s2MatrixRow.scores[examId].score, 0);
    assert.equal(s2MatrixRow.scores[examId].status, 'GRADED');

    // StudentA2 /gradebook/my-grades must show score=0 as GRADED
    const s2MyGrades = await api('GET', '/gradebook/my-grades', studentA2Token);
    assert.equal(s2MyGrades.status, 200);
    const s2Course = s2MyGrades.body.data.courses.find((c: any) => c.courseId === courseA1Id);
    const s2Assess = s2Course.assessments.find((a: any) => a.assessmentId === examId);
    assert.equal(s2Assess.status, 'GRADED');
    assert.equal(s2Assess.score, 0);
  });

  it('2. Manual Review Exam Lifecycle: short-answer submission enters NEEDS_REVIEW (shown as SUBMITTED in Gradebook) -> teacher reviews & finalizes -> transitions to GRADED in Gradebook', async () => {
    // Create and publish an exam with MCQ (4 pts) + SHORT_ANSWER (6 pts)
    const createRes = await api('POST', '/gradebook/assessments', teacherA1Token, {
      courseId: courseA1Id,
      title: 'اختبار شامل مع سؤال مقالي',
      category: 'EXAM',
      maxScore: 10,
      status: 'DRAFT',
    });
    assert.equal(createRes.status, 201);
    const examId = createRes.body.data.id as string;

    const questions: AuthorQuestion[] = [
      {
        id: 'q_mcq',
        kind: 'MCQ',
        position: 0,
        prompt: 'اختر الإجابة الصحيحة: 10 + 5 =',
        points: 4,
        options: [
          { id: 'a', text: '15' },
          { id: 'b', text: '20' },
        ],
        correctOptionId: 'a',
      },
      {
        id: 'q_short',
        kind: 'SHORT_ANSWER',
        position: 1,
        prompt: 'اشرح خطوات حل المعادلة التربيعية.',
        points: 6,
      },
    ];

    await api('PUT', `/quizzes/assessments/${examId}/draft`, teacherA1Token, {
      expectedDraftRevision: 0,
      questions,
    });
    await api('POST', `/quizzes/assessments/${examId}/publish`, teacherA1Token, {
      expectedDraftRevision: 1,
    });

    // StudentA1 starts, answers both questions, and submits
    const startRes = await api('POST', `/quizzes/assessments/${examId}/attempt`, studentA1Token);
    assert.equal(startRes.status, 200);
    const attemptId = startRes.body.data.id as string;

    await api('PUT', `/quizzes/attempts/${attemptId}/answers`, studentA1Token, {
      expectedAnswerRevision: 0,
      answers: [
        { questionId: 'q_mcq', value: 'a' },
        { questionId: 'q_short', value: 'نستخدم القانون العام أو التحليل إلى عوامل.' },
      ],
    });

    const submitRes = await api('POST', `/quizzes/attempts/${attemptId}/submit`, studentA1Token, {
      expectedAnswerRevision: 1,
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.body.data.status, 'NEEDS_REVIEW');

    // Even if dueDate is in the past, a NEEDS_REVIEW quiz attempt must appear as SUBMITTED in student/parent Gradebook, never MISSED
    await pglite.query(
      `UPDATE assessments SET due_date = clock_timestamp() - interval '2 days' WHERE id = $1`,
      [examId],
    );

    const myGradesWhilePending = await api('GET', '/gradebook/my-grades', studentA1Token);
    assert.equal(myGradesWhilePending.status, 200);
    const coursePerfPending = myGradesWhilePending.body.data.courses.find((c: any) => c.courseId === courseA1Id);
    const itemPending = coursePerfPending.assessments.find((a: any) => a.assessmentId === examId);
    assert.ok(itemPending);
    assert.equal(itemPending.status, 'SUBMITTED', 'Submitted quiz awaiting manual review must be SUBMITTED, not MISSED');
    assert.ok(itemPending.submittedAt);

    // Teacher lists review queue and sees studentA1's real full name (resolved via organization_memberships)
    const queueRes = await api('GET', `/quizzes/assessments/${examId}/review`, teacherA1Token);
    assert.equal(queueRes.status, 200);
    assert.equal(queueRes.body.data.items.length, 1);
    assert.equal(queueRes.body.data.items[0].attemptId, attemptId);
    assert.equal(queueRes.body.data.items[0].studentName, 'الطالب الأول');
    assert.deepEqual(queueRes.body.data.items[0].requiredManualIds, ['q_short']);

    // Teacher saves draft mark first (finalize: false)
    const draftReviewRes = await api('PUT', `/quizzes/attempts/${attemptId}/review`, teacherA1Token, {
      expectedReviewRevision: 0,
      finalize: false,
      marks: [{ questionId: 'q_short', score: 5 }],
    });
    assert.equal(draftReviewRes.status, 200);
    assert.equal(draftReviewRes.body.data.status, 'NEEDS_REVIEW');
    assert.equal(draftReviewRes.body.data.reviewRevision, 1);

    // Teacher finalizes review (finalize: true, awarding 5.5/6 on short answer -> total 9.5/10)
    const finalReviewRes = await api('PUT', `/quizzes/attempts/${attemptId}/review`, teacherA1Token, {
      expectedReviewRevision: 1,
      finalize: true,
      marks: [{ questionId: 'q_short', score: 5.5 }],
    });
    assert.equal(finalReviewRes.status, 200);
    assert.equal(finalReviewRes.body.data.status, 'GRADED');
    assert.equal(finalReviewRes.body.data.result.score, 9.5);
    assert.equal(finalReviewRes.body.data.result.gradingSource, 'QUIZ_REVIEW');

    // Parent views linked child's performance and sees GRADED 9.5/10
    const parentPerf = await api('GET', `/gradebook/student/${studentA1Id}/performance`, parentA1Token);
    assert.equal(parentPerf.status, 200);
    const parentCourse = parentPerf.body.data.courses.find((c: any) => c.courseId === courseA1Id);
    const parentItem = parentCourse.assessments.find((a: any) => a.assessmentId === examId);
    assert.equal(parentItem.status, 'GRADED');
    assert.equal(parentItem.score, 9.5);
  });

  it('3. Security, RBAC, Tenant Isolation, Teacher Course Scope & Gradebook Guards', async () => {
    const createRes = await api('POST', '/gradebook/assessments', teacherA1Token, {
      courseId: courseA1Id,
      title: 'اختبار محمي بصلاحيات المقرر',
      category: 'QUIZ',
      maxScore: 5,
      status: 'DRAFT',
    });
    const examId = createRes.body.data.id as string;

    const validQuestions: AuthorQuestion[] = [
      { id: 'q1', kind: 'TRUE_FALSE', position: 0, prompt: 'سؤال تجريبي', points: 5, correctAnswer: true },
    ];

    // Teacher 2 (not teaching courseA1) cannot view or save draft
    const t2Draft = await api('GET', `/quizzes/assessments/${examId}/draft`, teacherA2Token);
    assert.equal(t2Draft.status, 403);
    const t2Save = await api('PUT', `/quizzes/assessments/${examId}/draft`, teacherA2Token, {
      expectedDraftRevision: 0,
      questions: validQuestions,
    });
    assert.equal(t2Save.status, 403);

    // Cross-tenant admin cannot view or mutate orgA exam
    const crossAdminDraft = await api('GET', `/quizzes/assessments/${examId}/draft`, adminBToken);
    assert.ok(crossAdminDraft.status === 403 || crossAdminDraft.status === 404);

    // Student & Parent cannot save draft or publish
    const studSave = await api('PUT', `/quizzes/assessments/${examId}/draft`, studentA1Token, {
      expectedDraftRevision: 0,
      questions: validQuestions,
    });
    assert.equal(studSave.status, 403);
    const parentPub = await api('POST', `/quizzes/assessments/${examId}/publish`, parentA1Token, {
      expectedDraftRevision: 0,
    });
    assert.equal(parentPub.status, 403);

    // Teacher 1 saves and publishes
    await api('PUT', `/quizzes/assessments/${examId}/draft`, teacherA1Token, {
      expectedDraftRevision: 0,
      questions: validQuestions,
    });
    const pub = await api('POST', `/quizzes/assessments/${examId}/publish`, teacherA1Token, {
      expectedDraftRevision: 1,
    });
    assert.equal(pub.status, 200);

    // Manual grade entry via Gradebook endpoint is blocked for quiz-managed assessments
    const manualGrade = await api('POST', `/gradebook/assessments/${examId}/grades`, teacherA1Token, {
      grades: [{ studentId: studentA1Id, score: 4 }],
    });
    assert.equal(manualGrade.status, 409);
    assert.equal(manualGrade.body.error, 'QUIZ_MANAGED_ASSESSMENT');

    // Start a student attempt so quiz_attempts has a retained record
    const startAttemptForGuard = await api('POST', `/quizzes/assessments/${examId}/attempt`, studentA1Token);
    assert.equal(startAttemptForGuard.status, 200);

    // Deleting an assessment with a started quiz attempt is blocked with QUIZ_RECORD_RETAINED
    const delQuizExam = await api('DELETE', `/gradebook/assessments/${examId}`, teacherA1Token);
    assert.equal(delQuizExam.status, 409);
    assert.equal(delQuizExam.body.error, 'QUIZ_RECORD_RETAINED');
  });

  it('4. UI Components: QuizzesListPage (Staff & Student views) and QuizAuthorPage render complete controls', () => {
    const sampleCourses: Course[] = [
      {
        id: courseA1Id,
        organizationId: orgAId,
        title: 'الرياضيات المتقدمة 10-A',
        subjectId: subjectA1Id,
        subjectName: 'الرياضيات',
        teacherId: teacherA1Id,
        classroomId: classroomA1Id,
        classroomName: '10-A',
        termId: termAId,
        createdAt: '2026-10-01T00:00:00Z',
      },
    ];
    const sampleExams: Assessment[] = [
      {
        id: 'exam-draft-1',
        organizationId: orgAId,
        courseId: courseA1Id,
        title: 'اختبار الوحدة الثانية (مسودة)',
        category: 'QUIZ',
        maxScore: 15,
        weightPercentage: 10,
        status: 'DRAFT',
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z',
      },
      {
        id: 'exam-pub-1',
        organizationId: orgAId,
        courseId: courseA1Id,
        title: 'الاختبار النصفي المنشور',
        category: 'MIDTERM',
        maxScore: 20,
        weightPercentage: 20,
        status: 'PUBLISHED',
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z',
      },
    ];

    const staffListHtml = renderToStaticMarkup(
      React.createElement(QuizzesListPage, {
        initialRole: 'TEACHER',
        initialCourses: sampleCourses,
        initialAssessments: sampleExams,
      }),
    );
    assert.match(staffListHtml, /إدارة الاختبارات الإلكترونية/);
    assert.match(staffListHtml, /\+ إنشاء اختبار إلكتروني جديد/);
    assert.match(staffListHtml, /إدارة الأسئلة والنشر/);
    assert.match(staffListHtml, /عرض المحاولات والنتائج/);
    assert.match(staffListHtml, /إعدادات الاختبار/);
    assert.match(staffListHtml, /إغلاق الاختبار/);

    const studentListHtml = renderToStaticMarkup(
      React.createElement(QuizzesListPage, {
        initialRole: 'STUDENT',
        initialCapabilities: { schemaReady: true, canAuthor: false, canStart: true, canResume: true },
        initialAvailableQuizzes: [
          {
            assessmentId: 'exam-zero-1',
            title: 'اختبار بدرجة صفرية مرصودة',
            deadline: null,
            publishedRevision: 1,
            attemptId: 'att-zero-1',
            status: 'GRADED',
            score: 0,
            maxScore: 10,
          },
        ],
      }),
    );
    assert.match(studentListHtml, /الاختبارات الإلكترونية المتاحة/);
    assert.match(studentListHtml, /تم رصد النتيجة \(0 \/ 10\)/);

    const draftDto: StaffDraftDto = {
      assessmentId: 'exam-draft-1',
      draftRevision: 1,
      publishedRevision: null,
      editable: true,
      questions: [
        { id: 'q1', kind: 'TRUE_FALSE', position: 0, prompt: 'سؤال صح أو خطأ', points: 15, correctAnswer: true },
      ],
    };
    const authorDraftHtml = renderToStaticMarkup(
      React.createElement(QuizAuthorPage, {
        assessmentId: 'exam-draft-1',
        initialAssessment: sampleExams[0],
        initialDraft: draftDto,
      }),
    );
    assert.match(authorDraftHtml, /إعدادات الاختبار/);
    assert.match(authorDraftHtml, /نشر الاختبار وتجميده/);
    assert.match(authorDraftHtml, /مجموع الدرجات متطابق تماماً وجاهز للنشر/);
  });
});
