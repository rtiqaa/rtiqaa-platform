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
async function host(role = 'STUDENT', apiOverrides: Record<string, any> = {}, props: { initialAssignmentId?: string } = {}) {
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
  const module = { exports: {} as { AssignmentsPage: (props?: { initialAssignmentId?: string }) => React.ReactNode } };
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


function form(page: Awaited<ReturnType<typeof host>>) {
  const found = page.controls().find(node => node.type === 'form');
  assert.ok(found, 'a write form must be open');
  return found;
}
function modal(page: Awaited<ReturnType<typeof host>>) {
  const found = page.controls().find(node => typeof node.type === 'function' && node.type.name === 'Modal' && node.props.isOpen);
  assert.ok(found);
  return found;
}
function change(page: Awaited<ReturnType<typeof host>>, type: string, value: string) {
  const field = page.controls().find(node => node.type === 'input' && node.props.type === type);
  assert.ok(field);
  field.props.onChange({ target: { value } });
}
function course(page: Awaited<ReturnType<typeof host>>) {
  const field = page.controls().find(node => node.type === 'select' && node.props['aria-label'] === 'مقرر الواجب');
  assert.ok(field, 'creation must expose an explicit course field');
  return field;
}
function fillCreate(page: Awaited<ReturnType<typeof host>>) {
  change(page, 'text', 'Fixture assignment');
  change(page, 'datetime-local', '2027-05-10T12:30');
  course(page).props.onChange({ target: { value: 'course-b' } });
}

it('requires an explicit course and due date instead of silently using defaults', async t => {
  const page = await host('TEACHER');
  t.after(page.dispose);
  page.button('إنشاء واجب جديد').props.onClick();
  assert.equal(course(page).props.value, '');
  assert.equal(course(page).props.required, true);
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'datetime-local')!.props.value, '');
});

it('does not publish in the first course and sends the chosen course and entered date', async t => {
  const page = await host('TEACHER');
  t.after(page.dispose);
  const payloads: any[] = [];
  page.api.createAssignment = async (data: any) => { payloads.push(data); return { data: b }; };
  page.button('إنشاء واجب جديد').props.onClick();
  change(page, 'text', 'Fixture assignment');
  change(page, 'datetime-local', '2027-05-10T12:30');
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(payloads.length, 0);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  course(page).props.onChange({ target: { value: 'course-b' } });
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(payloads[0].courseId, 'course-b');
  assert.equal(payloads[0].dueDate, '2027-05-10T12:30');
});

it('preselects the active course filter when opening the create form', async t => {
  const page = await host('TEACHER');
  t.after(page.dispose);
  page.filter('course-a');
  await page.flush();
  page.button('إنشاء واجب جديد').props.onClick();
  assert.equal(course(page).props.value, 'course-a');
});

for (const mode of ['create', 'submit', 'grade'] as const) {
  it('guards pending ' + mode + ' saves and retains input for retry after failure', async t => {
    const page = await host(mode === 'submit' ? 'STUDENT' : 'TEACHER');
    t.after(page.dispose);
    let calls = 0;
    let release!: () => void;
    let fail = false;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const save = async () => {
      calls++;
      await pending;
      if (fail) throw new Error('PRIVATE_WRITE_ERROR');
      return { data: b };
    };
    page.api.createAssignment = save;
    page.api.submitAssignment = save;
    page.api.gradeSubmission = save;
    if (mode === 'create') {
      page.button('إنشاء واجب جديد').props.onClick();
      fillCreate(page);
    } else if (mode === 'submit') {
      page.button('تسليم الواجب الآن').props.onClick();
      page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'Fixture answer' } });
    } else {
      page.button('تقييم').props.onClick();
      change(page, 'number', '7');
    }
    const submit = form(page).props.onSubmit;
    const first = submit({ preventDefault() {} });
    const second = submit({ preventDefault() {} });
    try {
      assert.equal(calls, 1);
      assert.equal(modal(page).props.isBusy, true);
      assert.equal(elements(form(page).props.children).find(node => node.type === 'fieldset')?.props.disabled, true);
      assert.equal(page.controls().find(node => node.type === 'button' && node.props.type === 'submit')?.props.disabled, true);
      modal(page).props.onClose();
      page.button('إلغاء').props.onClick();
      assert.ok(modal(page));
      fail = true;
    } finally {
      release();
      await Promise.all([first, second]);
    }
    const alert = page.controls().find(node => node.props.role === 'alert');
    assert.ok(alert, 'write failures must appear inside the open modal');
    assert.doesNotMatch(renderToStaticMarkup(alert), /PRIVATE_WRITE_ERROR/);
    assert.equal(modal(page).props.isBusy, false);
    if (mode === 'create') assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'text')!.props.value, 'Fixture assignment');
    if (mode === 'submit') assert.equal(page.controls().find(node => node.type === 'textarea')!.props.value, 'Fixture answer');
    if (mode === 'grade') assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')!.props.value, 7);
    fail = false;
    await form(page).props.onSubmit({ preventDefault() {} });
    assert.equal(calls, 2);
    assert.ok(!page.controls().some(node => node.type === 'form'));
  });
}

it('preserves an existing zero grade when opening and saving the grade form', async t => {
  const page = await host('TEACHER');
  t.after(page.dispose);
  page.api.getAssignmentById = async () => ({ data: { ...detail(a), submissions: [{ ...detail(a).submissions[0], score: 0 }] } });
  page.select(a);
  await page.flush();
  let score: number | undefined;
  page.api.gradeSubmission = async (_id: string, value: number) => { score = value; return { data: {} }; };
  page.button('تقييم').props.onClick();
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')!.props.value, 0);
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(score, 0);
});

it('keeps a cleared grade empty and prevents saving an unintended zero', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  let saves = 0;
  page.api.gradeSubmission = async () => { saves++; return { data: {} }; };
  page.button('تقييم').props.onClick();
  change(page, 'number', '');
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')!.props.value, '');
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(saves, 0);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
});

it('preserves feedback when the grade is cleared and accepts an explicitly entered zero on retry', async t => {
  const page = await host('TEACHER'); t.after(page.dispose);
  const saves: { score: number; feedback: string }[] = [];
  page.api.gradeSubmission = async (_id: string, score: number, feedback: string) => {
    saves.push({ score, feedback });
    return { data: {} };
  };
  page.button('تقييم').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'Keep this feedback' } });
  change(page, 'number', '');
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(saves.length, 0);
  assert.equal(page.controls().find(node => node.type === 'textarea')!.props.value, 'Keep this feedback');
  change(page, 'number', '0');
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.deepEqual(saves, [{ score: 0, feedback: 'Keep this feedback' }]);
});

it('rejects non-finite and out-of-range grades before the API call', async t => {
  const page = await host('TEACHER');
  t.after(page.dispose);
  let calls = 0;
  page.api.gradeSubmission = async () => { calls++; return { data: {} }; };
  page.button('تقييم').props.onClick();
  for (const value of ['NaN', '-1', '21']) {
    change(page, 'number', value);
    await form(page).props.onSubmit({ preventDefault() {} });
    assert.equal(calls, 0);
    assert.ok(page.controls().some(node => node.props.role === 'alert'));
  }
});

it('rejects whitespace-only student answers without an attachment', async t => {
  const page = await host();
  t.after(page.dispose);
  let calls = 0;
  page.api.submitAssignment = async () => { calls++; return { data: {} }; };
  page.button('تسليم الواجب الآن').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: '   ' } });
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(calls, 0);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
});

it('blocks all Modal dismissal while busy and preserves default dismissal', async () => {
  const events = new Map<string, (event: any) => void>();
  const windowFixture = { addEventListener: (name: string, fn: any) => events.set(name, fn), removeEventListener() {} };
  const documentFixture = { body: { style: { overflow: '' } } };
  const result = await build({
    entryPoints: ['src/platform/components/Modal.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'modal-effect-boundary', setup(builder) {
      builder.onResolve({ filter: /^modal-effect-boundary$/ }, () => ({ path: 'modal-effect-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('Modal.tsx') ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: "import React from 'react'; export default React; export const useEffect = require('modal-effect-boundary').useEffect;" }));
    } }],
  });
  const module = { exports: {} as { Modal: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', 'window', 'document', result.outputFiles[0].text)(
    (name: string) => name === 'modal-effect-boundary' ? { useEffect: (effect: () => unknown) => effect() } : nativeRequire(name),
    module, module.exports, windowFixture, documentFixture,
  );
  let closed = 0;
  const render = (isBusy?: boolean) => elements(module.exports.Modal({ isOpen: true, isBusy, onClose: () => { closed++; }, title: 'Fixture modal', children: null }));
  const busy = render(true);
  assert.equal(busy.find(node => node.type === 'button')!.props.disabled, true);
  busy.find(node => node.type === 'div' && node.props.className?.includes('bg-slate-950/80'))!.props.onClick();
  events.get('keydown')!({ key: 'Escape' });
  assert.equal(closed, 0);
  const normal = render();
  normal.find(node => node.type === 'button')!.props.onClick();
  normal.find(node => node.type === 'div' && node.props.className?.includes('bg-slate-950/80'))!.props.onClick();
  events.get('keydown')!({ key: 'Escape' });
  assert.equal(closed, 3);
});

async function realUploadDrop(api: Record<string, unknown>, props: Record<string, unknown> = {}) {
  const result = await build({
    entryPoints: ['src/platform/components/FileUploadZone.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'real-upload-boundary', setup(builder) {
      builder.onResolve({ filter: /^real-upload-boundary$/ }, () => ({ path: 'real-upload-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('FileUploadZone.tsx') ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'api'
        ? "export const platformApi = require('real-upload-boundary').api;"
        : "import React from 'react'; export default React; export const useState = initial => [initial, () => {}]; export const useRef = initial => ({current:initial});" }));
    } }],
  });
  const module = { exports: {} as { FileUploadZone: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'real-upload-boundary' ? { api } : nativeRequire(name),
    module, module.exports,
  );
  const nodes = elements(module.exports.FileUploadZone({
    resourceType: 'assignment_attachment', resourceId: 'fixture', onUploadSuccess() {}, ...props,
  }));
  return nodes.find(node => node.type === 'div' && node.props.onDrop)!.props.onDrop;
}

function solutionUpload(page: Awaited<ReturnType<typeof host>>) {
  const upload = page.controls().find(node => typeof node.type === 'function' && node.type.name === 'FileUploadZone');
  assert.ok(upload);
  return upload;
}

const solutionFile = { name: 'solution.pdf', size: 8, type: 'application/pdf' } as File;

it('uploads the chosen solution before saving and shows submission and grade after fresh page loads', async t => {
  let submission: any = null;
  const calls: string[] = [];
  const pending = deferred<any>();
  const api = {
    getAssignments: async () => ({ data: [{ ...b, mySubmission: submission }] }),
    getAssignmentById: async () => ({ data: { ...b, mySubmission: submission, submissions: submission ? [submission] : [] } }),
    uploadFileToStorage: async () => { calls.push('upload'); return pending.promise; },
    submitAssignment: async (id: string, text: string, attachment: string) => {
      assert.equal(id, b.id);
      calls.push('submit');
      submission = { id: 'saved-submission', assignmentId: id, studentName: 'Fixture student', submissionText: text,
        fileAttachmentUrl: attachment, submittedAt: '2026-10-29T12:00:00Z' };
      return { data: submission };
    },
    gradeSubmission: async (id: string, score: number, feedback: string) => {
      assert.equal(id, submission.id);
      submission = { ...submission, score, teacherFeedback: feedback };
      return { data: submission };
    },
  };
  const student = await host('STUDENT', api, { initialAssignmentId: b.id });
  t.after(student.dispose);
  student.button('تسليم الواجب الآن').props.onClick();
  student.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'Steps in my answer' } });
  const upload = solutionUpload(student);
  const drop = await realUploadDrop({ uploadFileToStorage: async () => { throw new Error('must wait for confirmation'); } }, upload.props);
  drop({ preventDefault() {}, dataTransfer: { files: [solutionFile] } });
  await student.flush();
  assert.deepEqual(calls, []);
  const submit = form(student).props.onSubmit;
  const saving = submit({ preventDefault() {} });
  await submit({ preventDefault() {} });
  await student.flush();
  assert.deepEqual(calls, ['upload']);
  assert.equal(student.controls().find(node => node.type === 'button' && node.props.type === 'submit')!.props.disabled, true);
  pending.resolve({ id: 'solution-object' });
  await saving;
  await student.flush();
  assert.deepEqual(calls, ['upload', 'submit']);
  assert.match(student.html(), /إجابتك المسلّمة|Steps in my answer/);
  student.dispose();
  const reloaded = await host('STUDENT', api, { initialAssignmentId: b.id }); t.after(reloaded.dispose);
  assert.match(reloaded.html(), /إجابتك المسلّمة/);
  assert.match(reloaded.html(), /Steps in my answer|تحميل ملف التسليم/);
  assert.equal(submission.fileAttachmentUrl, '/api/v1/storage/download-url/solution-object');
  reloaded.dispose();
  const teacher = await host('TEACHER', api, { initialAssignmentId: b.id }); t.after(teacher.dispose);
  teacher.button('تقييم').props.onClick();
  change(teacher, 'number', '0');
  teacher.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'Please revise' } });
  await form(teacher).props.onSubmit({ preventDefault() {} });
  await teacher.flush();
  teacher.dispose();
  const graded = await host('STUDENT', api, { initialAssignmentId: b.id }); t.after(graded.dispose);
  assert.match(graded.html(), /0 \/ 20/);
  assert.match(graded.html(), /Please revise/);
});

it('preserves answer and selected file after upload failure without submitting a partial solution', async t => {
  const page = await host(); t.after(page.dispose);
  let submissions = 0;
  page.api.uploadFileToStorage = async () => { throw new Error('PRIVATE_STORAGE_ERROR'); };
  page.api.submitAssignment = async () => { submissions++; return { data: {} }; };
  page.button('تسليم الواجب الآن').props.onClick();
  page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'Keep my answer' } });
  solutionUpload(page).props.onFileSelect(solutionFile);
  await form(page).props.onSubmit({ preventDefault() {} });
  await page.flush();
  assert.equal(submissions, 0);
  assert.match(page.html(), /تعذر تسليم الواجب/);
  assert.doesNotMatch(page.html(), /PRIVATE_STORAGE_ERROR/);
  assert.equal(page.controls().find(node => node.type === 'textarea')!.props.value, 'Keep my answer');
  assert.equal(solutionUpload(page).props.selectedFile, solutionFile);
  page.api.uploadFileToStorage = async () => ({ id: 'retried-object' });
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(submissions, 1);
});

it('reuses a completed upload when submission saving fails and the student retries', async t => {
  const page = await host(); t.after(page.dispose);
  let uploads = 0;
  let saves = 0;
  page.api.uploadFileToStorage = async () => { uploads++; return { id: 'saved-object' }; };
  page.api.submitAssignment = async (_id: string, _text: string, url: string) => {
    assert.equal(url, '/api/v1/storage/download-url/saved-object');
    if (++saves === 1) throw new Error('NETWORK_ERROR');
    return { data: {} };
  };
  page.button('تسليم الواجب الآن').props.onClick();
  solutionUpload(page).props.onFileSelect(solutionFile);
  await form(page).props.onSubmit({ preventDefault() {} });
  await page.flush();
  assert.equal(solutionUpload(page).props.initialStorageObject.id, 'saved-object');
  await form(page).props.onSubmit({ preventDefault() {} });
  assert.equal(uploads, 1);
  assert.equal(saves, 2);
});

it('does not save an old assignment when the student changes selection while its file uploads', async t => {
  const page = await host(); t.after(page.dispose);
  const pending = deferred<any>();
  let saves = 0;
  page.api.uploadFileToStorage = () => pending.promise;
  page.api.submitAssignment = async () => { saves++; return { data: {} }; };
  page.button('تسليم الواجب الآن').props.onClick();
  solutionUpload(page).props.onFileSelect(solutionFile);
  const saving = form(page).props.onSubmit({ preventDefault() {} });
  page.filter('course-b');
  await page.flush();
  pending.resolve({ id: 'old-object' });
  await saving;
  assert.equal(saves, 0);
  assert.match(page.html(), /DETAIL-assignment-b/);
});

for (const mode of ['create', 'submit'] as const) {
  it('blocks real upload drops during pending ' + mode + ' and allows drops after failure', async t => {
    const page = await host(mode === 'create' ? 'TEACHER' : 'STUDENT');
    t.after(page.dispose);
    let uploads = 0;
    const drop = await realUploadDrop({
      uploadFileToStorage: async () => { uploads++; return { id: 'file-fixture' }; },
    });
    let reject!: (error: Error) => void;
    const pending = new Promise((_, fail) => { reject = fail; });
    page.api.createAssignment = () => pending;
    page.api.submitAssignment = () => pending;
    if (mode === 'create') {
      page.button('إنشاء واجب جديد').props.onClick();
      fillCreate(page);
    } else {
      page.button('تسليم الواجب الآن').props.onClick();
      page.controls().find(node => node.type === 'textarea')!.props.onChange({ target: { value: 'Answer' } });
    }
    // Capture before the request: the synchronous ref must also close the pre-render gap.
    const fieldset = page.controls().find(node => node.type === 'fieldset')!;
    const capture = fieldset.props.onDropCapture;
    assert.equal(typeof capture, 'function');
    const dispatchDrop = () => {
      let stopped = false;
      let prevented = false;
      const event = {
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; },
        dataTransfer: { files: [{ name: 'fixture.pdf', size: 8 }] },
      };
      capture(event);
      if (!stopped) drop(event);
      return { stopped, prevented };
    };
    const saving = form(page).props.onSubmit({ preventDefault() {} });
    try {
      assert.deepEqual(dispatchDrop(), { stopped: true, prevented: true });
      assert.equal(uploads, 0);
    } finally {
      reject(new Error('WRITE_FAILED'));
      await saving;
    }
    assert.equal(dispatchDrop().stopped, false);
    assert.equal(uploads, 1);
  });
}

it('keeps the pending grade draft when another submission opener is activated', async t => {
  const page = await host('TEACHER');
  t.after(page.dispose);
  page.api.getAssignmentById = async () => ({ data: { ...detail(a), submissions: [
    detail(a).submissions[0],
    { ...detail(a).submissions[0], id: 'second-submission', studentName: 'SECOND-LEARNER', score: 3 },
  ] } });
  page.select(a);
  await page.flush();
  page.button('تقييم').props.onClick();
  change(page, 'number', '7');
  const pending = deferred<any>();
  page.api.gradeSubmission = () => pending.promise;
  const saving = form(page).props.onSubmit({ preventDefault() {} });
  try {
    const other = page.controls().filter(node => node.type === 'button' && renderToStaticMarkup(node).includes('تقييم'))[1];
    assert.ok(other);
    other.props.onClick();
    assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'number')!.props.value, 7);
    assert.doesNotMatch(modal(page).props.title, /SECOND-LEARNER/);
  } finally {
    pending.resolve({ data: {} });
    await saving;
  }
});
