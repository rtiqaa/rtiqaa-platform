import { getStudentLibraryScope } from './rbacPersistence.ts';
import { listParentStudentLinks } from './parentLinkPersistence.ts';
import type { LibraryResource } from './types.ts';

export interface LibraryViewerScope {
  enrolledCourseIds: Set<string>;
  enrolledGradeLevelIds: Set<string>;
  hasActiveEnrollment: boolean;
  courseGradePairs?: Array<[string, string]>;
}

export async function getLibraryViewerScope(
  organizationId: string,
  user: { id: string; role: string },
): Promise<LibraryViewerScope> {
  if (user.role === 'STUDENT') {
    const scope = await getStudentLibraryScope(organizationId, user.id);
    return {
      enrolledCourseIds: scope.courseIds,
      enrolledGradeLevelIds: scope.gradeLevelIds,
      hasActiveEnrollment: scope.hasActiveEnrollment,
      courseGradePairs: scope.courseGradePairs ?? [],
    };
  }
  if (user.role !== 'PARENT') {
    return { enrolledCourseIds: new Set(), enrolledGradeLevelIds: new Set(), hasActiveEnrollment: false };
  }

  const links = await listParentStudentLinks(organizationId, { parentId: user.id }, user.id);
  const enrolledCourseIds = new Set<string>();
  const enrolledGradeLevelIds = new Set<string>();
  let hasActiveEnrollment = false;

  const childScopes = await Promise.all(
    links.map((link) => getStudentLibraryScope(organizationId, link.studentId)),
  );
  const courseGradePairs: Array<[string, string]> = [];
  for (const childScope of childScopes) {
    if (childScope.hasActiveEnrollment) {
      hasActiveEnrollment = true;
    }
    for (const courseId of childScope.courseIds) {
      enrolledCourseIds.add(courseId);
    }
    for (const gradeId of childScope.gradeLevelIds) {
      enrolledGradeLevelIds.add(gradeId);
    }
    courseGradePairs.push(...(childScope.courseGradePairs ?? []));
  }
  return { enrolledCourseIds, enrolledGradeLevelIds, hasActiveEnrollment, courseGradePairs };
}

export async function getLibraryViewerCourseIds(
  organizationId: string,
  user: { id: string; role: string },
): Promise<Set<string>> {
  const scope = await getLibraryViewerScope(organizationId, user);
  return scope.enrolledCourseIds;
}

type ViewableResource = Pick<LibraryResource, 'uploadedBy' | 'visibility' | 'status' | 'courseId'> & { gradeLevelId?: string };
type StudentViewerScope = {
  enrolledCourseIds: ReadonlySet<string>;
  enrolledGradeLevelIds?: ReadonlySet<string>;
  hasActiveEnrollment: boolean;
  courseGradePairs?: ReadonlyArray<readonly [string, string]>;
};

const gradeMatchesScope = (gradeId: string | undefined, grades: ReadonlySet<string> | undefined): boolean =>
  gradeId == null || !grades?.size || grades.has(gradeId);

const publicSchoolMatchesScope = (resource: ViewableResource, scope: StudentViewerScope): boolean => {
  if (resource.courseId && resource.gradeLevelId && scope.courseGradePairs) {
    return scope.courseGradePairs.some(([courseId, gradeId]) =>
      courseId === resource.courseId && gradeId === resource.gradeLevelId);
  }
  return (resource.courseId == null || scope.enrolledCourseIds.has(resource.courseId))
    && gradeMatchesScope(resource.gradeLevelId, scope.enrolledGradeLevelIds);
};

const studentCanViewResource = (resource: ViewableResource, scope: StudentViewerScope): boolean => {
  if (!scope.hasActiveEnrollment) return false;
  if (resource.visibility === 'PUBLIC_SCHOOL') return publicSchoolMatchesScope(resource, scope);
  if (!resource.courseId) return false;
  return resource.visibility === 'COURSE_STUDENTS' && scope.enrolledCourseIds.has(resource.courseId);
};

const studentViewerScope = (scope: ReadonlySet<string> | LibraryViewerScope): StudentViewerScope =>
  'enrolledCourseIds' in scope ? scope : { enrolledCourseIds: scope, hasActiveEnrollment: true };

const teacherCanViewResource = (resource: ViewableResource, userId: string): boolean =>
  resource.visibility !== 'PRIVATE' || resource.uploadedBy === userId;

export const canViewLibraryResource = (
  resource: ViewableResource,
  user: { id: string; role: string },
  viewerScope: ReadonlySet<string> | LibraryViewerScope = new Set(),
): boolean => {
  if (['SUPER_ADMIN', 'ORG_ADMIN'].includes(user.role)) return true;
  if (user.role === 'TEACHER') return teacherCanViewResource(resource, user.id);
  return resource.status === 'PUBLISHED'
    && ['STUDENT', 'PARENT'].includes(user.role)
    && studentCanViewResource(resource, studentViewerScope(viewerScope));
};

const LIBRARY_RESOURCE_UPDATE_FIELDS = [
  'title',
  'description',
  'resourceType',
  'format',
  'subjectId',
  'gradeLevelId',
  'courseId',
  'unitId',
  'lessonId',
  'storageObjectId',
  'externalUrl',
  'tags',
  'visibility',
  'status',
  'aiSearchable',
  'aiSummary',
] as const satisfies readonly (keyof LibraryResource)[];

export function hasLibraryResourceOwnershipOverride(
  input: unknown,
  current: Pick<LibraryResource, 'id' | 'organizationId' | 'uploadedBy'>,
): boolean {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const source = input as Record<string, unknown>;
  return (
    (source.id !== undefined && source.id !== current.id) ||
    (source.organizationId !== undefined && source.organizationId !== current.organizationId) ||
    (source.uploadedBy !== undefined && source.uploadedBy !== current.uploadedBy)
  );
}

export function pickLibraryResourceUpdates(input: unknown): Partial<LibraryResource> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const source = input as Record<string, unknown>;
  const updates: Partial<LibraryResource> = {};
  for (const key of LIBRARY_RESOURCE_UPDATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      Object.assign(updates, { [key]: source[key] });
    }
  }
  return updates;
}
