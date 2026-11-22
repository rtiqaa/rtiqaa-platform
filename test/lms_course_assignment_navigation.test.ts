import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Keep course-card navigation and the assignments filter wired as one LMS contract.
it('carries the selected course from the course card into the assignments page', async () => {
  const [coursesPage, appPlatform, assignmentsPage] = await Promise.all([
    readFile('src/platform/pages/CoursesListPage.tsx', 'utf8'),
    readFile('src/platform/AppPlatform.tsx', 'utf8'),
    readFile('src/platform/pages/AssignmentsPage.tsx', 'utf8'),
  ]);

  assert.match(
    coursesPage,
    /onNavigate\('assignments', \{ query: \{ courseId: c\.id \} \}\);/,
    'the assignments action must persist the course in its destination',
  );
  assert.match(
    appPlatform,
    /<AssignmentsPage\b[^>]*\binitialCourseId=\{query\.courseId \|\| undefined\}[^>]*\/>/,
    'AppPlatform must pass the selected course into AssignmentsPage',
  );
  assert.match(
    assignmentsPage,
    /interface AssignmentsPageProps\s*\{[^}]*\binitialCourseId\?: string;[^}]*\}/,
    'AssignmentsPage must declare the initial course context',
  );
  assert.match(
    assignmentsPage,
    /useState<string>\(initialCourseId \|\| ''\)/,
    'AssignmentsPage must initialize its course filter from navigation context',
  );
});

it('preserves the selected course in teacher dashboard destinations without fabricated labels', async () => {
  const teacherDashboard = await readFile('src/platform/pages/TeacherDashboardPage.tsx', 'utf8');

  assert.match(
    teacherDashboard,
    /navigateToPlatform\('lessons', \{ query: \{ courseId: course\.id \} \}\)/,
    'teacher lesson navigation must preserve the selected course in the URL',
  );
  assert.match(
    teacherDashboard,
    /navigateToPlatform\('gradebook', \{ query: \{ courseId: course\.id \} \}\)/,
    'teacher gradebook navigation must preserve the selected course in the URL',
  );
  assert.doesNotMatch(teacherDashboard, /course\.classroomName \|\| '10-A'/, 'missing classroom data must not be fabricated');
  assert.doesNotMatch(teacherDashboard, />الفصل الأول</, 'missing term data must not be fabricated');
});

it('opens gradebook on the requested teacher-visible course', async () => {
  const [appPlatform, gradebookPage] = await Promise.all([
    readFile('src/platform/AppPlatform.tsx', 'utf8'),
    readFile('src/platform/pages/GradebookPage.tsx', 'utf8'),
  ]);

  assert.match(
    appPlatform,
    /<GradebookPage\b[^>]*\binitialCourseId=\{query\.courseId \|\| undefined\}/,
    'AppPlatform must pass the requested course into GradebookPage',
  );
  assert.match(gradebookPage, /initialCourseId\?: string;/, 'GradebookPage must accept initial course context');
  assert.match(
    gradebookPage,
    /res\.data\.some\(course => course\.id === initialCourseId\)/,
    'GradebookPage must validate the requested course against courses visible to the teacher',
  );
});
