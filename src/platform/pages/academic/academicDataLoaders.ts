import { platformApi } from '../../services/api';
import type {
  AcademicYear, Classroom, Course, GradeLevel, ParentStudentLink,
  StudentEnrollment, Subject, TeacherAssignment, Term, User,
} from '../../types';

export type AcademicDomain = 'calendar' | 'grades_classrooms' | 'subjects'
  | 'teacher_assignments' | 'student_enrollments' | 'parent_links';

export interface AcademicData {
  years: AcademicYear[];
  terms: Term[];
  grades: GradeLevel[];
  classrooms: Classroom[];
  subjects: Subject[];
  teacherAssignments: TeacherAssignment[];
  studentEnrollments: StudentEnrollment[];
  parentLinks: ParentStudentLink[];
  teachers: User[];
  students: User[];
  parents: User[];
  courses: Course[];
}

export type AcademicReadClient = Pick<typeof platformApi,
  | 'getAcademicYears' | 'getTerms' | 'getGradeLevels' | 'getClassrooms'
  | 'getSubjects' | 'getTeacherAssignments' | 'getStudentEnrollments'
  | 'getParentStudentLinks' | 'getUsers' | 'getCourses'
>;

export const emptyAcademicData = (): AcademicData => ({
  years: [], terms: [], grades: [], classrooms: [], subjects: [],
  teacherAssignments: [], studentEnrollments: [], parentLinks: [],
  teachers: [], students: [], parents: [], courses: [],
});

// Load the active section atomically. A failure in one section does not block
// opening or refreshing any other section. API tenancy and RBAC are unchanged.
export async function readAcademicDomain(
  domain: AcademicDomain,
  api: AcademicReadClient = platformApi,
): Promise<Partial<AcademicData>> {
  switch (domain) {
    case 'calendar': {
      const [years, terms] = await Promise.all([api.getAcademicYears(), api.getTerms()]);
      return { years: years.data, terms: terms.data };
    }
    case 'grades_classrooms': {
      const [grades, classrooms] = await Promise.all([api.getGradeLevels(), api.getClassrooms()]);
      return { grades: grades.data, classrooms: classrooms.data };
    }
    case 'subjects': {
      const subjects = await api.getSubjects();
      return { subjects: subjects.data };
    }
    case 'teacher_assignments': {
      const [assignments, teachers, subjects, classrooms, courses, terms] = await Promise.all([
        api.getTeacherAssignments(), api.getUsers({ role: 'TEACHER' }), api.getSubjects(),
        api.getClassrooms(), api.getCourses(), api.getTerms(),
      ]);
      return {
        teacherAssignments: assignments.data, teachers: teachers.data,
        subjects: subjects.data, classrooms: classrooms.data,
        courses: courses.data, terms: terms.data,
      };
    }
    case 'student_enrollments': {
      const [enrollments, students, years, classrooms] = await Promise.all([
        api.getStudentEnrollments(), api.getUsers({ role: 'STUDENT' }),
        api.getAcademicYears(), api.getClassrooms(),
      ]);
      return {
        studentEnrollments: enrollments.data, students: students.data,
        years: years.data, classrooms: classrooms.data,
      };
    }
    case 'parent_links': {
      const [links, parents, students] = await Promise.all([
        api.getParentStudentLinks(), api.getUsers({ role: 'PARENT' }),
        api.getUsers({ role: 'STUDENT' }),
      ]);
      return { parentLinks: links.data, parents: parents.data, students: students.data };
    }
  }
}
