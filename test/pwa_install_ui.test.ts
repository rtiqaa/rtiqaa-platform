import { it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { registerRtiqaServiceWorker } from '../src/pwa/registerServiceWorker';

const mountInstall = async (t: TestContext, storageBlocked = false, standalone = false,
  browser: Pick<Navigator, 'language' | 'userAgent'> = { language: 'en', userAgent: '' }, pageLanguage = browser.language) => {
  const slots: unknown[] = [];
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  const cleanups: (() => void)[] = [];
  const events = new EventTarget();
  const saved = new Map<string, string>();
  const hooks = {
    useState(initial: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (value: unknown) => { slots[i] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(slots[i]) : value; dirty = true; }];
    },
    useEffect(effect: () => unknown, deps: unknown[]) {
      const i = cursor++;
      const previous = slots[i] as unknown[] | undefined;
      if (!previous || deps.some((dep, n) => !Object.is(dep, previous[n]))) effects.push(() => {
        const cleanup = effect();
        if (typeof cleanup === 'function') cleanups.push(cleanup as () => void);
      });
      slots[i] = deps;
    },
  };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(events, { matchMedia: () => ({ matches: standalone }) }) });
  t.mock.getter(globalThis, 'navigator', () => (browser as Navigator));
  const storage = {
    getItem(key: string) { if (storageBlocked) throw new Error('Storage denied'); return saved.get(key) ?? null; },
    setItem(key: string, value: string) { if (storageBlocked) throw new Error('Storage denied'); saved.set(key, value); },
  };
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    cleanups.forEach(cleanup => cleanup());
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalStorage) Object.defineProperty(globalThis, 'sessionStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
    if (originalLocalStorage) Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const result = await build({
    entryPoints: ['src/components/InstallRtiqa.tsx'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'install-hooks', setup(builder) {
      builder.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'hooks' }));
      builder.onLoad({ filter: /.*/, namespace: 'hooks' }, () => ({ contents: "const host = require('install-host'); export default host.React; export const {useState,useEffect} = host.hooks;" }));
      builder.onResolve({ filter: /^install-host$/ }, () => ({ path: 'install-host', external: true }));
    } }],
  });
  const module = { exports: {} as { InstallRtiqa: (props: { language: string }) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'install-host' ? { hooks, React } : nativeRequire(name), module, module.exports,
  );
  const render = () => {
    for (let n = 0; n < 8; n++) {
      cursor = 0; dirty = false; effects = [];
      const tree = module.exports.InstallRtiqa({ language: pageLanguage });
      effects.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Install hooks did not settle');
  };
  type ControlProps = { children?: React.ReactNode; 'aria-label'?: string; onClick: () => unknown };
  const elements = (node: React.ReactNode): React.ReactElement<ControlProps>[] => React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<ControlProps>(child)) return [];
    const element = child as React.ReactElement<ControlProps>;
    return [element, ...elements(element.props.children)];
  });
  const button = (label: string) => {
    const found = elements(render()).find(node => node.type === 'button' &&
      (node.props['aria-label'] === label || renderToStaticMarkup(node).includes(label)));
    assert.ok(found, `Missing install control: ${label}`);
    return found;
  };
  return { render, button, events, setLanguage: (language: string) => { pageLanguage = language; }, html: () => renderToStaticMarkup(React.createElement(React.Fragment, null, render())) };
};

it('keeps install usable when session storage reads and writes are denied', async t => {
  const ui = await mountInstall(t, true);
  assert.doesNotThrow(ui.render);
  assert.doesNotThrow(() => ui.button('Not now').props.onClick());
  let prompts = 0;
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: () => { prompts++; return Promise.resolve(); }, userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
  });
  ui.events.dispatchEvent(event);
  await ui.button('Install Rtiqa').props.onClick();
  assert.equal(prompts, 1);
  assert.equal(event.defaultPrevented, true);
  assert.doesNotMatch(ui.html(), /Not now/);
  assert.match(ui.html(), /Install Rtiqa/);
});

it('retains the install button and fallback instructions after native dismissal', async t => {
  const ui = await mountInstall(t);
  ui.render();
  ui.events.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
  }));
  await ui.button('Install Rtiqa').props.onClick();
  assert.doesNotMatch(ui.html(), /Not now/);
  await ui.button('Install Rtiqa').props.onClick();
  assert.match(ui.html(), /Add to Home Screen/);
});

it('replaces install controls with platform link after installation', async t => {
  const ui = await mountInstall(t);
  ui.render();
  ui.events.dispatchEvent(new Event('appinstalled'));
  assert.match(ui.html(), /Open Platform/);
  assert.doesNotMatch(ui.html(), /Install Rtiqa/);
});

it('does not offer install in standalone mode', async t => {
  const ui = await mountInstall(t, false, true);
  assert.match(ui.html(), /Open Platform/);
  assert.doesNotMatch(ui.html(), /Install Rtiqa/);
});

it('shows fallback help when the native prompt fails', async t => {
  const ui = await mountInstall(t);
  ui.render();
  ui.events.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), {
    prompt: () => Promise.reject(new Error('Unavailable')), userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
  }));
  await ui.button('Install Rtiqa').props.onClick();
  assert.match(ui.html(), /Add to Home Screen/);
});

it('collapses the invitation and instructions while keeping a reusable install button', async t => {
  const ui = await mountInstall(t);
  await ui.button('Install Rtiqa').props.onClick();
  assert.match(ui.html(), /role="status"/);
  ui.button('Not now').props.onClick();
  assert.doesNotMatch(ui.html(), /role="status"|Not now/);
  assert.ok(ui.button('Install Rtiqa'));
  await ui.button('Install Rtiqa').props.onClick();
  assert.match(ui.html(), /Add to Home Screen/);
});

it('lets the visitor close installation instructions and continue browsing', async t => {
  const ui = await mountInstall(t);
  await ui.button('Install Rtiqa').props.onClick();
  ui.button('Close instructions').props.onClick();
  assert.doesNotMatch(ui.html(), /role="status"/);
  assert.ok(ui.button('Install Rtiqa'));
});

for (const scenario of [
  { language: 'en', userAgent: 'iPhone', button: 'Install Rtiqa', help: /open Safari Share/ },
  { language: 'ar-YE', userAgent: 'iPad', button: 'تثبيت رتقاء', help: /قائمة المشاركة في Safari/ },
  { language: 'en', userAgent: 'Android', button: 'Install Rtiqa', help: /Use your browser menu/ },
]) {
  it(`preserves manual install guidance for ${scenario.language} on ${scenario.userAgent}`, async t => {
    const ui = await mountInstall(t, false, false, scenario);
    await ui.button(scenario.button).props.onClick();
    assert.match(ui.html(), scenario.help);
    if (scenario.userAgent === 'Android') assert.doesNotMatch(ui.html(), /iPhone|iPad|Safari/);
  });
}

it('follows the page language and live language changes instead of the browser locale', async t => {
  const ui = await mountInstall(t, false, false, { language: 'en', userAgent: 'Android' }, 'ar');
  await ui.button('تثبيت رتقاء').props.onClick();
  assert.match(ui.html(), /استخدم قائمة المتصفح/);
  assert.match(ui.html(), /dir="rtl"/);
  ui.setLanguage('en');
  assert.match(ui.html(), /Install Rtiqa/);
  assert.match(ui.html(), /Use your browser menu/);
  assert.match(ui.html(), /dir="ltr"/);
});

it('registers the worker when initialization runs after page load', t => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { readyState: 'complete' } });
  const calls: unknown[] = [];
  t.mock.getter(globalThis, 'navigator', () => ({ serviceWorker: { register: (...args: unknown[]) => { calls.push(args); return Promise.resolve(); } } } as unknown as Navigator));
  t.after(() => {
    for (const [key, original] of [['window', originalWindow], ['document', originalDocument]] as const) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  registerRtiqaServiceWorker();
  assert.deepEqual(calls, [['/sw.js', { scope: '/' }]]);
});
