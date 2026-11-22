import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const envKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT', 'AUTH_SECRET'] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

const originalPoolQuery = pg.Pool.prototype.query;
const originalPoolConnect = pg.Pool.prototype.connect;
const originalPoolEnd = pg.Pool.prototype.end;

describe('Attendance Blocker #3A — Attendance + Universal Identity in PostgreSQL', () => {
  let pglite: PGlite;

  let orgAId: string;
  let orgBId: string;
  let yearAId: string;
  let classroomAId: string;
  let classroomBId: string;

  let globalTeacherAId: string;
  let globalStudent1Id: string;
  let globalStudent2Id: string;
  let pendingStudentId: string;
  let revokedStudentId: string;
  let orgBStudentId: string;
  let orgBTeacherId: string;
  let sessionAId: string;

  before(async () => {
    await closePostgresPool();
    for (const key of envKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_att_b3a';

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
    process.env.DATABASE_URL = 'postgresql://local-pglite/rtiqa_attendance_blocker3a';
    assert.ok(getPostgresPool(), 'PostgreSQL pool must be initialized');

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    orgAId = `org_a_${suffix}`;
    orgBId = `org_b_${suffix}`;
    yearAId = `year_a_${suffix}`;
    classroomAId = `class_a_${suffix}`;
    classroomBId = `class_b_${suffix}`;

    // 1. Organizations, Academic Years, Grade Levels, Classrooms
    await pglite.query(
      `INSERT INTO organizations (id, slug, name) VALUES ($1, $2, 'Organization A'), ($3, $4, 'Organization B')`,
      [orgAId, `org-a-${suffix}`, orgBId, `org-b-${suffix}`],
    );
    await pglite.query(
      `INSERT INTO academic_years (id, organization_id, name, start_date, end_date, is_current)
       VALUES ($1, $2, '2026-2027', '2026-09-01', '2027-06-30', TRUE)`,
      [yearAId, orgAId],
    );
    await pglite.query(
      `INSERT INTO grade_levels (id, organization_id, name, sequence_order)
       VALUES ($1, $2, 'Grade 10', 10), ($3, $4, 'Grade 10 B', 10)`,
      [`grade_a_${suffix}`, orgAId, `grade_b_${suffix}`, orgBId],
    );
    await pglite.query(
      `INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity)
       VALUES ($1, $2, $3, '10-A', 30), ($4, $5, $6, '10-B', 30)`,
      [classroomAId, orgAId, `grade_a_${suffix}`, classroomBId, orgBId, `grade_b_${suffix}`],
    );

    // 2. Global Teacher in Organization A (users.organization_id = NULL)
    globalTeacherAId = `usr_global_teacher_a_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'أستاذ خالد العالمي', 'TEACHER', TRUE)`,
      [globalTeacherAId, `teacher-a-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status)
       VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')`,
      [`mem_teacher_a_${suffix}`, globalTeacherAId, orgAId],
    );

    // 3. Global Student 1 in Organization A (users.organization_id = NULL, users.student_id_number = NULL)
    // Academic number is stored in organization_memberships.student_id_number + StudentRecord + StudentEnrollment
    globalStudent1Id = `usr_global_student_1_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active, student_id_number, classroom_id)
       VALUES ($1, NULL, $2, 'سارة عبدالله العالمية', 'STUDENT', TRUE, NULL, NULL)`,
      [globalStudent1Id, `student1-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, 'SIS-2026-1001')`,
      [`mem_student_1_${suffix}`, globalStudent1Id, orgAId, classroomAId],
    );
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '1099887766', '2011-04-15', 'FEMALE', '2026-09-01', 'عبدالله', '+966500000011', 'FATHER', 'ACTIVE')`,
      [`srec_1_${suffix}`, orgAId, globalStudent1Id],
    );
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'ROLL-1001', 'ACTIVE')`,
      [`senr_1_${suffix}`, orgAId, globalStudent1Id, classroomAId, yearAId],
    );

    // 4. Global Student 2 in Organization A (users.organization_id = NULL, membership.student_id_number = NULL)
    // Academic number comes from SIS enrollment roll_number / student_records
    globalStudent2Id = `usr_global_student_2_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active, student_id_number, classroom_id)
       VALUES ($1, NULL, $2, 'عمر فهد العالمي', 'STUDENT', TRUE, NULL, NULL)`,
      [globalStudent2Id, `student2-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, NULL)`,
      [`mem_student_2_${suffix}`, globalStudent2Id, orgAId, classroomAId],
    );
    await pglite.query(
      `INSERT INTO student_records (id, organization_id, student_id, national_id, date_of_birth, gender, admission_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, status)
       VALUES ($1, $2, $3, '1055443322', '2011-08-20', 'MALE', '2026-09-01', 'فهد', '+966500000022', 'FATHER', 'ACTIVE')`,
      [`srec_2_${suffix}`, orgAId, globalStudent2Id],
    );
    await pglite.query(
      `INSERT INTO student_enrollments (id, organization_id, student_id, classroom_id, academic_year_id, roll_number, status)
       VALUES ($1, $2, $3, $4, $5, 'SIS-ENR-2002', 'ACTIVE')`,
      [`senr_2_${suffix}`, orgAId, globalStudent2Id, classroomAId, yearAId],
    );

    // 5. Negative Case Users:
    // 5a. Student with PENDING membership in Organization A
    pendingStudentId = `usr_pending_student_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'طالب عضوية معلقة', 'STUDENT', TRUE)`,
      [pendingStudentId, `pending-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'PENDING', $4, 'PENDING-001')`,
      [`mem_pending_${suffix}`, pendingStudentId, orgAId, classroomAId],
    );

    // 5b. Student with REVOKED membership in Organization A
    revokedStudentId = `usr_revoked_student_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active)
       VALUES ($1, NULL, $2, 'طالب عضوية ملغاة', 'STUDENT', TRUE)`,
      [revokedStudentId, `revoked-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'REVOKED', $4, 'REVOKED-001')`,
      [`mem_revoked_${suffix}`, revokedStudentId, orgAId, classroomAId],
    );

    // 5c. Student & Teacher belonging ONLY to Organization B
    orgBStudentId = `usr_orgb_student_${suffix}`;
    orgBTeacherId = `usr_orgb_teacher_${suffix}`;
    await pglite.query(
      `INSERT INTO users (id, organization_id, email, full_name, role, is_active, student_id_number)
       VALUES ($1, $2, $3, 'طالب مدرسة ب السري', 'STUDENT', TRUE, 'ORGB-SECRET-999'),
              ($4, $2, $5, 'معلم مدرسة ب السري', 'TEACHER', TRUE, NULL)`,
      [orgBStudentId, orgBId, `orgb-student-${suffix}@example.test`, orgBTeacherId, `orgb-teacher-${suffix}@example.test`],
    );
    await pglite.query(
      `INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id, student_id_number)
       VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4, 'ORGB-SECRET-999'),
              ($5, $6, $3, 'TEACHER', 'ACTIVE', NULL, NULL)`,
      [`mem_orgb_s_${suffix}`, orgBStudentId, orgBId, classroomBId, `mem_orgb_t_${suffix}`, orgBTeacherId],
    );

    // 6. Create an Attendance Session and Attendance Records in Organization A
    const session = await academicPersistence.createAttendanceSession({
      organizationId: orgAId,
      classroomId: classroomAId,
      date: '2026-10-18',
      periodNumber: 1,
      title: 'الحصة الأولى',
      status: 'OPEN',
      openedBy: globalTeacherAId,
    });
    sessionAId = session.id;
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

  it('reads studentName, studentIdNumber (from membership/SIS), and recordedByName for Universal Identity users (users.organization_id = NULL)', async () => {
    const saved = await academicPersistence.recordAttendanceBatch(
      orgAId,
      [
        {
          organizationId: orgAId,
          sessionId: sessionAId,
          classroomId: classroomAId,
          studentId: globalStudent1Id,
          recordedBy: globalTeacherAId,
          date: '2026-10-18',
          status: 'PRESENT',
          notes: 'حاضرة في الموعد',
        },
        {
          organizationId: orgAId,
          sessionId: sessionAId,
          classroomId: classroomAId,
          studentId: globalStudent2Id,
          recordedBy: globalTeacherAId,
          date: '2026-10-18',
          status: 'LATE',
          notes: 'تأخر 5 دقائق',
        },
      ],
      sessionAId,
    );

    assert.equal(saved.length, 2);

    const records = await academicPersistence.getAttendanceRecords(orgAId, { sessionId: sessionAId });
    assert.equal(records.length, 2);

    const rec1 = records.find((r) => r.studentId === globalStudent1Id);
    assert.ok(rec1, 'Expected attendance record for Global Student 1');
    assert.equal(rec1.studentName, 'سارة عبدالله العالمية', 'studentName must resolve for Universal Identity student (users.organization_id = NULL)');
    assert.equal(rec1.studentIdNumber, 'SIS-2026-1001', 'studentIdNumber must resolve from organization_memberships / SIS');
    assert.equal(rec1.recordedByName, 'أستاذ خالد العالمي', 'recordedByName must resolve for Universal Identity teacher (users.organization_id = NULL)');

    const rec2 = records.find((r) => r.studentId === globalStudent2Id);
    assert.ok(rec2, 'Expected attendance record for Global Student 2');
    assert.equal(rec2.studentName, 'عمر فهد العالمي', 'studentName must resolve for Global Student 2');
    assert.equal(rec2.studentIdNumber, 'SIS-ENR-2002', 'studentIdNumber must resolve from SIS enrollment roll_number when membership.student_id_number is NULL');
    assert.equal(rec2.recordedByName, 'أستاذ خالد العالمي', 'recordedByName must resolve for Universal Identity teacher');

    // Verify getAttendanceSummaryForStudent also reflects enriched records
    const summary1 = await academicPersistence.getAttendanceSummaryForStudent(globalStudent1Id, orgAId);
    assert.equal(summary1.totalDays, 1);
    assert.equal(summary1.presentDays, 1);
    assert.equal(summary1.records[0]?.studentName, 'سارة عبدالله العالمية');
    assert.equal(summary1.records[0]?.studentIdNumber, 'SIS-2026-1001');
    assert.equal(summary1.records[0]?.recordedByName, 'أستاذ خالد العالمي');

    // Verify session metadata also resolves Universal Identity opener and active student count
    const session = await academicPersistence.getAttendanceSessionById(sessionAId, orgAId);
    assert.ok(session);
    assert.equal(session.openedByName, 'أستاذ خالد العالمي');
    assert.equal(session.totalStudents, 2);
  });

  it('enforces tenant isolation and excludes students without ACTIVE STUDENT membership in the organization', async () => {
    // Seed raw rows in attendance_records for non-active members (PENDING, REVOKED) and cross-org student/teacher
    await pglite.query(
      `INSERT INTO attendance_records (id, organization_id, session_id, classroom_id, student_id, recorded_by, date, status)
       VALUES ($1, $2, $3, $4, $5, $6, '2026-10-18', 'PRESENT'),
              ($7, $2, $3, $4, $8, $6, '2026-10-18', 'ABSENT'),
              ($9, $2, $3, $4, $10, $11, '2026-10-18', 'PRESENT')`,
      [
        `att_pending`, orgAId, sessionAId, classroomAId, pendingStudentId, globalTeacherAId,
        `att_revoked`, revokedStudentId,
        `att_cross_org`, orgBStudentId, orgBTeacherId,
      ],
    );

    // 1. Organization B cannot see Organization A's sessions or records
    assert.equal(await academicPersistence.getAttendanceSessionById(sessionAId, orgBId), undefined);
    assert.deepEqual(await academicPersistence.getAttendanceRecords(orgBId, { sessionId: sessionAId }), []);

    // 2. Reading Organization A's records must NOT return PENDING, REVOKED, or Organization B students
    const orgARecords = await academicPersistence.getAttendanceRecords(orgAId, { sessionId: sessionAId });
    const returnedStudentIds = orgARecords.map((r) => r.studentId).sort();
    assert.deepEqual(
      returnedStudentIds,
      [globalStudent1Id, globalStudent2Id].sort(),
      'Only students with ACTIVE STUDENT membership in Organization A may appear in Organization A attendance records',
    );
    assert.equal(
      orgARecords.some((r) => r.studentId === pendingStudentId || r.studentId === revokedStudentId || r.studentId === orgBStudentId),
      false,
      'Students without ACTIVE membership or from another organization must not be exposed',
    );

    // 3. Direct queries for non-active or cross-tenant students return empty
    assert.deepEqual(await academicPersistence.getAttendanceRecords(orgAId, { studentId: pendingStudentId }), []);
    assert.deepEqual(await academicPersistence.getAttendanceRecords(orgAId, { studentId: revokedStudentId }), []);
    assert.deepEqual(await academicPersistence.getAttendanceRecords(orgAId, { studentId: orgBStudentId }), []);
    assert.equal((await academicPersistence.getAttendanceSummaryForStudent(orgBStudentId, orgAId)).totalDays, 0);

    // 4. If an attendance record in Organization A has recorded_by pointing to a user from Organization B, Organization B teacher's name must NOT leak
    await pglite.query(
      `UPDATE attendance_records SET recorded_by = $1 WHERE organization_id = $2 AND student_id = $3`,
      [orgBTeacherId, orgAId, globalStudent2Id],
    );
    const afterForeignRecorder = await academicPersistence.getAttendanceRecords(orgAId, { studentId: globalStudent2Id });
    assert.equal(afterForeignRecorder.length, 1);
    assert.equal(afterForeignRecorder[0].recordedByName, undefined, 'Foreign organization recorder name must not leak');
  });
});
