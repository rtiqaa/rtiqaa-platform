import type { Classroom, Course, Subject, Term } from '../../types';

// Assignment creation needs the course and all institutional references
// required by its form. Existing assignments remain readable even if one
// old reference has since been deleted.
export function assignableTeachingCourses<T extends Pick<Course, 'termId' | 'subjectId' | 'classroomId'>>(
  courses: readonly T[],
  terms: readonly Pick<Term, 'id'>[],
  subjects: readonly Pick<Subject, 'id'>[],
  classrooms: readonly Pick<Classroom, 'id'>[],
): T[] {
  const availableTerms = new Set(terms.map((item) => item.id));
  const availableSubjects = new Set(subjects.map((item) => item.id));
  const availableClassrooms = new Set(classrooms.map((item) => item.id));
  return courses.filter((course) => availableTerms.has(course.termId)
    && availableSubjects.has(course.subjectId)
    && availableClassrooms.has(course.classroomId));
}
