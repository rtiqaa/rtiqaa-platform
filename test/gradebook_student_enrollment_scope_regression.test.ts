import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import express from 'express';
import pg from 'pg';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Gradebook Blocker #1 — Student Enrollment Scope Consistency (PostgreSQL TDD Regression)', () => {
  let pglite: PGlite;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;

  let orgAId: string;
  let orgBId: string;
  let yearOldAId: string;
  let yearCurrentAId: string;
  let yearCurrentBId: string;
  let termOldAId: string;
  let termCurrentAId: string;
  let termCurrentBId: string;
  let classroomA1Id: string;
  let classroomA2Id: string;
  let classroomB1Id: string;
  let subjectAId: string;
  let subjectBId: string;

  let courseOldA1Id: string;
  let courseCurrentA1Id: string;
  let courseCurrentA2Id: string;
  let courseCurrentB1Id: string;

  let assessmentOldA1Id: string;
  let assessmentCurrentA1Id: string;
  let assessmentZeroScoreA1Id: string;
  let assessmentCurrentA2Id: string;
  let assessmentCurrentB1Id: string;

  let assignmentCurrentA1Id: string;

  let teacherAId: string;
  let teacherBId: string;

  // Scenario students
  let studentScenarioAId: string; // ACTIVE enrollment in A1 (current year), membership.classroom_id = NULL
  let studentScenarioBId: string; // ACTIVE enrollment in A2 (current year), stale membership.classroom_id = A1
  let studentScenarioCId: string; // membership.classroom_id = A1, but NO ACTIVE StudentEnrollment
  let studentScenarioDId: string; // ACTIVE enrollment in A2, attempting Gradebook Course A1
  let studentScenarioEId: string; // ACTIVE enrollment in A1 + yearOldAId, attempting Course Current A1
  let studentScenarioFSuspendedMemId: string; // membership status = SUSPENDED
  let studentScenarioFSuspendedRecordId: string; // student_records status = SUSPENDED
  let studentScenarioFTransferredEnrollmentId: string; // student_enrollments status = TRANSFERRED
  let studentScenarioGMultiOrgId: string; // Universal Identity in Org A (A1) & Org B (B1), membership.classroom_id = NULL

  const tokens: Record<string, string> = {};

  function makeOrgToken(userId: string, orgId: string, role: 'TEACHER' | 'STUDENT' | 'ORG_ADMIN', memId: string): string {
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

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_gb_b1';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_gradebook_blocker1';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearOldAId = `year_old_a_${suffix}`;
    yearCurrentAId = `year_cur_a_${suffix}`;
    yearCurrentBId = `year_cur_b_${suffix}`;
    termOldAId = `term_old_a_${suffix}`;
    termCurrentAId = `term_cur_a_${suffix}`;
    termCurrentBId = `term_cur_b_${suffix}`;
    classroomA1Id = `class_a1_${suffix}`;
    classroomA2Id = `class_a2_${suffix}`;
    classroomB1Id = `class_b1_${suffix}`;
    subjectAId = `subj_a_${suffix}`;
    subjectBId = `subj_b_${suffix}`;

    courseOldA1Id = `course_old_a1_${suffix}`;
    courseCurrentA1Id = `course_cur_a1_${suffix}`;
    courseCurrentA2Id = `course_cur_a2_${suffix}`;
    courseCurrentB1Id = `course_cur_b1_${suffix}`;

    assessmentOldA1Id = `assess_old_a1_${suffix}`;
    assessmentCurrentA1Id = `assess_cur_a1_${suffix}`;
    assessmentZeroScoreA1Id = `assess_zero_a1_${suffix}`;
    assessmentCurrentA2Id = `assess_cur_a2_${suffix}`;
    assessmentCurrentB1Id = `assess_cur_b1_${suffix}`;

    assignmentCurrentA1Id = `asg_cur_a1_${suffix}`;

    teacherAId = `usr_teacher_a_${suffix}`;
    teacherBId = `usr_teacher_b_${suffix}`;

    studentScenarioAId = `usr_gb_scen_a_${suffix}`;
    studentScenarioBId = `usr_gb_scen_b_${suffix}`;
    studentScenarioCId = `usr_gb_scen_c_${suffix}`;
    studentScenarioDId = `usr_gb_scen_d_${suffix}`;
    studentScenarioEId = `usr_gb_scen_e_${suffix}`;
    studentScenarioFSuspendedMemId = `usr_gb_scen_f_mem_${suffix}`;
    studentScenarioFSuspendedRecordId = `usr_gb_scen_f_rec_${suffix}`;
    studentScenarioFTransferredEnrollmentId = `usr_gb_scen_f_enr_${suffix}`;
    studentScenarioGMultiOrgId = `usr_gb_scen_g_multi_${suffix}`;

    // 1. Organizations
    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'Organization A', TRUE), ($3, $4, 'Organization B', TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );

    // 2. Academic Years
    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2025-2026', '2025-09-01', '2026-06-30', FALSE),
              ($3, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE),
              ($4, $5, '2026-2027 B', '2026-09-01', '2027-06-30', TRUE)`,
      [yearOldAId, orgAId, yearCurrentAId, yearCurrentBId, orgBId],
    );

    // 3. Terms
    await pglite.query(
      `INSERT INTO terms (id, organization_id, academic_year_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, $3, 'الفصل الأول 2025', '2025-09-01', '2026-01-31', FALSE),
              ($4, $2, $5, 'الفصل الأول 2026', '2026-09-01', '2027-01-31', TRUE),
              ($6, $7, $8, 'الفصل الأول 2026 ب', '2026-09-01', '2027-01-31', TRUE)`,
      [termOldAId, orgAId, yearOldAId, termCurrentAId, yearCurrentAId, termCurrentBId, orgBId, yearCurrentBId],
    );

    // 4. Grade Levels & Classrooms
    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'الصف العاشر أ', 10), ($3, $4, 'الصف العاشر ب', 10)`,
      [`grade_a_${suffix}`, orgAId, `grade_b_${suffix}`, orgBId],
    );
    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10-A1', 30),
              ($4, $2, $3, '10-A2', 30),
              ($5, $6, $7, '10-B1', 30)`,
      [classroomA1Id, orgAId, `grade_a_${suffix}`, classroomA2Id, classroomB1Id, orgBId, `grade_b_${suffix}`],
    );

    // 5. Subjects
    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات', $3), ($4, $5, 'الفيزياء', $6)`,
      [subjectAId, orgAId, `MATH-${suffix}`, subjectBId, orgBId, `PHYS-${suffix}`],
    );

    // 6. Universal Identity Users
    const usersToInsert = [
      [teacherAId, 'معلم أ', 'TEACHER'],
      [teacherBId, 'معلم ب', 'TEACHER'],
      [studentScenarioAId, 'طالب أ - عضوية بدون شعبة', 'STUDENT'],
      [studentScenarioBId, 'طالب ب - عضوية بشعبة قديمة', 'STUDENT'],
      [studentScenarioCId, 'طالب ج - عضوية بشعبة بدون تسجيل', 'STUDENT'],
      [studentScenarioDId, 'طالب د - مسجل في شعبة أ2', 'STUDENT'],
      [studentScenarioEId, 'طالب هـ - مسجل في سنة سابقة', 'STUDENT'],
      [studentScenarioFSuspendedMemId, 'طالب و1 - عضوية موقوفة', 'STUDENT'],
      [studentScenarioFSuspendedRecordId, 'طالب و2 - سجل موقوف', 'STUDENT'],
      [studentScenarioFTransferredEnrollmentId, 'طالب و3 - تسجيل منقول', 'STUDENT'],
      [studentScenarioGMultiOrgId, 'طالب ز - هوية موحدة عبر مدرستين', 'STUDENT'],
    ] as const;

    for (const [id, name, role] of usersToInsert) {
      await pglite.query(
        `INSERT INTO users (id, organization_id, email, full_name, role, is_active, classroom_id)
         VALUES ($1, NULL, $2, $3, $4, TRUE, NULL)`,
        [id, `${id}@example.test`, name, role],
      );
    }

    // 7. Organization Memberships
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE', NULL),
              ($4, $5, $6, 'TEACHER', 'ACTIVE', NULL)`,
      [`mem_ta_${suffix}`, teacherAId, orgAId, `mem_tb_${suffix}`, teacherBId, orgBId],
    );

    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', NULL, 'STU-A'),
              ($4, $5, $3, 'STUDENT', 'ACTIVE', $6, 'STU-B'),
              ($7, $8, $3, 'STUDENT', 'ACTIVE', $6, 'STU-C'),
              ($9, $10, $3, 'STUDENT', 'ACTIVE', $11, 'STU-D'),
              ($12, $13, $3, 'STUDENT', 'ACTIVE', $6, 'STU-E'),
              ($14, $15, $3, 'STUDENT', 'SUSPENDED', $6, 'STU-F-MEM'),
              ($16, $17, $3, 'STUDENT', 'ACTIVE', $6, 'STU-F-REC'),
              ($18, $19, $3, 'STUDENT', 'ACTIVE', $6, 'STU-F-ENR'),
              ($20, $21, $3, 'STUDENT', 'ACTIVE', NULL, 'STU-G-A'),
              ($22, $21, $23, 'STUDENT', 'ACTIVE', NULL, 'STU-G-B')`,
      [
        `mem_scen_a_${suffix}`, studentScenarioAId, orgAId,
        `mem_scen_b_${suffix}`, studentScenarioBId, classroomA1Id,
        `mem_scen_c_${suffix}`, studentScenarioCId,
        `mem_scen_d_${suffix}`, studentScenarioDId, classroomA2Id,
        `mem_scen_e_${suffix}`, studentScenarioEId,
        `mem_scen_f_mem_${suffix}`, studentScenarioFSuspendedMemId,
        `mem_scen_f_rec_${suffix}`, studentScenarioFSuspendedRecordId,
        `mem_scen_f_enr_${suffix}`, studentScenarioFTransferredEnrollmentId,
        `mem_scen_g_orga_${suffix}`, studentScenarioGMultiOrgId,
        `mem_scen_g_orgb_${suffix}`, orgBId,
      ],
    );

    // 8. Student Records
    const activeRecordsOrgA = [
      [studentScenarioAId, '1000000201'],
      [studentScenarioBId, '1000000202'],
      [studentScenarioCId, '1000000203'],
      [studentScenarioDId, '1000000204'],
      [studentScenarioEId, '1000000205'],
      [studentScenarioFSuspendedMemId, '1000000206'],
      [studentScenarioFTransferredEnrollmentId, '1000000208'],
      [studentScenarioGMultiOrgId, '1000000209'],
    ] as const;

    for (const [stuId, natId] of activeRecordsOrgA) {
      await pglite.query(
        `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
         VALUES ($1, $2, $3, $4, '2011-01-01', 'MALE', '2026-09-01', 'ولي أمر', '+966500000000', 'FATHER', 'ACTIVE')`,
        [`srec_${stuId}`, orgAId, stuId, natId],
      );
    }

    // Scenario F2: SUSPENDED student_record in Org A
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '1000000207', '2011-01-01', 'MALE', '2026-09-01', 'ولي أمر', '+966500000000', 'FATHER', 'SUSPENDED')`,
      [`srec_${studentScenarioFSuspendedRecordId}`, orgAId, studentScenarioFSuspendedRecordId],
    );

    // Scenario G: ACTIVE student_record in Org B
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '2000000209', '2011-01-01', 'MALE', '2026-09-01', 'ولي أمر ب', '+966500000009', 'FATHER', 'ACTIVE')`,
      [`srec_orgb_${studentScenarioGMultiOrgId}`, orgBId, studentScenarioGMultiOrgId],
    );

    // 9. Student Enrollments (Source of Truth for classroom + academic_year)
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'R-A', 'ACTIVE'),
              ($6, $2, $7, $8, $5, 'R-B', 'ACTIVE'),
              ($9, $2, $10, $8, $5, 'R-D', 'ACTIVE'),
              ($11, $2, $12, $4, $13, 'R-E-OLD', 'ACTIVE'),
              ($14, $2, $15, $4, $5, 'R-F-MEM', 'ACTIVE'),
              ($16, $2, $17, $4, $5, 'R-F-REC', 'ACTIVE'),
              ($18, $2, $19, $4, $5, 'R-F-ENR', 'TRANSFERRED'),
              ($20, $2, $21, $4, $5, 'R-G-A', 'ACTIVE'),
              ($22, $23, $21, $24, $25, 'R-G-B', 'ACTIVE')`,
      [
        `senr_a_${suffix}`, orgAId, studentScenarioAId, classroomA1Id, yearCurrentAId,
        `senr_b_${suffix}`, studentScenarioBId, classroomA2Id,
        `senr_d_${suffix}`, studentScenarioDId,
        `senr_e_${suffix}`, studentScenarioEId, yearOldAId,
        `senr_f_mem_${suffix}`, studentScenarioFSuspendedMemId,
        `senr_f_rec_${suffix}`, studentScenarioFSuspendedRecordId,
        `senr_f_enr_${suffix}`, studentScenarioFTransferredEnrollmentId,
        `senr_g_a_${suffix}`, studentScenarioGMultiOrgId,
        `senr_g_b_${suffix}`, orgBId, classroomB1Id, yearCurrentBId,
      ],
    );

    // 10. Courses, Assessments, and Graded Assignment
    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'مقرر أ1 - السنة القديمة'),
              ($7, $2, $3, $8, $5, $6, 'مقرر أ1 - السنة الحالية'),
              ($9, $2, $3, $8, $5, $10, 'مقرر أ2 - السنة الحالية'),
              ($11, $12, $13, $14, $15, $16, 'مقرر ب1 - المدرسة ب')`,
      [
        courseOldA1Id, orgAId, subjectAId, termOldAId, teacherAId, classroomA1Id,
        courseCurrentA1Id, termCurrentAId,
        courseCurrentA2Id, classroomA2Id,
        courseCurrentB1Id, orgBId, subjectBId, termCurrentBId, teacherBId, classroomB1Id,
      ],
    );

    await pglite.query(
      `INSERT INTO assessments (id, organization_id, course_id, subject_id, classroom_id, term_id, academic_year_id, title, category, max_score, weight_percentage, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'اختبار أ1 القديم', 'QUIZ', 20, 20, 'PUBLISHED', $8),
              ($9, $2, $10, $4, $5, $11, $12, 'اختبار أ1 الحالي', 'MIDTERM', 50, 40, 'PUBLISHED', $8),
              ($13, $2, $10, $4, $5, $11, $12, 'اختبار درجة صفر أ1', 'QUIZ', 10, 10, 'PUBLISHED', $8),
              ($14, $2, $15, $4, $16, $11, $12, 'اختبار أ2 الحالي', 'MIDTERM', 50, 40, 'PUBLISHED', $8),
              ($17, $18, $19, $20, $21, $22, $23, 'اختبار ب1 الحالي', 'MIDTERM', 50, 40, 'PUBLISHED', $24)`,
      [
        assessmentOldA1Id, orgAId, courseOldA1Id, subjectAId, classroomA1Id, termOldAId, yearOldAId, teacherAId,
        assessmentCurrentA1Id, courseCurrentA1Id, termCurrentAId, yearCurrentAId,
        assessmentZeroScoreA1Id,
        assessmentCurrentA2Id, courseCurrentA2Id, classroomA2Id,
        assessmentCurrentB1Id, orgBId, courseCurrentB1Id, subjectBId, classroomB1Id, termCurrentBId, yearCurrentBId, teacherBId,
      ],
    );

    // Assignment + graded submission for Scenario A in Course Current A1
    await pglite.query(
      `INSERT INTO assignments (id, organization_id, course_id, title, description, max_score, due_date, attachments)
       VALUES ($1, $2, $3, 'واجب أ1 المصحح', 'وصف الواجب', 30, '2026-12-15T23:59:00.000Z', '[]'::jsonb)`,
      [assignmentCurrentA1Id, orgAId, courseCurrentA1Id],
    );
    await pglite.query(
      `INSERT INTO submissions (id, organization_id, assignment_id, student_id, submission_text, score, teacher_feedback, graded_at)
       VALUES ($1, $2, $3, $4, 'إجابة الطالب أ', 27, 'ممتاز في الواجب', clock_timestamp())`,
      [`sub_scen_a_${suffix}`, orgAId, assignmentCurrentA1Id, studentScenarioAId],
    );

    // Tokens
    tokens[teacherAId] = makeOrgToken(teacherAId, orgAId, 'TEACHER', `mem_ta_${suffix}`);
    tokens[teacherBId] = makeOrgToken(teacherBId, orgBId, 'TEACHER', `mem_tb_${suffix}`);
    tokens[studentScenarioAId] = makeOrgToken(studentScenarioAId, orgAId, 'STUDENT', `mem_scen_a_${suffix}`);
    tokens[studentScenarioBId] = makeOrgToken(studentScenarioBId, orgAId, 'STUDENT', `mem_scen_b_${suffix}`);
    tokens[studentScenarioCId] = makeOrgToken(studentScenarioCId, orgAId, 'STUDENT', `mem_scen_c_${suffix}`);
    tokens[studentScenarioDId] = makeOrgToken(studentScenarioDId, orgAId, 'STUDENT', `mem_scen_d_${suffix}`);
    tokens[studentScenarioEId] = makeOrgToken(studentScenarioEId, orgAId, 'STUDENT', `mem_scen_e_${suffix}`);
    tokens[studentScenarioFSuspendedMemId] = makeOrgToken(studentScenarioFSuspendedMemId, orgAId, 'STUDENT', `mem_scen_f_mem_${suffix}`);
    tokens[studentScenarioFSuspendedRecordId] = makeOrgToken(studentScenarioFSuspendedRecordId, orgAId, 'STUDENT', `mem_scen_f_rec_${suffix}`);
    tokens[studentScenarioFTransferredEnrollmentId] = makeOrgToken(studentScenarioFTransferredEnrollmentId, orgAId, 'STUDENT', `mem_scen_f_enr_${suffix}`);
    tokens[`${studentScenarioGMultiOrgId}_orgA`] = makeOrgToken(studentScenarioGMultiOrgId, orgAId, 'STUDENT', `mem_scen_g_orga_${suffix}`);
    tokens[`${studentScenarioGMultiOrgId}_orgB`] = makeOrgToken(studentScenarioGMultiOrgId, orgBId, 'STUDENT', `mem_scen_g_orgb_${suffix}`);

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

  it('Scenario A: membership.classroom_id = NULL with ACTIVE StudentEnrollment -> appears in roster & matrix, teacher records grade, student sees assessment + assignment grades in my-grades', async () => {
    // 1. Assessment roster includes studentScenarioAId
    const rosterRes = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterRes.status, 200, JSON.stringify(rosterRes.body));
    const rosterStudentIds = rosterRes.body.data.roster.map((r: any) => r.studentId);
    assert.ok(
      rosterStudentIds.includes(studentScenarioAId),
      `Expected studentScenarioAId (membership.classroom_id = NULL) in assessment roster, got: ${JSON.stringify(rosterStudentIds)}`,
    );

    // 2. Teacher records assessment grade for studentScenarioAId
    const gradeRes = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioAId, score: 45, feedback: 'أداء رائع في الاختبار النصفي' }],
    });
    assert.equal(gradeRes.status, 200, `Expected 200 when grading student with membership.classroom_id = NULL, got ${gradeRes.status}: ${JSON.stringify(gradeRes.body)}`);

    // 3. Verify saved in PostgreSQL assessment_grades
    const dbGrade = await pglite.query(
      'SELECT score, feedback FROM assessment_grades WHERE organization_id = $1 AND assessment_id = $2 AND student_id = $3',
      [orgAId, assessmentCurrentA1Id, studentScenarioAId],
    );
    assert.equal(dbGrade.rows.length, 1);
    assert.equal(Number((dbGrade.rows[0] as any).score), 45);

    // 4. Course matrix includes studentScenarioAId with both assessment and assignment scores
    const matrixRes = await apiRequest('GET', `/gradebook?courseId=${courseCurrentA1Id}`, tokens[teacherAId]);
    assert.equal(matrixRes.status, 200, JSON.stringify(matrixRes.body));
    const matrixRow = matrixRes.body.data.students.find((s: any) => s.studentId === studentScenarioAId);
    assert.ok(matrixRow, 'Student with membership.classroom_id = NULL must appear in Gradebook matrix');
    assert.equal(matrixRow.scores[assessmentCurrentA1Id]?.score, 45);
    assert.equal(matrixRow.scores[assignmentCurrentA1Id]?.score, 27);
    assert.equal(matrixRow.totalEarned, 72);
    assert.equal(matrixRow.totalMax, 80);

    // 5. Student can read the assessment and sees grades in my-grades / performance
    const stuAssessRes = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}`, tokens[studentScenarioAId]);
    assert.equal(stuAssessRes.status, 200, JSON.stringify(stuAssessRes.body));

    const myGradesRes = await apiRequest('GET', '/gradebook/my-grades', tokens[studentScenarioAId]);
    assert.equal(myGradesRes.status, 200, JSON.stringify(myGradesRes.body));
    const coursePerf = myGradesRes.body.data.courses.find((c: any) => c.courseId === courseCurrentA1Id);
    assert.ok(coursePerf, 'Student with membership.classroom_id = NULL must see enrolled course in my-grades');
    const assessItem = coursePerf.assessments.find((a: any) => a.assessmentId === assessmentCurrentA1Id);
    const assignItem = coursePerf.assessments.find((a: any) => a.assessmentId === assignmentCurrentA1Id);
    assert.equal(assessItem?.score, 45);
    assert.equal(assessItem?.status, 'GRADED');
    assert.equal(assignItem?.score, 27);
    assert.equal(assignItem?.status, 'GRADED');
  });

  it('Scenario B: stale membership.classroom_id (Classroom A1) while ACTIVE StudentEnrollment is in Classroom A2 -> StudentEnrollment A2 wins as Source of Truth', async () => {
    // 1. Appears in Course A2 roster & matrix, NOT in stale Course A1 roster & matrix
    const rosterA2 = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA2Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterA2.status, 200);
    assert.ok(
      rosterA2.body.data.roster.some((r: any) => r.studentId === studentScenarioBId),
      'Student B must appear in Classroom A2 roster matching ACTIVE StudentEnrollment',
    );

    const rosterStaleA1 = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterStaleA1.status, 200);
    assert.ok(
      !rosterStaleA1.body.data.roster.some((r: any) => r.studentId === studentScenarioBId),
      'Student B must NOT appear in stale Classroom A1 roster',
    );

    // 2. Teacher can grade Student B in Course A2 (200), but grading in stale Course A1 is rejected (400 INELIGIBLE_STUDENT)
    const gradeA2 = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA2Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioBId, score: 42 }],
    });
    assert.equal(gradeA2.status, 200, JSON.stringify(gradeA2.body));

    const gradeStaleA1 = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioBId, score: 42 }],
    });
    assert.equal(gradeStaleA1.status, 400);
    assert.equal(gradeStaleA1.body.error, 'INELIGIBLE_STUDENT');

    // 3. Student B can read Course A2 assessment (200), denied on stale Course A1 assessment (403)
    assert.equal((await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA2Id}`, tokens[studentScenarioBId])).status, 200);
    assert.equal((await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}`, tokens[studentScenarioBId])).status, 403);

    // 4. Student B my-grades shows Course A2 only, NOT stale Course A1
    const myGradesB = await apiRequest('GET', '/gradebook/my-grades', tokens[studentScenarioBId]);
    assert.equal(myGradesB.status, 200);
    assert.deepEqual(myGradesB.body.data.courses.map((c: any) => c.courseId), [courseCurrentA2Id]);
  });

  it('Scenario C: membership.classroom_id is set to Classroom A1 but NO ACTIVE StudentEnrollment exists -> excluded from roster, denied grading, denied read', async () => {
    const rosterA1 = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterA1.status, 200);
    assert.ok(!rosterA1.body.data.roster.some((r: any) => r.studentId === studentScenarioCId));

    const gradeRes = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioCId, score: 35 }],
    });
    assert.equal(gradeRes.status, 400);
    assert.equal(gradeRes.body.error, 'INELIGIBLE_STUDENT');

    assert.equal((await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}`, tokens[studentScenarioCId])).status, 403);

    const listRes = await apiRequest('GET', '/gradebook/assessments', tokens[studentScenarioCId]);
    assert.equal(listRes.status, 200);
    assert.deepEqual(listRes.body.data, []);

    const myGradesC = await apiRequest('GET', '/gradebook/my-grades', tokens[studentScenarioCId]);
    assert.equal(myGradesC.status, 200);
    assert.deepEqual(myGradesC.body.data.courses, []);
  });

  it('Scenario D: ACTIVE enrollment in Classroom A2 attempting Gradebook Course A1 -> DENIED', async () => {
    const gradeRes = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioDId, score: 30 }],
    });
    assert.equal(gradeRes.status, 400);
    assert.equal(gradeRes.body.error, 'INELIGIBLE_STUDENT');

    assert.equal((await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}`, tokens[studentScenarioDId])).status, 403);
  });

  it('Scenario E: ACTIVE enrollment in OLD AcademicYear attempting current AcademicYear course in same classroom -> DENIED', async () => {
    const rosterCurA1 = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterCurA1.status, 200);
    assert.ok(!rosterCurA1.body.data.roster.some((r: any) => r.studentId === studentScenarioEId));

    const gradeCurRes = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioEId, score: 30 }],
    });
    assert.equal(gradeCurRes.status, 400);
    assert.equal(gradeCurRes.body.error, 'INELIGIBLE_STUDENT');

    assert.equal((await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}`, tokens[studentScenarioEId])).status, 403);

    const myGradesE = await apiRequest('GET', '/gradebook/my-grades', tokens[studentScenarioEId]);
    assert.equal(myGradesE.status, 200);
    assert.deepEqual(myGradesE.body.data.courses.map((c: any) => c.courseId), [courseOldA1Id]);
  });

  it('Scenario F: non-ACTIVE membership, ineligible StudentRecord (SUSPENDED), or non-ACTIVE StudentEnrollment (TRANSFERRED) -> DENIED', async () => {
    const rosterCurA1 = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterCurA1.status, 200);
    const rosterIds = rosterCurA1.body.data.roster.map((r: any) => r.studentId);

    for (const stuId of [studentScenarioFSuspendedMemId, studentScenarioFSuspendedRecordId, studentScenarioFTransferredEnrollmentId]) {
      assert.ok(!rosterIds.includes(stuId), `Ineligible student ${stuId} must not appear in roster`);

      const gradeRes = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
        grades: [{ studentId: stuId, score: 25 }],
      });
      assert.equal(gradeRes.status, 400);
      assert.equal(gradeRes.body.error, 'INELIGIBLE_STUDENT');

      const readRes = await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentA1Id}`, tokens[stuId]);
      assert.equal(readRes.status, 403);
    }
  });

  it('Scenario G: Universal Identity student across Organization A and Organization B has strict per-tenant Gradebook isolation', async () => {
    // Grade in Org A (score = 48) and Org B (score = 39)
    const gradeOrgA = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioGMultiOrgId, score: 48, feedback: 'تقييم مدرسة أ' }],
    });
    assert.equal(gradeOrgA.status, 200, JSON.stringify(gradeOrgA.body));

    const gradeOrgB = await apiRequest('POST', `/gradebook/assessments/${assessmentCurrentB1Id}/grades`, tokens[teacherBId], {
      grades: [{ studentId: studentScenarioGMultiOrgId, score: 39, feedback: 'تقييم مدرسة ب' }],
    });
    assert.equal(gradeOrgB.status, 200, JSON.stringify(gradeOrgB.body));

    // In Org A context: sees only Org A course and Org A score
    const myGradesOrgA = await apiRequest('GET', '/gradebook/my-grades', tokens[`${studentScenarioGMultiOrgId}_orgA`]);
    assert.equal(myGradesOrgA.status, 200);
    assert.deepEqual(myGradesOrgA.body.data.courses.map((c: any) => c.courseId), [courseCurrentA1Id]);
    const assessA = myGradesOrgA.body.data.courses[0].assessments.find((a: any) => a.assessmentId === assessmentCurrentA1Id);
    assert.equal(assessA?.score, 48);

    // Cross-org read attempt with Org A token on Org B assessment -> 404
    assert.equal(
      (await apiRequest('GET', `/gradebook/assessments/${assessmentCurrentB1Id}`, tokens[`${studentScenarioGMultiOrgId}_orgA`])).status,
      404,
    );

    // In Org B context: sees only Org B course and Org B score
    const myGradesOrgB = await apiRequest('GET', '/gradebook/my-grades', tokens[`${studentScenarioGMultiOrgId}_orgB`]);
    assert.equal(myGradesOrgB.status, 200);
    assert.deepEqual(myGradesOrgB.body.data.courses.map((c: any) => c.courseId), [courseCurrentB1Id]);
    const assessB = myGradesOrgB.body.data.courses[0].assessments.find((a: any) => a.assessmentId === assessmentCurrentB1Id);
    assert.equal(assessB?.score, 39);
  });

  it('Scenario H: score = 0 is persisted and returned as a valid numeric 0 GRADED score (never treated as Missing/Pending/null)', async () => {
    const gradeZeroRes = await apiRequest('POST', `/gradebook/assessments/${assessmentZeroScoreA1Id}/grades`, tokens[teacherAId], {
      grades: [{ studentId: studentScenarioAId, score: 0, feedback: 'لم يجب عن الأسئلة' }],
    });
    assert.equal(gradeZeroRes.status, 200, JSON.stringify(gradeZeroRes.body));
    assert.equal(gradeZeroRes.body.data[0].score, 0);
    assert.equal(gradeZeroRes.body.data[0].percentage, 0);

    // Check assessment grades roster
    const rosterRes = await apiRequest('GET', `/gradebook/assessments/${assessmentZeroScoreA1Id}/grades`, tokens[teacherAId]);
    assert.equal(rosterRes.status, 200);
    const studentEntry = rosterRes.body.data.roster.find((r: any) => r.studentId === studentScenarioAId);
    assert.ok(studentEntry);
    assert.equal(studentEntry.score, 0);
    assert.equal(studentEntry.percentage, 0);
    assert.equal(studentEntry.status, 'GRADED');

    // Check course matrix
    const matrixRes = await apiRequest('GET', `/gradebook?courseId=${courseCurrentA1Id}`, tokens[teacherAId]);
    assert.equal(matrixRes.status, 200);
    const matrixStudent = matrixRes.body.data.students.find((s: any) => s.studentId === studentScenarioAId);
    assert.ok(matrixStudent);
    assert.equal(matrixStudent.scores[assessmentZeroScoreA1Id]?.score, 0);
    assert.equal(matrixStudent.scores[assessmentZeroScoreA1Id]?.percentage, 0);
    assert.equal(matrixStudent.scores[assessmentZeroScoreA1Id]?.status, 'GRADED');

    // Check student my-grades performance
    const myGradesRes = await apiRequest('GET', '/gradebook/my-grades', tokens[studentScenarioAId]);
    assert.equal(myGradesRes.status, 200);
    const coursePerf = myGradesRes.body.data.courses.find((c: any) => c.courseId === courseCurrentA1Id);
    const zeroItem = coursePerf.assessments.find((a: any) => a.assessmentId === assessmentZeroScoreA1Id);
    assert.ok(zeroItem);
    assert.equal(zeroItem.score, 0);
    assert.equal(zeroItem.percentage, 0);
    assert.equal(zeroItem.status, 'GRADED');
  });
});
