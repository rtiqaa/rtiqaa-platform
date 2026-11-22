import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import express from 'express';
import pg from 'pg';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Assignments Blocker #3 — Safe Resubmission After Grading (PostgreSQL TDD Regression)', () => {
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
  let classroomBId: string;
  let subjectAId: string;
  let subjectBId: string;
  let courseAId: string;
  let courseBId: string;
  let assignmentAId: string;

  let teacherAId: string;
  let unauthorizedTeacherAId: string;
  let teacherBId: string;
  let studentA1Id: string;
  let studentA2ZeroScoreId: string;
  let unenrolledStudentAId: string;
  let studentBId: string;

  let fileObj1Id: string;
  let fileObj2Id: string;
  let fileObj3AfterGradeId: string;

  const tokens: Record<string, string> = {};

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

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_asg_b3';

    pglite = new PGlite({ extensions: { vector, uuid_ossp } });
    const stripExt = (sql: string) => sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
    // Apply 001..004 only (do NOT run migration 005 or 007)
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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_assignments_blocker3';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearAId = `year_a_${suffix}`;
    yearBId = `year_b_${suffix}`;
    termAId = `term_a_${suffix}`;
    termBId = `term_b_${suffix}`;
    classroomA1Id = `class_a1_${suffix}`;
    classroomA2Id = `class_a2_${suffix}`;
    classroomBId = `class_b_${suffix}`;
    subjectAId = `subj_a_${suffix}`;
    subjectBId = `subj_b_${suffix}`;
    courseAId = `course_a_${suffix}`;
    courseBId = `course_b_${suffix}`;
    assignmentAId = `assignment_a_${suffix}`;

    teacherAId = `usr_teacher_a_${suffix}`;
    unauthorizedTeacherAId = `usr_unauth_teacher_a_${suffix}`;
    teacherBId = `usr_teacher_b_${suffix}`;
    studentA1Id = `usr_student_a1_${suffix}`;
    studentA2ZeroScoreId = `usr_student_a2_zero_${suffix}`;
    unenrolledStudentAId = `usr_unenrolled_student_a_${suffix}`;
    studentBId = `usr_student_b_${suffix}`;

    fileObj1Id = `obj_sub_v1_${suffix}`;
    fileObj2Id = `obj_sub_v2_${suffix}`;
    fileObj3AfterGradeId = `obj_sub_v3_after_grade_${suffix}`;

    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'Organization A', TRUE), ($3, $4, 'Organization B', TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );
    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE),
              ($3, $4, '2026-2027', '2026-09-01', '2027-06-30', TRUE)`,
      [yearAId, orgAId, yearBId, orgBId],
    );
    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, $3, 'الفصل الأول', '2026-09-01', '2027-01-31', TRUE),
              ($4, $5, $6, 'الفصل الأول', '2026-09-01', '2027-01-31', TRUE)`,
      [termAId, orgAId, yearAId, termBId, orgBId, yearBId],
    );
    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف العاشر', 10), ($3, $4, 'الصف العاشر ب', 10)`,
      [`grade_a_${suffix}`, orgAId, `grade_b_${suffix}`, orgBId],
    );
    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10-A1', 30),
              ($4, $2, $3, '10-A2', 30),
              ($5, $6, $7, '10-B1', 30)`,
      [classroomA1Id, orgAId, `grade_a_${suffix}`, classroomA2Id, classroomBId, orgBId, `grade_b_${suffix}`],
    );
    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات', $3), ($4, $5, 'الفيزياء', $6)`,
      [subjectAId, orgAId, `MATH-${suffix}`, subjectBId, orgBId, `PHYS-${suffix}`],
    );

    // Universal Identity users (users.organization_id = NULL)
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'معلم الرياضيات أ', 'TEACHER', TRUE),
              ($3, NULL, $4, 'معلم غير مخول أ', 'TEACHER', TRUE),
              ($5, NULL, $6, 'معلم مدرسة ب', 'TEACHER', TRUE),
              ($7, NULL, $8, 'طالب الهوية الموحدة الأول', 'STUDENT', TRUE),
              ($9, NULL, $10, 'طالب الدرجة الصفرية', 'STUDENT', TRUE),
              ($11, NULL, $12, 'طالب شعبة أخرى غير مسجل', 'STUDENT', TRUE),
              ($13, NULL, $14, 'طالب مدرسة ب', 'STUDENT', TRUE)`,
      [
        teacherAId, `teacher-a-${suffix}@example.test`,
        unauthorizedTeacherAId, `unauth-teacher-a-${suffix}@example.test`,
        teacherBId, `teacher-b-${suffix}@example.test`,
        studentA1Id, `student-a1-${suffix}@example.test`,
        studentA2ZeroScoreId, `student-a2-${suffix}@example.test`,
        unenrolledStudentAId, `student-unenrolled-${suffix}@example.test`,
        studentBId, `student-b-${suffix}@example.test`,
      ],
    );

    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE', NULL),
              ($4, $5, $3, 'TEACHER', 'ACTIVE', NULL),
              ($6, $7, $8, 'TEACHER', 'ACTIVE', NULL),
              ($9, $10, $3, 'STUDENT', 'ACTIVE', $11),
              ($12, $13, $3, 'STUDENT', 'ACTIVE', $11),
              ($14, $15, $3, 'STUDENT', 'ACTIVE', $16),
              ($17, $18, $8, 'STUDENT', 'ACTIVE', $19)`,
      [
        `mem_ta_${suffix}`, teacherAId, orgAId,
        `mem_uta_${suffix}`, unauthorizedTeacherAId,
        `mem_tb_${suffix}`, teacherBId, orgBId,
        `mem_sa1_${suffix}`, studentA1Id, classroomA1Id,
        `mem_sa2_${suffix}`, studentA2ZeroScoreId,
        `mem_su_${suffix}`, unenrolledStudentAId, classroomA2Id,
        `mem_sb_${suffix}`, studentBId, classroomBId,
      ],
    );

    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '1000000001', '2011-01-01', 'MALE', '2026-09-01', 'ولي أمر 1', '+966500000001', 'FATHER', 'ACTIVE'),
              ($4, $2, $5, '1000000002', '2011-02-02', 'MALE', '2026-09-01', 'ولي أمر 2', '+966500000002', 'FATHER', 'ACTIVE'),
              ($6, $2, $7, '1000000003', '2011-03-03', 'MALE', '2026-09-01', 'ولي أمر 3', '+966500000003', 'FATHER', 'ACTIVE'),
              ($8, $9, $10, '2000000001', '2011-04-04', 'MALE', '2026-09-01', 'ولي أمر ب', '+966500000004', 'FATHER', 'ACTIVE')`,
      [
        `srec_sa1_${suffix}`, orgAId, studentA1Id,
        `srec_sa2_${suffix}`, studentA2ZeroScoreId,
        `srec_su_${suffix}`, unenrolledStudentAId,
        `srec_sb_${suffix}`, orgBId, studentBId,
      ],
    );

    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'R-A1-01', 'ACTIVE'),
              ($6, $2, $7, $4, $5, 'R-A1-02', 'ACTIVE'),
              ($8, $2, $9, $10, $5, 'R-A2-01', 'ACTIVE'),
              ($11, $12, $13, $14, $15, 'R-B1-01', 'ACTIVE')`,
      [
        `senr_sa1_${suffix}`, orgAId, studentA1Id, classroomA1Id, yearAId,
        `senr_sa2_${suffix}`, studentA2ZeroScoreId,
        `senr_su_${suffix}`, unenrolledStudentAId, classroomA2Id,
        `senr_sb_${suffix}`, orgBId, studentBId, classroomBId, yearBId,
      ],
    );

    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'الرياضيات 10-A1'),
              ($7, $8, $9, $10, $11, $12, 'الفيزياء 10-B1')`,
      [courseAId, orgAId, subjectAId, termAId, teacherAId, classroomA1Id, courseBId, orgBId, subjectBId, termBId, teacherBId, classroomBId],
    );

    await pglite.query(
      `INSERT INTO assignments (id, organization_id, course_id, title, description, max_score, due_date, attachments)
       VALUES ($1, $2, $3, 'واجب المعادلات التربيعية', 'حل التمارين 1 إلى 5', 100, '2026-12-15T23:59:00.000Z', '[]'::jsonb)`,
      [assignmentAId, orgAId, courseAId],
    );

    // Seed uploaded submission attachment objects owned by studentA1Id for assignmentAId
    for (const [objId, filename] of [
      [fileObj1Id, 'answer-v1.pdf'],
      [fileObj2Id, 'answer-v2-revised.pdf'],
      [fileObj3AfterGradeId, 'answer-v3-tampered-after-grade.pdf'],
    ] as const) {
      await pglite.query(
        `INSERT INTO storage_objects (
           id, organization_id, object_key, original_filename, content_type, size_bytes,
           resource_type, resource_id, uploaded_by, status, metadata
         ) VALUES ($1, $2, $3, $4, 'application/pdf', 2048, 'assignment_submission', $5, $6, 'UPLOADED', '{}'::jsonb)`,
        [objId, orgAId, `${orgAId}/assignment_submission/${assignmentAId}/${objId}-${filename}`, filename, assignmentAId, studentA1Id],
      );
    }

    const makeToken = (id: string, orgId: string, role: 'TEACHER' | 'STUDENT', memId: string) =>
      generateToken(
        { id, email: `${id}@example.test`, fullName: id, role, isActive: true, createdAt: '', updatedAt: '' },
        orgId,
        role,
        memId,
        'ORGANIZATION',
      );
    tokens[teacherAId] = makeToken(teacherAId, orgAId, 'TEACHER', `mem_ta_${suffix}`);
    tokens[unauthorizedTeacherAId] = makeToken(unauthorizedTeacherAId, orgAId, 'TEACHER', `mem_uta_${suffix}`);
    tokens[teacherBId] = makeToken(teacherBId, orgBId, 'TEACHER', `mem_tb_${suffix}`);
    tokens[studentA1Id] = makeToken(studentA1Id, orgAId, 'STUDENT', `mem_sa1_${suffix}`);
    tokens[studentA2ZeroScoreId] = makeToken(studentA2ZeroScoreId, orgAId, 'STUDENT', `mem_sa2_${suffix}`);
    tokens[unenrolledStudentAId] = makeToken(unenrolledStudentAId, orgAId, 'STUDENT', `mem_su_${suffix}`);
    tokens[studentBId] = makeToken(studentBId, orgBId, 'STUDENT', `mem_sb_${suffix}`);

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
    await pglite?.close();
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  let studentA1SubmissionId: string;

  it('Scenario A — First submission: enrolled active student submits assignment for the first time with score = NULL and no grading metadata', async () => {
    const fileUrlV1 = `/api/v1/storage/download-url/${fileObj1Id}`;
    const res = await apiRequest('POST', `/assignments/${assignmentAId}/submit`, tokens[studentA1Id], {
      submissionText: 'الإجابة الأولى: س = 4 أو س = -4',
      fileAttachmentUrl: fileUrlV1,
    });

    assert.equal(res.status, 200, `Expected 200 on first submission, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);
    assert.ok(res.body.data.id);
    studentA1SubmissionId = res.body.data.id;

    assert.equal(res.body.data.submissionText, 'الإجابة الأولى: س = 4 أو س = -4');
    assert.equal(res.body.data.fileAttachmentUrl, fileUrlV1);
    assert.equal(res.body.data.score, undefined);
    assert.equal(res.body.data.teacherFeedback, undefined);
    assert.equal(res.body.data.gradedAt, undefined);

    const dbRow = await pglite.query<Record<string, any>>(
      'SELECT id, submission_text, file_attachment_url, score, teacher_feedback, graded_at FROM submissions WHERE assignment_id = $1 AND student_id = $2',
      [assignmentAId, studentA1Id],
    );
    assert.equal(dbRow.rows.length, 1);
    assert.equal(dbRow.rows[0].id, studentA1SubmissionId);
    assert.equal(dbRow.rows[0].submission_text, 'الإجابة الأولى: س = 4 أو س = -4');
    assert.equal(dbRow.rows[0].file_attachment_url, fileUrlV1);
    assert.equal(dbRow.rows[0].score, null);
    assert.equal(dbRow.rows[0].teacher_feedback, null);
    assert.equal(dbRow.rows[0].graded_at, null);
  });

  it('Scenario B — Resubmission before grading: student can update text and attachment while score IS NULL, keeping a single submission row', async () => {
    const oldSubmittedAt = '2000-01-01T00:00:00.000Z';
    await pglite.query('UPDATE submissions SET submitted_at = $1 WHERE id = $2', [oldSubmittedAt, studentA1SubmissionId]);
    const fileUrlV2 = `/api/v1/storage/download-url/${fileObj2Id}`;
    const res = await apiRequest('POST', `/assignments/${assignmentAId}/submit`, tokens[studentA1Id], {
      submissionText: 'الإجابة المعدلة قبل التصحيح: س = 5 مع خطوات الحل التفصيلية',
      fileAttachmentUrl: fileUrlV2,
    });

    assert.equal(res.status, 200, `Expected 200 on pre-grading resubmission, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.id, studentA1SubmissionId, 'Must preserve the single submission row id');
    assert.ok(Date.parse(res.body.data.submittedAt) > Date.parse(oldSubmittedAt), 'Accepted resubmission must refresh its timestamp');
    const persistedTime = await pglite.query<{ submitted_at: Date }>('SELECT submitted_at FROM submissions WHERE id = $1', [studentA1SubmissionId]);
    assert.equal(new Date(persistedTime.rows[0].submitted_at).toISOString(), res.body.data.submittedAt);
    assert.equal(res.body.data.submissionText, 'الإجابة المعدلة قبل التصحيح: س = 5 مع خطوات الحل التفصيلية');
    assert.equal(res.body.data.fileAttachmentUrl, fileUrlV2);
    assert.equal(res.body.data.score, undefined);
    assert.equal(res.body.data.teacherFeedback, undefined);
    assert.equal(res.body.data.gradedAt, undefined);

    const dbRows = await pglite.query<Record<string, any>>(
      'SELECT id, submission_text, file_attachment_url, score, teacher_feedback, graded_at FROM submissions WHERE assignment_id = $1 AND student_id = $2',
      [assignmentAId, studentA1Id],
    );
    assert.equal(dbRows.rows.length, 1, 'UNIQUE(assignment_id, student_id) must keep a single row');
    assert.equal(dbRows.rows[0].id, studentA1SubmissionId);
    assert.equal(dbRows.rows[0].submission_text, 'الإجابة المعدلة قبل التصحيح: س = 5 مع خطوات الحل التفصيلية');
    assert.equal(dbRows.rows[0].file_attachment_url, fileUrlV2);
    assert.equal(dbRows.rows[0].score, null);
    assert.equal(dbRows.rows[0].teacher_feedback, null);
    assert.equal(dbRows.rows[0].graded_at, null);
  });

  it('Scenario C — Resubmission after grading: rejects resubmission with 409 SUBMISSION_ALREADY_GRADED and preserves original text, attachment, score, feedback, and graded_at', async () => {
    const fileUrlV2 = `/api/v1/storage/download-url/${fileObj2Id}`;
    const fileUrlV3Tampered = `/api/v1/storage/download-url/${fileObj3AfterGradeId}`;

    // 1. Teacher grades the submission
    const gradeRes = await apiRequest(
      'PUT',
      `/assignments/submissions/${studentA1SubmissionId}/grade`,
      tokens[teacherAId],
      {
        score: 92.5,
        teacherFeedback: 'أحسنت يا بطل، خطوات واضحة ومرتبة',
      },
    );
    assert.equal(gradeRes.status, 200, `Expected 200 when teacher grades submission: ${JSON.stringify(gradeRes.body)}`);
    assert.equal(gradeRes.body.data.score, 92.5);
    assert.equal(gradeRes.body.data.teacherFeedback, 'أحسنت يا بطل، خطوات واضحة ومرتبة');
    assert.ok(gradeRes.body.data.gradedAt);

    const beforeAttempt = await pglite.query<Record<string, any>>(
      'SELECT id, submission_text, file_attachment_url, score, teacher_feedback, graded_at, submitted_at FROM submissions WHERE id = $1',
      [studentA1SubmissionId],
    );
    const originalGradedAt = new Date(beforeAttempt.rows[0].graded_at as string | Date).toISOString();

    const originalSubmittedAt = new Date(beforeAttempt.rows[0].submitted_at as string | Date).toISOString();

    // 2. Student attempts to resubmit after grading via API
    const resubmitRes = await apiRequest(
      'POST',
      `/assignments/${assignmentAId}/submit`,
      tokens[studentA1Id],
      {
        submissionText: 'محاولة تغيير الإجابة بعد رصد الدرجة!',
        fileAttachmentUrl: fileUrlV3Tampered,
      },
    );

    assert.equal(resubmitRes.status, 409, `Expected 409 Conflict when resubmitting after grading, got ${resubmitRes.status}: ${JSON.stringify(resubmitRes.body)}`);
    assert.equal(resubmitRes.body.success, false);
    assert.equal(resubmitRes.body.error, 'SUBMISSION_ALREADY_GRADED');

    // 3. Verify concurrent / parallel resubmission attempts also fail atomically
    const concurrentResults = await Promise.all([
      apiRequest('POST', `/assignments/${assignmentAId}/submit`, tokens[studentA1Id], {
        submissionText: 'محاولة متزامنة 1',
      }),
      apiRequest('POST', `/assignments/${assignmentAId}/submit`, tokens[studentA1Id], {
        submissionText: 'محاولة متزامنة 2',
      }),
    ]);
    for (const r of concurrentResults) {
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'SUBMISSION_ALREADY_GRADED');
    }

    // 4. Verify direct persistence helper also refuses to overwrite a graded submission
    await assert.rejects(
      academicPersistence.submitAssignment({
        organizationId: orgAId,
        assignmentId: assignmentAId,
        studentId: studentA1Id,
        submissionText: 'محاولة عبر الطبقة الداخلية',
        fileAttachmentUrl: fileUrlV3Tampered,
      }),
      /SUBMISSION_ALREADY_GRADED/,
    );

    // 5. Verify PostgreSQL row is 100% untouched
    const afterAttempt = await pglite.query<Record<string, any>>(
      'SELECT id, submission_text, file_attachment_url, score, teacher_feedback, graded_at, submitted_at FROM submissions WHERE id = $1',
      [studentA1SubmissionId],
    );
    assert.equal(afterAttempt.rows.length, 1);
    assert.equal(afterAttempt.rows[0].submission_text, 'الإجابة المعدلة قبل التصحيح: س = 5 مع خطوات الحل التفصيلية');
    assert.equal(afterAttempt.rows[0].file_attachment_url, fileUrlV2);
    assert.equal(Number(afterAttempt.rows[0].score), 92.5);
    assert.equal(afterAttempt.rows[0].teacher_feedback, 'أحسنت يا بطل، خطوات واضحة ومرتبة');
    assert.equal(new Date(afterAttempt.rows[0].submitted_at as string | Date).toISOString(), originalSubmittedAt);
    assert.equal(new Date(afterAttempt.rows[0].graded_at as string | Date).toISOString(), originalGradedAt);
  });

  it('Scenario D — Edge case score = 0: submission graded with score = 0 is treated as graded (score IS NOT NULL) and locked against resubmission', async () => {
    // 1. Second student submits initial answer
    const firstSubmit = await apiRequest(
      'POST',
      `/assignments/${assignmentAId}/submit`,
      tokens[studentA2ZeroScoreId],
      {
        submissionText: 'إجابة غير صحيحة إطلاقاً',
      },
    );
    assert.equal(firstSubmit.status, 200);
    const zeroSubId = firstSubmit.body.data.id as string;

    // 2. Teacher grades with score = 0
    const gradeZeroRes = await apiRequest(
      'PUT',
      `/assignments/submissions/${zeroSubId}/grade`,
      tokens[teacherAId],
      {
        score: 0,
        teacherFeedback: 'الإجابة لا تتعلق بالسؤال المطلوب (درجة صفر)',
      },
    );
    assert.equal(gradeZeroRes.status, 200);
    assert.equal(gradeZeroRes.body.data.score, 0);

    // 3. Student attempts to resubmit after receiving score = 0
    const resubmitZeroRes = await apiRequest(
      'POST',
      `/assignments/${assignmentAId}/submit`,
      tokens[studentA2ZeroScoreId],
      {
        submissionText: 'محاولة استبدال الإجابة بعد الحصول على صفر',
      },
    );

    assert.equal(resubmitZeroRes.status, 409, `score = 0 must lock submission with 409, got ${resubmitZeroRes.status}: ${JSON.stringify(resubmitZeroRes.body)}`);
    assert.equal(resubmitZeroRes.body.success, false);
    assert.equal(resubmitZeroRes.body.error, 'SUBMISSION_ALREADY_GRADED');

    // Verify PostgreSQL state preserved score = 0 and original submission_text
    const dbCheck = await pglite.query<Record<string, any>>(
      'SELECT submission_text, score, teacher_feedback, graded_at, submitted_at FROM submissions WHERE id = $1',
      [zeroSubId],
    );
    assert.equal(dbCheck.rows.length, 1);
    assert.equal(dbCheck.rows[0].submission_text, 'إجابة غير صحيحة إطلاقاً');
    assert.equal(Number(dbCheck.rows[0].score), 0);
    assert.equal(dbCheck.rows[0].teacher_feedback, 'الإجابة لا تتعلق بالسؤال المطلوب (درجة صفر)');
    assert.notEqual(dbCheck.rows[0].graded_at, null);
  });

  it('Scenario E — Authorization, Tenant Isolation & Universal Identity remain strictly enforced', async () => {
    // 1. Unenrolled student in another classroom of Organization A cannot submit
    const unenrolledRes = await apiRequest(
      'POST',
      `/assignments/${assignmentAId}/submit`,
      tokens[unenrolledStudentAId],
      { submissionText: 'محاولة من طالب في شعبة أخرى' },
    );
    assert.equal(unenrolledRes.status, 403);
    assert.equal(unenrolledRes.body.error, 'FORBIDDEN');

    // 2. Unauthorized teacher in Organization A cannot grade the submission
    const unauthTeacherRes = await apiRequest(
      'PUT',
      `/assignments/submissions/${studentA1SubmissionId}/grade`,
      tokens[unauthorizedTeacherAId],
      { score: 50, teacherFeedback: 'تقييم غير مصرح' },
    );
    assert.equal(unauthTeacherRes.status, 403);
    assert.equal(unauthTeacherRes.body.error, 'FORBIDDEN');

    // 3. Cross-organization student (Org B) cannot submit to Organization A assignment
    const crossOrgStudentRes = await apiRequest(
      'POST',
      `/assignments/${assignmentAId}/submit`,
      tokens[studentBId],
      { submissionText: 'محاولة عبر منظمة أخرى' },
    );
    assert.equal(crossOrgStudentRes.status, 404);

    // 4. Cross-organization teacher (Org B) cannot grade Organization A submission
    const crossOrgTeacherRes = await apiRequest(
      'PUT',
      `/assignments/submissions/${studentA1SubmissionId}/grade`,
      tokens[teacherBId],
      { score: 10, teacherFeedback: 'تقييم من منظمة ب' },
    );
    assert.equal(crossOrgTeacherRes.status, 404);

    // 5. Universal Identity studentName is still accurately resolved when teacher reads assignment submissions
    const teacherDetailRes = await apiRequest('GET', `/assignments/${assignmentAId}`, tokens[teacherAId]);
    assert.equal(teacherDetailRes.status, 200);
    const submissions = teacherDetailRes.body.data.submissions as Array<any>;
    const subA1 = submissions.find((s) => s.id === studentA1SubmissionId);
    assert.ok(subA1);
    assert.equal(subA1.studentName, 'طالب الهوية الموحدة الأول');
    assert.equal(subA1.score, 92.5);
  });
});
