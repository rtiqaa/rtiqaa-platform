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
import { getStudentCourseIds } from '../server/platform/rbacPersistence.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Assignments Blocker #4 — Student Course/Assignment Scope Consistency (PostgreSQL TDD Regression)', () => {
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

  let assignmentOldA1Id: string;
  let assignmentCurrentA1Id: string;
  let assignmentCurrentA2Id: string;
  let assignmentCurrentB1Id: string;

  let teacherAId: string;
  let teacherBId: string;

  // Scenario actors
  let studentScenarioAId: string; // ACTIVE enrollment in A1 (current year), membership.classroom_id = NULL
  let studentScenarioBId: string; // ACTIVE enrollment in A2 (current year), stale membership.classroom_id = A1
  let studentScenarioCId: string; // membership.classroom_id = A1, but NO ACTIVE StudentEnrollment
  let studentScenarioDId: string; // ACTIVE enrollment in A2, trying to access A1
  let studentScenarioEId: string; // ACTIVE enrollment in A1 for OLD academic year (yearOldAId), trying to access current year course/assignment in A1
  let studentScenarioFTransferredEnrollmentId: string; // membership + record ACTIVE, but enrollment status = TRANSFERRED
  let studentScenarioFSuspendedRecordId: string; // membership + enrollment ACTIVE, but student_records.status = SUSPENDED
  let studentScenarioGMultiOrgId: string; // Universal Identity in both Org A (enrolled in A1) and Org B (enrolled in B1), with membership.classroom_id = NULL in both

  const tokens: Record<string, string> = {};

  function makeOrgToken(userId: string, orgId: string, role: 'TEACHER' | 'STUDENT', memId: string): string {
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
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_asg_b4';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_assignments_blocker4';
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

    assignmentOldA1Id = `asg_old_a1_${suffix}`;
    assignmentCurrentA1Id = `asg_cur_a1_${suffix}`;
    assignmentCurrentA2Id = `asg_cur_a2_${suffix}`;
    assignmentCurrentB1Id = `asg_cur_b1_${suffix}`;

    teacherAId = `usr_teacher_a_${suffix}`;
    teacherBId = `usr_teacher_b_${suffix}`;

    studentScenarioAId = `usr_stu_scen_a_${suffix}`;
    studentScenarioBId = `usr_stu_scen_b_${suffix}`;
    studentScenarioCId = `usr_stu_scen_c_${suffix}`;
    studentScenarioDId = `usr_stu_scen_d_${suffix}`;
    studentScenarioEId = `usr_stu_scen_e_${suffix}`;
    studentScenarioFTransferredEnrollmentId = `usr_stu_scen_f_enr_${suffix}`;
    studentScenarioFSuspendedRecordId = `usr_stu_scen_f_rec_${suffix}`;
    studentScenarioGMultiOrgId = `usr_stu_scen_g_multi_${suffix}`;

    // 1. Organizations
    await pglite.query(
      `INSERT INTO organizations (id, slug, name, is_active)
       VALUES ($1, $2, 'Organization A', TRUE), ($3, $4, 'Organization B', TRUE)`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );

    // 2. Academic Years (Old Year + Current Year in Org A, Current Year in Org B)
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

    // 6. Universal Identity Users (users.organization_id = NULL, users.classroom_id = NULL)
    const usersToInsert = [
      [teacherAId, 'معلم أ', 'TEACHER'],
      [teacherBId, 'معلم ب', 'TEACHER'],
      [studentScenarioAId, 'طالب أ - عضوية بدون شعبة', 'STUDENT'],
      [studentScenarioBId, 'طالب ب - عضوية بشعبة قديمة', 'STUDENT'],
      [studentScenarioCId, 'طالب ج - عضوية بشعبة بدون تسجيل', 'STUDENT'],
      [studentScenarioDId, 'طالب د - مسجل في شعبة أ2', 'STUDENT'],
      [studentScenarioEId, 'طالب هـ - مسجل في سنة سابقة', 'STUDENT'],
      [studentScenarioFTransferredEnrollmentId, 'طالب و1 - تسجيل منقول', 'STUDENT'],
      [studentScenarioFSuspendedRecordId, 'طالب و2 - سجل موقوف', 'STUDENT'],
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
    // Teacher memberships
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE', NULL),
              ($4, $5, $6, 'TEACHER', 'ACTIVE', NULL)`,
      [`mem_ta_${suffix}`, teacherAId, orgAId, `mem_tb_${suffix}`, teacherBId, orgBId],
    );

    // Student memberships:
    // Scenario A: classroom_id = NULL
    // Scenario B: classroom_id = classroomA1Id (stale! Actual enrollment is in classroomA2Id)
    // Scenario C: classroom_id = classroomA1Id (set, but NO enrollment in student_enrollments)
    // Scenario D: classroom_id = classroomA2Id (enrolled in classroomA2Id)
    // Scenario E: classroom_id = classroomA1Id (enrolled in classroomA1Id in OLD year only)
    // Scenario F1: classroom_id = classroomA1Id (enrollment status = TRANSFERRED)
    // Scenario F2: classroom_id = classroomA1Id (student_records status = SUSPENDED)
    // Scenario G: classroom_id = NULL in Org A, classroom_id = NULL in Org B
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', NULL),
              ($4, $5, $3, 'STUDENT', 'ACTIVE', $6),
              ($7, $8, $3, 'STUDENT', 'ACTIVE', $6),
              ($9, $10, $3, 'STUDENT', 'ACTIVE', $11),
              ($12, $13, $3, 'STUDENT', 'ACTIVE', $6),
              ($14, $15, $3, 'STUDENT', 'ACTIVE', $6),
              ($16, $17, $3, 'STUDENT', 'ACTIVE', $6),
              ($18, $19, $3, 'STUDENT', 'ACTIVE', NULL),
              ($20, $19, $21, 'STUDENT', 'ACTIVE', NULL)`,
      [
        `mem_scen_a_${suffix}`, studentScenarioAId, orgAId,
        `mem_scen_b_${suffix}`, studentScenarioBId, classroomA1Id,
        `mem_scen_c_${suffix}`, studentScenarioCId,
        `mem_scen_d_${suffix}`, studentScenarioDId, classroomA2Id,
        `mem_scen_e_${suffix}`, studentScenarioEId,
        `mem_scen_f1_${suffix}`, studentScenarioFTransferredEnrollmentId,
        `mem_scen_f2_${suffix}`, studentScenarioFSuspendedRecordId,
        `mem_scen_g_orga_${suffix}`, studentScenarioGMultiOrgId,
        `mem_scen_g_orgb_${suffix}`, orgBId,
      ],
    );

    // 8. Student Records
    const activeRecordsOrgA = [
      [studentScenarioAId, '1000000101'],
      [studentScenarioBId, '1000000102'],
      [studentScenarioCId, '1000000103'],
      [studentScenarioDId, '1000000104'],
      [studentScenarioEId, '1000000105'],
      [studentScenarioFTransferredEnrollmentId, '1000000106'],
      [studentScenarioGMultiOrgId, '1000000108'],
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
       VALUES ($1, $2, $3, '1000000107', '2011-01-01', 'MALE', '2026-09-01', 'ولي أمر', '+966500000000', 'FATHER', 'SUSPENDED')`,
      [`srec_${studentScenarioFSuspendedRecordId}`, orgAId, studentScenarioFSuspendedRecordId],
    );

    // Scenario G: ACTIVE student_record in Org B
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '2000000108', '2011-01-01', 'MALE', '2026-09-01', 'ولي أمر ب', '+966500000009', 'FATHER', 'ACTIVE')`,
      [`srec_orgb_${studentScenarioGMultiOrgId}`, orgBId, studentScenarioGMultiOrgId],
    );

    // 9. Student Enrollments (Source of Truth for classroom + academic_year)
    // - Scenario A: ACTIVE in classroomA1Id, yearCurrentAId
    // - Scenario B: ACTIVE in classroomA2Id, yearCurrentAId (while membership.classroom_id is stale classroomA1Id!)
    // - Scenario C: NO enrollment row
    // - Scenario D: ACTIVE in classroomA2Id, yearCurrentAId
    // - Scenario E: ACTIVE in classroomA1Id, yearOldAId (old academic year only!)
    // - Scenario F1: TRANSFERRED in classroomA1Id, yearCurrentAId
    // - Scenario F2: ACTIVE in classroomA1Id, yearCurrentAId (but student_record is SUSPENDED)
    // - Scenario G: ACTIVE in classroomA1Id (yearCurrentAId, Org A) AND ACTIVE in classroomB1Id (yearCurrentBId, Org B)
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'R-A', 'ACTIVE'),
              ($6, $2, $7, $8, $5, 'R-B', 'ACTIVE'),
              ($9, $2, $10, $8, $5, 'R-D', 'ACTIVE'),
              ($11, $2, $12, $4, $13, 'R-E-OLD', 'ACTIVE'),
              ($14, $2, $15, $4, $5, 'R-F1', 'TRANSFERRED'),
              ($16, $2, $17, $4, $5, 'R-F2', 'ACTIVE'),
              ($18, $2, $19, $4, $5, 'R-G-A', 'ACTIVE'),
              ($20, $21, $19, $22, $23, 'R-G-B', 'ACTIVE')`,
      [
        `senr_a_${suffix}`, orgAId, studentScenarioAId, classroomA1Id, yearCurrentAId,
        `senr_b_${suffix}`, studentScenarioBId, classroomA2Id,
        `senr_d_${suffix}`, studentScenarioDId,
        `senr_e_${suffix}`, studentScenarioEId, yearOldAId,
        `senr_f1_${suffix}`, studentScenarioFTransferredEnrollmentId,
        `senr_f2_${suffix}`, studentScenarioFSuspendedRecordId,
        `senr_g_a_${suffix}`, studentScenarioGMultiOrgId,
        `senr_g_b_${suffix}`, orgBId, classroomB1Id, yearCurrentBId,
      ],
    );

    // 10. Courses & Assignments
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
      `INSERT INTO assignments (id, organization_id, course_id, title, description, max_score, due_date, attachments)
       VALUES ($1, $2, $3, 'واجب أ1 القديم', 'وصف', 100, '2026-01-15T23:59:00.000Z', '[]'::jsonb),
              ($4, $2, $5, 'واجب أ1 الحالي', 'وصف', 100, '2026-12-15T23:59:00.000Z', '[]'::jsonb),
              ($6, $2, $7, 'واجب أ2 الحالي', 'وصف', 100, '2026-12-15T23:59:00.000Z', '[]'::jsonb),
              ($8, $9, $10, 'واجب ب1 الحالي', 'وصف', 100, '2026-12-15T23:59:00.000Z', '[]'::jsonb)`,
      [
        assignmentOldA1Id, orgAId, courseOldA1Id,
        assignmentCurrentA1Id, courseCurrentA1Id,
        assignmentCurrentA2Id, courseCurrentA2Id,
        assignmentCurrentB1Id, orgBId, courseCurrentB1Id,
      ],
    );

    // Issue tokens
    tokens[studentScenarioAId] = makeOrgToken(studentScenarioAId, orgAId, 'STUDENT', `mem_scen_a_${suffix}`);
    tokens[studentScenarioBId] = makeOrgToken(studentScenarioBId, orgAId, 'STUDENT', `mem_scen_b_${suffix}`);
    tokens[studentScenarioCId] = makeOrgToken(studentScenarioCId, orgAId, 'STUDENT', `mem_scen_c_${suffix}`);
    tokens[studentScenarioDId] = makeOrgToken(studentScenarioDId, orgAId, 'STUDENT', `mem_scen_d_${suffix}`);
    tokens[studentScenarioEId] = makeOrgToken(studentScenarioEId, orgAId, 'STUDENT', `mem_scen_e_${suffix}`);
    tokens[studentScenarioFTransferredEnrollmentId] = makeOrgToken(studentScenarioFTransferredEnrollmentId, orgAId, 'STUDENT', `mem_scen_f1_${suffix}`);
    tokens[studentScenarioFSuspendedRecordId] = makeOrgToken(studentScenarioFSuspendedRecordId, orgAId, 'STUDENT', `mem_scen_f2_${suffix}`);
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

  it('Scenario A: ACTIVE StudentEnrollment + membership.classroom_id = NULL -> student sees course, sees assignment, opens detail, and submits', async () => {
    const scope = await getStudentCourseIds(orgAId, studentScenarioAId);
    assert.deepEqual([...scope], [courseCurrentA1Id], 'getStudentCourseIds must resolve courseCurrentA1Id even when membership.classroom_id is NULL');

    // 1. Course listing
    const coursesRes = await apiRequest('GET', '/courses', tokens[studentScenarioAId]);
    assert.equal(coursesRes.status, 200);
    assert.deepEqual(
      coursesRes.body.data.map((c: any) => c.id),
      [courseCurrentA1Id],
      'Course listing must return the enrolled course when membership.classroom_id is NULL',
    );

    // 2. Course detail
    const courseDetailRes = await apiRequest('GET', `/courses/${courseCurrentA1Id}`, tokens[studentScenarioAId]);
    assert.equal(courseDetailRes.status, 200);

    // 3. Assignment listing
    const asgListRes = await apiRequest('GET', '/assignments', tokens[studentScenarioAId]);
    assert.equal(asgListRes.status, 200);
    assert.deepEqual(asgListRes.body.data.map((a: any) => a.id), [assignmentCurrentA1Id]);

    // 4. Assignment detail
    const asgDetailRes = await apiRequest('GET', `/assignments/${assignmentCurrentA1Id}`, tokens[studentScenarioAId]);
    assert.equal(asgDetailRes.status, 200);
    assert.equal(asgDetailRes.body.data.id, assignmentCurrentA1Id);

    // 5. Assignment submission
    const submitRes = await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[studentScenarioAId], {
      submissionText: 'إجابة السيناريو أ (عضوية بدون classroom_id)',
    });
    assert.equal(submitRes.status, 200, `Expected 200 on submit when membership.classroom_id is NULL, got ${submitRes.status}: ${JSON.stringify(submitRes.body)}`);
    assert.equal(submitRes.body.data.submissionText, 'إجابة السيناريو أ (عضوية بدون classroom_id)');
  });

  it('Scenario B: ACTIVE StudentEnrollment in Classroom A2 + stale membership.classroom_id = Classroom A1 -> StudentEnrollment wins as Source of Truth', async () => {
    const scope = await getStudentCourseIds(orgAId, studentScenarioBId);
    assert.deepEqual([...scope], [courseCurrentA2Id], 'StudentEnrollment classroom (A2) must be the Source of Truth over stale membership.classroom_id (A1)');

    // 1. Course listing shows ONLY Classroom A2 course, NOT stale Classroom A1 course
    const coursesRes = await apiRequest('GET', '/courses', tokens[studentScenarioBId]);
    assert.equal(coursesRes.status, 200);
    assert.deepEqual(coursesRes.body.data.map((c: any) => c.id), [courseCurrentA2Id]);

    // 2. Course detail: A2 allowed (200), stale A1 denied (403)
    assert.equal((await apiRequest('GET', `/courses/${courseCurrentA2Id}`, tokens[studentScenarioBId])).status, 200);
    assert.equal((await apiRequest('GET', `/courses/${courseCurrentA1Id}`, tokens[studentScenarioBId])).status, 403);

    // 3. Assignment listing shows ONLY Classroom A2 assignment
    const asgListRes = await apiRequest('GET', '/assignments', tokens[studentScenarioBId]);
    assert.equal(asgListRes.status, 200);
    assert.deepEqual(asgListRes.body.data.map((a: any) => a.id), [assignmentCurrentA2Id]);

    // 4. Assignment detail & submit: A2 allowed (200), stale A1 denied (403)
    assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentA2Id}`, tokens[studentScenarioBId])).status, 200);
    assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentA1Id}`, tokens[studentScenarioBId])).status, 403);

    const submitA2 = await apiRequest('POST', `/assignments/${assignmentCurrentA2Id}/submit`, tokens[studentScenarioBId], {
      submissionText: 'إجابة السيناريو ب في الشعبة الجديدة أ2',
    });
    assert.equal(submitA2.status, 200);

    const submitStaleA1 = await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[studentScenarioBId], {
      submissionText: 'محاولة تسليم في الشعبة القديمة أ1',
    });
    assert.equal(submitStaleA1.status, 403);
  });

  it('Scenario C: membership.classroom_id is set to Classroom A1 but NO ACTIVE StudentEnrollment exists -> no access to courses or assignments', async () => {
    const scope = await getStudentCourseIds(orgAId, studentScenarioCId);
    assert.equal(scope.size, 0, 'membership.classroom_id alone must NOT grant course access without ACTIVE StudentEnrollment');

    // Course listing must be empty (no false-positive course visibility that later 403s on assignment)
    const coursesRes = await apiRequest('GET', '/courses', tokens[studentScenarioCId]);
    assert.equal(coursesRes.status, 200);
    assert.deepEqual(coursesRes.body.data, []);

    // Course detail denied
    assert.equal((await apiRequest('GET', `/courses/${courseCurrentA1Id}`, tokens[studentScenarioCId])).status, 403);

    // Assignment listing empty
    const asgListRes = await apiRequest('GET', '/assignments', tokens[studentScenarioCId]);
    assert.equal(asgListRes.status, 200);
    assert.deepEqual(asgListRes.body.data, []);

    // Assignment detail & submit denied
    assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentA1Id}`, tokens[studentScenarioCId])).status, 403);
    assert.equal(
      (await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[studentScenarioCId], { submissionText: 'محاولة بدون قيد' })).status,
      403,
    );
  });

  it('Scenario D: ACTIVE enrollment in Classroom A2 attempting to access Course/Assignment in Classroom A1 -> DENIED across courses and assignments', async () => {
    assert.equal((await apiRequest('GET', `/courses/${courseCurrentA1Id}`, tokens[studentScenarioDId])).status, 403);
    assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentA1Id}`, tokens[studentScenarioDId])).status, 403);
    assert.equal(
      (await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[studentScenarioDId], { submissionText: 'محاولة من شعبة أ2' })).status,
      403,
    );
  });

  it('Scenario E: ACTIVE enrollment in old AcademicYear (2025-2026) attempting to access Course/Assignment in current AcademicYear (2026-2027) -> DENIED', async () => {
    const scope = await getStudentCourseIds(orgAId, studentScenarioEId);
    assert.ok(!scope.has(courseCurrentA1Id), 'Old academic year enrollment must NOT grant access to current academic year course');
    assert.deepEqual([...scope], [courseOldA1Id]);

    // Course listing contains only old year course, NOT current year course
    const coursesRes = await apiRequest('GET', '/courses', tokens[studentScenarioEId]);
    assert.equal(coursesRes.status, 200);
    assert.deepEqual(coursesRes.body.data.map((c: any) => c.id), [courseOldA1Id]);

    // Current year course & assignment access denied
    assert.equal((await apiRequest('GET', `/courses/${courseCurrentA1Id}`, tokens[studentScenarioEId])).status, 403);
    assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentA1Id}`, tokens[studentScenarioEId])).status, 403);
    assert.equal(
      (await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[studentScenarioEId], { submissionText: 'محاولة بقيد سنة سابقة' })).status,
      403,
    );
  });

  it('Scenario F: non-ACTIVE StudentEnrollment (TRANSFERRED) or non-eligible StudentRecord (SUSPENDED) -> DENIED across courses and assignments', async () => {
    for (const stuId of [studentScenarioFTransferredEnrollmentId, studentScenarioFSuspendedRecordId]) {
      const scope = await getStudentCourseIds(orgAId, stuId);
      assert.equal(scope.size, 0, `Expected empty scope for ineligible student ${stuId}`);

      const coursesRes = await apiRequest('GET', '/courses', tokens[stuId]);
      assert.equal(coursesRes.status, 200);
      assert.deepEqual(coursesRes.body.data, [], `Expected no courses listed for ${stuId}`);

      assert.equal((await apiRequest('GET', `/courses/${courseCurrentA1Id}`, tokens[stuId])).status, 403);

      const asgListRes = await apiRequest('GET', '/assignments', tokens[stuId]);
      assert.equal(asgListRes.status, 200);
      assert.deepEqual(asgListRes.body.data, [], `Expected no assignments listed for ${stuId}`);

      assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentA1Id}`, tokens[stuId])).status, 403);
      assert.equal(
        (await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[stuId], { submissionText: 'محاولة غير مؤهلة' })).status,
        403,
      );
    }
  });

  it('Scenario G: Universal Identity student with memberships in Organization A and Organization B uses each tenant enrollment strictly with zero cross-tenant leakage', async () => {
    const scopeOrgA = await getStudentCourseIds(orgAId, studentScenarioGMultiOrgId);
    const scopeOrgB = await getStudentCourseIds(orgBId, studentScenarioGMultiOrgId);
    assert.deepEqual([...scopeOrgA], [courseCurrentA1Id]);
    assert.deepEqual([...scopeOrgB], [courseCurrentB1Id]);

    // In Org A context: sees only Org A course & assignment, can submit in Org A, cannot access Org B
    const coursesOrgA = await apiRequest('GET', '/courses', tokens[`${studentScenarioGMultiOrgId}_orgA`]);
    assert.equal(coursesOrgA.status, 200);
    assert.deepEqual(coursesOrgA.body.data.map((c: any) => c.id), [courseCurrentA1Id]);

    const asgsOrgA = await apiRequest('GET', '/assignments', tokens[`${studentScenarioGMultiOrgId}_orgA`]);
    assert.equal(asgsOrgA.status, 200);
    assert.deepEqual(asgsOrgA.body.data.map((a: any) => a.id), [assignmentCurrentA1Id]);

    const submitOrgA = await apiRequest('POST', `/assignments/${assignmentCurrentA1Id}/submit`, tokens[`${studentScenarioGMultiOrgId}_orgA`], {
      submissionText: 'تسليم الطالب الموحد في مدرسة أ',
    });
    assert.equal(submitOrgA.status, 200);

    // Cross-tenant attempt using Org A token against Org B assignment/course -> 404
    assert.equal((await apiRequest('GET', `/courses/${courseCurrentB1Id}`, tokens[`${studentScenarioGMultiOrgId}_orgA`])).status, 404);
    assert.equal((await apiRequest('GET', `/assignments/${assignmentCurrentB1Id}`, tokens[`${studentScenarioGMultiOrgId}_orgA`])).status, 404);
    assert.equal(
      (await apiRequest('POST', `/assignments/${assignmentCurrentB1Id}/submit`, tokens[`${studentScenarioGMultiOrgId}_orgA`], { submissionText: 'عبور tenant' })).status,
      404,
    );

    // In Org B context: sees only Org B course & assignment, can submit in Org B
    const coursesOrgB = await apiRequest('GET', '/courses', tokens[`${studentScenarioGMultiOrgId}_orgB`]);
    assert.equal(coursesOrgB.status, 200);
    assert.deepEqual(coursesOrgB.body.data.map((c: any) => c.id), [courseCurrentB1Id]);

    const submitOrgB = await apiRequest('POST', `/assignments/${assignmentCurrentB1Id}/submit`, tokens[`${studentScenarioGMultiOrgId}_orgB`], {
      submissionText: 'تسليم الطالب الموحد في مدرسة ب',
    });
    assert.equal(submitOrgB.status, 200);
  });
});
