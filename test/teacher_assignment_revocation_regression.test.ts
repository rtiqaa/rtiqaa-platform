import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

it('revokes current course, roster and student access after deactivation and restores it on reactivation without deleting history', async t => {
  const { database, base, originalFetch, academic, teacherScope, createAssignment } = await createStudentJourneyEnvironment(t);
  const request = async (actor: string, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const response = await originalFetch(base + '/api/v1' + path, {
      method,
      headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  // Legacy ownership still works before an explicit assignment has been recorded.
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'course_a'), true);
  await database.query("INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES('primary_grant','a','teacher_a','course_a','subject_a','class_a','year_a','ACTIVE')");
  const session = await request('teacher_a', '/attendance/sessions', { classroomId: 'class_a', courseId: 'course_a', date: '2026-10-29', periodNumber: 1 });
  assert.equal(session.status, 201);
  const sessionId = session.body.data.id;
  const detail = await request('teacher_a', '/attendance/sessions/' + sessionId);
  assert.equal((await request('teacher_a', '/attendance/sessions/' + sessionId + '/roll-call', { records: detail.body.data.roster.map((s: any) => ({ studentId: s.studentId, status: 'PRESENT' })) })).status, 200);
  const history = (await database.query('SELECT * FROM attendance_records ORDER BY id')).rows;
  assert.equal((await request('teacher_a', '/students/student_a/dossier')).status, 200);
  assert.equal((await request('admin_a', '/academic/teacher-assignments/primary_grant', { status: 'INACTIVE' }, 'PUT')).status, 200);
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'course_a'), false, 'inactive assignment overrides the stale courses.teacher_id');
  assert.deepEqual(await academic.getCourses('a', 'teacher_a'), []);
  assert.deepEqual(await academic.getTeacherAcademicScope('a', 'teacher_a'), { subjectIds: [], classroomIds: [] });
  assert.equal((await teacherScope('a', 'teacher_a')).courseIds.size, 0);
  await assert.rejects(createAssignment('a', { id: 'teacher_a', role: 'TEACHER' }, { organizationId: 'a', courseId: 'course_a', title: 'Revoked write', description: '', maxScore: 10, dueDate: '2026-10-30' }), { code: 'FORBIDDEN' });
  assert.equal((await database.query("SELECT id FROM assignments WHERE title='Revoked write'")).rows.length, 0);
  assert.equal((await request('teacher_a', '/students/student_a/dossier')).status, 403);
  assert.deepEqual((await request('teacher_a', '/students')).body.data, []);
  assert.equal((await request('teacher_a', '/attendance/sessions', { classroomId: 'class_a', courseId: 'course_a', date: '2026-10-29', periodNumber: 2 })).status, 403);
  assert.equal((await request('teacher_a', '/attendance/sessions/' + sessionId)).status, 403);
  // Another active teacher and the linked parent retain their own access.
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'secondary_a', 'course_a'), true);
  assert.equal((await request('parent_a', '/students/student_a/dossier')).status, 200);
  assert.deepEqual((await database.query('SELECT * FROM attendance_records ORDER BY id')).rows, history);
  assert.equal((await request('admin_a', '/academic/teacher-assignments/primary_grant', { status: 'ACTIVE' }, 'PUT')).status, 200);
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'course_a'), true);
  assert.equal((await academic.getCourses('a', 'teacher_a')).length, 1);
  assert.ok((await teacherScope('a', 'teacher_a')).courseIds.has('course_a'));
  assert.equal((await request('teacher_a', '/students/student_a/dossier')).status, 200);
  assert.equal((await request('teacher_a', '/attendance/sessions/' + sessionId)).status, 200);
  assert.deepEqual((await database.query('SELECT * FROM attendance_records ORDER BY id')).rows, history);
  assert.equal(await academic.isTeacherAssignedToCourse('b', 'teacher_a', 'course_b'), false);
});

it('isolates revocation by course, teacher and academic year and supports class-wide assignments', async t => {
  const { database, academic } = await createStudentJourneyEnvironment(t);
  await database.query("INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES('other_course','a','subject_a','term_a','teacher_a','class_a','Other legacy course')");
  await database.query("INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES('old_year','a','Previous year','2025-01-01','2025-12-31')");
  await database.query("INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES('revoked','a','teacher_a','course_a','subject_a','class_a','year_a','INACTIVE')");
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'course_a'), false);
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'other_course'), true);
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'secondary_a', 'course_a'), true);
  await database.query("UPDATE teacher_assignments SET course_id=NULL WHERE id='revoked'");
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'other_course'), false);
  await database.query("UPDATE teacher_assignments SET academic_year_id='old_year' WHERE id='revoked'");
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'course_a'), true, 'previous year cannot revoke current ownership');
  await database.query("UPDATE teacher_assignments SET academic_year_id='year_a',status='ACTIVE' WHERE id='revoked'");
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'course_a'), true);
  assert.equal(await academic.isTeacherAssignedToCourse('a', 'teacher_a', 'other_course'), true);
});

it('uses the same explicit-assignment precedence for in-memory course authorization', async () => {
  const { memoryTeacherCourseAccess } = await import('../server/platform/teacherCourseAccess.ts');
  const course = { id: 'course', organizationId: 'school', teacherId: 'teacher', subjectId: 'subject', classroomId: 'class', termId: 'term', title: 'Fixture', createdAt: '2026-10-29' };
  const assignment = { id: 'grant', organizationId: 'school', teacherId: 'teacher', courseId: 'course', subjectId: 'subject', classroomId: 'class', academicYearId: 'year', role: 'PRIMARY_TEACHER' as const, weeklyHours: 2, status: 'INACTIVE' as const, createdAt: '2026-10-29', updatedAt: '2026-10-29' };
  const access = (grants: import('../server/platform/types.ts').TeacherAssignment[]) => memoryTeacherCourseAccess(course, 'year', 'teacher', grants);
  assert.equal(access([]), true);
  assert.equal(access([assignment]), false);
  assert.equal(access([{ ...assignment, status: 'ACTIVE' }]), true);
  assert.equal(access([{ ...assignment, courseId: undefined }]), false);
  for (const unrelated of [{ organizationId: 'other' }, { teacherId: 'other' }, { courseId: 'other' }, { subjectId: 'other' }, { classroomId: 'other' }, { academicYearId: 'other' }]) {
    assert.equal(access([{ ...assignment, ...unrelated }]), true, JSON.stringify(unrelated));
  }
  assert.equal(memoryTeacherCourseAccess({ ...course, teacherId: 'other' }, 'year', 'teacher', []), false);
  assert.equal(memoryTeacherCourseAccess({ ...course, teacherId: 'other' }, 'year', 'teacher', [{ ...assignment, status: 'ACTIVE' }]), true);
});
