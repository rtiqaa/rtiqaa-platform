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
  const assessment = { id: 'assessment-a', courseId: 'course-a', title: 'Quiz A', category: 'QUIZ', status: 'PUBLISHED', maxScore: 20, weightPercentage: 10 };
  const api: any = {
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
    entryPoints: ['src/platform/pages/GradebookPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'gradebook-ui-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^gradebook-ui-boundary$/ }, () => ({ path: 'gradebook-ui-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('GradebookPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('gradebook-ui-boundary').auth;"
          : args.path === 'api'
          ? "export const platformApi = require('gradebook-ui-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('gradebook-ui-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { GradebookPage: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'gradebook-ui-boundary' ? { api, hooks, auth } : nativeRequire(name), module, module.exports,
  );
  const previousAlert = globalThis.alert;
  globalThis.alert = (() => undefined) as typeof globalThis.alert;
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 10; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.GradebookPage();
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
  return { api, auth, render, controls, html, flush, button, dispose, updatesAfterDispose: () => updatesAfterDispose };
}

async function editGrade(page: Awaited<ReturnType<typeof host>>, score = '12') {
  await page.button('Quiz A').props.onClick();
  await page.flush();
  const input = page.controls().find(node => node.type === 'input' && node.props.type === 'number');
  assert.ok(input);
  input.props.onChange({ target: { value: score } });
  page.render();
}

async function createForm(page: Awaited<ReturnType<typeof host>>) {
  page.button('إضافة تقييم / اختبار').props.onClick();
  const title = page.controls().find(node => node.type === 'input' && node.props.placeholder?.startsWith('مثال:'));
  assert.ok(title);
  title.props.onChange({ target: { value: 'New Quiz' } });
  return page.controls().find(node => node.type === 'form')!;
}

function courseSelect(page: Awaited<ReturnType<typeof host>>) {
  return page.controls().find(node => node.type === 'select' && node.props.value?.startsWith('course-'))!;
}

it('sends only one grade batch when the same save handler is invoked twice before rerender', async t => {
  const page = await host(); t.after(page.dispose);
  await editGrade(page);
  const pending = deferred<any>(); let calls = 0;
  page.api.recordAssessmentGradesBatch = () => { calls++; return pending.promise; };
  const save = page.button('اعتماد وحفظ الدرجات');
  const first = save.props.onClick(); const duplicate = save.props.onClick();
  pending.resolve({ data: {} }); await Promise.all([first, duplicate]); await page.flush();
  assert.equal(calls, 1);
  assert.match(page.html(), /تم حفظ الدرجات بنجاح/);
});

it('sends only one assessment creation before React rerenders', async t => {
  const page = await host(); t.after(page.dispose);
  const pending = deferred<any>(); let calls = 0;
  page.api.createAssessment = () => { calls++; return pending.promise; };
  const form = await createForm(page);
  const first = form.props.onSubmit({ preventDefault() {} });
  const duplicate = form.props.onSubmit({ preventDefault() {} });
  pending.resolve({ data: {} }); await Promise.all([first, duplicate]); await page.flush();
  assert.equal(calls, 1);
});

it('sends only one status mutation before React rerenders', async t => {
  const page = await host(); t.after(page.dispose);
  const pending = deferred<any>(); let calls = 0;
  page.api.updateAssessment = () => { calls++; return pending.promise; };
  const close = page.button('إغلاق الرصد');
  const first = close.props.onClick(); const duplicate = close.props.onClick();
  pending.resolve({ data: {} }); await Promise.all([first, duplicate]); await page.flush();
  assert.equal(calls, 1);
});

it('rejects course switching through a retained handler while grade saving is pending', async t => {
  const page = await host(); t.after(page.dispose);
  await editGrade(page);
  const select = courseSelect(page);
  const pending = deferred<any>();
  page.api.recordAssessmentGradesBatch = () => pending.promise;
  const save = page.button('اعتماد وحفظ الدرجات').props.onClick();
  await select.props.onChange({ target: { value: 'course-b' } }); await page.flush();
  pending.resolve({ data: {} }); await save; await page.flush();
  assert.equal(courseSelect(page).props.value, 'course-a');
  assert.ok(page.button('اعتماد وحفظ الدرجات'));
  assert.doesNotMatch(page.html(), /جاري الحفظ/);
});

it('rejects old grading and status controls after changing courses', async t => {
  const page = await host(); t.after(page.dispose);
  const oldGrading = page.button('Quiz A');
  const oldStatus = page.button('إغلاق الرصد');
  let reads = 0; let writes = 0;
  page.api.getAssessmentGrades = async () => { reads++; throw new Error('stale roster'); };
  page.api.updateAssessment = async () => { writes++; return { data: {} }; };
  await courseSelect(page).props.onChange({ target: { value: 'course-b' } }); await page.flush();
  await oldGrading.props.onClick(); await oldStatus.props.onClick(); await page.flush();
  assert.equal(reads, 0);
  assert.equal(writes, 0);
  assert.doesNotMatch(page.html(), /Quiz A|stale roster/);
});

it('rejects a retained old grade save after closing and reopening the assessment', async t => {
  const page = await host(); t.after(page.dispose);
  await editGrade(page);
  const oldSave = page.button('اعتماد وحفظ الدرجات');
  const close = page.controls().find(node => node.type === 'button' && node.props.children === 'إغلاق');
  assert.ok(close);
  close.props.onClick();
  await page.flush();
  await editGrade(page, '15');
  let calls = 0;
  page.api.recordAssessmentGradesBatch = async () => { calls++; return { data: {} }; };
  await oldSave.props.onClick(); await page.flush();
  assert.equal(calls, 0);
  const input = page.controls().find(node => node.type === 'input' && node.props.type === 'number');
  assert.equal(input?.props.value, '15');
});

it('retains grade and feedback input after failed save and permits explicit retry', async t => {
  const page = await host(); t.after(page.dispose);
  await editGrade(page, '13');
  page.api.recordAssessmentGradesBatch = async () => { throw new Error('PRIVATE_SAVE_ERROR'); };
  await page.button('اعتماد وحفظ الدرجات').props.onClick(); await page.flush();
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')?.props.value, '13');
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_SAVE_ERROR/);
  let saved: any;
  page.api.recordAssessmentGradesBatch = async (_id: string, rows: any) => { saved = rows; return { data: {} }; };
  await page.button('اعتماد وحفظ الدرجات').props.onClick(); await page.flush();
  assert.deepEqual(saved, [{ studentId: 'student-a', score: 13, feedback: 'Keep working' }]);
});

it('does not unlock a new school grade save when an older school write completes', async t => {
  const page = await host(); t.after(page.dispose);
  await editGrade(page);
  const old = deferred<any>(); const current = deferred<any>(); let calls = 0;
  page.api.recordAssessmentGradesBatch = () => ++calls === 1 ? old.promise : current.promise;
  const oldSave = page.button('اعتماد وحفظ الدرجات').props.onClick();
  page.auth.activeContext = { organizationId: 'org-b' };
  page.auth.user = { ...page.auth.user, organizationId: 'org-b' };
  page.render(); await page.flush(); await editGrade(page, '16');
  const currentSave = page.button('اعتماد وحفظ الدرجات').props.onClick();
  old.resolve({ data: {} }); await oldSave; await page.flush();
  const duplicate = page.button('جاري الحفظ...').props.onClick();
  assert.equal(calls, 2);
  current.resolve({ data: {} }); await Promise.all([currentSave, duplicate]); await page.flush();
});

it('blocks competing assessment mutations while a grade batch is pending', async t => {
  const page = await host(); t.after(page.dispose);
  const oldStatus = page.button('إغلاق الرصد');
  await editGrade(page);
  const pending = deferred<any>(); let statusCalls = 0;
  page.api.recordAssessmentGradesBatch = () => pending.promise;
  page.api.updateAssessment = async () => { statusCalls++; return { data: {} }; };
  const save = page.button('اعتماد وحفظ الدرجات').props.onClick();
  await oldStatus.props.onClick(); await page.flush();
  pending.resolve({ data: {} }); await save; await page.flush();
  assert.equal(statusCalls, 0);
});

for (const modal of ['grading', 'creation']) {
  it('rejects a retained status control after opening the ' + modal + ' modal', async t => {
    const page = await host(); t.after(page.dispose);
    const staleStatus = page.button('إغلاق الرصد');
    if (modal === 'grading') await editGrade(page);
    else await createForm(page);
    let writes = 0;
    page.api.updateAssessment = async () => { writes++; return { data: {} }; };
    await staleStatus.props.onClick(); await page.flush();
    assert.equal(writes, 0);
    assert.ok(page.controls().some(node => modal === 'grading'
      ? node.type === 'input' && node.props.placeholder === '—'
      : node.type === 'form'));
  });
}

it('rejects an old creation submit after closing and reopening with a newer draft', async t => {
  const page = await host(); t.after(page.dispose);
  const oldForm = await createForm(page);
  const cancel = page.controls().find(node => node.type === 'button' && node.props.children === 'إلغاء');
  assert.ok(cancel); cancel.props.onClick(); await page.flush();
  await createForm(page);
  const currentTitle = page.controls().find(node => node.type === 'input' && node.props.placeholder?.startsWith('مثال:'));
  assert.ok(currentTitle);
  currentTitle.props.onChange({ target: { value: 'Current draft' } }); page.render();
  let writes = 0;
  page.api.createAssessment = async () => { writes++; return { data: {} }; };
  await oldForm.props.onSubmit({ preventDefault() {} }); await page.flush();
  assert.equal(writes, 0);
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.placeholder?.startsWith('مثال:'))?.props.value, 'Current draft');
});

it('rejects an old creation close control after a newer form has opened', async t => {
  const page = await host(); t.after(page.dispose);
  await createForm(page);
  const oldCancel = page.controls().find(node => node.type === 'button' && node.props.children === 'إلغاء');
  assert.ok(oldCancel); oldCancel.props.onClick(); await page.flush();
  await createForm(page);
  oldCancel.props.onClick(); await page.flush();
  assert.ok(page.controls().some(node => node.type === 'form'));
});

it('rejects a creation submit replay after its successful form has closed', async t => {
  const page = await host(); t.after(page.dispose);
  const form = await createForm(page);
  let writes = 0;
  page.api.createAssessment = async () => { writes++; return { data: {} }; };
  await form.props.onSubmit({ preventDefault() {} }); await page.flush();
  assert.equal(writes, 1);
  assert.ok(!page.controls().some(node => node.type === 'form'));
  await form.props.onSubmit({ preventDefault() {} }); await page.flush();
  assert.equal(writes, 1);
});
