import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const a = { id: 'assignment-a', courseId: 'course-a', title: 'Assignment A', description: 'List A', maxScore: 20, dueDate: '2027-01-01' };
const b = { ...a, id: 'assignment-b', courseId: 'course-b', title: 'Assignment B', description: 'List B' };
const detail = (item: typeof a) => ({ ...item, description: 'DETAIL-' + item.id,
  submissions: [{ id: 'submission-' + item.id, studentName: 'LEARNER-' + item.id, submittedAt: '2026-10-18T10:00:00Z', submissionText: 'Fixture answer' }] });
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
    if (typeof element.type === 'function' && element.type.name === 'Modal' && !element.props.isOpen) return [];
    return [element, ...elements(element.props.children)];
  });
}

// Real page and handlers; auth/API, unrelated attachment widgets, modal DOM and
// deterministic hook scheduling are boundaries. Promises are controlled per test.
async function host(role = 'STUDENT', props: { initialCourseId?: string; initialAssignmentId?: string } = {}, apiOverrides: Record<string, any> = {}) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  let updatesAfterDispose = 0;
  const cleanup = new Map<number, () => void>();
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
  const api: any = {
    getCourses: async () => ({ data: [
      { id: 'course-a', title: 'Course A' }, { id: 'course-b', title: 'Course B' }, { id: 'course-empty', title: 'Empty Course' },
    ] }),
    getAssignments: async (course?: string) => ({ data: course === 'course-empty' ? [] : course === 'course-b' ? [b] : course === 'course-a' ? [a] : [a, b] }),
    getAssignmentById: async (id: string) => ({ data: detail(id === a.id ? a : b) }),
    ...apiOverrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/AssignmentsPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'assignment-selection-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^assignment-selection-boundary$/ }, () => ({ path: 'assignment-selection-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('AssignmentsPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onResolve({ filter: /components\/(?:Modal|FileUploadZone|AttachmentViewer)$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'widget' }));
        builder.onLoad({ filter: /.*/, namespace: 'widget' }, args => ({ contents: args.path === 'Modal'
          ? "import React from 'react'; export function Modal(props) { return props.isOpen ? React.createElement('section',null,props.children) : null; }"
          : 'export function ' + args.path + '() { return null; }' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('assignment-selection-boundary').auth;"
          : args.path === 'api'
          ? "export const platformApi = require('assignment-selection-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('assignment-selection-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { AssignmentsPage: (props?: { initialCourseId?: string; initialAssignmentId?: string }) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'assignment-selection-boundary'
      ? { api, hooks, auth: { user: { id: 'fixture-user', role } } } : nativeRequire(name),
    module, module.exports,
  );
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 8; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.AssignmentsPage(props);
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Assignment hooks did not settle');
  };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async () => { render(); await new Promise<void>(resolve => setImmediate(resolve)); render(); };
  const filter = (value: string) => {
    controls().find(node => node.type === 'select')!.props.onChange({ target: { value } });
    render();
  };
  const select = (item: typeof a) => {
    const card = controls().find(node => node.type === 'div' && node.props.onClick && renderToStaticMarkup(node).includes(item.title));
    assert.ok(card, 'assignment card must exist: ' + item.id);
    card.props.onClick();
    render();
  };
  const button = (label: string) => {
    const found = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => { disposed = true; for (const close of cleanup.values()) close(); };
  await flush();
  return { api, render, controls, html, flush, filter, select, button, dispose,
    updatesAfterDispose: () => updatesAfterDispose };
}

it('opens the assignment requested by a dashboard link instead of the first list item', async t => {
  const page = await host('STUDENT', { initialAssignmentId: b.id });
  t.after(page.dispose);
  assert.match(page.html(), /DETAIL-assignment-b/);
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a/);
  page.button('تسليم الواجب الآن').props.onClick();
  assert.equal(page.controls().find(node => typeof node.type === 'function' && node.type.name === 'FileUploadZone')!.props.resourceId, b.id);
});

it('preserves the dashboard assignment link when initial loading fails and the student retries', async t => {
  const page = await host('STUDENT', { initialAssignmentId: b.id }, {
    getAssignments: async () => { throw new Error('PRIVATE_CONNECTION_ERROR'); },
  });
  t.after(page.dispose);
  assert.match(page.html(), /تعذر تحميل الواجبات/);
  assert.doesNotMatch(page.html(), /PRIVATE_CONNECTION_ERROR/);
  page.api.getAssignments = async () => ({ data: [a, b] });
  page.button('إعادة تحميل الواجبات').props.onClick();
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a/);
});

it('does not fall back to another assignment for an unavailable link, including after retry', async t => {
  const page = await host('STUDENT', { initialAssignmentId: 'missing-assignment' });
  t.after(page.dispose);
  assert.match(page.html(), /الواجب المطلوب غير متاح/);
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a|DETAIL-assignment-b|تسليم الواجب الآن/);
  let detailReads = 0;
  page.api.getAssignmentById = async () => { detailReads++; return { data: detail(a) }; };
  page.button('إعادة تحميل الواجبات').props.onClick();
  await page.flush();
  assert.match(page.html(), /الواجب المطلوب غير متاح/);
  assert.equal(detailReads, 0);
});

it('recovers when the requested assignment becomes available after retry', async t => {
  const requested = { ...b, id: 'restored-assignment' };
  const page = await host('STUDENT', { initialAssignmentId: requested.id });
  t.after(page.dispose);
  assert.match(page.html(), /الواجب المطلوب غير متاح/);
  page.api.getAssignments = async () => ({ data: [a, requested] });
  page.api.getAssignmentById = async () => ({ data: detail(requested) });
  page.button('إعادة تحميل الواجبات').props.onClick();
  await page.flush();
  assert.match(page.html(), /DETAIL-restored-assignment/);
  assert.doesNotMatch(page.html(), /الواجب المطلوب غير متاح/);
});

it('lets an explicit course change replace an unavailable assignment link', async t => {
  const page = await host('STUDENT', { initialAssignmentId: 'missing-assignment' });
  t.after(page.dispose);
  page.filter('course-b');
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
  assert.doesNotMatch(page.html(), /الواجب المطلوب غير متاح/);
});

it('lets an explicit card selection replace an unavailable assignment link', async t => {
  const page = await host('STUDENT', { initialAssignmentId: 'missing-assignment' });
  t.after(page.dispose);
  page.select(b);
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
  assert.doesNotMatch(page.html(), /الواجب المطلوب غير متاح/);
});

for (const role of ['STUDENT', 'TEACHER']) {
  it('clears stale details and role actions when the filtered list is empty for ' + role, async t => {
    const page = await host(role);
    t.after(page.dispose);
    assert.match(page.html(), /DETAIL-assignment-a/);
    page.filter('course-empty');
    await page.flush();
    assert.doesNotMatch(page.html(), /DETAIL-assignment-a|LEARNER-assignment-a|تسليم الواجب الآن/);
    assert.match(page.html(), /لا توجد واجبات/);
  });
}

it('hides the previous assignment immediately while a new course loads', async t => {
  const page = await host();
  t.after(page.dispose);
  const pending = deferred<any>();
  page.api.getAssignments = () => pending.promise;
  page.filter('course-b');
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a|تسليم الواجب الآن/);
  assert.match(page.html(), /جاري تحميل الواجبات/);
  pending.resolve({ data: [b] });
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
});

it('ignores an older course-list response after the latest filter has loaded', async t => {
  const page = await host();
  t.after(page.dispose);
  const older = deferred<any>();
  page.api.getAssignments = (course: string) => course === 'course-a' ? older.promise : Promise.resolve({ data: [b] });
  page.filter('course-a');
  page.filter('course-b');
  await page.flush();
  older.resolve({ data: [a] });
  await page.flush();
  assert.doesNotMatch(page.html(), /Assignment A|DETAIL-assignment-a/);
  assert.match(page.html(), /DETAIL-assignment-b/);
});

it('ignores an older detail response when a newer assignment has been selected', async t => {
  const page = await host();
  t.after(page.dispose);
  const older = deferred<any>();
  page.api.getAssignmentById = (id: string) => id === b.id ? older.promise : Promise.resolve({ data: detail(a) });
  page.select(b);
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a|تسليم الواجب الآن/);
  page.select(a);
  await page.flush();
  older.resolve({ data: detail(b) });
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-a/);
  assert.doesNotMatch(page.html(), /DETAIL-assignment-b/);
});

it('does not show an obsolete detail error after a newer selection succeeds', async t => {
  const page = await host();
  t.after(page.dispose);
  const older = deferred<any>();
  page.api.getAssignmentById = (id: string) => id === b.id ? older.promise : Promise.resolve({ data: detail(a) });
  page.select(b);
  page.select(a);
  await page.flush();
  older.reject(new Error('STALE_PRIVATE_ERROR'));
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-a/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('distinguishes list failure from an empty course and permits retry', async t => {
  const page = await host();
  t.after(page.dispose);
  page.api.getAssignments = async () => { throw new Error('PRIVATE_LIST_ERROR'); };
  page.filter('course-b');
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a|لا توجد واجبات منشورة|PRIVATE_LIST_ERROR/);
  page.api.getAssignments = async () => ({ data: [b] });
  page.button('إعادة تحميل الواجبات').props.onClick();
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
});

it('clears previous actions on detail failure and retries the intended assignment', async t => {
  const page = await host();
  t.after(page.dispose);
  page.api.getAssignmentById = async () => { throw new Error('PRIVATE_DETAIL_ERROR'); };
  page.select(b);
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a|تسليم الواجب الآن|PRIVATE_DETAIL_ERROR/);
  let requested: string | undefined;
  page.api.getAssignmentById = async (id: string) => { requested = id; return { data: detail(b) }; };
  page.button('إعادة تحميل التفاصيل').props.onClick();
  await page.flush();
  assert.equal(requested, b.id);
  assert.match(page.html(), /DETAIL-assignment-b/);
});

it('does not carry a student answer or attachment into a different assignment', async t => {
  const page = await host();
  t.after(page.dispose);
  page.button('تسليم الواجب الآن').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'ANSWER-FOR-A' } });
  page.controls().find(node => typeof node.type === 'function' && node.type.name === 'FileUploadZone')!.props.onUploadSuccess({ id: 'file-for-a' });
  page.button('إلغاء').props.onClick();
  page.select(b);
  await page.flush();
  page.button('تسليم الواجب الآن').props.onClick();
  assert.equal(page.controls().find(node => node.type === 'textarea')!.props.value, '');
  assert.equal(page.controls().find(node => typeof node.type === 'function' && node.type.name === 'FileUploadZone')!.props.initialStorageObject, null);
});

it('ignores a pending detail response after unmount', async () => {
  const page = await host();
  const pending = deferred<any>();
  page.api.getAssignmentById = () => pending.promise;
  page.select(b);
  page.dispose();
  pending.resolve({ data: detail(b) });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(page.updatesAfterDispose(), 0);
});

it('does not let a previous-course submission refresh overwrite the current filter', async t => {
  const page = await host();
  t.after(page.dispose);
  const pending = deferred<any>();
  let target: string | undefined;
  page.api.submitAssignment = (id: string) => { target = id; return pending.promise; };
  page.button('تسليم الواجب الآن').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'ANSWER-FOR-A' } });
  const saving = page.controls().find(node => node.type === 'form')!.props.onSubmit({ preventDefault() {} });
  page.button('إلغاء').props.onClick();
  page.filter('course-b');
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
  pending.resolve({ data: {} });
  await saving;
  await page.flush();
  assert.equal(target, a.id, 'the submitted request must keep its original target');
  assert.equal(page.controls().find(node => node.type === 'select')!.props.value, 'course-b');
  assert.match(page.html(), /DETAIL-assignment-b/);
  assert.doesNotMatch(page.html(), /DETAIL-assignment-a/);
});

it('does not let an earlier submission close or clear a new answer draft in the same course view', async t => {
  const page = await host();
  t.after(page.dispose);
  const pending = deferred<any>();
  page.api.submitAssignment = () => pending.promise;
  page.button('تسليم الواجب الآن').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'ANSWER-FOR-A' } });
  const saving = page.controls().find(node => node.type === 'form')!.props.onSubmit({ preventDefault() {} });
  page.button('إلغاء').props.onClick();
  page.select(b);
  await page.flush();
  page.button('تسليم الواجب الآن').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'ANSWER-FOR-B' } });
  pending.resolve({ data: {} });
  await saving;
  await page.flush();
  assert.match(page.html(), /DETAIL-assignment-b/);
  assert.equal(page.controls().find(node => node.type === 'textarea')?.props.value, 'ANSWER-FOR-B');
});

it('ignores an upload callback captured for a previously selected assignment', async t => {
  const page = await host();
  t.after(page.dispose);
  page.button('تسليم الواجب الآن').props.onClick();
  const upload = page.controls().find(node => typeof node.type === 'function' && node.type.name === 'FileUploadZone')!.props.onUploadSuccess;
  page.button('إلغاء').props.onClick();
  page.select(b);
  await page.flush();
  page.button('تسليم الواجب الآن').props.onClick();
  upload({ id: 'late-file-for-a' });
  assert.equal(page.controls().find(node => typeof node.type === 'function' && node.type.name === 'FileUploadZone')!.props.initialStorageObject, null);
});
