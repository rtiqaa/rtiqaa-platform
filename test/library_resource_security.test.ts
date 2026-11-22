import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canViewLibraryResource,
  hasLibraryResourceOwnershipOverride,
  pickLibraryResourceUpdates,
} from '../server/platform/libraryResourceSecurity.ts';

const current = {
  id: 'resource-a',
  organizationId: 'tenant-a',
  uploadedBy: 'teacher-a',
};

it('rejects attempts to move a library resource or change its owner', () => {
  const body = {
    title: 'Updated resource',
    organizationId: 'tenant-b',
    uploadedBy: 'teacher-b',
    id: 'resource-b',
    viewCount: 999,
    createdAt: '2000-01-01T00:00:00.000Z',
  };

  assert.equal(hasLibraryResourceOwnershipOverride(body, current), true);
  assert.deepEqual(pickLibraryResourceUpdates(body), { title: 'Updated resource' });
});

it('accepts unchanged ownership fields from full resource payloads and ignores server-managed fields', () => {
  const body = {
    ...current,
    title: 'Updated resource',
    description: 'Updated description',
    visibility: 'PRIVATE',
    viewCount: 999,
    unexpected: 'ignored',
  };

  assert.equal(hasLibraryResourceOwnershipOverride(body, current), false);
  assert.deepEqual(pickLibraryResourceUpdates(body), {
    title: 'Updated resource',
    description: 'Updated description',
    visibility: 'PRIVATE',
  });
});

it('handles invalid update payloads as empty updates', () => {
  assert.deepEqual(pickLibraryResourceUpdates(null), {});
  assert.deepEqual(pickLibraryResourceUpdates([]), {});
});

it('restricts course-only library resources to enrolled students and linked parents', () => {
  const resource = {
    uploadedBy: 'teacher-a',
    visibility: 'COURSE_STUDENTS' as const,
    status: 'PUBLISHED' as const,
    courseId: 'course-a',
  };

  assert.equal(
    canViewLibraryResource(resource, { id: 'student-a', role: 'STUDENT' }, new Set(['course-a'])),
    true,
  );
  assert.equal(
    canViewLibraryResource(resource, { id: 'student-b', role: 'STUDENT' }, new Set(['course-b'])),
    false,
  );
  assert.equal(
    canViewLibraryResource(resource, { id: 'parent-a', role: 'PARENT' }, new Set(['course-a'])),
    true,
  );
  assert.equal(
    canViewLibraryResource(resource, { id: 'parent-b', role: 'PARENT' }, new Set()),
    false,
  );
  assert.equal(
    canViewLibraryResource({ ...resource, courseId: undefined }, { id: 'student-a', role: 'STUDENT' }),
    false,
  );
});

it('requires both applicable course and grade scopes for school-wide resources', () => {
  const resource = {
    uploadedBy: 'teacher-a',
    visibility: 'PUBLIC_SCHOOL' as const,
    status: 'PUBLISHED' as const,
    courseId: 'course-a',
    gradeLevelId: 'grade-a',
  };
  for (const role of ['STUDENT', 'PARENT']) {
    const user = { id: 'viewer-a', role };
    const scope = {
      enrolledCourseIds: new Set(['course-a']),
      enrolledGradeLevelIds: new Set(['grade-a']),
      hasActiveEnrollment: true,
    };
    assert.equal(canViewLibraryResource(resource, user, scope), true);
    assert.equal(canViewLibraryResource(resource, user, { ...scope, enrolledGradeLevelIds: new Set(['grade-b']) }), false);
    assert.equal(canViewLibraryResource(resource, user, { ...scope, enrolledCourseIds: new Set(['course-b']) }), false);
    assert.equal(canViewLibraryResource(resource, user, { ...scope, hasActiveEnrollment: false }), false);
    assert.equal(canViewLibraryResource(resource, user, { ...scope, enrolledGradeLevelIds: new Set() }), true);
  }
});

it('never combines the course of one enrolled child with the grade of another', () => {
  const scope = {
    enrolledCourseIds: new Set(['course-one', 'course-two']),
    enrolledGradeLevelIds: new Set(['grade-one', 'grade-two']),
    courseGradePairs: [
      ['course-one', 'grade-one'],
      ['course-two', 'grade-two'],
    ] as Array<[string, string]>,
    hasActiveEnrollment: true,
  };
  const base = {
    uploadedBy: 'teacher-a',
    visibility: 'PUBLIC_SCHOOL' as const,
    status: 'PUBLISHED' as const,
    courseId: 'course-one',
  };
  for (const role of ['PARENT', 'STUDENT']) {
    const actor = { id: 'viewer', role };
    assert.equal(canViewLibraryResource({ ...base, gradeLevelId: 'grade-one' }, actor, scope), true);
    assert.equal(canViewLibraryResource({ ...base, gradeLevelId: 'grade-two' }, actor, scope), false);
    assert.equal(canViewLibraryResource({ ...base, courseId: 'course-two', gradeLevelId: 'grade-two' }, actor, scope), true);
    assert.equal(canViewLibraryResource({ ...base, courseId: 'course-three', gradeLevelId: 'grade-one' }, actor, scope), false);
    assert.equal(canViewLibraryResource({ ...base, gradeLevelId: 'grade-one' }, actor,
      { ...scope, hasActiveEnrollment: false }), false);
  }
});
