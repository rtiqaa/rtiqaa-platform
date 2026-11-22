import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { statelessChild } from './statelessChild.ts';

export function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement(child)) return [];
    const element = child as React.ReactElement<{ children?: React.ReactNode }>;
    return [element, ...elements(statelessChild(element, ['StudentRegistrationFields', 'StudentAcademicRecord']))];
  });
}

export async function mountJourneyPage(entryFile: string, exportName: string, actor: { id: string; role: string; organizationId: string }, props: Record<string, any> = {}) {
  const slots: any[] = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  let disposed = false;
  const hooks = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (next: any) => { if (disposed) return; slots[i] = typeof next === 'function' ? next(slots[i]) : next; dirty = true; }];
    },
    useRef(initial: any) { const i = cursor++; return slots[i] ||= { current: initial }; },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || deps.some((dep, n) => !Object.is(dep, slots[i][n]))) effects.push(() => {
        cleanups.get(i)?.(); cleanups.delete(i);
        const cleanup = effect(); if (cleanup) cleanups.set(i, cleanup);
      });
      slots[i] = deps;
    },
  };
  const auth = { user: actor, organization: { id: actor.organizationId, slug: actor.organizationId, name: 'Fixture School' }, activeContext: { type: 'ORGANIZATION', organizationId: actor.organizationId, membershipId: 'member_' + actor.id, role: actor.role } };
  const result = await build({
    stdin: { contents: `export {${exportName} as Page} from './${entryFile}'; export {platformApi} from './src/platform/services/api';`, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'attendance-journey-ui', setup(builder) {
      builder.onResolve({ filter: /^attendance-ui-host$/ }, () => ({ path: 'attendance-ui-host', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.replace(/\\/g, '/').endsWith(entryFile.replace(/\\/g, '/')) ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
        ? "export const usePlatformAuth = () => require('attendance-ui-host').auth;"
        : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('attendance-ui-host').hooks;" }));
    } }],
  });
  const module = { exports: {} as { Page: (props: any) => React.ReactNode; platformApi: any } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'attendance-ui-host' ? { hooks, auth } : nativeRequire(name), module, module.exports,
  );
  module.exports.platformApi.setToken(actor.id);
  module.exports.platformApi.setTenantSlug(actor.organizationId);
  const render = () => {
    for (let n = 0; n < 12; n++) {
      cursor = 0; dirty = false; effects = [];
      const tree = module.exports.Page(props);
      effects.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Journey page hooks did not settle');
  };
  // Every async UI handler returns its save promise; initial reads need a bounded
  // wait for actual loopback HTTP rather than a mocked already-resolved promise.
  const settle = async (ready: () => boolean) => {
    const deadline = Date.now() + 5000;
    while (!ready()) {
      assert.ok(Date.now() < deadline, 'Journey page did not reach the expected state');
      await new Promise(resolve => setTimeout(resolve, 10));
      render();
    }
  };
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const button = (label: string, within: React.ReactNode = render()) => {
    const node = elements(within).find(element => element.type === 'button' && renderToStaticMarkup(element).includes(label));
    assert.ok(node, 'Missing attendance button: ' + label);
    return node;
  };
  render();
  return { auth, html, render, button, settle, controls: () => elements(render()), dispose: () => { disposed = true; cleanups.forEach(cleanup => cleanup()); } };
}
