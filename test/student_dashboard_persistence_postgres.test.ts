import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing student dashboard tests outside an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('Student dashboard durable PostgreSQL data', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let repository: PostgresIdentityRepository;
  let server: Server | undefined;
  let baseUrl = '';
  let studentToken = '';
  let adminTokenA = '';
  let adminTokenB = '';

  const suffix = randomUUID().replaceAll('-', '');
  const orgA = `dashboard_a_${suffix}`;
  const orgB = `dashboard_b_${suffix}`;
  const studentId = `student_${suffix}`;
  const adminId = `dashboard_admin_${suffix}`;
  const membershipA = `membership_a_${suffix}`;
  const membershipB = `membership_b_${suffix}`;
  const teacherA = `teacher_a_${suffix}`;
  const teacherB = `teacher_b_${suffix}`;
  const courseA = `course_a_${suffix}`;
  const courseB = `course_b_${suffix}`;
  const assignmentA = `assignment_a_${suffix}`;
  const assignmentSubmittedA = `assignment_submitted_a_${suffix}`;
  const assignmentPendingA = `assignment_pending_a_${suffix}`;
  const assignmentB = `assignment_b_${suffix}`;
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_SECRET: process.env.AUTH_SECRET,
    DATABASE_URL: process.env.DATABASE_URL,
  };

  async function startApp() {
    const app = await createApp({ identityRepository: repository });
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  }

  async function stopApp() {
    if (!server) return;
    server.closeAllConnections?.();
    const current = server;
    server = undefined;
    await new Promise<void>((resolve) => current.close(() => resolve()));
  }

  async function getDashboard(token = studentToken) {
    const response = await fetch(`${baseUrl}/dashboard/stats`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: await response.json() };
  }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'isolated-student-dashboard-regression-signing-secret';
    process.env.DATABASE_URL = productionTls.connectionString;
    db.resetData();

    pool = new pg.Pool({ connectionString, max: 5 });
    repository = new PostgresIdentityRepository(() => pool);

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of [
      '../src/db/schema.sql',
      '../src/db/migrations/002_universal_identity_and_sis.sql',
      '../src/db/migrations/003_durable_identity.sql',
    ]) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    await pool.query("INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");

    await pool.query(
      'INSERT INTO organizations(id,slug,name) VALUES ($1,$2,$3),($4,$5,$6)',
      [orgA, `dashboard-a-${suffix}`, 'Dashboard School A', orgB, `dashboard-b-${suffix}`, 'Dashboard School B'],
    );

    for (const [orgId, label] of [[orgA, 'a'], [orgB, 'b']] as const) {
      await pool.query(
        'INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,true)',
        [`year_${label}_${suffix}`, orgId, '2026-2027', '2026-09-01', '2027-06-30'],
      );
      await pool.query(
        'INSERT INTO grade_levels(id,organization_id,name) VALUES ($1,$2,$3)',
        [`grade_${label}_${suffix}`, orgId, `Grade ${label.toUpperCase()}`],
      );
      await pool.query(
        'INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)',
        [`class_${label}_${suffix}`, orgId, `grade_${label}_${suffix}`, `Class ${label.toUpperCase()}`],
      );
      await pool.query(
        'INSERT INTO subjects(id,organization_id,name,code) VALUES ($1,$2,$3,$4)',
        [`subject_${label}_${suffix}`, orgId, `Subject ${label.toUpperCase()}`, `SUB-${label}-${suffix.slice(0, 6)}`],
      );
      await pool.query(
        'INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,$6,true)',
        [`term_${label}_${suffix}`, orgId, `year_${label}_${suffix}`, 'Term 1', '2026-09-01', '2027-01-31'],
      );
    }

    await pool.query(
      'INSERT INTO users(id,organization_id,email,full_name,role,is_active) VALUES ($1,$2,$3,$4,$5,true),($6,$2,$7,$8,$9,true),($10,$11,$12,$13,$9,true)',
      [
        studentId, orgA, `${studentId}@example.test`, 'Durable Student', 'STUDENT',
        teacherA, `${teacherA}@example.test`, 'Teacher A', 'TEACHER',
        teacherB, orgB, `${teacherB}@example.test`, 'Teacher B',
      ],
    );
    await pool.query(
      `INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id,student_id_number)
       VALUES ($1,$2,$3,'STUDENT','ACTIVE',$4,$5),($6,$2,$7,'STUDENT','ACTIVE',$8,$9),
              ($10,$11,$3,'TEACHER','ACTIVE',NULL,NULL),($12,$13,$7,'TEACHER','ACTIVE',NULL,NULL)`,
      [
        membershipA, studentId, orgA, `class_a_${suffix}`, `A-${suffix.slice(0, 6)}`,
        membershipB, orgB, `class_b_${suffix}`, `B-${suffix.slice(0, 6)}`,
        `teacher_membership_a_${suffix}`, teacherA,
        `teacher_membership_b_${suffix}`, teacherB,
      ],
    );

    for (const [orgId, label] of [[orgA, 'a'], [orgB, 'b']] as const) {
      await pool.query(
        `INSERT INTO student_records
          (id,organization_id,student_id,national_id,date_of_birth,gender,blood_type,nationality,admission_date,status,
           emergency_contact_name,emergency_contact_phone,emergency_contact_relationship)
         VALUES ($1,$2,$3,$4,'2012-01-01','MALE','UNKNOWN','YE','2026-09-01','ACTIVE','Guardian','000000000','FATHER')`,
        [`record_${label}_${suffix}`, orgId, studentId, `NID-${label}-${suffix}`],
      );
      await pool.query(
        `INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id,status)
         VALUES ($1,$2,$3,$4,$5,'ACTIVE')`,
        [`enrollment_${label}_${suffix}`, orgId, studentId, `class_${label}_${suffix}`, `year_${label}_${suffix}`],
      );
    }

    await pool.query(
      `INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title)
       VALUES ($1,$2,$3,$4,$5,$6,$7),($8,$9,$10,$11,$12,$13,$14)`,
      [
        courseA, orgA, `subject_a_${suffix}`, `term_a_${suffix}`, teacherA, `class_a_${suffix}`, 'School A Mathematics',
        courseB, orgB, `subject_b_${suffix}`, `term_b_${suffix}`, teacherB, `class_b_${suffix}`, 'School B Science',
      ],
    );
    await pool.query(
      `INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date)
       VALUES ($1,$2,$3,'A graded assignment','A',100,'2026-10-10'),
              ($4,$2,$3,'A submitted assignment','A submitted',100,'2026-10-11'),
              ($5,$2,$3,'A pending assignment','A pending',100,'2026-10-12'),
              ($6,$7,$8,'B graded assignment','B',100,'2026-10-10')`,
      [assignmentA, orgA, courseA, assignmentSubmittedA, assignmentPendingA, assignmentB, orgB, courseB],
    );
    await pool.query(
      `INSERT INTO submissions(id,organization_id,assignment_id,student_id,score)
       VALUES ($1,$2,$3,$4,80),($5,$2,$6,$4,NULL),($7,$8,$9,$4,30)`,
      [
        `submission_a_${suffix}`, orgA, assignmentA, studentId,
        `submission_waiting_a_${suffix}`, assignmentSubmittedA,
        `submission_b_${suffix}`, orgB, assignmentB,
      ],
    );

    await pool.query("INSERT INTO users(id,email,full_name,role,is_active) VALUES($1,$2,'Dashboard Admin','ORG_ADMIN',true)", [adminId, `${adminId}@example.test`]);
    for (const [org, label] of [[orgA, 'a'], [orgB, 'b']] as const) {
      await pool.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES($1,$2,$3,'ORG_ADMIN','ACTIVE')", [`admin_${label}_${suffix}`, adminId, org]);
    }
    const admin = await repository.getUserById(adminId);
    assert.ok(admin);
    adminTokenA = generateToken(admin, orgA, 'ORG_ADMIN', `admin_a_${suffix}`, 'ORGANIZATION');
    adminTokenB = generateToken(admin, orgB, 'ORG_ADMIN', `admin_b_${suffix}`, 'ORGANIZATION');

    const student = await repository.getUserById(studentId);
    assert.ok(student);
    studentToken = generateToken(student, orgA, 'STUDENT', membershipA, 'ORGANIZATION');
    await startApp();
  });

  after(async () => {
    await stopApp();
    await closePostgresPool().catch(() => {});
    await pool?.end();
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('reads the current tenant from PostgreSQL and distinguishes submitted work from work still requiring action', async () => {
    const result = await getDashboard();
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.success, true);
    assert.equal(result.body.data.role, 'STUDENT');
    assert.equal(result.body.data.enrolledCoursesCount, 1);
    assert.equal(result.body.data.completedAssignmentsCount, 2);
    assert.equal(result.body.data.gradedEvaluationsCount, 1);
    assert.equal(result.body.data.pendingAssignmentsCount, 1);
    assert.equal(result.body.data.gpaPercent, 80);
    assert.equal(result.body.data.attendanceRate, null);
    assert.deepEqual(result.body.data.myCourses.map((course: { id: string }) => course.id), [courseA]);
    assert.deepEqual(result.body.data.academicPerformance.courses.map((course: { courseId: string }) => course.courseId), [courseA]);
    assert.deepEqual(result.body.data.upcomingAssignments.map((item: { id: string }) => item.id), [assignmentPendingA]);
    assert.doesNotMatch(JSON.stringify(result.body), /School B Science|B graded assignment/);
    assert.doesNotMatch(JSON.stringify(result.body.data.upcomingAssignments), /A submitted assignment/);
    assert.ok(result.body.data.academicPerformance.courses[0].assessments.some(
      (item: { assessmentId: string }) => item.assessmentId === assignmentSubmittedA,
    ), 'submitted work remains visible in the academic history');
  });

  it('survives an application/runtime-pool restart without falling back to process memory', async () => {
    await stopApp();
    await closePostgresPool();
    db.resetData();
    await startApp();

    const result = await getDashboard();
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.gpaPercent, 80);
    assert.equal(result.body.data.completedAssignmentsCount, 2);
    assert.equal(result.body.data.gradedEvaluationsCount, 1);
    assert.equal(result.body.data.pendingAssignmentsCount, 1);
    assert.deepEqual(result.body.data.upcomingAssignments.map((item: { id: string }) => item.id), [assignmentPendingA]);
    assert.deepEqual(result.body.data.myCourses.map((course: { id: string }) => course.id), [courseA]);
  });

  it('isolates the same student when selecting their other school', async () => {
    const student = await repository.getUserById(studentId);
    assert.ok(student);
    const token = generateToken(student, orgB, 'STUDENT', membershipB, 'ORGANIZATION');
    const result = await getDashboard(token);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.gpaPercent, 30);
    assert.equal(result.body.data.completedAssignmentsCount, 1);
    assert.equal(result.body.data.gradedEvaluationsCount, 1);
    assert.equal(result.body.data.pendingAssignmentsCount, 0);
    assert.deepEqual(result.body.data.myCourses.map((course: { id: string }) => course.id), [courseB]);
    assert.doesNotMatch(JSON.stringify(result.body), /School A Mathematics|A graded assignment|A submitted assignment|A pending assignment/);
  });

  it('preserves recorded grades after a classroom transfer without assigning old pending work', async () => {
    const newClass = `transferred_class_${suffix}`;
    await pool.query(
      'INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES ($1,$2,$3,$4)',
      [newClass, orgA, `grade_a_${suffix}`, 'New Class'],
    );
    try {
      await pool.query('UPDATE organization_memberships SET classroom_id=$1 WHERE id=$2', [newClass, membershipA]);
      await pool.query('UPDATE student_enrollments SET classroom_id=$1 WHERE id=$2', [newClass, `enrollment_a_${suffix}`]);
      const result = await getDashboard();
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.data.gpaPercent, 80);
      assert.equal(result.body.data.gradedEvaluationsCount, 1);
      assert.equal(result.body.data.completedAssignmentsCount, 1);
      assert.equal(result.body.data.pendingAssignmentsCount, 0);
      assert.deepEqual(result.body.data.upcomingAssignments, []);
      assert.deepEqual(result.body.data.academicPerformance.courses[0].assessments.map(
        (item: { assessmentId: string }) => item.assessmentId,
      ), [assignmentA]);
    } finally {
      await pool.query('UPDATE organization_memberships SET classroom_id=$1 WHERE id=$2', [`class_a_${suffix}`, membershipA]);
      await pool.query('UPDATE student_enrollments SET classroom_id=$1 WHERE id=$2', [`class_a_${suffix}`, `enrollment_a_${suffix}`]);
      await pool.query('DELETE FROM classrooms WHERE id=$1 AND organization_id=$2', [newClass, orgA]);
    }
  });


  it('reads published assessment grades including zero, excludes hidden assessments and survives restart', async () => {
    const gradedId = `exam_graded_${suffix}`;
    const pendingId = `exam_pending_${suffix}`;
    const draftId = `exam_draft_${suffix}`;
    const archivedId = `exam_archived_${suffix}`;
    const foreignId = `exam_foreign_${suffix}`;
    const ids = [gradedId, pendingId, draftId, archivedId, foreignId];
    try {
      for (const [id, orgId, courseId, title, status] of [
        [gradedId, orgA, courseA, 'A zero-score exam', 'PUBLISHED'],
        [pendingId, orgA, courseA, 'A upcoming exam', 'PUBLISHED'],
        [draftId, orgA, courseA, 'A hidden draft exam', 'DRAFT'],
        [archivedId, orgA, courseA, 'A archived exam', 'ARCHIVED'],
        [foreignId, orgB, courseB, 'B private exam', 'PUBLISHED'],
      ]) {
        await pool.query(
          "INSERT INTO assessments(id,organization_id,course_id,title,category,max_score,due_date,status) VALUES ($1,$2,$3,$4,'EXAM',100,'2099-12-01',$5)",
          [id, orgId, courseId, title, status],
        );
      }
      await pool.query(
        'INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,graded_by) VALUES ($1,$2,$3,$4,0,$5),($6,$7,$8,$4,95,$9)',
        [`exam_grade_${suffix}`, orgA, gradedId, studentId, teacherA,
          `foreign_grade_${suffix}`, orgB, foreignId, teacherB],
      );
      for (const restart of [false, true]) {
        if (restart) {
          await stopApp();
          await closePostgresPool();
          db.resetData();
          await startApp();
        }
        const result = await getDashboard();
        assert.equal(result.status, 200, JSON.stringify(result.body));
        assert.equal(result.body.data.gpaPercent, 40, 'zero exam score contributes its maximum to the denominator');
        assert.equal(result.body.data.completedAssignmentsCount, 3);
        assert.equal(result.body.data.gradedEvaluationsCount, 2);
        assert.equal(result.body.data.pendingAssignmentsCount, 2);
        assert.deepEqual(result.body.data.upcomingAssignments.map((item: { id: string }) => item.id), [assignmentPendingA, pendingId]);
        const exam = result.body.data.academicPerformance.courses[0].assessments.find(
          (item: { assessmentId: string }) => item.assessmentId === gradedId,
        );
        assert.equal(exam?.score, 0);
        assert.equal(exam?.status, 'GRADED');
        assert.equal(result.body.data.upcomingAssignments[1].type, 'EXAM');
        assert.doesNotMatch(JSON.stringify(result.body), /A hidden draft exam|A archived exam|B private exam/);
      }
    } finally {
      await pool.query('DELETE FROM assessments WHERE id=ANY($1::varchar[])', [ids]);
    }
  });

  it('distinguishes a recorded zero grade from a student with no grades', async () => {
    await pool.query('UPDATE submissions SET score=0 WHERE organization_id=$1 AND assignment_id=$2 AND student_id=$3',
      [orgA, assignmentA, studentId]);
    try {
      const result = await getDashboard();
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.data.gpaPercent, 0);
      assert.equal(result.body.data.gradedEvaluationsCount, 1);
      assert.equal(result.body.data.academicPerformance.courses[0].assessments.find(
        (item: { assessmentId: string }) => item.assessmentId === assignmentA,
      )?.status, 'GRADED');
    } finally {
      await pool.query('UPDATE submissions SET score=80 WHERE organization_id=$1 AND assignment_id=$2 AND student_id=$3',
        [orgA, assignmentA, studentId]);
    }
  });

  it('returns an empty durable dashboard for an active newly accepted student without an academic record', async () => {
    const newStudent = `new_student_${suffix}`;
    const newMembership = `new_membership_${suffix}`;
    await pool.query(
      "INSERT INTO users(id,organization_id,email,full_name,role,is_active) VALUES ($1,$2,$3,'New Student','STUDENT',true)",
      [newStudent, orgA, `${newStudent}@example.test`],
    );
    await pool.query(
      "INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES ($1,$2,$3,'STUDENT','ACTIVE')",
      [newMembership, newStudent, orgA],
    );
    const student = await repository.getUserById(newStudent);
    assert.ok(student);
    const token = generateToken(student, orgA, 'STUDENT', newMembership, 'ORGANIZATION');
    const result = await getDashboard(token);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.enrolledCoursesCount, 0);
    assert.equal(result.body.data.gradedEvaluationsCount, 0);
    assert.equal(result.body.data.completedAssignmentsCount, 0);
    assert.equal(result.body.data.pendingAssignmentsCount, 0);
    assert.equal(result.body.data.attendanceRate, null);
    assert.deepEqual(result.body.data.myCourses, []);
    assert.deepEqual(result.body.data.upcomingAssignments, []);
    assert.deepEqual(result.body.data.academicPerformance.courses, []);
    assert.doesNotMatch(JSON.stringify(result.body), /School A Mathematics|School B Science|graded assignment/);
  });
  it('administrator recent activity uses five newest SQL events and ignores a conflicting memory feed', async () => {
    await pool.query('DELETE FROM audit_logs WHERE organization_id IN ($1,$2)', [orgA, orgB]);
    for (let ordinal = 0; ordinal < 7; ordinal++) {
      await pool.query(`INSERT INTO audit_logs(id,organization_id,user_id,user_email,action,resource_type,resource_id,timestamp)
        VALUES($1,$2,$3,$4,$5,'Organization',$2,$6)`,
        [`recent_a_${ordinal}_${suffix}`, orgA, adminId, `${adminId}@example.test`, `SQL_EVENT_${ordinal}`, `2026-11-01T00:00:0${ordinal}.000Z`]);
    }
    await pool.query(`INSERT INTO audit_logs(id,organization_id,user_id,action,resource_type,resource_id,timestamp)
      VALUES($1,$2,$3,'FOREIGN_SQL_EVENT','Organization',$2,'2099-01-01T00:00:00Z')`, [`recent_b_${suffix}`, orgB, adminId]);
    db.logAction(orgA, adminId, undefined, 'MEMORY_ONLY_SENTINEL', 'Organization', orgA);
    const result = await getDashboard(adminTokenA);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.role, 'ORG_ADMIN');
    assert.equal(result.body.data.totalAssignments, 3);
    assert.deepEqual(result.body.data.recentLogs.map((log: { id: string }) => log.id), [6, 5, 4, 3, 2].map(ordinal => `recent_a_${ordinal}_${suffix}`));
    assert.doesNotMatch(JSON.stringify(result.body.data.recentLogs), /MEMORY_ONLY_SENTINEL|FOREIGN_SQL_EVENT/);
    assert.ok(result.body.data.recentLogs.every((log: { organizationId: string; userId: string; timestamp: string }) => log.organizationId === orgA && log.userId === adminId && new Date(log.timestamp).toISOString() === log.timestamp));
  });

  it('administrator recent activity follows the selected organization for a multi-membership account', async () => {
    const result = await getDashboard(adminTokenB);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body.data.recentLogs.map((log: { id: string }) => log.id), [`recent_b_${suffix}`]);
    assert.equal(result.body.data.recentLogs[0].organizationId, orgB);
  });

  it('administrator recent SQL activity survives application restart and cleared memory', async () => {
    await stopApp();
    await closePostgresPool();
    db.resetData();
    await startApp();
    const result = await getDashboard(adminTokenA);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body.data.recentLogs.map((log: { id: string }) => log.id), [6, 5, 4, 3, 2].map(ordinal => `recent_a_${ordinal}_${suffix}`));
  });

  it('administrator dashboard fails honestly if SQL audit history is unreadable and recovers afterwards', async () => {
    db.logAction(orgA, adminId, undefined, 'MEMORY_FALLBACK_SENTINEL', 'Organization', orgA);
    await pool.query('ALTER TABLE audit_logs RENAME TO fixture_audit_unavailable');
    try {
      const result = await getDashboard(adminTokenA);
      assert.equal(result.status, 500);
      assert.deepEqual(result.body, { success: false, error: 'SERVER_ERROR' });
    } finally { await pool.query('ALTER TABLE fixture_audit_unavailable RENAME TO audit_logs'); }
    const recovered = await getDashboard(adminTokenA);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.data.recentLogs.length, 5);
    assert.doesNotMatch(JSON.stringify(recovered.body), /MEMORY_FALLBACK_SENTINEL/);
  });

});
