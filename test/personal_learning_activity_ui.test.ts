import assert from 'node:assert/strict';
import { it } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { personalLearningClient, PersonalLearningState, PersonalLearningResult } from '../src/platform/services/personalLearning.ts';
type ActivityApi = typeof personalLearningClient;
type ControlProps = { children?: React.ReactNode; role?: string; value?: string; disabled?: boolean; onClick: () => void; onChange: (event: {target: {value: string}}) => void; onSubmit: (event: {preventDefault: () => void}) => void };
const submitForm = (form: React.ReactElement<ControlProps>): void => {
  let prevented = false;
  form.props.onSubmit({preventDefault: () => { prevented = true; }});
  assert.equal(prevented, true, 'Practice submission must prevent browser navigation');
};
const initial: PersonalLearningState = {activity: {prompt: '<Practice>', options: [{id:'a',text:'First'},{id:'b',text:'Second'}]}, progress: null};
const attempt = {eventId:'event',answerId:'a',correct:true,feedback:'Well done',submittedAt:'2026-11-13'};
const accepted: PersonalLearningResult = {...initial, attempt, duplicate:false, progress:{versionId:'v1',attempts:1,completed:true,completedAt:'2026-11-13',lastAttempt:attempt}};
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
  if (typeof element.type === 'function') {
    const component = element.type as (props: ControlProps) => React.ReactNode;
    return elements(component(element.props));
  }
  return [element, ...elements(element.props.children)];
});

const host = async (options: { get?: ActivityApi['get']; submit?: ActivityApi['submit']; language?: string } = {}) => {
  const slots: unknown[] = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0; let dirty = false; let queued: (() => void)[] = [];
  const hooks = {
    useState<T,>(initial: T | (() => T)) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [slots[index], (next: T | ((previous: T) => T)) => { slots[index] = typeof next === 'function' ? (next as (previous: T) => T)(slots[index] as T) : next; dirty = true; }];
    },
    useRef<T,>(initial: T) { const index = cursor++; if (!(index in slots)) slots[index] = {current: initial}; return slots[index]; },
    useEffect(effect: () => undefined | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => !Object.is(value, (slots[index] as unknown[])[i]))) {
        queued.push(() => { cleanups.get(index)?.(); const close = effect(); if (close) cleanups.set(index, close); });
      }
      slots[index] = deps;
    },
  };
  const state = { language: options.language ?? 'ar' };
  const api: ActivityApi = { get: options.get ?? (() => Promise.resolve(initial)), submit: options.submit ?? (() => Promise.resolve(accepted)) };
  const bundled = await build({
    entryPoints: ['src/platform/components/PersonalLearningActivity.tsx'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external', external: ['reader-boundary'],
    plugins: [{ name: 'reader-fixture', setup(builder) {
      builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'fixture' }));
      builder.onResolve({ filter: /services\/personalLearning$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onResolve({ filter: /context\/LanguageContext$/ }, () => ({ path: 'language', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'hooks'
        ? "const fixture = require('reader-boundary'); export default fixture.React; export const {useState,useEffect,useRef} = fixture.hooks;"
        : args.path === 'api' ? "export const personalLearningClient = require('reader-boundary').api; export class PersonalLearningError extends Error { constructor(status) {super('unavailable');this.status=status;} static [Symbol.hasInstance](error) { return error?.status === 404; } }"
        : "export const useLanguage = () => ({ language: require('reader-boundary').state.language });" }));
    } }],
  });
  const module = { exports: {} as { PersonalLearningActivity: (props: {versionId: string}) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(
    (name: string) => name === 'reader-boundary' ? { React, hooks, api, state } : nativeRequire(name), module, module.exports,
  );
  let versionId = 'v1';
  let tree: React.ReactNode;
  const render = () => {
    for (let n = 0; n < 12; n++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.PersonalLearningActivity({versionId});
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
  return { switchVersion: (next: string) => {versionId = next;}, api, state, render, flush, controls, control, html, button, dispose: () => cleanups.forEach(close => close()) };
};


it('preserves the uncertain event and answer on retry and claims completion only after acknowledgement', async t => {
  const submissions: Parameters<ActivityApi['submit']>[1][] = [];
  const reader = await host({language:'en', submit: (_id, body) => { submissions.push(body); return Promise.reject(new Error('PRIVATE')); }}); t.after(reader.dispose);
  reader.control('input').props.onChange({target:{value:'a'}});
  submitForm(reader.control('form')); await reader.flush();
  assert.match(reader.html(), /Not saved/); assert.doesNotMatch(reader.html(), /Practice completed|PRIVATE/);
  reader.api.submit = (_id, body) => {submissions.push(body); return Promise.resolve(accepted);};
  submitForm(reader.control('form')); await reader.flush();
  assert.deepEqual(submissions[0], submissions[1]);
  assert.match(reader.html(), /Practice completed|Well done/);
});
it('ignores an old version response and hides absent activities', async t => {
  const old = deferred<PersonalLearningState>();
  const reader = await host({get:id => id === 'v1' ? old.promise : Promise.resolve({activity:null,progress:null})}); t.after(reader.dispose);
  reader.switchVersion('v2'); await reader.flush(); old.resolve(initial); await reader.flush();
  assert.equal(reader.html(), '');
});
it('renders saved attempts and escaped English content', async t => {
  const reader = await host({language:'en',get:() => Promise.resolve(accepted)}); t.after(reader.dispose);
  assert.match(reader.html(), /Practice completed/); assert.match(reader.html(), /&lt;Practice&gt;/);
  assert.match(reader.html(), /Well done/); assert.doesNotMatch(reader.html(), /mastery|grade/);
});
it('blocks overlapping writes and ignores a delayed save after a version switch', async t => {
  const delayed = deferred<PersonalLearningResult>(); let writes = 0;
  const reader = await host({language:'en',submit:() => {writes++;return delayed.promise;}}); t.after(reader.dispose);
  reader.control('input').props.onChange({target:{value:'a'}}); reader.render();
  const form = reader.control('form'); submitForm(form); submitForm(form);
  assert.equal(writes,1); assert.match(reader.html(), /Saving/); assert.doesNotMatch(reader.html(), /Practice completed/);
  reader.api.get = () => Promise.resolve({activity:null,progress:null}); reader.switchVersion('v2'); await reader.flush();
  delayed.resolve(accepted); await reader.flush(); assert.equal(reader.html(),'');
});
it('changing an answer after an uncertain save creates a distinct event', async t => {
  const bodies: Parameters<ActivityApi['submit']>[1][] = [];
  const reader = await host({submit:(_id, body) => {bodies.push(body);return Promise.reject(new Error('lost response'));}}); t.after(reader.dispose);
  reader.control('input').props.onChange({target:{value:'a'}}); submitForm(reader.control('form')); await reader.flush();
  const second = reader.controls().find(node => node.type === 'input' && node.props.value === 'b'); assert.ok(second);
  second.props.onChange({target:{value:'b'}}); submitForm(reader.control('form')); await reader.flush();
  assert.equal(bodies[1].answerId,'b'); assert.notEqual(bodies[0].eventId,bodies[1].eventId);
});

it('clears the question and saved progress when refresh reports unavailable', async t => {
  const reader = await host({language:'en',get:() => Promise.resolve(accepted)}); t.after(reader.dispose);
  reader.api.get = () => Promise.reject(Object.assign(new Error('PRIVATE'), {status:404}));
  reader.button('Refresh practice').props.onClick(); await reader.flush();
  assert.match(reader.html(), /Practice is unavailable/); assert.doesNotMatch(reader.html(), /Well done|First|Practice completed|PRIVATE/);
});
it('shows an honest generic load error and retries in Arabic', async t => {
  const reader = await host({get:() => Promise.reject(new Error('PRIVATE'))}); t.after(reader.dispose);
  assert.match(reader.html(), /تعذر تحميل التدريب/); assert.doesNotMatch(reader.html(), /PRIVATE/);
  reader.api.get = () => Promise.resolve(initial); reader.button('إعادة المحاولة').props.onClick(); await reader.flush();
  assert.match(reader.html(), /إرسال الإجابة/);
});
