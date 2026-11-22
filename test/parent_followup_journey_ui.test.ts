import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Keep the real app dispatch, router, pages and API client. Only authentication,
// browser history and the HTTP response boundary are controlled here.
function hooksHost() {
  const slots: any[] = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  const hooks = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; dirty = true; }];
    },
    useRef(initial: any) { const i = cursor++; return slots[i] ||= { current: initial }; },
    useCallback(callback: any, deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || deps.some((dep, n) => !Object.is(dep, slots[i].deps[n]))) slots[i] = { callback, deps };
      return slots[i].callback;
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || deps.some((dep, n) => !Object.is(dep, slots[i][n]))) effects.push(() => {
        cleanups.get(i)?.();
        cleanups.delete(i);
        const cleanup = effect();
        if (cleanup) cleanups.set(i, cleanup);
      });
      slots[i] = deps;
    },
  };
  return { hooks, dispose: () => cleanups.forEach(cleanup => cleanup()), render(component: () => any) {
    for (let pass = 0; pass < 12; pass++) {
      cursor = 0; dirty = false; effects = [];
      const tree = component();
      effects.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Journey hooks did not settle');
  } };
}

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement(child)) return [];
    const element = child as React.ReactElement<{ children?: React.ReactNode }>;
    return [element, ...elements(element.props.children)];
  });
}

it('follows a selected child through real parent routes, submission status, correction and attendance', async t => {
  const descriptors = new Map<string, PropertyDescriptor | undefined>(['window', 'fetch', 'localStorage', 'sessionStorage'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const));
  const storage = () => {
    const values = new Map<string, string>();
    return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
  };
  const browser = new EventTarget() as any;
  browser.location = new URL('https://rtiqa.test/platform/dashboard');
  browser.history = {
    pushState: (_state: unknown, _title: string, path: string) => { browser.location = new URL(path, browser.location); },
    replaceState: (_state: unknown, _title: string, path: string) => { browser.location = new URL(path, browser.location); },
  };
  browser.scrollTo = () => undefined;
  Object.assign(globalThis, { window: browser, localStorage: storage(), sessionStorage: storage() });
  const requests: URL[] = [];
  let corrected = false;
  const links = [
    { id: 'link-a', studentId: 'child-a', studentName: 'Child Alpha' },
    { id: 'link-b', studentId: 'child-b', studentName: 'Child Beta' },
  ];
  const grades = (id: string) => ({ studentId: id, studentName: id === 'child-a' ? 'Child Alpha' : 'Child Beta', overallGpaPercent: 0, letterGrade: 'F', courses: [{
    courseId: 'course-' + id, courseTitle: 'Course for ' + id, percentage: 0, letterGrade: 'F',
    assessments: [{ assessmentId: 'task-' + id, title: 'Task for ' + id, category: 'ASSIGNMENT', maxScore: 20,
      status: corrected ? 'GRADED' : 'SUBMITTED', ...(corrected ? { score: 0, feedback: 'Feedback for ' + id } : {}) }],
  }] });
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input), 'https://rtiqa.test');
    requests.push(url);
    assert.equal(options?.method || 'GET', 'GET', 'parent journey must only read');
    let data: unknown;
    if (url.pathname === '/api/v1/academic/parent-links') data = links;
    else if (/\/students\/child-[ab]\/dossier$/.test(url.pathname)) data = { student: { fullName: 'Student' }, behaviorRecords: [], behaviorPointsTotal: 0 };
    else if (/\/gradebook\/student\/child-[ab]\/performance$/.test(url.pathname)) data = grades(url.pathname.split('/')[5]);
    else if (url.pathname === '/api/v1/gradebook/my-grades') {
      const id = url.searchParams.get('studentId');
      assert.ok(links.some(link => link.studentId === id), 'transcript must target a linked child');
      data = grades(id!);
    } else if (url.pathname === '/api/v1/attendance/summary') {
      const id = url.searchParams.get('studentId');
      assert.ok(links.some(link => link.studentId === id), 'attendance must target one linked child');
      data = { attendanceRate: 100, totalDays: 1, presentDays: 1, absentDays: 0, lateDays: 0, excusedDays: 0,
        records: [{ id: 'record-' + id, date: '2026-10-29', status: 'PRESENT', notes: 'Attendance for ' + id }] };
    } else throw new Error('Unexpected parent request: ' + url.pathname);
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const rootHost = hooksHost();
  const pageViews: { element: React.ReactElement; host: ReturnType<typeof hooksHost> }[] = [];
  let activeHooks = rootHost.hooks;
  const auth = { user: { id: 'parent-a', role: 'PARENT', organizationId: 'org-a' }, activeContext: { type: 'ORGANIZATION', role: 'PARENT', organizationId: 'org-a', membershipId: 'membership-a' }, isAuthenticated: true, isLoading: false };
  t.after(() => {
    pageViews.forEach(view => view.host.dispose()); rootHost.dispose();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  const result = await build({
    entryPoints: ['src/platform/AppPlatform.tsx'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'parent-journey-boundaries', setup(builder) {
      builder.onResolve({ filter: /^journey-boundary$/ }, () => ({ path: 'journey-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => /(?:AppPlatform|ParentDashboardPage|ParentBehaviorStatusPanel|GradebookPage|AttendancePage|usePlatformRouter)\.(tsx|ts)$/.test(args.importer)
        ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      builder.onResolve({ filter: /^\.\/pages\// }, args => /\/(ParentDashboardPage|GradebookPage|AttendancePage)$/.test(args.path)
        ? undefined : { path: args.path.split('/').pop()!, namespace: 'unused-page' });
      builder.onResolve({ filter: /components\/PlatformLayout$/ }, () => ({ path: 'layout', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'unused-page' }, args => ({ contents: `export const ${args.path} = () => { throw new Error('Unexpected journey page'); };` }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'hooks'
        ? "import React from 'react'; export default React; const h = () => require('journey-boundary').hooks(); export const useState = (...a) => h().useState(...a); export const useRef = (...a) => h().useRef(...a); export const useEffect = (...a) => h().useEffect(...a); export const useCallback = (...a) => h().useCallback(...a);"
        : args.path === 'auth'
        ? "import React from 'react'; export const PlatformAuthProvider = React.Fragment; export const usePlatformAuth = () => require('journey-boundary').auth;"
        : "export const PlatformLayout = ({children}) => children;" }));
    } }],
  });
  const module = { exports: {} as { AppPlatform: (props: any) => React.ReactElement<any> } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'journey-boundary' ? { hooks: () => activeHooks, auth } : nativeRequire(name), module, module.exports,
  );
  let layout: React.ReactElement<any>;
  let tree: React.ReactNode;
  const render = () => {
    activeHooks = rootHost.hooks;
    layout = rootHost.render(() => {
      const root = module.exports.AppPlatform({ onExitPlatform: () => assert.fail('unexpected platform exit') }).props.children;
      return root.type(root.props);
    });
    const next = layout.props.children as React.ReactElement<{ children?: React.ReactNode }>;
    const pages = React.Children.toArray(next.type === React.Fragment ? next.props.children : next);
    tree = pages.map((node, index) => {
      assert.ok(React.isValidElement(node), 'Expected a journey page component');
      const element = node as React.ReactElement<Record<string, unknown>>;
      const previous = pageViews[index];
      if (!previous || previous.element.type !== element.type || previous.element.key !== element.key) {
        previous?.host.dispose();
        pageViews[index] = { element, host: hooksHost() };
      }
      const { host } = pageViews[index];
      activeHooks = host.hooks;
      assert.equal(typeof element.type, 'function', 'Journey pages must be function components');
      return host.render(() => (element.type as (props: Record<string, unknown>) => React.ReactNode)(element.props));
    });
    pageViews.slice(pages.length).forEach(view => view.host.dispose());
    pageViews.length = pages.length;
    return tree;
  };
  const flush = async () => { for (let i = 0; i < 8; i++) { render(); await new Promise<void>(resolve => setImmediate(resolve)); } render(); };
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const button = (label: string) => {
    const node = elements(render()).find(element => element.type === 'button' && renderToStaticMarkup(element).includes(label));
    assert.ok(node, 'Missing journey button: ' + label);
    return node;
  };
  const selectChild = async (id: string) => {
    const select = elements(render()).find(element => element.type === 'select' && element.props['aria-label'] === 'اختر الطالب');
    assert.ok(select, 'Missing linked-child selector');
    await select.props.onChange({ target: { value: id } }); await flush();
  };
  await flush();
  assert.match(html(), /حالة الملاحظات السلوكية/, 'the real sibling status panel must render');
  button('Child Beta').props.onClick();
  button('كشف الدرجات وحالة الواجبات').props.onClick();
  await flush();
  assert.equal(browser.location.pathname, '/platform/gradebook');
  assert.equal(browser.location.search, '?studentId=child-b');
  assert.match(html(), /Task for child-b/);
  assert.match(html(), /تم التسليم — قيد التصحيح/);
  assert.doesNotMatch(html(), /Task for child-a|تم التصحيح/);
  await selectChild('child-a');
  assert.equal(browser.location.search, '?studentId=child-a', 'selected transcript child must survive copying or reloading the URL');
  assert.match(html(), /Task for child-a/);
  assert.doesNotMatch(html(), /Task for child-b/);
  // Use the app's layout callback to revisit the dashboard, then follow its link.
  layout!.props.onNavigate('dashboard'); await flush();
  corrected = true;
  button('Child Beta').props.onClick(); button('كشف الدرجات وحالة الواجبات').props.onClick(); await flush();
  assert.match(html(), /Feedback for child-b/);
  assert.match(html(), /0 \/ 20/);
  assert.match(html(), /تم التصحيح/);
  assert.doesNotMatch(html(), /Feedback for child-a|قيد التصحيح/);
  layout!.props.onNavigate('dashboard'); await flush();
  button('Child Beta').props.onClick(); button('سجل الحضور والغياب').props.onClick(); await flush();
  assert.equal(browser.location.pathname, '/platform/attendance');
  assert.equal(browser.location.search, '?studentId=child-b');
  assert.match(html(), /Attendance for child-b/);
  assert.doesNotMatch(html(), /Attendance for child-a/);
  await selectChild('child-a');
  assert.equal(browser.location.search, '?studentId=child-a', 'selected attendance child must survive copying or reloading the URL');
  assert.match(html(), /Attendance for child-a/);
  assert.doesNotMatch(html(), /Attendance for child-b/);
  // Browser navigation back to the child-B deep link exercises the real router.
  browser.history.replaceState({}, '', '/platform/attendance?studentId=child-b');
  browser.dispatchEvent(new Event('popstate')); await flush();
  assert.match(html(), /Attendance for child-b/);
  assert.doesNotMatch(html(), /Attendance for child-a/);
  browser.history.replaceState({}, '', '/platform/gradebook?courseId=course-child-b&studentId=child-b');
  browser.dispatchEvent(new Event('popstate')); await flush();
  assert.match(html(), /Feedback for child-b/);
  await selectChild('child-a');
  assert.equal(browser.location.searchParams.get('studentId'), 'child-a');
  assert.equal(browser.location.searchParams.get('courseId'), 'course-child-b', 'changing children must retain the requested course filter');
  assert.match(html(), /المقرر المطلوب غير متاح/);
  assert.doesNotMatch(html(), /Feedback for child-b/);
  const beforeInvalidChoice = requests.length;
  await selectChild('not-linked');
  assert.equal(browser.location.searchParams.get('studentId'), 'child-a');
  assert.equal(requests.length, beforeInvalidChoice, 'an unlinked choice must not navigate or request data');
  assert.deepEqual(requests.filter(url => url.pathname === '/api/v1/gradebook/my-grades').map(url => url.searchParams.get('studentId')), ['child-b', 'child-a', 'child-b', 'child-b', 'child-a']);
  assert.deepEqual(requests.filter(url => url.pathname === '/api/v1/attendance/summary').map(url => url.searchParams.get('studentId')), ['child-b', 'child-a', 'child-b']);
});
