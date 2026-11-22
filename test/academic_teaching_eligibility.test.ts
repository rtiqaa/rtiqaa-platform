import { it } from 'node:test';
import assert from 'node:assert/strict';
import { assignableTeachingCourses } from '../src/platform/pages/academic/academicTeachingEligibility.ts';

const course = { id: 'course', termId: 'term', subjectId: 'subject', classroomId: 'classroom' };
const terms = [{ id: 'term' }];
const subjects = [{ id: 'subject' }];
const classrooms = [{ id: 'classroom' }];

it('only offers courses whose period, subject and classroom are available', () => {
  const valid = assignableTeachingCourses([course], terms, subjects, classrooms);
  assert.deepEqual(valid, [course]);
  assert.deepEqual(assignableTeachingCourses([course], [], subjects, classrooms), []);
  assert.deepEqual(assignableTeachingCourses([course], terms, [], classrooms), []);
  assert.deepEqual(assignableTeachingCourses([course], terms, subjects, []), []);
});

it('does not substitute another course or alter the source list', () => {
  const invalid = { ...course, id: 'orphaned-course', termId: 'missing' };
  const list = [invalid, course];
  assert.deepEqual(assignableTeachingCourses(list, terms, subjects, classrooms), [course]);
  assert.deepEqual(list, [invalid, course]);
});
