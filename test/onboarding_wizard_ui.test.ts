import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';

type RegistrationPayload = { countryCode: string; password?: string; [key: string]: unknown };
type ControlProps = {
  children?: React.ReactNode;
  value?: string;
  disabled?: boolean;
  onChange?: (event: { target: { value: string } }) => void;
  onClick?: () => void | Promise<void>;
};
type Element = React.ReactElement<ControlProps>;

function elements(node: React.ReactNode): Element[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<ControlProps>(child)) return [];
    return [child, ...elements(child.props.children)];
  });
}

for (const authenticated of [false, true]) it(`real wizard identity-only registration and failure retention (${authenticated ? 'authenticated' : 'visitor'})`, async () => {
  // Execute the real component and its event handlers with a deterministic hook
  // host; replace only auth/network and hook scheduling, never the wizard itself.
  const states: unknown[] = [];
  let cursor = 0;
  const calls: RegistrationPayload[] = [];
  let successCalls = 0;
  let fail = true;
  const boundary = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], (value: unknown) => {
        states[index] = typeof value === 'function' ? value(states[index]) : value;
      }];
    },
    // Schedule renders deterministically; the wizard itself is never mocked.
    useEffect() {},
    auth: {
      user: authenticated ? { id: 'existing', fullName: 'Existing User', email: 'existing@example.test', memberships: [] } : null,
      async registerSchool(data: RegistrationPayload) { calls.push(data); if (fail) throw new Error("Server fixture error"); },
      async joinSchool() {},
      async switchMembership() {},
      async logout() {},
    },
  };
  const result = await build({
    entryPoints: ['src/platform/pages/OnboardingWizardPage.tsx'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    plugins: [{
      name: 'wizard-test-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^wizard-test-boundary$/ }, () => ({ path: 'wizard-test-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('OnboardingWizardPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' }
          : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('wizard-test-boundary').auth;"
          : "import React from 'react'; export default React; export const { useState, useEffect } = require('wizard-test-boundary');" }));
      },
    }],
  });

  it('onboarding timezone and institution language controls have associated labels', () => {
    const page = readFileSync('src/platform/pages/OnboardingWizardPage.tsx', 'utf8');
    assert.match(page, /<label htmlFor="organization-timezone"/);
    assert.match(page, /id="organization-timezone"/);
    assert.match(page, /<label htmlFor="organization-locale"/);
    assert.match(page, /id="organization-locale"/);
  });
  const module = { exports: {} as { OnboardingWizardPage: (props: { onBackToLogin: () => void; onSuccess: () => void }) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'wizard-test-boundary' ? boundary : nativeRequire(name), module, module.exports,
  );
  const render = () => {
    cursor = 0;
    return module.exports.OnboardingWizardPage({ onBackToLogin() {}, onSuccess() { successCalls++; } });
  };
  let tree = render();
  const field = (label: string) => {
    const container = elements(tree).find(element => React.Children.toArray(element.props.children).some(child =>
      React.isValidElement<ControlProps>(child) && child.type === 'label' && renderToStaticMarkup(child).includes(label)));
    assert.ok(container, `Missing field label: ${label}`);
    const control = elements(container.props.children).find(element => element.type === 'input' || element.type === 'select');
    assert.ok(control?.props.onChange, `Missing field control: ${label}`);
    return control;
  };
  const change = (label: string, value: string) => {
    field(label).props.onChange!({ target: { value } });
    tree = render();
    assert.equal(field(label).props.value, value);
  };
  const click = async (text: string) => {
    const button = elements(tree).find(element => element.type === 'button' && renderToStaticMarkup(element).includes(text));
    assert.ok(button?.props.onClick, `Missing button: ${text}`);
    assert.ok(!button.props.disabled);
    await button.props.onClick();
    tree = render();
  };
  const initial = renderToStaticMarkup(React.createElement(React.Fragment, null, tree));
  assert.equal(initial.includes('تسجيل الخروج'), authenticated);
  if (!authenticated) {
    assert.match(initial, /تسجيل الدخول \/ إنشاء حساب رتقاء/);
    assert.ok(!elements(tree).some(e => e.type === 'input'));
    assert.equal(calls.length, 0);
    return;
  }
  assert.ok(!elements(tree).some(e => e.type === 'input' && renderToStaticMarkup(e).includes('type="password"')));
  change('اسم المدرسة / المؤسسة', 'مدرسة اختبار اليمن');
  change('المعرف السحابي', 'wizard-yemen-test');
  const country = field('الدولة');
  assert.ok(elements(country.props.children).some(option => option.type === 'option' && option.props.value === 'YE'));
  assert.ok(elements(country.props.children).some(option => option.type === 'option' && option.props.value === 'US'),
    'A global organization creator must not be limited to regional countries');
  change('الدولة', 'YE');
  assert.equal(field('المنطقة الزمنية').props.value, 'Asia/Aden');
  await click('التالي: مراجعة الإطلاق');
  assert.ok(!renderToStaticMarkup(React.createElement(React.Fragment, null, tree)).includes('العام الدراسي'));
  await click('تأكيد إنشاء المؤسسة');
  assert.equal(successCalls, 0);
  assert.match(renderToStaticMarkup(React.createElement(React.Fragment, null, tree)), /Server fixture error/);
  await click('السابق');
  assert.equal(field('اسم المدرسة / المؤسسة').props.value, 'مدرسة اختبار اليمن');
  assert.equal(field('المعرف السحابي').props.value, 'wizard-yemen-test');
  assert.equal(field('الدولة').props.value, 'YE');
  assert.equal(field('المنطقة الزمنية').props.value, 'Asia/Aden');
  await click('التالي: مراجعة الإطلاق');
  fail = false;
  await click('تأكيد إنشاء المؤسسة');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].countryCode, 'YE');
  assert.equal(calls[1].timezone, 'Asia/Aden');
  assert.equal(calls[1].locale, 'ar');
  for (const key of ['password', 'adminName', 'adminEmail']) assert.ok(!(key in calls[1]), key);
  for (const key of ['academicYearName', 'gradeName', 'classroomName', 'subjectName']) assert.ok(!(key in calls[1]), key);
  assert.equal(successCalls, 1);
});
