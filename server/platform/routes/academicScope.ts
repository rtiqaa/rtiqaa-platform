import { academicOrganization, academicUser } from './academicRequestContext.ts';
import type { PlatformRequest } from '../auth.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { getStudentCourseIds } from '../rbacPersistence.ts';
import { getLibraryViewerCourseIds } from '../libraryResourceSecurity.ts';

export const permittedAcademicScope = async (req: PlatformRequest): Promise<{ subjects: Set<string>; classrooms: Set<string> } | undefined> => {
  const role = academicUser(req).role;
  if (['ORG_ADMIN', 'SUPER_ADMIN'].includes(role)) return undefined;
  const organizationId = academicOrganization(req).id;
  if (role === 'TEACHER') {
    const scope = await academicPersistence.getTeacherAcademicScope(organizationId, academicUser(req).id);
    return {
      subjects: new Set(scope.subjectIds),
      classrooms: new Set(scope.classroomIds),
    };
  }
  if (role === 'STUDENT') {
    const enrolledCourseIds = await getStudentCourseIds(organizationId, academicUser(req).id);
    const courses = (await academicPersistence.getCourses(organizationId)).filter((course) =>
      enrolledCourseIds.has(course.id),
    );
    return {
      subjects: new Set(courses.map((course) => course.subjectId)),
      classrooms: new Set(courses.map((course) => course.classroomId)),
    };
  }
  if (role === 'PARENT') {
    const parentCourseIds = await getLibraryViewerCourseIds(organizationId, academicUser(req));
    const courses = (await academicPersistence.getCourses(organizationId)).filter((course) =>
      parentCourseIds.has(course.id),
    );
    return {
      subjects: new Set(courses.map((course) => course.subjectId)),
      classrooms: new Set(courses.map((course) => course.classroomId)),
    };
  }
  return { subjects: new Set(), classrooms: new Set() };
};
