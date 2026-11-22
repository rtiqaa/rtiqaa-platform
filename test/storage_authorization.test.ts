import { it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';
import { checkDownloadAuthorization } from '../server/platform/routes/storageRoutes.ts';
import type { PlatformRequest } from '../server/platform/auth.ts';

const mutableDb = db as unknown as Record<string, (...args: any[]) => any>;

async function withDbOverrides<T>(
  overrides: Record<string, (...args: any[]) => any>,
  work: () => T | Promise<T>,
): Promise<T> {
  const originals = new Map<string, (...args: any[]) => any>();
  for (const [key, replacement] of Object.entries(overrides)) {
    originals.set(key, mutableDb[key]);
    mutableDb[key] = replacement;
  }
  try {
    return await work();
  } finally {
    for (const [key, original] of originals) mutableDb[key] = original;
  }
}

function teacherRequest(): PlatformRequest {
  return {
    user: { id: 'teacher-a', role: 'TEACHER' },
    organization: { id: 'school-a' },
    activeContext: { type: 'ORGANIZATION', organizationId: 'school-a', role: 'TEACHER' },
    membership: { organizationId: 'school-a', role: 'TEACHER', status: 'ACTIVE' },
  } as unknown as PlatformRequest;
}

function teacherRequestAs(userId: string): PlatformRequest {
  return {
    user: { id: userId, role: 'TEACHER' },
    organization: { id: 'org_horizon_001' },
    activeContext: { type: 'ORGANIZATION', organizationId: 'org_horizon_001', role: 'TEACHER' },
    membership: { organizationId: 'org_horizon_001', role: 'TEACHER', status: 'ACTIVE' },
  } as unknown as PlatformRequest;
}

it('limits assignment submission downloads to teachers assigned to the course', async () => {
  const overrides = {
    getAssignmentById: () => ({ id: 'assignment-a', courseId: 'course-a' }),
    getCourseById: () => ({ id: 'course-a', organizationId: 'school-a', teacherId: 'teacher-b', classroomId: 'class-a' }),
    getTeacherAssignments: (_orgId: string, filter: { teacherId?: string; courseId?: string }) =>
      filter.teacherId === 'teacher-a' && filter.courseId === 'course-a'
        ? [{ status: 'ACTIVE', teacherId: 'teacher-a', courseId: 'course-a' }]
        : [],
  };
  const record = {
    organizationId: 'school-a',
    uploadedBy: 'student-a',
    resourceType: 'assignment_submission',
    resourceId: 'assignment-a',
  };

  await withDbOverrides(overrides, async () => {
    assert.equal((await checkDownloadAuthorization(teacherRequest(), record)).allowed, true);
    mutableDb.getTeacherAssignments = () => [];
    assert.equal((await checkDownloadAuthorization(teacherRequest(), record)).allowed, false);
  });
});

it('limits student document downloads to a teacher assigned to the student classroom', async () => {
  const overrides = {
    getUserById: (id: string) => id === 'student-b'
      ? { id, role: 'STUDENT', classroomId: 'class-b' }
      : undefined,
    getStudentProfileById: () => undefined,
    getStudentRecordById: () => undefined,
    getStudentEnrollments: () => [],
    getTeacherAssignments: (_orgId: string, filter: { teacherId?: string; classroomId?: string }) =>
      filter.teacherId === 'teacher-a' && filter.classroomId === 'class-a'
        ? [{ status: 'ACTIVE', teacherId: 'teacher-a', classroomId: 'class-a' }]
        : [],
    getCourses: () => [{ id: 'course-a', classroomId: 'class-a', teacherId: undefined }],
  };
  const record = {
    organizationId: 'school-a',
    uploadedBy: 'parent-a',
    resourceType: 'student_document',
    resourceId: 'student-b',
  };

  await withDbOverrides(overrides, async () => {
    assert.equal((await checkDownloadAuthorization(teacherRequest(), record)).allowed, false);
    mutableDb.getTeacherAssignments = (_orgId: string, filter: { teacherId?: string; classroomId?: string }) =>
      filter.teacherId === 'teacher-a' && filter.classroomId === 'class-b'
        ? [{ status: 'ACTIVE', teacherId: 'teacher-a', classroomId: 'class-b' }]
        : [];
    mutableDb.getCourses = () => [];
    assert.equal((await checkDownloadAuthorization(teacherRequest(), record)).allowed, true);
  });
});

it('authorizes library file downloads through the linked resource visibility rules', async () => {
  const organizationId = 'org_horizon_001';
  const owner = db.findUserByEmail('teacher@horizon.edu.sa');
  assert.ok(owner);
  const resource = db.createLibraryResource({
    organizationId,
    title: 'Private library file',
    resourceType: 'DOCUMENT',
    format: 'pdf',
    storageObjectId: 'library-file-private',
    uploadedBy: owner.id,
    visibility: 'PRIVATE',
    status: 'PUBLISHED',
  });
  const record = {
    id: 'library-file-private',
    organizationId,
    uploadedBy: owner.id,
    resourceType: 'curriculum_document',
    resourceId: resource.id,
    metadata: { purpose: 'library_resource' },
  };

  assert.equal((await checkDownloadAuthorization(teacherRequestAs(owner.id), record)).allowed, true);
  assert.equal((await checkDownloadAuthorization(teacherRequestAs('another-teacher'), record)).allowed, false);
  assert.equal(
    (await checkDownloadAuthorization(teacherRequestAs(owner.id), {
      ...record,
      id: 'orphan-library-file',
    })).allowed,
    false,
  );
});

for (const metadata of [undefined, { purpose: 'something_else' }]) {
  it('enforces linked library visibility without trusting upload metadata ' + JSON.stringify(metadata), async () => {
    const owner = db.findUserByEmail('teacher@horizon.edu.sa')!;
    const id = 'unmarked-private-' + (metadata ? 'wrong' : 'missing');
    db.createLibraryResource({
      organizationId: 'org_horizon_001', title: 'Restricted', resourceType: 'DOCUMENT',
      format: 'pdf', storageObjectId: id, uploadedBy: owner.id, visibility: 'PRIVATE', status: 'PUBLISHED',
    });
    const record = {id,organizationId:'org_horizon_001',uploadedBy:owner.id,resourceType:'curriculum_document',metadata};
    assert.equal((await checkDownloadAuthorization(teacherRequestAs('other-teacher'),record)).allowed,false);
    assert.equal((await checkDownloadAuthorization(teacherRequestAs(owner.id),record)).allowed,true);
  });
}
