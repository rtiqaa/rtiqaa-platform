import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parsePlatformRoute, setIntendedDestination, getIntendedDestination } from '../src/platform/router/platformRouter';

async function renderVerificationPage(token: string) {
  const result = await build({
    entryPoints: ['src/platform/pages/EmailVerificationPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'isolated-verification-api', setup(builder) {
      builder.onResolve({ filter: /services.api/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' },
        () => ({ contents: 'export const platformApi = { confirmEmailVerification: async () => ({ success: true }) };' }));
    } }],
  });
  const module = { exports: {} as { EmailVerificationPage: React.ComponentType<{ token: string; onLogin: () => void }> } };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports,
  );
  return renderToStaticMarkup(React.createElement(module.exports.EmailVerificationPage, { token, onLogin() {} }));
}

it('email verification only consumes a token after an explicit action and never renders it into the page', async () => {
  const markup = await renderVerificationPage('private-ownership-token');
  assert.match(markup, /تأكيد ملكية البريد الإلكتروني/);
  assert.match(markup, /تأكيد بريدي الإلكتروني/);
  assert.match(markup, /<button/);
  assert.doesNotMatch(markup, /private-ownership-token/);
  const source = readFileSync('src/platform/pages/EmailVerificationPage.tsx', 'utf8');
  assert.match(source, /onClick=\{\(\) => \{ void confirm\(\); \}\}/);
  assert.match(source, /await platformApi\.confirmEmailVerification\(token\)/);
  assert.match(source, /window\.history\.replaceState/);
  assert.match(source, /currentToken\.current === token/, 'ignore stale results after a second link is opened');
  assert.match(source, /inFlightToken\.current === token/, 'a previous link cannot block confirmation of a newer one');
  assert.match(source, /setState\(token \? 'ready' : 'missing'\)/, 'reset state on changed token');
  assert.doesNotMatch(source, /useEffect\(\(\) => \{\s*void confirm\(\)/);
});

it('a missing ownership token displays a recovery message without a confirm button', async () => {
  const markup = await renderVerificationPage('');
  assert.match(markup, /الرابط غير مكتمل/);
  assert.doesNotMatch(markup, /تأكيد بريدي الإلكتروني/);
});

it('verification links never persist as a login destination in canonical or hash form', () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    }, configurable: true, writable: true,
  });
  try {
    for (const path of ['/platform/verify-email?token=private-ownership-token', '/#platform/verify-email?token=private-ownership-token']) {
      const url = new URL(path, 'https://rtiqa.invalid');
      assert.equal(parsePlatformRoute({ pathname: url.pathname, hash: url.hash, search: url.search }).page, 'verify-email');
      values.clear();
      setIntendedDestination(path);
      assert.equal(getIntendedDestination(), null);
      values.set('rtiqa_intended_path', path);
      assert.equal(getIntendedDestination(), null);
    }
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldStorage) Object.defineProperty(globalThis, 'sessionStorage', oldStorage);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

it('verification route is rendered before the session loading and authentication guards', () => {
  const source = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  const publicConfirm = source.indexOf("if (currentPage === 'verify-email')");
  const loadingGuard = source.indexOf('if (isLoading) {', publicConfirm);
  const loginGuard = source.indexOf('if (!isAuthenticated || !user)', publicConfirm);
  assert.ok(publicConfirm >= 0 && publicConfirm < loadingGuard && loadingGuard < loginGuard);
});
