import { randomUUID } from 'node:crypto';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing academic persistence tests outside the disposable loopback test database');
  }
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = connectionString;
}

test('Academic years and terms persist across pool restart and stay tenant-scoped', {
  skip: !connectionString,
}, async () => {
  const { academicPersistence } = await import('../server/platform/academicPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  const pool = new pg.Pool({ connectionString });
  const suffix = randomUUID().replace(/-/g, '');
  const organizationA = `academic_test_a_${suffix}`;
  const organizationB = `academic_test_b_${suffix}`;

  try {
    await pool.query('INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3), ($4, $5, $6)', [organizationA, `academic-a-${suffix}`, 'Academic Test A', organizationB, `academic-b-${suffix}`, 'Academic Test B']);
    const yearA = await academicPersistence.createAcademicYear({ organizationId: organizationA, name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true });
    const yearB = await academicPersistence.createAcademicYear({ organizationId: organizationB, name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true });
    assert.ok(yearB.id);
    const defaultedYear = await academicPersistence.createAcademicYear({ organizationId: organizationA, name: '2025-2026', startDate: '2025-09-01', endDate: '2026-06-30' });
    assert.equal(defaultedYear.isCurrent, false);
    assert.equal(await academicPersistence.getAcademicYearById(yearA.id, organizationB), undefined);
    assert.equal(await academicPersistence.isAcademicYearInOrg(yearA.id, organizationB), false);
    assert.ok((await academicPersistence.getAcademicYears(organizationB)).every((year) => year.id !== yearA.id));
    await assert.rejects(academicPersistence.createTerm({ organizationId: organizationB, academicYearId: yearA.id, name: 'Invalid cross-school term', startDate: '2026-09-01', endDate: '2026-12-31', isCurrent: true }), /ACADEMIC_YEAR_NOT_FOUND/);
    const termA = await academicPersistence.createTerm({ organizationId: organizationA, academicYearId: yearA.id, name: 'Term 1', startDate: '2026-09-01', endDate: '2026-12-31', isCurrent: true });
    assert.equal(termA.academicYearId, yearA.id);
    const defaultedTerm = await academicPersistence.createTerm({ organizationId: organizationA, academicYearId: yearA.id, name: 'Term without current flag', startDate: '2027-01-01', endDate: '2027-03-31' });
    assert.equal(defaultedTerm.isCurrent, false);
    await closePostgresPool();
    const restoredYear = await academicPersistence.getAcademicYearById(yearA.id, organizationA);
    const restoredTerms = await academicPersistence.getTerms(organizationA, yearA.id);
    assert.deepEqual(restoredYear, yearA);
    assert.deepEqual(restoredTerms, [termA, defaultedTerm]);
    const nextYear = await academicPersistence.createAcademicYear({ organizationId: organizationA, name: '2027-2028', startDate: '2027-09-01', endDate: '2028-06-30', isCurrent: true });
    assert.equal(nextYear.isCurrent, true);
    assert.equal((await academicPersistence.getAcademicYearById(yearA.id, organizationA))?.isCurrent, false);
    assert.equal(await academicPersistence.updateAcademicYear(`missing_${suffix}`, organizationA, { isCurrent: true }), undefined);
    assert.equal((await academicPersistence.getAcademicYearById(nextYear.id, organizationA))?.isCurrent, true);
    assert.equal(await academicPersistence.getTermById(termA.id, organizationB), undefined);
  } finally {
    await closePostgresPool().catch(() => {});
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[organizationA, organizationB]]).catch(() => {});
    await pool.end();
    delete process.env.DATABASE_URL;
  }
});

test('Grade levels, classrooms, and subjects persist across pool restart and remain tenant-scoped', { skip: !connectionString }, async () => {
  process.env.DATABASE_URL = connectionString!;
  const { academicPersistence } = await import('../server/platform/academicPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  const pool = new pg.Pool({ connectionString });
  const suffix = randomUUID().replace(/-/g, '');
  const organizationA = `structure_test_a_${suffix}`;
  const organizationB = `structure_test_b_${suffix}`;
  try {
    await pool.query('INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3), ($4, $5, $6)', [organizationA, `structure-a-${suffix}`, 'Structure Test A', organizationB, `structure-b-${suffix}`, 'Structure Test B']);
    const grade = await academicPersistence.createGradeLevel({ organizationId: organizationA, name: 'Grade 7', sequenceOrder: 7 });
    const classroom = await academicPersistence.createClassroom({ organizationId: organizationA, gradeLevelId: grade.id, name: '7-A', capacity: 28 });
    const subject = await academicPersistence.createSubject({ organizationId: organizationA, name: 'Mathematics', code: `MATH-${suffix.slice(0, 8)}`, color: '#10b981', description: 'Core subject' });
    assert.equal(await academicPersistence.getGradeLevelById(grade.id, organizationB), undefined);
    assert.equal(await academicPersistence.getClassroomById(classroom.id, organizationB), undefined);
    assert.equal(await academicPersistence.getSubjectById(subject.id, organizationB), undefined);
    assert.equal(await academicPersistence.isGradeLevelInOrg(grade.id, organizationB), false);
    assert.equal(await academicPersistence.isSubjectInOrg(subject.id, organizationB), false);
    assert.deepEqual(await academicPersistence.getClassrooms(organizationA, grade.id), [classroom]);
    await closePostgresPool();
    assert.deepEqual(await academicPersistence.getGradeLevelById(grade.id, organizationA), grade);
    assert.deepEqual(await academicPersistence.getClassrooms(organizationA), [classroom]);
    assert.deepEqual(await academicPersistence.getSubjectById(subject.id, organizationA), subject);
    const updatedClassroom = await academicPersistence.updateClassroom(classroom.id, organizationA, { capacity: 30 });
    assert.equal(updatedClassroom?.capacity, 30);
    assert.equal(await academicPersistence.deleteClassroom(classroom.id, organizationA), true);
    assert.equal(await academicPersistence.deleteGradeLevel(grade.id, organizationA), true);
    assert.equal(await academicPersistence.deleteSubject(subject.id, organizationA), true);
  } finally {
    await closePostgresPool().catch(() => {});
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[organizationA, organizationB]]).catch(() => {});
    await pool.end();
    delete process.env.DATABASE_URL;
  }
});

test('Courses, assignments, and submissions persist across pool restart and remain tenant-scoped', { skip: !connectionString }, async () => {
  process.env.DATABASE_URL = connectionString!;
  const { academicPersistence } = await import('../server/platform/academicPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  const pool = new pg.Pool({ connectionString });
  const suffix = randomUUID().replace(/-/g, '');
  const organizationA = `course_data_a_${suffix}`;
  const organizationB = `course_data_b_${suffix}`;
  const teacherId = `teacher_${suffix}`;
  const studentId = `student_${suffix}`;
  try {
    await pool.query('INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3), ($4, $5, $6)', [organizationA, `course-data-a-${suffix}`, 'Course Data A', organizationB, `course-data-b-${suffix}`, 'Course Data B']);
    const year = await academicPersistence.createAcademicYear({ organizationId: organizationA, name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true });
    const term = await academicPersistence.createTerm({ organizationId: organizationA, academicYearId: year.id, name: 'Term 1', startDate: '2026-09-01', endDate: '2027-01-31' });
    const grade = await academicPersistence.createGradeLevel({ organizationId: organizationA, name: 'Grade 8', sequenceOrder: 8 });
    const classroom = await academicPersistence.createClassroom({ organizationId: organizationA, gradeLevelId: grade.id, name: '8-A', capacity: 25 });
    const subject = await academicPersistence.createSubject({ organizationId: organizationA, name: 'Science', code: `SCI-${suffix.slice(0, 8)}` });
    await pool.query('INSERT INTO users (id, organization_id, email, full_name, role, classroom_id) VALUES ($1, $2, $3, $4, $5, NULL), ($6, $2, $7, $8, $9, $10)', [teacherId, organizationA, `teacher-${suffix}@example.test`, 'Test Teacher', 'TEACHER', studentId, `student-${suffix}@example.test`, 'Test Student', 'STUDENT', classroom.id]);
    await pool.query("INSERT INTO organization_memberships (id, user_id, organization_id, role, status) VALUES ($1, $2, $3, 'TEACHER', 'ACTIVE')", [`teacher_membership_${suffix}`, teacherId, organizationA]);
    await pool.query("INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id) VALUES ($1, $2, $3, 'STUDENT', 'ACTIVE', $4)", [`student_membership_${suffix}`, studentId, organizationA, classroom.id]);
    const course = await academicPersistence.createCourse({ organizationId: organizationA, subjectId: subject.id, termId: term.id, teacherId, classroomId: classroom.id, title: 'Science 8', description: 'Course persistence regression' });
    const assignment = await academicPersistence.createAssignment({ organizationId: organizationA, courseId: course.id, title: 'Lab report', description: 'Submit the report', maxScore: 20, dueDate: '2026-10-20T09:00:00Z', attachments: [] });
    const submission = await academicPersistence.submitAssignment({ organizationId: organizationA, assignmentId: assignment.id, studentId, submissionText: 'Completed', fileAttachmentUrl: '' });
    assert.equal((await academicPersistence.getCourses(organizationB)).length, 0);
    assert.equal(await academicPersistence.getCourseById(course.id, organizationB), undefined);
    assert.equal(await academicPersistence.getAssignmentById(assignment.id, organizationB), undefined);
    assert.equal(await academicPersistence.getSubmissionByStudent(assignment.id, studentId, organizationB), undefined);
    assert.deepEqual(await academicPersistence.getAssignmentsByCourse(course.id, organizationA), [assignment]);
    assert.equal((await academicPersistence.getSubmissionsByAssignment(assignment.id, organizationA))[0]?.id, submission.id);
    await closePostgresPool();
    const restoredCourse = await academicPersistence.getCourseById(course.id, organizationA);
    assert.equal(restoredCourse?.title, course.title);
    assert.equal(restoredCourse?.subjectName, 'Science');
    assert.equal(restoredCourse?.teacherName, 'Test Teacher');
    assert.equal(restoredCourse?.classroomName, '8-A');
    assert.deepEqual(await academicPersistence.getAssignmentsByOrg(organizationA), [assignment]);
    const restoredSubmission = await academicPersistence.getSubmissionByStudent(assignment.id, studentId, organizationA);
    assert.equal(restoredSubmission?.submissionText, 'Completed');
    assert.equal((await academicPersistence.getSubmissionsByStudent(studentId, organizationA))[0]?.id, submission.id);
    const updatedCourse = await academicPersistence.updateCourse(course.id, organizationA, { title: 'Science 8 Updated' });
    assert.equal(updatedCourse?.title, 'Science 8 Updated');
    const graded = await academicPersistence.gradeSubmission(submission.id, organizationA, 18, 'Well done');
    assert.equal(graded?.score, 18);
    assert.equal(graded?.teacherFeedback, 'Well done');
  } finally {
    await closePostgresPool().catch(() => {});
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[organizationA, organizationB]]).catch(() => {});
    await pool.end();
    delete process.env.DATABASE_URL;
  }
});

test('Attendance sessions and records persist across pool restart and remain tenant-scoped', { skip: !connectionString }, async () => {
  process.env.DATABASE_URL = connectionString!;
  const { academicPersistence } = await import('../server/platform/academicPersistence.ts');
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  const pool = new pg.Pool({ connectionString });
  const suffix = randomUUID().replace(/-/g, '');
  const organizationA = `attendance_test_a_${suffix}`;
  const organizationB = `attendance_test_b_${suffix}`;
  const classroomA = `class_a_${suffix}`;
  const classroomB = `class_b_${suffix}`;
  const teacherId = `teacher_${suffix}`;
  const studentId = `student_${suffix}`;
  const otherStudentId = `other_student_${suffix}`;
  try {
    await pool.query('INSERT INTO organizations (id, slug, name) VALUES ($1,$2,$3),($4,$5,$6)', [organizationA, `attendance-a-${suffix}`, 'Attendance Test A', organizationB, `attendance-b-${suffix}`, 'Attendance Test B']);
    await pool.query('INSERT INTO grade_levels (id, organization_id, name, sequence_order) VALUES ($1,$2,$3,1),($4,$5,$6,1)', [`grade_a_${suffix}`, organizationA, 'Grade A', `grade_b_${suffix}`, organizationB, 'Grade B']);
    await pool.query('INSERT INTO classrooms (id, organization_id, grade_level_id, name) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)', [classroomA, organizationA, `grade_a_${suffix}`, 'A-1', classroomB, organizationB, `grade_b_${suffix}`, 'B-1']);
    await pool.query('INSERT INTO users (id, organization_id, email, full_name, role, is_active, classroom_id) VALUES ($1,$2,$3,$4,$5,true,$6),($7,$8,$9,$10,$11,true,$12),($13,$14,$15,$16,$17,true,$18)', [teacherId, organizationA, `teacher-${suffix}@example.test`, 'Test Teacher', 'TEACHER', null, studentId, organizationA, `student-${suffix}@example.test`, 'Test Student', 'STUDENT', classroomA, otherStudentId, organizationB, `student-b-${suffix}@example.test`, 'Other Student', 'STUDENT', classroomB]);
    await pool.query("INSERT INTO organization_memberships (id, user_id, organization_id, role, status, classroom_id) VALUES ($1,$2,$3,'STUDENT','ACTIVE',$4),($5,$6,$7,'STUDENT','ACTIVE',$8)", [`student_membership_${suffix}`, studentId, organizationA, classroomA, `other_student_membership_${suffix}`, otherStudentId, organizationB, classroomB]);
    const session = await academicPersistence.createAttendanceSession({ organizationId: organizationA, classroomId: classroomA, date: '2026-10-10', periodNumber: 1, title: 'Morning attendance', status: 'OPEN', openedBy: teacherId, notes: 'Room 4', totalStudents: 1, presentCount: 0, absentCount: 0, lateCount: 0, excusedCount: 0 });
    assert.equal(session.notes, 'Room 4');
    assert.equal(session.totalStudents, 1);
    const records = await academicPersistence.recordAttendanceBatch(organizationA, [{ organizationId: organizationA, sessionId: session.id, classroomId: classroomA, studentId, recordedBy: teacherId, date: session.date, status: 'LATE', notes: 'Arrived after the bell' }], session.id);
    assert.equal(records.length, 1);
    assert.equal(records[0].studentName, 'Test Student');
    assert.equal(await academicPersistence.getAttendanceSessionById(session.id, organizationB), undefined);
    assert.deepEqual(await academicPersistence.getAttendanceRecords(organizationB, { sessionId: session.id }), []);
    await closePostgresPool();
    const restoredSession = await academicPersistence.getAttendanceSessionById(session.id, organizationA);
    assert.equal(restoredSession?.lateCount, 1);
    assert.equal(restoredSession?.notes, 'Room 4');
    assert.equal((await academicPersistence.getAttendanceRecords(organizationA, { sessionId: session.id }))[0]?.notes, 'Arrived after the bell');
    const summary = await academicPersistence.getAttendanceSummaryForStudent(studentId, organizationA);
    assert.equal(summary.totalDays, 1);
    assert.equal(summary.attendanceRate, 100);
    assert.equal((await academicPersistence.getAttendanceSummaryForStudent(otherStudentId, organizationB)).totalDays, 0);
  } finally {
    await closePostgresPool().catch(() => {});
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::varchar[])', [[organizationA, organizationB]]).catch(() => {});
    await pool.end();
    delete process.env.DATABASE_URL;
  }
});