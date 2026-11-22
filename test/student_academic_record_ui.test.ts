import { promiseResult } from './helpers/promiseResult.ts';
import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { mountJourneyPage } from './helpers/pageJourneyHost.ts';

const academicPanel = async (t: TestContext, academic: Record<string, unknown>) => {
  const originalFetch = globalThis.fetch;
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  } });
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const student = { id: 'student-a', fullName: 'Synthetic Student', email: 'student@example.test', status: 'ACTIVE' };
  globalThis.fetch = input => promiseResult(() => {
    const path = new URL(String(input), 'http://localhost').pathname;
    let data: unknown;
    if (path === '/api/v1/students/student-a/dossier') {
      data = { student, enrollments: [], parents: [], behaviorRecords: [], behaviorPointsTotal: 0,
        lifecycleHistory: [], attendanceStats: { attendanceRate: 0 }, ...academic };
    } else if (path === '/api/v1/students') data = [student];
    else if (['/api/v1/academic/classrooms', '/api/v1/academic/grades', '/api/v1/academic/years'].includes(path)) data = [];
    else throw new Error(`Unexpected fixture request: ${path}`);
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  });
  const page = await mountJourneyPage('src/platform/pages/StudentsPage.tsx', 'StudentsPage', {
    id: 'teacher-a', role: 'TEACHER', organizationId: 'school-a',
  });
  t.after(page.dispose);
  await page.settle(() => page.html().includes('Synthetic Student'));
  const open = page.controls().find(node => node.props.title === 'الملف الشامل للطالب (Dossier)');
  assert.ok(open);
  await open.props.onClick();
  const panel = page.controls().find(node => node.type === 'div' &&
    node.props.className === 'bg-slate-950/40 p-4 rounded-xl border border-slate-800/80 space-y-3' &&
    renderToStaticMarkup(node).includes('السجل الأكاديمي الأساسي والمقررات الدراسية'));
  assert.ok(panel, 'academic dossier section must render');
  return renderToStaticMarkup(panel).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
};

it('renders dossier academic metrics and course metadata including teacher and placement fallbacks', async t => {
  const text = await academicPanel(t, {
    academicStats: { enrolledCoursesCount: 4, submissionsCount: 7, averageScore: 82.5 },
    academicCourses: [
      { id: 'course-a', title: 'Synthetic Algebra', subjectName: 'Mathematics', teacherName: 'Fixture Teacher', classroomName: 'Class A' },
      { id: 'course-b', title: 'Synthetic Reading', termName: 'Term A' },
      { id: 'course-c', title: 'Synthetic Art' },
    ],
  });
  for (const expected of ['3 مقرر', '4', '7', '82.5%', 'Synthetic Algebra', 'Mathematics',
    'المعلم: Fixture Teacher', 'Class A', 'Synthetic Reading', 'بدون معلم محدد', 'Term A', 'Synthetic Art', 'مقرر دراسي']) {
    assert.ok(text.includes(expected), `missing academic content: ${expected}`);
  }
  assert.ok(!text.includes('لا توجد مقررات دراسية مرتبطة'));
});

for (const [name, academic] of [
  ['empty course list and zero metrics', { academicCourses: [], academicStats: { enrolledCoursesCount: 0, submissionsCount: 0, averageScore: 0 } }],
  ['missing optional course list and absent statistics', {}],
] as const) {
  it(`preserves the academic dossier empty state for ${name}`, async t => {
    const text = await academicPanel(t, academic);
    assert.ok(text.includes('0 مقرر'));
    assert.ok(text.includes('0%'));
    assert.ok(text.includes('لا توجد مقررات دراسية مرتبطة بقيد الطالب النشط حالياً'));
  });
}
