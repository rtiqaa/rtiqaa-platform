import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

it('readiness displays independently of membership and offers resend only when setup is required', async () => {
  const result = await build({ entryPoints: ['src/platform/components/CredentialReadiness.tsx'], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external' });
  const module = { exports: {} as { CredentialReadiness: React.ComponentType<any> } };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  const render = (status?: string, busy = false) => renderToStaticMarkup(React.createElement(module.exports.CredentialReadiness, { status, busy, onResend() {} }));
  const required = render('SETUP_REQUIRED');
  assert.match(required, /يتطلب إعداد الدخول/);
  assert.match(required, /إعادة إرسال رابط إعداد الدخول/);
  assert.match(render('SETUP_REQUIRED', true), /disabled=""/);
  assert.match(render('READY'), /جاهز لتسجيل الدخول/);
  assert.doesNotMatch(render('READY'), /<button/);
  assert.doesNotMatch(render(undefined), /جاهز لتسجيل الدخول|<button/);
});
