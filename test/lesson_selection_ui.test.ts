import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const a = { id: 'course-a', title: 'Course A' };
const b = { id: 'course-b', title: 'Course B' };
const lesson = (course: typeof a, suffix = '') => ({
  id: 'lesson-' + course.id + suffix, courseId: course.id, title: 'LESSON-' + course.id + suffix,
  contentHtml: '<p>Content ' + course.id + suffix + '</p>', isPublished: true,
  updatedAt: '2026-10-18T10:00:00Z',
});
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

// Real page, hooks and event handlers; auth/API and Modal DOM are boundaries.
async function host(role = 'STUDENT', overrides: Record<string, unknown> = {}) {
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
    useMemo(factory: () => unknown, deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((dep, i) => !Object.is(dep, slots[index].deps[i]))) slots[index] = { deps, value: factory() };
      return slots[index].value;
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
    getCourses: async () => ({ data: [a, b] }),
    getLessons: async (id: string) => ({ data: [lesson(id === a.id ? a : b), lesson(id === a.id ? a : b, '-2')] }),
    ...overrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/LessonsManagerPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'assignment-selection-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^assignment-selection-boundary$/ }, () => ({ path: 'assignment-selection-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('LessonsManagerPage.tsx')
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
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect,useMemo} = require('assignment-selection-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { LessonsManagerPage: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', 'window', result.outputFiles[0].text)(
    (name: string) => name === 'assignment-selection-boundary'
      ? { api, hooks, auth: { user: { id: 'fixture-user', role } } } : nativeRequire(name),
    module, module.exports, { confirm: () => true },
  );
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 8; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.LessonsManagerPage();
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
  const titled = (title: string, index = 0) => {
    const found = controls().filter(node => node.type === 'button' && node.props.title === title)[index];
    assert.ok(found, 'button title must exist: ' + title);
    return found;
  };
  const button = (label: string) => {
    const found = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => { disposed = true; for (const close of cleanup.values()) close(); };
  await flush();
  return { api, render, controls, html, flush, filter, titled, button, dispose,
    updatesAfterDispose: () => updatesAfterDispose };
}


function form(page: Awaited<ReturnType<typeof host>>) {
  const node = page.controls().find(node => node.type === 'form'); assert.ok(node); return node;
}
function field(page: Awaited<ReturnType<typeof host>>, type: 'title' | 'content') {
  const node = page.controls().find(node => type === 'content'
    ? node.type === 'textarea' : node.type === 'input' && node.props.maxLength === 255);
  assert.ok(node); return node;
}
function fill(page: Awaited<ReturnType<typeof host>>, title = 'Draft title', content = 'Draft content') {
  field(page, 'title').props.onChange({ target: { value: title } });
  field(page, 'content').props.onChange({ target: { value: content } });
}
function modal(page: Awaited<ReturnType<typeof host>>) {
  return page.controls().find(node => typeof node.type === 'function' && node.type.name === 'Modal' && node.props.isOpen);
}
for (const finish of ['success', 'error'] as const) {
  it('ignores an older course lesson ' + finish + ' after the new course loads', async t => {
    const old = deferred<any>();
    const page = await host('STUDENT', { getLessons: (id: string) => id === a.id ? old.promise : Promise.resolve({ data: [lesson(b)] }) });
    t.after(page.dispose);
    page.filter(b.id); await page.flush();
    assert.match(page.html(), /LESSON-course-b/);
    if (finish === 'success') old.resolve({ data: [lesson(a)] });
    else old.reject(new Error('PRIVATE_OLD_LESSON_ERROR'));
    await page.flush();
    assert.equal(page.controls().find(node => node.type === 'select')!.props.value, b.id);
    assert.match(page.html(), /LESSON-course-b/);
    assert.doesNotMatch(page.html(), /LESSON-course-a|PRIVATE_OLD_LESSON_ERROR/);
    assert.ok(!page.controls().some(node => node.props.role === 'alert'));
  });
}
it('clears previous lessons and editor immediately on course change', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  page.titled('تعديل الدرس').props.onClick();
  const next = deferred<any>(); page.api.getLessons = () => next.promise;
  page.filter(b.id);
  assert.doesNotMatch(page.html(), /LESSON-course-a/);
  assert.ok(!modal(page));
  next.resolve({ data: [lesson(b)] }); await page.flush();
  assert.match(page.html(), /LESSON-course-b/);
});
for (const source of ['courses', 'lessons'] as const) {
  for (const finish of ['success', 'error'] as const) {
    it('does not update after unmount for pending ' + source + ' ' + finish, async () => {
      const pending = deferred<any>();
      const page = await host('STUDENT', source === 'courses'
        ? { getCourses: () => pending.promise } : { getLessons: () => pending.promise });
      page.dispose();
      if (finish === 'success') pending.resolve({ data: source === 'courses' ? [a, b] : [lesson(a)] });
      else pending.reject(new Error('PRIVATE_UNMOUNT_ERROR'));
      await page.flush();
      assert.equal(page.updatesAfterDispose(), 0);
    });
  }
}
it('retries current lessons without reloading courses or exposing technical errors', async t => {
  let courseCalls = 0; let fail = true;
  const page = await host('STUDENT', {
    getCourses: async () => { courseCalls++; return { data: [a,b] }; },
    getLessons: async () => { if (fail) throw new Error('PRIVATE_LESSON_ERROR'); return { data: [lesson(a)] }; },
  }); t.after(page.dispose);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_LESSON_ERROR|لا توجد دروس في هذه المادة بعد/);
  fail = false; page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.equal(courseCalls, 1); assert.match(page.html(), /LESSON-course-a/);
});
for (const mode of ['create', 'update', 'delete', 'reorder'] as const) {
  it('does not let a late ' + mode + ' replace a new course or editor', async t => {
    const page = await host('TEACHER'); t.after(page.dispose);
    const pending = deferred<any>(); let target = ''; const reads: string[] = [];
    page.api.getLessons = async (id: string) => { reads.push(id); return { data: [lesson(id === a.id ? a : b)] }; };
    page.api.createLesson = (data: any) => { target = data.courseId; return pending.promise; };
    page.api.updateLesson = (id: string) => { target = id; return pending.promise; };
    page.api.deleteLesson = (id: string) => { target = id; return pending.promise; };
    page.api.reorderLessons = (id: string) => { target = id; return pending.promise; };
    let saving: Promise<unknown> | undefined;
    if (mode === 'create' || mode === 'update') {
      if (mode === 'create') page.button('إضافة درس').props.onClick();
      else page.titled('تعديل الدرس').props.onClick();
      fill(page); saving = form(page).props.onSubmit({ preventDefault() {} });
    } else saving = page.titled(mode === 'delete' ? 'حذف الدرس' : 'تحريك لأسفل').props.onClick();
    page.filter(b.id); await page.flush();
    page.button('إضافة درس').props.onClick(); fill(page, 'NEW-B-DRAFT', 'NEW-B-CONTENT');
    pending.resolve({ data: mode === 'reorder' ? [lesson(a, '-2'), lesson(a)] : lesson(a) });
    await saving; await page.flush();
    assert.equal(target, mode === 'update' || mode === 'delete' ? lesson(a).id : a.id);
    assert.deepEqual(reads, [b.id], 'an old write must not reload the selected course');
    assert.match(page.html(), /LESSON-course-b/); assert.doesNotMatch(page.html(), /LESSON-course-a/);
    assert.ok(modal(page), 'new editor must stay open');
    assert.equal(field(page, 'title').props.value, 'NEW-B-DRAFT');
    assert.equal(field(page, 'content').props.value, 'NEW-B-CONTENT');
  });
}
it('ignores stale reorder failures without triggering a reload', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  const pending = deferred<any>(); page.api.reorderLessons = () => pending.promise;
  page.titled('تحريك لأسفل').props.onClick(); page.filter(b.id); await page.flush();
  let calls = 0; page.api.getLessons = async () => { calls++; return { data: [lesson(a)] }; };
  pending.reject(new Error('PRIVATE_REORDER_ERROR')); await page.flush();
  assert.equal(calls, 0); assert.match(page.html(), /LESSON-course-b/);
  assert.doesNotMatch(page.html(), /PRIVATE_REORDER_ERROR/);
});
for (const transition of ['course', 'editor', 'title', 'content'] as const) {
  it('does not overwrite the draft with AI after ' + transition + ' changes', async t => {
    const page = await host('TEACHER'); t.after(page.dispose);
    const pending = deferred<any>(); page.api.aiTeacherAssistant = () => pending.promise;
    page.button('إضافة درس').props.onClick(); fill(page);
    page.button('صياغة بالذكاء الاصطناعي').props.onClick();
    if (transition === 'course') {
      page.filter(b.id); await page.flush(); page.button('إضافة درس').props.onClick();
    } else if (transition === 'editor') {
      page.button('إلغاء').props.onClick(); page.button('إضافة درس').props.onClick();
    }
    if (transition === 'title') field(page, 'title').props.onChange({ target: { value: 'REVISED-DRAFT' } });
    else if (transition === 'content') field(page, 'content').props.onChange({ target: { value: 'REVISED-CONTENT' } });
    else fill(page, 'REVISED-DRAFT', 'REVISED-CONTENT');
    pending.resolve({ success: true, data: { text: 'STALE-AI-CONTENT' } }); await page.flush();
    assert.equal(field(page, 'content').props.value, transition === 'title' ? 'Draft content' : 'REVISED-CONTENT');
    assert.equal(field(page, 'title').props.value, transition === 'content' ? 'Draft title' : 'REVISED-DRAFT');
    assert.doesNotMatch(page.html(), /STALE-AI-CONTENT/);
  });
}
it('applies AI to the unchanged active draft', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  page.api.aiTeacherAssistant = async () => ({ success: true, data: { text: 'CURRENT-AI-CONTENT' } });
  page.button('إضافة درس').props.onClick(); fill(page);
  page.button('صياغة بالذكاء الاصطناعي').props.onClick(); await page.flush();
  assert.equal(field(page, 'content').props.value, 'CURRENT-AI-CONTENT');
});
it('serializes editor saves and retains failed input for retry', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  let calls = 0; const pending = deferred<any>();
  page.api.createLesson = () => { calls++; return pending.promise; };
  page.button('إضافة درس').props.onClick(); fill(page);
  const submit = form(page).props.onSubmit;
  const first = submit({ preventDefault() {} }); const second = submit({ preventDefault() {} });
  try {
    assert.equal(calls, 1); assert.equal(modal(page)!.props.isBusy, true);
    modal(page)!.props.onClose(); page.button('إلغاء').props.onClick();
    page.titled('تعديل الدرس').props.onClick();
    assert.equal(field(page, 'title').props.value, 'Draft title');
  } finally {
    pending.reject(new Error('PRIVATE_SAVE_ERROR')); await Promise.all([first, second]);
  }
  assert.ok(modal(page)); assert.equal(field(page, 'content').props.value, 'Draft content');
  assert.doesNotMatch(page.html(), /PRIVATE_SAVE_ERROR/);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  page.api.createLesson = async () => { calls++; return { data: lesson(a) }; };
  await form(page).props.onSubmit({ preventDefault() {} }); await page.flush();
  assert.equal(calls, 2); assert.ok(!modal(page));
});
it('does not refresh a disposed page after a pending save', async () => {
  const page = await host('TEACHER'); const pending = deferred<any>();
  page.api.createLesson = () => pending.promise;
  page.button('إضافة درس').props.onClick(); fill(page);
  const saving = form(page).props.onSubmit({ preventDefault() {} });
  page.dispose(); pending.resolve({ data: lesson(a) }); await saving;
  assert.equal(page.updatesAfterDispose(), 0);
});

for (const mode of ['create', 'update', 'delete'] as const) {
  it('ignores a stale ' + mode + ' failure in a new editor', async t => {
    const page = await host('TEACHER'); t.after(page.dispose);
    const pending = deferred<any>();
    page.api.createLesson = () => pending.promise; page.api.updateLesson = () => pending.promise; page.api.deleteLesson = () => pending.promise;
    let saving: Promise<unknown> | undefined;
    if (mode === 'delete') saving = page.titled('حذف الدرس').props.onClick();
    else {
      if (mode === 'create') page.button('إضافة درس').props.onClick(); else page.titled('تعديل الدرس').props.onClick();
      fill(page); saving = form(page).props.onSubmit({ preventDefault() {} });
    }
    page.filter(b.id); await page.flush();
    page.button('إضافة درس').props.onClick(); fill(page, 'B-DRAFT', 'B-CONTENT');
    pending.reject(new Error('PRIVATE_STALE_WRITE')); await saving; await page.flush();
    assert.ok(!page.controls().some(node => node.props.role === 'alert'));
    assert.doesNotMatch(page.html(), /PRIVATE_STALE_WRITE/);
    assert.equal(field(page, 'content').props.value, 'B-CONTENT');
  });
}
for (const finish of ['success', 'error'] as const) {
  it('keeps a new AI session pending after an older AI ' + finish, async t => {
    const page = await host('TEACHER'); t.after(page.dispose);
    const old = deferred<any>(); const next = deferred<any>(); let calls = 0;
    page.api.aiTeacherAssistant = () => ++calls === 1 ? old.promise : next.promise;
    page.button('إضافة درس').props.onClick(); fill(page);
    page.button('صياغة بالذكاء الاصطناعي').props.onClick();
    page.button('إلغاء').props.onClick(); page.button('إضافة درس').props.onClick(); fill(page, 'B-DRAFT', 'B-CONTENT');
    page.button('صياغة بالذكاء الاصطناعي').props.onClick();
    if (finish === 'success') old.resolve({ success: true, data: { text: 'OLD-CONTENT' } }); else old.reject(new Error('PRIVATE_OLD_AI'));
    await page.flush();
    assert.equal(calls, 2);
    assert.equal(page.button('جاري الصياغة').props.disabled, true);
    assert.equal(field(page, 'content').props.value, 'B-CONTENT');
    assert.ok(!page.controls().some(node => node.props.role === 'alert'));
    next.resolve({ success: true, data: { text: 'NEW-CONTENT' } }); await page.flush();
    assert.equal(field(page, 'content').props.value, 'NEW-CONTENT');
  });
}
for (const action of ['ai', 'delete', 'reorder'] as const) {
  for (const finish of ['success', 'error'] as const) {
    it('ignores pending ' + action + ' ' + finish + ' after unmount', async () => {
      const page = await host('TEACHER'); const pending = deferred<any>();
      page.api.aiTeacherAssistant = () => pending.promise; page.api.deleteLesson = () => pending.promise; page.api.reorderLessons = () => pending.promise;
      if (action === 'ai') {
        page.button('إضافة درس').props.onClick(); fill(page); page.button('صياغة بالذكاء الاصطناعي').props.onClick();
      } else page.titled(action === 'delete' ? 'حذف الدرس' : 'تحريك لأسفل').props.onClick();
      page.dispose();
      if (finish === 'error') pending.reject(new Error('PRIVATE_UNMOUNT_ACTION'));
      else pending.resolve({ success: true, data: action === 'ai' ? { text: 'OLD-CONTENT' } : action === 'reorder' ? [lesson(a)] : lesson(a) });
      await page.flush();
      assert.equal(page.updatesAfterDispose(), 0);
    });
  }
}

for (const action of ['delete', 'reorder'] as const) {
  it('keeps an old ' + action + ' error out of a new same-course editor', async t => {
    const page = await host('TEACHER'); t.after(page.dispose);
    const pending = deferred<any>();
    page.api.deleteLesson = () => pending.promise; page.api.reorderLessons = () => pending.promise;
    page.titled(action === 'delete' ? 'حذف الدرس' : 'تحريك لأسفل').props.onClick();
    page.button('إضافة درس').props.onClick(); fill(page, 'NEW-SAME-COURSE', 'NEW-CONTENT');
    pending.reject(new Error('PRIVATE_OLD_OPERATION')); await page.flush();
    assert.ok(!page.controls().some(node => node.props.role === 'alert'));
    assert.equal(field(page, 'title').props.value, 'NEW-SAME-COURSE');
    assert.equal(field(page, 'content').props.value, 'NEW-CONTENT');
  });
}
it('keeps the latest active lesson when a failed reorder reloads the list', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  const pending = deferred<any>(); page.api.reorderLessons = () => pending.promise;
  page.titled('تحريك لأسفل').props.onClick();
  page.button('LESSON-course-a-2').props.onClick();
  pending.reject(new Error('REORDER_FAILED')); await page.flush();
  const heading = page.controls().find(node => node.type === 'h3' && renderToStaticMarkup(node).includes('LESSON-'));
  assert.ok(heading);
  assert.match(renderToStaticMarkup(heading), /LESSON-course-a-2/);
});
it('keeps the latest active lesson when deleting a different lesson completes', async t => {
  const page = await host('TEACHER', { getLessons: async () => ({ data: [lesson(a),lesson(a,'-2'),lesson(a,'-3')] }) });
  t.after(page.dispose);
  const pending = deferred<any>(); page.api.deleteLesson = () => pending.promise;
  page.titled('حذف الدرس',2).props.onClick();
  page.button('LESSON-course-a-2').props.onClick();
  page.api.getLessons = async () => ({ data: [lesson(a),lesson(a,'-2')] });
  pending.resolve({ data: {} }); await page.flush();
  const heading = page.controls().find(node => node.type === 'h3' && renderToStaticMarkup(node).includes('LESSON-'));
  assert.ok(heading);
  assert.match(renderToStaticMarkup(heading), /LESSON-course-a-2/);
});
