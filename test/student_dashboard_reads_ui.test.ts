import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function host(
  role = 'TEACHER',
  organizationId = 'org-a',
  apiOverrides: Record<string, any> = {},
) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  let updatesAfterDispose = 0;
  const cleanup = new Map<number, () => void>();
  const auth: any = { user: { id: 'user-a', role, organizationId }, activeContext: { organizationId } };
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: any) => {
        if (disposed) updatesAfterDispose++;
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
        dirty = true;
      }];
    },
    useRef(current: any) {
      const index = cursor++;
      return slots[index] ||= { current };
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((dep, i) => !Object.is(dep, slots[index][i]))) {
        queued.push(() => {
          cleanup.get(index)?.();
          const dispose = effect();
          if (typeof dispose === 'function') cleanup.set(index, dispose);
        });
      }
      slots[index] = deps;
    },
  };
  const navigation: string[] = [];
  const routeNavigation: { page: string; detail: any }[] = [];
  const assessment = { id: 'assessment-a', courseId: 'course-a', title: 'Quiz A', category: 'QUIZ', status: 'PUBLISHED', maxScore: 20, weightPercentage: 10 };
  const api: any = {
    getDashboardStats: async () => ({ data: { enrolledCoursesCount: 0, pendingAssignmentsCount: 0, myCourses: [], upcomingAssignments: [] } }),
    getCourses: async () => ({ data: [{ id: 'course-a', title: 'Course A', classroomName: 'Class A' }, { id: 'course-b', title: 'Course B', classroomName: 'Class B' }] }),
    getCourseGradebook: async (id: string) => ({ data: { course: { id, title: id }, students: [], assessments: [], classAveragePercentage: 0 } }),
    getAssessments: async ({ courseId }: { courseId: string }) => ({ data: [{ ...assessment, courseId, id: courseId === 'course-a' ? 'assessment-a' : 'assessment-b', title: courseId === 'course-a' ? 'Quiz A' : 'Quiz B' }] }),
    getAssessmentGrades: async (id: string) => ({ data: { assessment: { ...assessment, id }, roster: [{ studentId: 'student-a', studentName: 'Student A', score: 8, feedback: 'Keep working' }] } }),
    createAssessment: async () => ({ data: assessment }),
    updateAssessment: async () => ({ data: assessment }),
    recordAssessmentGradesBatch: async () => ({ data: {} }),
    getMyGrades: async () => ({ data: { overallGpaPercent: 80, letterGrade: 'B', courses: [] } }),
    ...apiOverrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/StudentDashboardPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'student-dashboard-read-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^student-dashboard-read-boundary$/ }, () => ({ path: 'student-dashboard-read-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('StudentDashboardPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onResolve({ filter: /router\/platformRouter$/ }, () => ({ path: 'router', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('student-dashboard-read-boundary').auth;"
          : args.path === 'router'
          ? "export const navigateToPlatform = (page, detail) => require('student-dashboard-read-boundary').routeNavigation.push({page, detail});"
          : args.path === 'api'
          ? "export const platformApi = require('student-dashboard-read-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('student-dashboard-read-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { StudentDashboardPage: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'student-dashboard-read-boundary' ? { api, hooks, auth, routeNavigation } : nativeRequire(name), module, module.exports,
  );
  const previousAlert = globalThis.alert;
  globalThis.alert = (() => undefined) as typeof globalThis.alert;
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 10; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.StudentDashboardPage({ onNavigate: (page: string) => navigation.push(page) });
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Gradebook hooks did not settle');
  };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async (turns = 4) => {
    for (let turn = 0; turn < turns; turn++) {
      render();
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    render();
  };
  const button = (label: string) => {
    const found = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => {
    disposed = true;
    for (const close of cleanup.values()) close();
    globalThis.alert = previousAlert;
  };
  await flush();
  return { api, auth, navigation, routeNavigation, render, controls, html, flush, button, dispose, updatesAfterDispose: () => updatesAfterDispose };
}

it('opens the requested upcoming assignment when the student clicks submit', async t => {
  const page = await host('STUDENT', 'org-a', {
    getDashboardStats: async () => ({ data: { upcomingAssignments: [
      { id: 'assignment-b', title: 'Assignment B', type: 'ASSIGNMENT', maxScore: 20 },
    ], myCourses: [] } }),
  });
  t.after(page.dispose);
  page.button('تسليم</button>').props.onClick();
  assert.deepEqual(page.routeNavigation, [{ page: 'assignments', detail: { query: { assignmentId: 'assignment-b' } } }]);
  assert.deepEqual(page.navigation, []);
});

it('distinguishes failed loading from genuinely empty academic data and hides raw errors', async t => {
  const page = await host('STUDENT', 'org-a', { getDashboardStats: async () => { throw new Error('PRIVATE_DATABASE_URL'); } });
  t.after(page.dispose);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_DATABASE_URL|لا توجد واجبات أو تقييمات معلقة|لا توجد درجات مرصودة بعد/);
  page.button('إعادة المحاولة');
});

it('recovers with real zero grades and attendance after a failed read', async t => {
  const page = await host('STUDENT', 'org-a', { getDashboardStats: async () => { throw new Error('failed'); } });
  t.after(page.dispose);
  page.api.getDashboardStats = async () => ({ data: { gradedEvaluationsCount: 1, gpaPercent: 0, letterGrade: 'N/A', attendanceRate: 0, myCourses: [], upcomingAssignments: [] } });
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.match(page.html(), /0%/);
  assert.match(page.html(), /التقدير: F/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('deduplicates rapid retry clicks and rejects retained retry after success', async t => {
  const page = await host('STUDENT', 'org-a', { getDashboardStats: async () => { throw new Error('failed'); } });
  t.after(page.dispose);
  const retry = page.button('إعادة المحاولة');
  const pending = deferred<any>(); let reads = 0;
  page.api.getDashboardStats = () => { reads++; return pending.promise; };
  const first = retry.props.onClick(); const second = retry.props.onClick();
  await page.flush();
  assert.equal(reads, 1);
  assert.ok(page.controls().some(node => node.props.role === 'status'));
  pending.resolve({ data: { myCourses: [], upcomingAssignments: [] } });
  await Promise.all([first, second]); await page.flush();
  await retry.props.onClick(); await page.flush();
  assert.equal(reads, 1);
});

for (const outcome of ['resolve', 'reject']) {
  it('ignores initial ' + outcome + ' after unmount', async t => {
    const pending = deferred<any>();
    const page = await host('STUDENT', 'org-a', { getDashboardStats: () => pending.promise });
    t.after(page.dispose);
    page.dispose();
    if (outcome === 'resolve') pending.resolve({ data: {} });
    else pending.reject(new Error('private'));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(page.updatesAfterDispose(), 0);
  });
}

it('offers another retry after the retry itself fails', async t => {
  let reads = 0;
  const page = await host('STUDENT', 'org-a', { getDashboardStats: async () => { reads++; throw new Error('private'); } });
  t.after(page.dispose);
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.equal(reads, 2);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  page.api.getDashboardStats = async () => ({ data: { myCourses: [], upcomingAssignments: [] } });
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.match(page.html(), /لا توجد واجبات أو تقييمات معلقة/);
});

it('shows an explicit empty course state only after successful loading and preserves navigation', async t => {
  const page = await host('STUDENT'); t.after(page.dispose);
  assert.match(page.html(), /لا توجد مقررات متاحة حاليًا/);
  page.button('استعراض الدروس').props.onClick();
  page.button('تسليم الواجبات').props.onClick();
  assert.deepEqual(page.navigation, ['lessons', 'assignments']);
});
