import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

it('opens a legacy platform hash from the public website and follows hash history', async t => {
  let value: any;
  let initialized = false;
  const effects: (() => void)[] = [];
  const listeners = new Map<string, () => void>();
  const hooks = {
    ...React,
    useState(initial: any) {
      if (!initialized) { value = initial(); initialized = true; }
      return [value, (next: any) => { value = next; }];
    },
    useEffect(effect: () => void) { effects.push(effect); },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const location = { pathname: '/', search: '', hash: '#platform/library' };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location,
    addEventListener(name: string, listener: () => void) { listeners.set(name, listener); },
    removeEventListener() {},
  } });
  t.after(() => original ? Object.defineProperty(globalThis, 'window', original) : Reflect.deleteProperty(globalThis, 'window'));
  const result = await build({
    entryPoints: ['src/App.tsx'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'entry-boundaries', setup(builder) {
      builder.onResolve({ filter: /^react$/ }, () => ({ path: 'entry-react', external: true }));
      builder.onResolve({ filter: /^\.\/(context|components|pages|platform\/AppPlatform)/ }, args => ({ path: args.path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
        const name = args.path.split('/').pop();
        return { contents: name === 'LanguageContext'
          ? 'export const LanguageProvider = () => null; export const useLanguage = () => ({language:"ar"});'
          : 'export const ' + name + ' = () => null;' };
      });
    } }],
  });
  const mod = { exports: {} as { App: () => React.ReactElement<any> } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'entry-react' ? hooks : nativeRequire(name), mod, mod.exports,
  );
  assert.equal(mod.exports.App().type, React.Suspense);
  effects[0]();
  location.hash = '';
  listeners.get('hashchange')!();
  assert.notEqual(mod.exports.App().type, React.Suspense);
  location.hash = '#app/lessons?courseId=course-a';
  listeners.get('hashchange')!();
  assert.equal(mod.exports.App().type, React.Suspense);
});
