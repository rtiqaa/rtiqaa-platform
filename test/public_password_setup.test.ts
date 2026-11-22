import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parsePlatformRoute, setIntendedDestination, getIntendedDestination } from '../src/platform/router/platformRouter';

it('parses public setup/reset aliases and retains their query tokens', () => {
  for (const page of ['setup-account', 'reset-password']) {
    const route = parsePlatformRoute({ pathname: `/platform/${page}`, hash: '', search: '?token=owner%2Bsecret&tenant=school' });
    assert.equal(route.page, page);
    assert.equal(route.query.token, 'owner+secret');
  }
});

it('never saves or restores setup/reset URLs as post-login destinations', () => {
  const previousWindow = globalThis.window;
  const previousStorage = globalThis.sessionStorage;
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) }, configurable: true, writable: true });
  try {
    for (const path of ['/platform/setup-account?token=secret', '/platform/reset-password?token=secret', '/#platform/setup-account?token=secret', '/app/reset-password?token=secret']) {
      values.clear();
      setIntendedDestination(path);
      assert.equal(getIntendedDestination(), null);
      values.set('rtiqa_intended_path', path);
      assert.equal(getIntendedDestination(), null);
      assert.equal(values.size, 0);
    }
    setIntendedDestination('/platform/courses');
    assert.equal(getIntendedDestination(), '/platform/courses');
  } finally {
    if (previousWindow === undefined) delete (globalThis as any).window;
    else globalThis.window = previousWindow;
    if (previousStorage === undefined) delete (globalThis as any).sessionStorage;
    else Object.defineProperty(globalThis, 'sessionStorage', { value: previousStorage, configurable: true, writable: true });
  }
});

async function renderPasswordPage(mode: 'setup' | 'reset', token = 'test-only-token') {
  const result = await build({ entryPoints: ['src/platform/pages/PasswordSetupPage.tsx'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', plugins: [{ name: 'isolated-password-api', setup(builder) { builder.onResolve({ filter: /services\/api/ }, () => ({ path: 'api', namespace: 'fixture' })); builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const platformApi = { resetPassword: async () => ({ success: true }) };' })); } }] });
  const module = { exports: {} as { PasswordSetupPage: React.ComponentType<{ mode: string; token: string; onLogin: () => void }> } };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return renderToStaticMarkup(React.createElement(module.exports.PasswordSetupPage, { mode, token, onLogin() {} }));
}

it('public password form provides setup/reset copy and password confirmation without exposing the token', async () => {
  const html = await renderPasswordPage('setup');
  assert.match(html, /إعداد كلمة المرور/);
  assert.match(html, /تأكيد كلمة المرور/);
  assert.match(html, /autocomplete="new-password"/i);
  assert.doesNotMatch(html, /test-only-token/);
  assert.match(await renderPasswordPage('reset'), /إعادة تعيين كلمة المرور/);
});

it('a missing setup token shows an explicit recovery message and no password form', async () => {
  const html = await renderPasswordPage('setup', '');
  assert.match(html, /رابط إعداد الدخول غير مكتمل/);
  assert.doesNotMatch(html, /<form/);
});

it('platform root renders the setup form before session loading and authentication guards', async () => {
  const result = await build({
    entryPoints: ['src/platform/AppPlatform.tsx'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'public-root-fixtures', setup(builder) {
      builder.onResolve({ filter: /PlatformAuthContext|usePlatformRouter|services\/api|\.\/pages\/|\.\/components\/PlatformLayout/ }, args => {
        if (args.path.includes('PasswordSetupPage')) return;
        return { path: args.path, namespace: 'fixture' };
      });
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
        if (args.path.includes('PlatformAuthContext')) return { contents: 'export const PlatformAuthProvider = ({children}) => children; export const usePlatformAuth = () => ({ isAuthenticated: false, isLoading: true });' };
        if (args.path.includes('usePlatformRouter')) return { contents: `export const usePlatformRouter = () => ({ currentPage: 'setup-account', query: {token:'test-only-token'}, navigate() {}, isAllowed() { return false; }, getIntendedDestination() { return null; }, clearIntendedDestination() {}, setIntendedDestination() {} });` };
        if (args.path.includes('services/api')) return { contents: 'export const platformApi = { resetPassword: async () => ({ success: true }) };' };
        return { contents: `export const ${args.path.split('/').pop()} = () => null;` };
      });
    } }],
  });
  const module = { exports: {} as { AppPlatform: React.ComponentType<{ onExitPlatform: () => void }> } };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  const html = renderToStaticMarkup(React.createElement(module.exports.AppPlatform, { onExitPlatform() {} }));
  assert.match(html, /إعداد كلمة المرور/);
  assert.match(html, /<form/);
});
