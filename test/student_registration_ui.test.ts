import { promiseResult } from './helpers/promiseResult.ts';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { statelessChild } from './helpers/statelessChild.ts';

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    return [child, ...elements(statelessChild(child, ['StudentRegistrationFields']))];
  });
}

// Execute the real page and handlers, replacing only API/auth boundaries and hook scheduling.
type RegistrationPayload = Record<string, string | boolean>;

const host = async (registerStudent: (data: RegistrationPayload) => Promise<unknown>) => {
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
    registerStudent,
    getStudents: async () => ({ success: true, data: [] }),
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
    controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes('تسجيل طالب جديد'))!.props.onClick();
    render();
  };
  const select = (optionLabel: string) => controls().find(node => node.type === 'select' &&
    elements(node.props.children).some(option => option.type === 'option' && option.props.children === optionLabel))!;
  open();
  for (const [placeholder, value] of [
    ['مثال: طارق زياد الغامدي', 'Fixture Student'],
    ['tariq@school.edu.sa', 'student@example.test'],
    ['10XXXXXXXX', 'FIXTURE-001'],
    ['مثال: زياد الغامدي (الأب)', 'Fixture Guardian'],
    ['+96650XXXXXXX', '000000000'],
  ]) {
    change(controls().find(node => node.type === 'input' && node.props.placeholder === placeholder)!, value);
  }
  return {
    controls, form, open, render, select, change,
    html: () => renderToStaticMarkup(React.createElement(React.Fragment, null, render())),
    submit: () => form()!.props.onSubmit({ preventDefault() {} }),
    dispose: () => { for (const dispose of cleanup.values()) dispose(); },
  };
};

it('disables the year for placement later, clears a previous year and submits a valid unplaced payload', async t => {
  let payload: RegistrationPayload | undefined;
  const page = await host(data => promiseResult(() => { payload = data; return { success: true, data: { student: {} }, setupDelivery: 'SENT' }; }));
  t.after(page.dispose);
  assert.equal(page.select('العام الحالي الافتراضي').props.disabled, true);
  page.change(page.select('تسكين لاحقاً'), 'class-a');
  assert.equal(page.select('العام الحالي الافتراضي').props.disabled, false);
  page.change(page.select('العام الحالي الافتراضي'), 'year-a');
  page.change(page.select('تسكين لاحقاً'), '');
  assert.equal(page.select('العام الحالي الافتراضي').props.value, '');
  assert.equal(page.select('العام الحالي الافتراضي').props.disabled, true);
  await page.submit();
  assert.ok(payload, 'registration payload must be submitted');
  assert.equal(payload.classroomId, '');
  assert.equal(payload.academicYearId, '');
  assert.equal(page.form(), undefined);
});

it('retains an explicit year when a classroom is selected', async t => {
  let payload: RegistrationPayload | undefined;
  const page = await host(data => promiseResult(() => { payload = data; return { success: true, data: { student: {} } }; }));
  t.after(page.dispose);
  page.change(page.select('تسكين لاحقاً'), 'class-a');
  page.change(page.select('العام الحالي الافتراضي'), 'year-a');
  await page.submit();
  assert.ok(payload, 'registration payload must be submitted');
  assert.equal(payload.classroomId, 'class-a');
  assert.equal(payload.academicYearId, 'year-a');
});

it('preserves all entered registration fields and required controls in the submitted payload', async t => {
  let payload: RegistrationPayload | undefined;
  const page = await host(data => promiseResult(() => { payload = data; return { success: true, data: { student: {} } }; }));
  t.after(page.dispose);
  const input = (attribute: 'type' | 'placeholder' | 'id', value: string) => {
    const control = page.controls().find(node => node.type === 'input' && node.props[attribute] === value);
    assert.ok(control, `registration input must exist: ${attribute}=${value}`);
    return control;
  };
  assert.equal(page.controls().filter(node => node.type === 'input' && node.props.required).length, 6);
  page.change(input('type', 'date'), '2013-05-12');
  page.change(page.select('أنثى'), 'FEMALE');
  page.change(page.select('غير محددة'), 'AB+');
  page.change(page.select('ولي أمر / وصي'), 'GUARDIAN');
  page.change(input('placeholder', 'لا توجد'), 'Synthetic health note');
  page.change(input('placeholder', 'حساسية الفول السوداني...'), 'Synthetic allergy note');
  input('id', 'giftedCheck').props.onChange({ target: { checked: true } });
  page.render();
  page.change(page.select('تسكين لاحقاً'), 'class-a');
  page.change(page.select('العام الحالي الافتراضي'), 'year-a');
  await page.submit();
  assert.deepEqual(payload, {
    fullName: 'Fixture Student', email: 'student@example.test', nationalId: 'FIXTURE-001',
    dateOfBirth: '2013-05-12', gender: 'FEMALE', bloodType: 'AB+', nationality: '', phone: '',
    emergencyContactName: 'Fixture Guardian', emergencyContactPhone: '000000000',
    emergencyContactRelationship: 'GUARDIAN', medicalConditions: 'Synthetic health note',
    allergies: 'Synthetic allergy note', specialDietaryNeeds: '', previousSchool: '',
    giftedProgram: true, classroomId: 'class-a', academicYearId: 'year-a',
  });
});

it('blocks repeated submissions before rerender and protects the pending form from closing or editing', async t => {
  let calls = 0;
  let release!: (value: any) => void;
  const pending = new Promise(resolve => { release = resolve; });
  const page = await host(async () => { calls++; return pending; });
  t.after(page.dispose);
  const submit = page.form()!.props.onSubmit;
  const first = submit({ preventDefault() {} });
  const second = submit({ preventDefault() {} });
  try {
    assert.equal(calls, 1, 'repeated clicks must not create duplicate students or invitations');
    assert.equal(elements(page.form()!.props.children).find(node => node.type === 'fieldset')?.props.disabled, true);
    assert.equal(page.controls().find(node => node.type === 'button' && node.props.type === 'submit')!.props.disabled, true);
    assert.equal(page.controls().find(node => node.props['aria-label'] === 'إغلاق تسجيل الطالب')?.props.disabled, true);
  } finally {
    release({ success: true, data: { student: {} }, setupDelivery: 'SENT' });
    await Promise.all([first, second]);
  }
  assert.equal(page.form(), undefined);
  page.open();
  assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'email')!.props.value, '');
  assert.equal(page.controls().find(node => node.type === 'button' && node.props.type === 'submit')!.props.disabled, false);
});

for (const [code, message] of [
  ['EMAIL_EXISTS', 'البريد'],
  ['NATIONAL_ID_EXISTS', 'الهوية'],
  ['INVALID_CLASSROOM', 'الشعبة'],
  ['INVALID_ACADEMIC_YEAR', 'العام الدراسي'],
  ['الشعبة غير صالحة في هذه المدرسة.', 'الشعبة'],
  ['العام الدراسي غير صالح في هذه المدرسة.', 'العام الدراسي'],
]) {
  it(`shows an actionable ${code} error inside the form and preserves entered data`, async t => {
    const page = await host(async () => { throw new Error(code); });
    t.after(page.dispose);
    await page.submit();
    const alert = elements(page.form()!.props.children).find(node => node.props.role === 'alert');
    assert.ok(alert, 'error must be inside the still-open registration modal');
    assert.match(renderToStaticMarkup(alert), new RegExp(message));
    if (/^[A-Z_]+$/.test(code)) assert.doesNotMatch(renderToStaticMarkup(alert), new RegExp(code));
    assert.equal(page.controls().find(node => node.type === 'input' && node.props.type === 'email')!.props.value, 'student@example.test');
    assert.equal(page.controls().find(node => node.type === 'button' && node.props.type === 'submit')!.props.disabled, false);
  });
}

it('allows deliberate retry after failure and distinguishes an invitation from completed student registration', async t => {
  let calls = 0;
  const page = await host(async () => {
    if (++calls === 1) throw new TypeError('Failed to fetch');
    return { success: true, data: { status: 'INVITED' } };
  });
  t.after(page.dispose);
  await page.submit();
  assert.ok(elements(page.form()!.props.children).some(node => node.props.role === 'alert'));
  await page.submit();
  assert.equal(calls, 2);
  assert.equal(page.form(), undefined);
  assert.match(page.html(), /أُنشئت دعوة للحساب الموجود/);
  page.open();
  assert.ok(!elements(page.form()!.props.children).some(node => node.props.role === 'alert'), 'stale registration errors must be cleared when reopened');
});
