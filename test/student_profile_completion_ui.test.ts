import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    return [child, ...elements((child as React.ReactElement<{ children?: React.ReactNode }>).props.children)];
  });
}

// Execute the existing editor and handlers; only API/auth and hook scheduling are fixtures.
async function host(updateStudentProfile: (id: string, data: any) => Promise<any>, hasRecord = false) {
  const record = hasRecord ? {
    id: 'record-a', nationalId: 'EXISTING-ID', dateOfBirth: '2012-02-10',
    gender: 'FEMALE', emergencyContactName: 'Existing Guardian', emergencyContactPhone: '000000001',
  } : undefined;
  const student = { fullName: 'Fixture Student', email: 'student@example.test',
    role: 'STUDENT', isActive: true, status: 'ACTIVE', classroomId: 'class-a', ...record, id: 'student-a', record };
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  const cleanup = new Map<number, () => void>();
  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: unknown) => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
        dirty = true;
      }];
    },
    useRef(current: unknown) {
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
  const api = {
    updateStudentProfile,
    getStudents: async () => ({ success: true, data: [student] }),
    getClassrooms: async () => ({ data: [{ id: 'class-a', name: 'Class A' }] }),
    getGradeLevels: async () => ({ data: [] }),
    getAcademicYears: async () => ({ data: [{ id: 'year-a', name: '2026-2027' }] }),
  };
  const result = await build({
    entryPoints: ['src/platform/pages/StudentsPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'student-registration-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^student-registration-boundary$/ }, () => ({ path: 'student-registration-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('StudentsPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => ({user:{id:'admin',role:'ORG_ADMIN'},organization:{id:'school-a'}});"
          : args.path === 'api'
          ? "export const platformApi = require('student-registration-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('student-registration-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { StudentsPage: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'student-registration-boundary' ? { api, hooks } : nativeRequire(name),
    module, module.exports,
  );
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 6; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.StudentsPage();
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Student page hooks did not settle');
  };
  const controls = () => elements(render());
  const form = () => controls().find(node => node.type === 'form');
  const change = (node: React.ReactElement<any>, value: string) => {
    node.props.onChange({ target: { value } });
    render();
  };
  render();
  await new Promise<void>(resolve => setImmediate(resolve));
  render();
  const open = () => {
    controls().find(node => node.type === 'button' && /تعديل بيانات الطالب|استكمال سجل الطالب/.test(node.props.title || ''))!.props.onClick();
    render();
  };
  const field = (label: string) => {
    const group = controls().find(node => node.type === 'div' &&
      React.Children.toArray(node.props.children).some(child => React.isValidElement<any>(child) &&
        child.type === 'label' && renderToStaticMarkup(child).includes(label)));
    assert.ok(group, 'missing field: ' + label);
    const input = elements(group.props.children).find(node => node.type === 'input' || node.type === 'select');
    assert.ok(input, 'missing input: ' + label);
    return input;
  };
  const fill = () => {
    for (const [label, value] of [
      ['رقم الهوية', 'REAL-FIXTURE-ID'], ['تاريخ الميلاد', '2013-05-14'], ['الجنس', 'FEMALE'],
      ['اسم جهة الطوارئ', 'Fixture Guardian'], ['رقم الهاتف للطوارئ', '000000002'],
    ]) change(field(label), value);
  };
  open();
  return {
    controls, form, open, render, field, fill, change,
    html: () => renderToStaticMarkup(React.createElement(React.Fragment, null, render())),
    submit: () => form()!.props.onSubmit({ preventDefault() {} }),
    dispose: () => { for (const dispose of cleanup.values()) dispose(); },
  };
}


it('asks for real missing SIS data instead of inventing birth date or gender', async t => {
  const page = await host(async () => ({ success: true }));
  t.after(page.dispose);
  assert.equal(page.field('تاريخ الميلاد').props.value, '');
  assert.equal(page.field('الجنس').props.value, '');
  for (const label of ['رقم الهوية', 'تاريخ الميلاد', 'الجنس', 'اسم جهة الطوارئ', 'رقم الهاتف للطوارئ']) {
    assert.equal(page.field(label).props.required, true, label + ' is required for first SIS record');
  }
  assert.match(page.html(), /استكمال السجل/);
});

it('includes an unchanged invited membership classroom when completing the first SIS record', async t => {
  let payload: any;
  let target: string | undefined;
  const page = await host(async (id, data) => { target = id; payload = data; return { success: true }; });
  t.after(page.dispose);
  page.fill();
  await page.submit();
  assert.equal(target, 'student-a');
  assert.equal(payload.classroomId, 'class-a');
  assert.equal(payload.academicYearId, undefined);
  assert.equal(payload.dateOfBirth, '2013-05-14');
  assert.equal(payload.gender, 'FEMALE');
  assert.equal(payload.fullName, undefined);
  assert.equal(payload.phone, undefined);
  assert.equal(page.form(), undefined);
});

it('preserves an unchanged placement during normal edits to a complete record', async t => {
  let payload: any;
  const page = await host(async (_id, data) => { payload = data; return { success: true }; }, true);
  t.after(page.dispose);
  await page.submit();
  assert.equal(payload.classroomId, undefined);
  assert.equal(payload.academicYearId, undefined);
  assert.equal(payload.dateOfBirth, '2012-02-10');
  assert.equal(payload.gender, 'FEMALE');
  assert.equal(payload.fullName, undefined);
});

it('submits the selected year with the classroom when the first record is completed', async t => {
  let payload: any;
  const page = await host(async (_id, data) => { payload = data; return { success: true }; });
  t.after(page.dispose);
  page.fill();
  page.change(page.field('عام الشعبة المحددة'), 'year-a');
  await page.submit();
  assert.equal(payload.classroomId, 'class-a');
  assert.equal(payload.academicYearId, 'year-a');
});

it('clears and disables year when completing a student without placement', async t => {
  let payload: any;
  const page = await host(async (_id, data) => { payload = data; return { success: true }; });
  t.after(page.dispose);
  page.fill();
  page.change(page.field('عام الشعبة المحددة'), 'year-a');
  page.change(page.field('الشعبة الدراسية'), '');
  assert.equal(page.field('عام الشعبة المحددة').props.disabled, true);
  assert.equal(page.field('عام الشعبة المحددة').props.value, '');
  await page.submit();
  assert.equal(payload.classroomId, '');
  assert.equal(payload.academicYearId, undefined);
});

it('blocks concurrent profile saves and protects the pending editor', async t => {
  let calls = 0;
  let release!: (value: any) => void;
  const pending = new Promise(resolve => { release = resolve; });
  const page = await host(async () => { calls++; return pending; });
  t.after(page.dispose);
  page.fill();
  const save = page.form()!.props.onSubmit;
  const first = save({ preventDefault() {} });
  const second = save({ preventDefault() {} });
  try {
    assert.equal(calls, 1);
    assert.equal(elements(page.form()!.props.children).find(node => node.type === 'fieldset')?.props.disabled, true);
    assert.equal(page.controls().find(node => node.type === 'button' && node.props.type === 'submit')?.props.disabled, true);
    assert.equal(page.controls().find(node => node.props['aria-label'] === 'إغلاق ملف الطالب')?.props.disabled, true);
  } finally {
    release({ success: true });
    await Promise.all([first, second]);
  }
  assert.equal(page.form(), undefined);
});

it('shows a safe error inside the editor, retains input and permits deliberate retry', async t => {
  let calls = 0;
  const page = await host(async () => {
    if (++calls === 1) throw new Error('STUDENT_RECORD_REQUIRED');
    return { success: true };
  });
  t.after(page.dispose);
  page.fill();
  await page.submit();
  const alert = elements(page.form()!.props.children).find(node => node.props.role === 'alert');
  assert.ok(alert, 'profile error must be visible inside the modal');
  assert.match(renderToStaticMarkup(alert), /بيانات|سجل/);
  assert.doesNotMatch(renderToStaticMarkup(alert), /STUDENT_RECORD_REQUIRED/);
  assert.equal(page.field('رقم الهوية').props.value, 'REAL-FIXTURE-ID');
  assert.equal(page.controls().find(node => node.type === 'button' && node.props.type === 'submit')?.props.disabled, false);
  await page.submit();
  assert.equal(calls, 2);
  assert.equal(page.form(), undefined);
  // Successful saves refresh the directory before a row can be opened again.
  await new Promise<void>(resolve => setImmediate(resolve));
  page.render();
  page.open();
  assert.ok(!elements(page.form()!.props.children).some(node => node.props.role === 'alert'));
});
