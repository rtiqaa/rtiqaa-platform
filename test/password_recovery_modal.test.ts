import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    return [child, ...elements((child as React.ReactElement<{ children?: React.ReactNode }>).props.children)];
  });
}

// Run the real component/events. Replace only auth and deterministic hook
// scheduling, following onboarding_wizard_ui.test.ts; no browser/network needed.
async function host(auth: object) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value: unknown) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; dirty = true; }];
    },
    useRef(current: unknown) {
      const index = cursor++;
      return slots[index] ||= { current };
    },
    useEffect(effect: () => void, deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((dep, i) => !Object.is(dep, slots[index][i]))) effects.push(effect);
      slots[index] = deps;
    },
  };
  const result = await build({ entryPoints: ['src/platform/components/auth/ForgotPasswordModal.tsx'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', plugins: [{
    name: 'recovery-boundaries', setup(builder) {
      builder.onResolve({ filter: /^recovery-test-boundary$/ }, () => ({ path: 'recovery-test-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('ForgotPasswordModal.tsx') ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
        ? "export const usePlatformAuth = () => require('recovery-test-boundary').auth;"
        : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('recovery-test-boundary').hooks;" }));
    },
  }] });
  const module = { exports: {} as { ForgotPasswordModal: (props: object) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)((name: string) => name === 'recovery-test-boundary' ? { auth, hooks } : nativeRequire(name), module, module.exports);
  let isOpen = true;
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 5; count++) {
      cursor = 0; dirty = false; effects = [];
      tree = module.exports.ForgotPasswordModal({ isOpen, onClose() { isOpen = false; } });
      for (const effect of effects) effect();
      if (!dirty) return tree;
    }
    throw new Error('Hook fixture did not settle');
  };
  render();
  return {
    render,
    html: () => renderToStaticMarkup(React.createElement(React.Fragment, null, render())),
    controls: () => elements(render()),
    email(value: string) { elements(render()).find(e => e.type === 'input' && e.props.type === 'email')!.props.onChange({ target: { value } }); render(); },
    submit() { const form = elements(render()).find(e => e.type === 'form'); assert.ok(form); return form.props.onSubmit({ preventDefault() {} }); },
    open(value: boolean) { isOpen = value; render(); },
  };
}

it('blocks duplicate requests while awaiting the recovery response and then directs the owner to email', async () => {
  let release!: (value: object) => void;
  let calls = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const modal = await host({ isLoading: false, forgotPassword: () => { calls++; return pending; } });
  modal.email('owner@example.test');
  const submit = modal.controls().find(e => e.type === 'form')!.props.onSubmit;
  const first = submit({ preventDefault() {} });
  const second = submit({ preventDefault() {} });
  try {
    assert.equal(calls, 1, 'a second click must not invalidate the first recovery link');
    assert.equal(modal.controls().find(e => e.type === 'button' && e.props.type === 'submit')!.props.disabled, true);
  } finally { release({}); await Promise.all([first, second]); }
  assert.match(modal.html(), /إذا كان البريد الإلكتروني مسجلاً/);
  assert.match(modal.html(), /أحدث رسالة/);
  assert.ok(!modal.controls().some(e => e.type === 'input'), 'production should use the email link, not ask for a raw token');
});

it('ignores a previous request completing after the modal is closed and reopened', async () => {
  let release!: (value: object) => void;
  const pending = new Promise(resolve => { release = resolve; });
  const modal = await host({ isLoading: false, forgotPassword: () => pending });
  modal.email('owner@example.test');
  const first = modal.submit();
  modal.open(false); modal.open(true);
  assert.equal(modal.controls().find(e => e.type === 'button' && e.props.type === 'submit')!.props.disabled, true);
  release({ devResetToken: 'stale-fixture-token' });
  await first;
  assert.ok(modal.controls().some(e => e.type === 'input' && e.props.type === 'email'));
  assert.doesNotMatch(modal.html(), /رمز الاختبار السريع/);
  modal.email('new-owner@example.test');
  assert.equal(modal.controls().find(e => e.type === 'button' && e.props.type === 'submit')!.props.disabled, false);
});

it('reopens on the request form instead of retaining the old reset step', async () => {
  const modal = await host({ isLoading: false, forgotPassword: async () => ({}) });
  modal.email('owner@example.test');
  await modal.submit();
  modal.open(false); modal.open(true);
  const input = modal.controls().find(e => e.type === 'input' && e.props.type === 'email');
  assert.ok(input, 'reopening must allow a fresh request');
  assert.equal(input.props.value, '');
});

it('retains the entered email after request failure and enables a deliberate retry', async () => {
  let fail = true;
  const modal = await host({ isLoading: false, forgotPassword: async () => { if (fail) throw new Error('Fixture network failure'); return {}; } });
  modal.email('owner@example.test');
  await modal.submit();
  assert.match(modal.html(), /Fixture network failure/);
  assert.equal(modal.controls().find(e => e.type === 'input' && e.props.type === 'email')!.props.value, 'owner@example.test');
  assert.equal(modal.controls().find(e => e.type === 'button' && e.props.type === 'submit')!.props.disabled, false);
  fail = false;
  await modal.submit();
  assert.match(modal.html(), /إذا كان البريد الإلكتروني مسجلاً/);
});

it('keeps the existing development-token reset form available only when the API supplies it', async () => {
  let resetToken = '';
  const modal = await host({ isLoading: false, forgotPassword: async () => ({ devResetToken: 'fixture-only-token' }), resetPassword: async (token: string) => { resetToken = token; } });
  modal.email('owner@example.test');
  await modal.submit();
  const fill = modal.controls().find(e => e.type === 'button' && renderToStaticMarkup(e).includes('تعبئة الرمز'));
  assert.ok(fill);
  fill.props.onClick();
  modal.controls().find(e => e.type === 'input' && e.props.type === 'password')!.props.onChange({ target: { value: 'FixturePassword2026!' } });
  await modal.submit();
  assert.equal(resetToken, 'fixture-only-token');
  assert.match(modal.html(), /تم تغيير كلمة المرور بنجاح/);
});
