import { db } from '../../server/platform/db.ts';

let next = 0;
export const curriculumUnitFixture = (org = `unit-domain-${++next}`) => {
  const year = db.createAcademicYear({ organizationId: org, name: 'Fixture Year', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true });
  const term = db.createTerm({ organizationId: org, academicYearId: year.id, name: 'Fixture Term', startDate: year.startDate, endDate: year.endDate, isCurrent: true });
  const grade = db.createGradeLevel({ organizationId: org, name: 'Fixture Grade', sequenceOrder: 1 });
  const classroom = db.createClassroom({ organizationId: org, gradeLevelId: grade.id, name: 'Fixture Class' });
  const subject = db.createSubject({ organizationId: org, name: 'Fixture Subject', code: 'UNIT' });
  const teacher = db.createUser({ organizationId: org, email: `${org}@example.test`, fullName: 'Fixture Teacher', role: 'TEACHER', isActive: true });
  const course = db.createCourse({ organizationId: org, subjectId: subject.id, termId: term.id, teacherId: teacher.id, classroomId: classroom.id, title: 'Fixture Course' });
  const create = (title: string, orderIndex: number) => db.createUnit({ organizationId: org,
    courseId: course.id, title, description: 'Synthetic unit', orderIndex, isPublished: false });
  return { org, year, term, grade, classroom, subject, teacher, course, create };
};
