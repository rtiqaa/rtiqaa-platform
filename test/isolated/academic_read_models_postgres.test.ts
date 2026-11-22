import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, after, it } from 'node:test';
import pg from 'pg';
import { db } from '../../server/platform/db.ts';
import { academicPersistence } from '../../server/platform/academicPersistence.ts';
import { closePostgresPool, getPostgresPool } from '../../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (!connectionString) throw new Error('Disposable PostgreSQL test URL is required');
const target = new URL(connectionString);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(target.pathname)) {
  throw new Error('Academic read regression requires an isolated loopback test database');
}
const admin = new pg.Pool({ connectionString });
const originalUrl = process.env.DATABASE_URL;
const org = 'academic-read-a';
const foreign = 'academic-read-b';
const studentId = 'academic-read-student';
let evaluationCourseId: string;
let assignmentId: string;

const seedEvaluations = async () => {
  const year = db.createAcademicYear({ organizationId: org, name: 'Fixture Year', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true });
  const term = db.createTerm({ organizationId: org, academicYearId: year.id, name: 'Fixture Term', startDate: year.startDate, endDate: year.endDate, isCurrent: true });
  const level = db.createGradeLevel({ organizationId: org, name: 'Fixture Grade', sequenceOrder: 1 });
  const classroom = db.createClassroom({ organizationId: org, gradeLevelId: level.id, name: 'Fixture Class' });
  const subject = db.createSubject({ organizationId: org, name: 'Fixture Subject', code: 'READ' });
  const teacher = db.createUser({ organizationId: org, email: 'academic-teacher@example.test', fullName: 'Fixture Teacher', role: 'TEACHER', isActive: true });
  const course = db.createCourse({ organizationId: org, subjectId: subject.id, termId: term.id, classroomId: classroom.id, teacherId: teacher.id, title: 'Fixture Course' });
  evaluationCourseId = course.id;
  db.updateUser(studentId, org, { classroomId: classroom.id });
  await admin.query('INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5)', [year.id, org, year.name, year.startDate, year.endDate]);
  await admin.query('INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,$4,$5,$6)', [term.id, org, year.id, term.name, term.startDate, term.endDate]);
  await admin.query('INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,$3)', [level.id, org, level.name]);
  await admin.query('INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,$4)', [classroom.id, org, level.id, classroom.name]);
  await admin.query('INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,$3,$4)', [subject.id, org, subject.name, subject.code]);
  await admin.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$4,'TEACHER')", [teacher.id, org, teacher.email, teacher.fullName]);
  await admin.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$7)', [course.id, org, subject.id, term.id, teacher.id, classroom.id, course.title]);
  const assignment = db.createAssignment({ organizationId: org, courseId: course.id, title: 'Fixture Assignment', description: 'Synthetic', maxScore: 20, dueDate: '2099-01-02T00:00:00Z' });
  assignmentId = assignment.id;
  await admin.query('INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date) VALUES($1,$2,$3,$4,$5,$6,$7)', [assignment.id, org, course.id, assignment.title, assignment.description, assignment.maxScore, assignment.dueDate]);
  for (const [id, organizationId] of [['academic-exam', org], ['foreign-exam', foreign]]) {
    await admin.query("INSERT INTO assessments(id,organization_id,course_id,title,category,max_score,weight_percentage,due_date) VALUES($1,$2,$3,$1,'EXAM',100,25,'2099-01-01')", [id, organizationId, course.id]);
    await admin.query('INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score) VALUES($1,$2,$3,$4,50)', [`grade-${id}`, organizationId, id, studentId]);
  }
};


before(async () => {
  await closePostgresPool();
  await admin.query(readFileSync(new URL('../../src/db/schema.sql', import.meta.url), 'utf8'));
  await admin.query('CREATE ROLE academic_read_regression NOSUPERUSER NOBYPASSRLS');
  await admin.query('GRANT USAGE ON SCHEMA public TO academic_read_regression');
  await admin.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO academic_read_regression');
  await admin.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1),($2,$2,$2)', [org, foreign]);
  await admin.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,'academic@example.test','Fixture Student','STUDENT')", [studentId, org]);
  await admin.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES('academic-member',$1,$2,'STUDENT','ACTIVE')", [studentId, org]);
  db.createUser({ id: studentId, organizationId: org, email: 'academic@example.test', fullName: 'Fixture Student', role: 'STUDENT', isActive: true });
  for (const [i, status] of ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'].entries()) {
    await admin.query('INSERT INTO attendance_records(id,organization_id,student_id,date,status) VALUES($1,$2,$3,$4,$5)',
      [`academic-att-${i}`, org, studentId, `2026-01-0${i + 1}`, status]);
  }
  await admin.query("INSERT INTO attendance_records(id,organization_id,student_id,date,status) VALUES('foreign-att',$1,$2,'2026-01-05','ABSENT')", [foreign, studentId]);
  assert.ok(connectionString, 'Disposable PostgreSQL test URL is required');
  const runtime = new URL(connectionString);
  runtime.searchParams.set('options', `-c role=academic_read_regression -c app.current_tenant_id=${org}`);
  process.env.DATABASE_URL = runtime.toString();
  await seedEvaluations();
});
after(async () => {
  await closePostgresPool();
  if (originalUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalUrl;
  await admin.end();
});

it('actual PostgreSQL attendance and synchronized memory dossier retain scoped statistics', async () => {
  const durable = await academicPersistence.getAttendanceSummaryForStudent(studentId, org);
  assert.equal(durable.totalDays, 4); assert.equal(durable.attendanceRate, 75);
  await db.syncAcademicDataFromPostgres();
  const memory = db.getAttendanceSummaryForStudent(studentId, org);
  assert.equal(memory.totalDays, 4); assert.equal(memory.attendanceRate, 75);
  assert.deepEqual(memory.records.map(record => record.id), ['academic-att-3', 'academic-att-2', 'academic-att-1', 'academic-att-0']);
  assert.deepEqual(db.getStudentDossier(studentId, org)?.attendanceStats, {
    totalDays: 4, presentDays: 1, absentDays: 1, lateDays: 1, excusedDays: 1, attendanceRate: 75,
  });
  assert.deepEqual(db.getAttendanceSummaryForStudent(studentId, foreign).records, []);
});

it('academic reads retain existing distinct PostgreSQL and memory empty defaults', async () => {
  const durable = await academicPersistence.getAttendanceSummaryForStudent('missing-student', org);
  assert.equal(durable.totalDays, 0); assert.equal(durable.attendanceRate, null);
  assert.equal(db.getAttendanceSummaryForStudent('missing-student', org).attendanceRate, 100);
});

it('actual RLS hides foreign attendance during unscoped sync under a restricted role', async () => {
  const pool = getPostgresPool(); assert.ok(pool);
  const role = await pool.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user');
  assert.deepEqual(role.rows, [{ rolsuper: false, rolbypassrls: false }]);
  const rows = await pool.query('SELECT id FROM attendance_records ORDER BY id');
  assert.deepEqual(rows.rows.map(row => row.id), ['academic-att-0', 'academic-att-1', 'academic-att-2', 'academic-att-3']);
  assert.deepEqual((await pool.query('SELECT id FROM attendance_records WHERE organization_id=$1', [foreign])).rows, []);
});


it('actual PostgreSQL evaluations feed unchanged scoped matrix and performance projections', async () => {
  await db.syncAcademicDataFromPostgres();
  const matrix = db.getGradebookMatrix(evaluationCourseId, org); assert.ok(matrix);
  assert.deepEqual(matrix.assessments.map(item => [item.id, item.category, item.maxScore, item.weightPercentage]), [
    ['academic-exam', 'EXAM', 100, 25], [assignmentId, 'ASSIGNMENT', 20, 0],
  ]);
  assert.equal(matrix.students[0].percentage, 50); assert.equal(matrix.students[0].letterGrade, 'F');
  const performance = db.getStudentAcademicPerformance(studentId, org);
  assert.equal(performance.completedAssessmentsCount, 1); assert.equal(performance.pendingAssessmentsCount, 1);
  assert.equal(performance.overallGpaPercent, 50); assert.equal(performance.letterGrade, 'F');
  assert.ok((db.getGradebookMatrix(evaluationCourseId, foreign)) === undefined);
});

it('actual RLS excludes foreign assessment/grade rows before academic projection', async () => {
  const pool = getPostgresPool(); assert.ok(pool);
  for (const table of ['assessments', 'assessment_grades']) {
    const rows: pg.QueryResult<{ organization_id: string }> = await pool.query(`SELECT organization_id FROM ${table}`);
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0].organization_id, org);
    assert.deepEqual((await pool.query(`SELECT id FROM ${table} WHERE organization_id=$1`, [foreign])).rows, []);
  }
});
