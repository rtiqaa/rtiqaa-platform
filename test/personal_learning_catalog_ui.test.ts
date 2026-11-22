import assert from 'node:assert/strict';
import { it } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CatalogPage, CatalogItemSummary, CatalogItemDetail, publicLearningCatalog } from '../src/platform/services/publicLearningCatalog.ts';

type CatalogApi = typeof publicLearningCatalog;
type ControlProps = {
  children?: React.ReactNode; role?: string;
  onClick: () => void;
  onChange: (event: { target: { value: string } }) => void;
  onSubmit: (event: { preventDefault: () => void }) => void;
};

const summary: CatalogItemSummary = { id: 'text-a', contentItemId: 'item-a', version: 1, kind: 'TEXT', publishedAt: '2026-11-13T00:00:00Z', title: 'خطة تعلم', locale: 'ar', summary: 'هدف صغير', licenseType: 'Original draft fixture', attribution: 'Fixture author' };
const pageResult = (data: CatalogItemSummary[] = [summary], total = data.length): CatalogPage => ({ data, total, offset: 0, limit: 20 });
const deferred = <T,>() => {
  let complete: ((value: T) => void) | undefined;
  const promise = new Promise<T>(done => { complete = done; });
  return { promise, resolve(value: T) {
    assert.ok(complete, 'Deferred resolver was initialized');
    complete(value);
  } };
};

const elements = (node: React.ReactNode): React.ReactElement<ControlProps>[] => React.Children.toArray(node).flatMap(child => {
  if (!React.isValidElement(child)) return [];
  const element = child as React.ReactElement<ControlProps>;
  return [element, ...elements(element.props.children)];
});

const host = async (options: { list?: CatalogApi['list']; get?: CatalogApi['get']; language?: string } = {}) => {
  const slots: unknown[] = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0; let dirty = false; let queued: (() => void)[] = [];
  const hooks = {
    useState<T,>(initial: T | (() => T)) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [slots[index], (next: T | ((previous: T) => T)) => { slots[index] = typeof next === 'function' ? (next as (previous: T) => T)(slots[index] as T) : next; dirty = true; }];
    },
    useEffect(effect: () => undefined | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => !Object.is(value, (slots[index] as unknown[])[i]))) {
        queued.push(() => { cleanups.get(index)?.(); const close = effect(); if (close) cleanups.set(index, close); });
      }
      slots[index] = deps;
    },
  };
  const state = { language: options.language ?? 'ar' };
  const api: CatalogApi = { list: options.list ?? (() => Promise.resolve(pageResult())), get: options.get ?? (() => Promise.resolve({ ...summary, allowedMarkets: [], body: 'نص الدرس' })) };
  const bundled = await build({
    entryPoints: ['src/platform/components/PersonalLearningCatalog.tsx'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external', external: ['reader-boundary'],
    plugins: [{ name: 'reader-fixture', setup(builder) {
      builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'fixture' }));
      builder.onResolve({ filter: /services\/publicLearningCatalog$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onResolve({ filter: /context\/LanguageContext$/ }, () => ({ path: 'language', namespace: 'fixture' }));
      builder.onResolve({ filter: /PersonalLearningActivity$/ }, () => ({ path: 'practice', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'hooks'
        ? "const fixture = require('reader-boundary'); export default fixture.React; export const {useState,useEffect} = fixture.hooks;"
        : args.path === 'api' ? "export const publicLearningCatalog = require('reader-boundary').api;"
        : args.path === 'practice' ? "export const PersonalLearningActivity = () => null;"
        : "export const useLanguage = () => ({ language: require('reader-boundary').state.language });" }));
    } }],
  });
  const module = { exports: {} as { PersonalLearningCatalog: () => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    (name: string) => name === 'reader-boundary' ? { React, hooks, api, state } : nativeRequire(name), module, module.exports,
  );
  let tree: React.ReactNode;
  const render = () => {
    for (let n = 0; n < 12; n++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.PersonalLearningCatalog();
      queued.forEach(effect => effect());
      if (!dirty) return tree;
    }
    throw new Error('Reader render did not settle');
  };
  const flush = async () => { render(); await new Promise<void>(resolve => setImmediate(resolve)); render(); };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const button = (label: string) => {
    const result = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(result, `Missing button: ${label}`); return result;
  };
  const control = (type: string) => {
    const result = controls().find(node => node.type === type);
    assert.ok(result, `Missing control: ${type}`);
    return result;
  };
  await flush();
  return { api, state, render, flush, controls, control, html, button, dispose: () => cleanups.forEach(close => close()) };
};

it('shows an honest empty catalog rather than invented lessons or progress', async t => {
  const reader = await host({ list: () => Promise.resolve(pageResult([])) }); t.after(reader.dispose);
  assert.match(reader.html(), /لا توجد مواد منشورة/);
  assert.doesNotMatch(reader.html(), /خطة تعلم|100%|مكتمل/);
});

it('shows a safe list error and retries successfully without leaking server details', async t => {
  const reader = await host({ list: () => Promise.reject(new Error('PRIVATE_DATABASE_FAILURE')) }); t.after(reader.dispose);
  assert.ok(reader.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(reader.html(), /PRIVATE_DATABASE_FAILURE/);
  reader.api.list = () => Promise.resolve(pageResult());
  reader.button('إعادة المحاولة').props.onClick(); await reader.flush();
  assert.match(reader.html(), /خطة تعلم/);
});

it('opens text safely and clears it if the published version becomes unavailable on refresh', async t => {
  const reader = await host({ get: () => Promise.resolve({ ...summary, allowedMarkets: [], body: '<script>alert(1)</script>\nسطر ثانٍ' }) }); t.after(reader.dispose);
  reader.button('قراءة المادة').props.onClick(); await reader.flush();
  assert.match(reader.html(), /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(reader.html(), /<script>/);
  assert.match(reader.html(), /Fixture author|Original draft fixture/);
  reader.api.get = () => Promise.reject(new Error('CATALOG_ITEM_NOT_FOUND'));
  reader.button('تحديث المادة').props.onClick(); await reader.flush();
  assert.doesNotMatch(reader.html(), /alert\(1\)|سطر ثانٍ/);
  assert.match(reader.html(), /تعذر فتح المادة/);
});

it('ignores delayed details after leaving the reader and selecting another item', async t => {
  const old = deferred<CatalogItemDetail>();
  const reader = await host({
    list: () => Promise.resolve(pageResult([summary, { ...summary, id: 'text-b', title: 'New selection' }])),
    get: id => id === 'text-a' ? old.promise : Promise.resolve({ ...summary, allowedMarkets: [], id, title: 'New selection', body: 'Current body' }),
  }); t.after(reader.dispose);
  const readButtons = () => reader.controls().filter(node => node.type === 'button' && renderToStaticMarkup(node).includes('قراءة المادة'));
  readButtons()[0].props.onClick(); reader.render();
  reader.button('العودة للمواد').props.onClick(); await reader.flush();
  readButtons()[1].props.onClick(); await reader.flush();
  old.resolve({ ...summary, allowedMarkets: [], body: 'OBSOLETE BODY' }); await reader.flush();
  assert.match(reader.html(), /Current body/);
  assert.doesNotMatch(reader.html(), /OBSOLETE BODY/);
});

it('applies search and pagination, and ignores an obsolete list after changing content language', async t => {
  const calls: Parameters<CatalogApi['list']>[0][] = []; const old = deferred<CatalogPage>();
  const lastCall = () => {
    const filters = calls.at(-1);
    assert.ok(filters, 'Expected a catalog list request');
    return filters;
  };
  const reader = await host({ list: filters => { calls.push(filters); return filters.locale === 'ar' ? old.promise : Promise.resolve(pageResult([summary], 40)); } }); t.after(reader.dispose);
  reader.button('التالي').props.onClick(); await reader.flush();
  assert.equal(lastCall().offset, 20);
  reader.control('input').props.onChange({ target: { value: 'daily plan' } });
  let prevented = false;
  reader.control('form').props.onSubmit({ preventDefault() { prevented = true; } }); await reader.flush();
  assert.equal(prevented, true);
  assert.equal(lastCall().search, 'daily plan'); assert.equal(lastCall().offset, 0);
  reader.control('select').props.onChange({ target: { value: 'ar' } }); reader.render();
  reader.control('select').props.onChange({ target: { value: 'en' } }); await reader.flush();
  old.resolve(pageResult([{ ...summary, title: 'OBSOLETE LIST' }])); await reader.flush();
  assert.doesNotMatch(reader.html(), /OBSOLETE LIST/);
  assert.equal(lastCall().locale, 'en');
});

it('uses English controls and interface direction while respecting Arabic content direction', async t => {
  const reader = await host({ language: 'en' }); t.after(reader.dispose);
  assert.match(reader.html(), /dir="ltr"/);
  reader.button('Read material').props.onClick(); await reader.flush();
  assert.match(reader.html(), /lang="ar"/);
  assert.match(reader.html(), /dir="rtl"/);
  reader.state.language = 'ar'; await reader.flush();
  assert.match(reader.html(), /العودة للمواد/);
});
