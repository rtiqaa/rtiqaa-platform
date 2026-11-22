import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function host(read: (type: string, id: string) => Promise<any>) {
  const slots: any[] = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (next: any) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; dirty = true; }];
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => !Object.is(value, slots[index][i]))) {
        queued.push(() => { cleanups.get(index)?.(); const close = effect(); if (close) cleanups.set(index, close); });
      }
      slots[index] = deps;
    },
  };
  const api = { getResourceStorageObjects: read };
  const result = await build({
    entryPoints: ['src/platform/components/AttachmentViewer.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'attachment-boundaries', setup(builder) {
      builder.onResolve({ filter: /^attachment-boundary$/ }, () => ({ path: 'attachment-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('AttachmentViewer.tsx') ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
      builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'api'
        ? "export const platformApi = require('attachment-boundary').api;"
        : "import React from 'react'; export default React; export const {useState,useEffect} = require('attachment-boundary').hooks;" }));
    } }],
  });
  const module = { exports: {} as { AttachmentViewer: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'attachment-boundary' ? { api, hooks } : nativeRequire(name), module, module.exports,
  );
  const props = { resourceType: 'assignment_attachment', resourceId: 'assignment-a', refreshTrigger: 0 };
  let tree: React.ReactNode;
  const render = () => {
    for (let n = 0; n < 8; n++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.AttachmentViewer(props);
      queued.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Attachment render did not settle');
  };
  const flush = async () => { render(); await new Promise<void>(resolve => setImmediate(resolve)); render(); };
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const controls = () => elements(render());
  const dispose = () => { cleanups.forEach(close => close()); };
  await flush();
  return { api, props, render, flush, html, controls, dispose };
}

const file = { id: 'file-a', originalFilename: 'Worksheet A.pdf', sizeBytes: 1024 };

it('shows a safe attachment load error and recovers with a visible retry', async t => {
  const page = await host(async () => { throw new Error('PRIVATE_STORAGE_URL'); }); t.after(page.dispose);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_STORAGE_URL/);
  page.api.getResourceStorageObjects = async () => ({ success: true, data: [file] });
  const retry = page.controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes('إعادة المحاولة'));
  assert.ok(retry);
  retry.props.onClick();
  await page.flush();
  assert.match(page.html(), /Worksheet A.pdf/);
  assert.ok(!page.controls().some(node => node.props.role === 'alert'));
});

it('treats an unsuccessful attachment response as a load failure rather than an empty list', async t => {
  const page = await host(async () => ({ success: false, error: 'PRIVATE_ERROR' })); t.after(page.dispose);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_ERROR/);
});

it('clears previous assignment attachments and ignores responses for an obsolete selection', async t => {
  const page = await host(async () => ({ success: true, data: [file] })); t.after(page.dispose);
  assert.match(page.html(), /Worksheet A.pdf/);
  const old = deferred<any>();
  const current = deferred<any>();
  page.api.getResourceStorageObjects = async (_type, id) => id === 'assignment-b' ? old.promise : current.promise;
  page.props.resourceId = 'assignment-b';
  page.render();
  assert.doesNotMatch(page.html(), /Worksheet A.pdf/);
  page.props.resourceId = 'assignment-c';
  page.render();
  old.resolve({ success: true, data: [{ ...file, originalFilename: 'Wrong worksheet.pdf' }] });
  await page.flush();
  assert.doesNotMatch(page.html(), /Wrong worksheet.pdf|Worksheet A.pdf/);
  current.resolve({ success: true, data: [{ ...file, originalFilename: 'Current worksheet.pdf' }] });
  await page.flush();
  assert.match(page.html(), /Current worksheet.pdf/);
});

it('renders no attachment section after a successful empty response', async t => {
  const page = await host(async () => ({ success: true, data: [] })); t.after(page.dispose);
  assert.equal(page.html(), '');
});
