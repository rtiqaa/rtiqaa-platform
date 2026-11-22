import { it } from 'node:test';
import assert from 'node:assert/strict';
import { studentCourseDestination } from '../src/platform/pages/StudentDashboardPage';

it('preserves the selected course when a student opens lessons from a course card', () => {
  assert.deepEqual(studentCourseDestination('lessons', 'course-42'), {
    page: 'lessons',
    detail: { query: { courseId: 'course-42' } },
  });
});

it('preserves the selected course when a student opens grades from a course card', () => {
  assert.deepEqual(studentCourseDestination('gradebook', 'course-42'), {
    page: 'gradebook',
    detail: { query: { courseId: 'course-42' } },
  });
});
