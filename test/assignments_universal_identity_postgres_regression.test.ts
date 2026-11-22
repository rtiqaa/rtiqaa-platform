import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { db } from '../server/platform/db.ts';
import { createAuthorizedAssignment, submitAuthorizedAssignment } from '../server/platform/rbacPersistence.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Assignments Blocker #1 — Universal Identity Submission Reads in PostgreSQL', () => {
  let pglite: PGlite;

  let orgAId: string;
  let orgBId: string;
  let yearAId: string;
  let yearBId: string;
  let termAId: string;
  let termBId: string;
  let classroomAId: string;
  let classroomBId: string;
  let subjectAId: string;
  let subjectBId: string;
  let courseAId: string;
  let courseBId: string;
  let assignmentAId: string;
  let submissionAId: string;

  let teacherAId: string;
  let studentAId: string;
  let multiOrgStudentId: string;
  let orgBOnlyStudentId: string;
  let pendingStudentAId: string;
  let revokedStudentAId: string;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_asg_b1';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_assignments_blocker1';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearAId = `year_a_${suffix}`;
    yearBId = `year_b_${suffix}`;
    termAId = `term_a_${suffix}`;
    termBId = `term_b_${suffix}`;
    classroomAId = `class_a_${suffix}`;
    classroomBId = `class_b_${suffix}`;
    subjectAId = `subj_a_${suffix}`;
    subjectBId = `subj_b_${suffix}`;
    courseAId = `course_a_${suffix}`;
    courseBId = `course_b_${suffix}`;

    // 1. Setup Organizations A & B and academic structure
    await pglite.query(
      `INSERT INTO organizations (id, slug, name) VALUES ($1, $2, 'Organization A'), ($3, $4, 'Organization B')`,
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
       VALUES ($1, $2, $3, '10-A', 30), ($4, $5, $6, '10-B', 30)`,
      [classroomAId, orgAId, `grade_a_${suffix}`, classroomBId, orgBId, `grade_b_${suffix}`],
    );
    await pglite.query(
      `INSERT INTO subjects (id, organization_id, name, code)
       VALUES ($1, $2, 'الرياضيات', $3), ($4, $5, 'العلوم', $6)`,
      [subjectAId, orgAId, `MATH-${suffix}`, subjectBId, orgBId, `SCI-${suffix}`],
    );

    // 2. Teacher A (Universal Identity: users.organization_id = NULL) authorized for Course A in Organization A
    teacherAId = `usr_teacher_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'معلم المقرر أ', 'TEACHER', TRUE)`,
      [teacherAId, `teacher-a-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [`mem_teacher_a_${suffix}`, teacherAId, orgAId],
    );

    const teacherBId = `usr_teacher_b_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'معلم المقرر ب', 'TEACHER', TRUE)`,
      [teacherBId, `teacher-b-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [`mem_teacher_b_${suffix}`, teacherBId, orgBId],
    );

    await pglite.query(
      `INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title)
       VALUES ($1, $2, $3, $4, $5, $6, 'الرياضيات المتقدمة 10-A'),
              ($7, $8, $9, $10, $11, $12, 'العلوم 10-B')`,
      [courseAId, orgAId, subjectAId, termAId, teacherAId, classroomAId, courseBId, orgBId, subjectBId, termBId, teacherBId, classroomBId],
    );

    // 3. Student A: Universal Identity (users.organization_id = NULL, is_active = TRUE)
    // Has ACTIVE STUDENT membership + StudentRecord + StudentEnrollment in Organization A
    studentAId = `usr_student_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active, student_id_number, classroom_id)
       VALUES ($1, NULL, $2, 'طالب الهوية الموحدة', 'STUDENT', TRUE, NULL, NULL)`,
      [studentAId, `student-a-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, 'SIS-ORG-A-101')`,
      [`mem_student_a_${suffix}`, studentAId, orgAId, classroomAId],
    );
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '1011223344', '2011-05-10', 'MALE', '2026-09-01', 'ولي أمر الطالب', '+966500000101', 'FATHER', 'ACTIVE')`,
      [`srec_a_${suffix}`, orgAId, studentAId],
    );
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'ROLL-A-101', 'ACTIVE')`,
      [`senr_a_${suffix}`, orgAId, studentAId, classroomAId, yearAId],
    );

    // 4. Multi-Org Student: Universal Identity (users.organization_id = NULL) with ACTIVE STUDENT memberships in BOTH Org A and Org B
    multiOrgStudentId = `usr_multi_org_student_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'طالب مشترك بين مدرستين', 'STUDENT', TRUE)`,
      [multiOrgStudentId, `multi-student-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, 'ORG-A-ID-202'),
              ($5, $2, $6, 'STUDENT', 'ACTIVE', $7, 'ORG-B-SECRET-ID-999')`,
      [`mem_multi_a_${suffix}`, multiOrgStudentId, orgAId, classroomAId, `mem_multi_b_${suffix}`, orgBId, classroomBId],
    );
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '1022334455', '2011-06-15', 'FEMALE', '2026-09-01', 'ولي أمر', '+966500000202', 'MOTHER', 'ACTIVE'),
              ($4, $5, $3, '9988776655', '2011-06-15', 'FEMALE', '2026-09-01', 'ولي أمر', '+966500000202', 'MOTHER', 'ACTIVE')`,
      [`srec_multi_a_${suffix}`, orgAId, multiOrgStudentId, `srec_multi_b_${suffix}`, orgBId],
    );
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'ROLL-A-202', 'ACTIVE'),
              ($6, $7, $3, $8, $9, 'ROLL-B-999', 'ACTIVE')`,
      [`senr_multi_a_${suffix}`, orgAId, multiOrgStudentId, classroomAId, yearAId, `senr_multi_b_${suffix}`, orgBId, classroomBId, yearBId],
    );

    // 5. Security negative actors:
    // 5a. Student with ACTIVE membership ONLY in Organization B (no membership in Organization A)
    orgBOnlyStudentId = `usr_orgb_only_student_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active, student_id_number)
       VALUES ($1, NULL, $2, 'طالب مؤسسة ب فقط', 'STUDENT', TRUE, 'ORGB-ONLY-SECRET-777')`,
      [orgBOnlyStudentId, `orgb-only-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, 'ORGB-ONLY-SECRET-777')`,
      [`mem_orgb_only_${suffix}`, orgBOnlyStudentId, orgBId, classroomBId],
    );

    // 5b. Student with PENDING membership in Organization A
    pendingStudentAId = `usr_pending_student_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'طالب عضوية معلقة أ', 'STUDENT', TRUE)`,
      [pendingStudentAId, `pending-a-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'STUDENT', 'PENDING', $4)`,
      [`mem_pending_a_${suffix}`, pendingStudentAId, orgAId, classroomAId],
    );

    // 5c. Student with REVOKED membership in Organization A
    revokedStudentAId = `usr_revoked_student_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'طالب عضوية ملغاة أ', 'STUDENT', TRUE)`,
      [revokedStudentAId, `revoked-a-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id)
       VALUES ($1, $2, $3, 'STUDENT', 'REVOKED', $4)`,
      [`mem_revoked_a_${suffix}`, revokedStudentAId, orgAId, classroomAId],
    );

    // 6. Teacher A creates Assignment A, and Student A submits Submission A
    const assignmentA = await createAuthorizedAssignment(
      orgAId,
      { id: teacherAId, role: 'TEACHER' },
      {
        organizationId: orgAId,
        courseId: courseAId,
        title: 'واجب المعادلات التربيعية',
        description: 'حل التمارين من 1 إلى 5',
        maxScore: 20,
        dueDate: '2027-01-15T23:59:00.000Z',
        attachments: [],
      },
    );
    assignmentAId = assignmentA.id;

    const submissionA = await submitAuthorizedAssignment(
      orgAId,
      { id: studentAId, role: 'STUDENT' },
      {
        organizationId: orgAId,
        assignmentId: assignmentAId,
        studentId: studentAId,
        submissionText: 'حل الطالب الأول للواجب',
      },
    );
    submissionAId = submissionA.id;
  });

  after(async () => {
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

  it('A, B, C: resolves studentName for Universal Identity student (users.organization_id = NULL) in getSubmissionByStudent, getSubmissionsByStudent, and getSubmissionsByAssignment', async () => {
    // A. getSubmissionByStudent
    const byStudent = await academicPersistence.getSubmissionByStudent(assignmentAId, studentAId, orgAId);
    assert.ok(byStudent, 'Expected submission to be returned by getSubmissionByStudent');
    assert.equal(byStudent.id, submissionAId);
    assert.equal(byStudent.studentName, 'طالب الهوية الموحدة', 'getSubmissionByStudent must resolve studentName via Universal Identity');

    // B. getSubmissionsByStudent
    const studentList = await academicPersistence.getSubmissionsByStudent(studentAId, orgAId);
    assert.equal(studentList.length, 1);
    assert.equal(studentList[0].id, submissionAId);
    assert.equal(studentList[0].studentName, 'طالب الهوية الموحدة', 'getSubmissionsByStudent must resolve studentName via Universal Identity');

    // C. getSubmissionsByAssignment
    const assignmentList = await academicPersistence.getSubmissionsByAssignment(assignmentAId, orgAId);
    assert.equal(assignmentList.length, 1);
    assert.equal(assignmentList[0].id, submissionAId);
    assert.equal(assignmentList[0].studentName, 'طالب الهوية الموحدة', 'getSubmissionsByAssignment must resolve studentName via Universal Identity');
  });

  it('D, E: submitAssignment and gradeSubmission return Submission with resolved studentName for Universal Identity student', async () => {
    // D. submitAssignment
    const updatedSubmission = await academicPersistence.submitAssignment({
      organizationId: orgAId,
      assignmentId: assignmentAId,
      studentId: studentAId,
      submissionText: 'حل محدث من طالب الهوية الموحدة',
    });
    assert.equal(updatedSubmission.id, submissionAId);
    assert.equal(updatedSubmission.submissionText, 'حل محدث من طالب الهوية الموحدة');
    assert.equal(updatedSubmission.studentName, 'طالب الهوية الموحدة', 'submitAssignment must return studentName for Universal Identity student');

    // E. gradeSubmission
    const gradedSubmission = await academicPersistence.gradeSubmission(
      submissionAId,
      orgAId,
      19,
      'عمل رائع ومنظم',
    );
    assert.ok(gradedSubmission, 'Expected gradeSubmission to return the updated submission');
    assert.equal(gradedSubmission.id, submissionAId);
    assert.equal(gradedSubmission.score, 19);
    assert.equal(gradedSubmission.teacherFeedback, 'عمل رائع ومنظم');
    assert.equal(gradedSubmission.studentName, 'طالب الهوية الموحدة', 'gradeSubmission must return studentName for Universal Identity student');
  });

  it('Multi-Tenant & Membership Security: isolates multi-org students, blocks Org B membership from authorizing Org A reads/writes, and excludes non-ACTIVE STUDENT memberships', async () => {
    // 1. Multi-org student with ACTIVE STUDENT membership in both Org A and Org B works in Org A without leaking to Org B
    const multiSub = await academicPersistence.submitAssignment({
      organizationId: orgAId,
      assignmentId: assignmentAId,
      studentId: multiOrgStudentId,
      submissionText: 'إجابة الطالب المشترك في المؤسسة أ',
    });
    assert.equal(multiSub.studentName, 'طالب مشترك بين مدرستين');
    assert.equal(
      await academicPersistence.getSubmissionByStudent(assignmentAId, multiOrgStudentId, orgBId),
      undefined,
      'Organization B must not read Organization A submission for a multi-org student',
    );
    assert.deepEqual(
      await academicPersistence.getSubmissionsByStudent(multiOrgStudentId, orgBId),
      [],
      'Organization B submission list must remain empty when submission belongs to Organization A',
    );
    assert.equal(
      JSON.stringify(multiSub).includes('ORG-B-SECRET-ID-999'),
      false,
      'Organization B membership data must never leak into Organization A submission',
    );

    // 2. Student with ACTIVE membership ONLY in Organization B cannot submit or be treated as valid student in Organization A
    await assert.rejects(
      academicPersistence.submitAssignment({
        organizationId: orgAId,
        assignmentId: assignmentAId,
        studentId: orgBOnlyStudentId,
        submissionText: 'محاولة عبر عضوية مؤسسة ب',
      }),
      /SUBMISSION_REFERENCE_NOT_FOUND/,
      'Organization B membership must not authorize submission in Organization A',
    );

    // 3. Students with PENDING or REVOKED membership in Organization A cannot submit via submitAssignment
    for (const invalidStudentId of [pendingStudentAId, revokedStudentAId]) {
      await assert.rejects(
        academicPersistence.submitAssignment({
          organizationId: orgAId,
          assignmentId: assignmentAId,
          studentId: invalidStudentId,
          submissionText: 'محاولة عضوية غير نشطة',
        }),
        /SUBMISSION_REFERENCE_NOT_FOUND/,
        `Non-active membership (${invalidStudentId}) must not be accepted as a valid student in Organization A`,
      );
    }

    // 4. Even if raw rows exist in submissions for non-active or foreign-org users, reading Organization A submissions must not treat them as valid Organization A students
    await pglite.query(
      `INSERT INTO submissions (id, organization_id, assignment_id, student_id, submission_text)
       VALUES ($1, $2, $3, $4, 'تسليم خارجي'),
              ($5, $2, $3, $6, 'تسليم معلق'),
              ($7, $2, $3, $8, 'تسليم ملغى')`,
      [
        `sub_foreign`, orgAId, assignmentAId, orgBOnlyStudentId,
        `sub_pending`, pendingStudentAId,
        `sub_revoked`, revokedStudentAId,
      ],
    );

    assert.equal(
      await academicPersistence.getSubmissionByStudent(assignmentAId, orgBOnlyStudentId, orgAId),
      undefined,
      'Student with membership only in Organization B must not be returned in Organization A reads',
    );
    assert.equal(
      await academicPersistence.getSubmissionByStudent(assignmentAId, pendingStudentAId, orgAId),
      undefined,
      'Student with PENDING membership in Organization A must not be returned as valid student',
    );
    assert.equal(
      await academicPersistence.getSubmissionByStudent(assignmentAId, revokedStudentAId, orgAId),
      undefined,
      'Student with REVOKED membership in Organization A must not be returned as valid student',
    );
    assert.deepEqual(await academicPersistence.getSubmissionsByStudent(orgBOnlyStudentId, orgAId), []);
    assert.deepEqual(await academicPersistence.getSubmissionsByStudent(pendingStudentAId, orgAId), []);
    assert.deepEqual(await academicPersistence.getSubmissionsByStudent(revokedStudentAId, orgAId), []);

    const validAssignmentSubs = await academicPersistence.getSubmissionsByAssignment(assignmentAId, orgAId);
    assert.deepEqual(
      validAssignmentSubs.map((s) => s.studentId).sort(),
      [studentAId, multiOrgStudentId].sort(),
      'getSubmissionsByAssignment must only return submissions of active students in Organization A',
    );
  });
});
