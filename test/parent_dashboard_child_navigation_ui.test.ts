import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function host(links: { id: string; studentId: string; studentName: string }[], overrides: Record<string, any> = {}) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  let updatesAfterDispose = 0;
  const cleanups = new Map<number, () => void>();
  const auth: any = {
    user: { id: 'parent-a', role: 'PARENT', organizationId: 'org-a' },
    activeContext: { type: 'ORGANIZATION', organizationId: 'org-a', membershipId: 'membership-a', role: 'PARENT' },
  };
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (next: any) => { if (disposed) updatesAfterDispose++; slots[index] = typeof next === 'function' ? next(slots[index]) : next; dirty = true; }];
    },
    useRef(initial: any) {
      const index = cursor++;
      return slots[index] ||= { current: initial };
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => !Object.is(value, slots[index][i]))) queued.push(() => {
        cleanups.get(index)?.();
        const close = effect();
        if (close) cleanups.set(index, close);
      });
      slots[index] = deps;
    },
  };
  const api: any = {
    getParentStudentLinks: async () => ({ data: links }),
    getStudentDossier: async (id: string) => ({ success: true, data: { student: { fullName: id } } }),
    getStudentAcademicPerformance: async () => ({ success: true, data: { courses: [], overallGpaPercent: 0 } }),
    ...overrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/ParentDashboardPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'parent-dashboard-boundaries', setup(builder) {
      builder.onResolve({ filter: /^parent-dashboard-boundary$/ }, () => ({ path: 'parent-dashboard-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('ParentDashboardPage.tsx') ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'api'
        ? "export const platformApi = require('parent-dashboard-boundary').api;"
        : args.path === 'auth'
        ? "export const usePlatformAuth = () => require('parent-dashboard-boundary').auth;"
        : "import React from 'react'; export default React; export const {useState,useEffect,useRef} = require('parent-dashboard-boundary').hooks;" }));
    } }],
  });
  const module = { exports: {} as { ParentDashboardPage: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'parent-dashboard-boundary' ? { api, hooks, auth } : nativeRequire(name), module, module.exports,
  );
  const navigation: { page: string; detail: any }[] = [];
  let tree: React.ReactNode;
  const render = () => {
    for (let n = 0; n < 8; n++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.ParentDashboardPage({ onNavigate: (page: string, detail: any) => navigation.push({ page, detail }) });
      queued.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Parent dashboard did not settle');
  };
  const button = (text: string) => {
    const found = elements(render()).find(node => node.type === 'button' && renderToStaticMarkup(node).includes(text));
    assert.ok(found, 'missing parent dashboard button: ' + text);
    return found;
  };
  const flush = async () => { for (let n = 0; n < 3; n++) { render(); await new Promise<void>(resolve => setImmediate(resolve)); } };
  await flush();
  return { button, navigation, render, api, auth, flush,
    html: () => renderToStaticMarkup(React.createElement(React.Fragment, null, render())),
    controls: () => elements(render()),
    dispose: () => { disposed = true; cleanups.forEach(close => close()); },
    updatesAfterDispose: () => updatesAfterDispose,
  };
}

it('opens grades and assignment status for the child selected in the parent dashboard', async () => {
  const page = await host([
    { id: 'link-a', studentId: 'child-a', studentName: 'Child Alpha' },
    { id: 'link-b', studentId: 'child-b', studentName: 'Child Beta' },
  ]);
  page.button('Child Beta').props.onClick();
  page.button('كشف الدرجات وحالة الواجبات').props.onClick();
  assert.deepEqual(page.navigation, [{ page: 'gradebook', detail: { query: { studentId: 'child-b' } } }]);
  page.button('Child Alpha').props.onClick();
  page.button('كشف الدرجات وحالة الواجبات').props.onClick();
  assert.equal(page.navigation[1].detail.query.studentId, 'child-a');
});

it('opens attendance for the selected child without losing the parent dashboard choice', async () => {
  const page = await host([
    { id: 'link-a', studentId: 'child-a', studentName: 'Child Alpha' },
    { id: 'link-b', studentId: 'child-b', studentName: 'Child Beta' },
  ]);
  page.button('Child Beta').props.onClick();
  page.button('سجل الحضور والغياب').props.onClick();
  assert.deepEqual(page.navigation, [{ page: 'attendance', detail: { query: { studentId: 'child-b' } } }]);
});

const children = [
  { id: 'link-a', studentId: 'child-a', studentName: 'Child Alpha' },
  { id: 'link-b', studentId: 'child-b', studentName: 'Child Beta' },
];
const performance = (id: string) => ({
  success: true, data: { overallGpaPercent: 0, letterGrade: 'F',
    courses: [{ courseId: 'course-' + id, courseTitle: 'Course for ' + id, percentage: 0, letterGrade: 'F' }] },
});

it('shows a selected-child performance failure instead of a false empty grade report', async t => {
  const page = await host(children, {
    getStudentAcademicPerformance: async (id: string) => {
      if (id === 'child-b') throw new Error('PRIVATE_PERFORMANCE_FAILURE');
      return performance(id);
    },
  }); t.after(page.dispose);
  page.button('Child Beta').props.onClick();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /لا توجد بيانات درجات متاحة|Course for child-a|PRIVATE_PERFORMANCE_FAILURE/);
});

it('retries a failed child report without resetting selection when parent links are reordered', async t => {
  const page = await host(children, {
    getStudentAcademicPerformance: async (id: string) => {
      if (id === 'child-b') throw new Error('failed');
      return performance(id);
    },
  }); t.after(page.dispose);
  page.button('Child Beta').props.onClick();
  let reads = 0;
  page.api.getParentStudentLinks = async () => { reads++; return { data: [...children].reverse() }; };
  page.api.getStudentAcademicPerformance = async (id: string) => performance(id);
  const retry = page.button('إعادة تحميل بيانات الطالب');
  const first = retry.props.onClick();
  const second = retry.props.onClick();
  await Promise.all([first, second]); await page.flush();
  assert.equal(reads, 1);
  assert.match(page.html(), /Course for child-b/);
  assert.doesNotMatch(page.html(), /Course for child-a/);
  page.button('كشف الدرجات وحالة الواجبات').props.onClick();
  assert.equal(page.navigation[0].detail.query.studentId, 'child-b');
});

it('distinguishes an unavailable dossier from genuine zero behavior and empty records', async t => {
  const page = await host(children, {
    getStudentDossier: async (id: string) => {
      if (id === 'child-b') throw new Error('PRIVATE_DOSSIER_FAILURE');
      return { success: true, data: { student: { fullName: id }, behaviorPointsTotal: 0, behaviorRecords: [] } };
    },
  }); t.after(page.dispose);
  page.button('Child Beta').props.onClick();
  page.button('السلوك').props.onClick();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /لا توجد سجلات سلوكية متاحة|0 سجلات|PRIVATE_DOSSIER_FAILURE/);
  page.button('Child Alpha').props.onClick();
  assert.match(page.html(), /0 سجلات|لا توجد سجلات سلوكية متاحة/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('treats an unsuccessful academic response as unavailable and an invalid link response as a retryable error', async t => {
  const page = await host(children, {
    getStudentAcademicPerformance: async () => ({ success: false, error: 'PRIVATE_ERROR' }),
  }); t.after(page.dispose);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_ERROR|لا توجد بيانات درجات متاحة/);
  const invalid = await host([], { getParentStudentLinks: async () => ({ success: false, data: [] }) });
  t.after(invalid.dispose);
  assert.ok(invalid.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(invalid.html(), /لم يتم ربط أي طالب/);
});

it('ignores pending parent data after the dashboard is unmounted', async t => {
  let resolve!: (value: any) => void;
  let detailReads = 0;
  const pending = new Promise<any>(yes => { resolve = yes; });
  const page = await host(children, {
    getParentStudentLinks: () => pending,
    getStudentDossier: async () => { detailReads++; return { success: true, data: {} }; },
    getStudentAcademicPerformance: async () => { detailReads++; return performance('child-a'); },
  }); t.after(page.dispose);
  page.dispose();
  resolve({ data: children });
  await new Promise<void>(yes => setImmediate(yes));
  assert.equal(page.updatesAfterDispose(), 0);
  assert.equal(detailReads, 0);
});

it('clears old children and reloads a new school after a background context change', async t => {
  const page = await host(children); t.after(page.dispose);
  page.button('Child Beta').props.onClick();
  page.button('السلوك').props.onClick();
  let resolve!: (value: any) => void;
  const pending = new Promise<any>(yes => { resolve = yes; });
  page.api.getParentStudentLinks = () => pending;
  page.auth.activeContext = { ...page.auth.activeContext, organizationId: 'org-b', membershipId: 'membership-b' };
  page.render();
  assert.doesNotMatch(page.html(), /Child Alpha|Child Beta|كشف الدرجات وحالة الواجبات/);
  resolve({ data: [{ id: 'link-new', studentId: 'child-new', studentName: 'New school child' }] });
  await page.flush();
  assert.match(page.html(), /New school child/);
  assert.doesNotMatch(page.html(), /Child Alpha|Child Beta|لا توجد سجلات سلوكية/);
});

for (const change of ['account', 'membership']) {
  it('reloads parent data when the ' + change + ' changes inside the same school', async t => {
    const page = await host(children); t.after(page.dispose);
    let reads = 0;
    page.api.getParentStudentLinks = async () => { reads++; return { data: [{ id: 'new-link', studentId: 'new-child', studentName: 'New account child' }] }; };
    if (change === 'account') page.auth.user = { ...page.auth.user, id: 'parent-b' };
    else page.auth.activeContext = { ...page.auth.activeContext, membershipId: 'replacement-membership' };
    page.render(); await page.flush();
    assert.equal(reads, 1);
    assert.match(page.html(), /New account child/);
    assert.doesNotMatch(page.html(), /Child Alpha|Child Beta/);
  });
}

it('ignores a late dossier from the old school and does not start its academic read in the new context', async t => {
  let resolve!: (value: any) => void;
  const pending = new Promise<any>(yes => { resolve = yes; });
  const performanceReads: string[] = [];
  const page = await host(children, {
    getStudentDossier: () => pending,
    getStudentAcademicPerformance: async (id: string) => { performanceReads.push(id); return performance(id); },
  }); t.after(page.dispose);
  page.api.getParentStudentLinks = async () => ({ data: [{ id: 'new-link', studentId: 'new-child', studentName: 'New school child' }] });
  page.api.getStudentDossier = async (id: string) => ({ success: true, data: { student: { fullName: id } } });
  page.auth.activeContext = { ...page.auth.activeContext, organizationId: 'org-b', membershipId: 'membership-b' };
  page.render(); await page.flush();
  resolve({ success: true, data: { student: { fullName: 'OLD_DOSSIER' } } });
  await page.flush();
  assert.deepEqual(performanceReads, ['new-child']);
  assert.match(page.html(), /New school child/);
  assert.doesNotMatch(page.html(), /OLD_DOSSIER|Child Alpha|Child Beta/);
});

it('rejects retained child and navigation controls after leaving and revisiting the same school', async t => {
  const page = await host(children); t.after(page.dispose);
  const oldChild = page.button('Child Beta');
  const oldGrades = page.button('كشف الدرجات وحالة الواجبات');
  const oldAttendance = page.button('سجل الحضور والغياب');
  page.api.getParentStudentLinks = async () => ({ data: [{ id: 'new-link', studentId: 'new-child', studentName: 'Current school child' }] });
  page.auth.activeContext = { ...page.auth.activeContext, organizationId: 'org-b', membershipId: 'membership-b' };
  page.render(); await page.flush();
  page.auth.activeContext = { ...page.auth.activeContext, organizationId: 'org-a', membershipId: 'membership-a' };
  page.render(); await page.flush();
  oldChild.props.onClick();
  oldGrades.props.onClick();
  oldAttendance.props.onClick();
  assert.equal(page.navigation.length, 0);
  page.button('سجل الحضور والغياب').props.onClick();
  assert.equal(page.navigation[0].detail.query.studentId, 'new-child');
});
