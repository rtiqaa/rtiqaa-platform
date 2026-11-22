import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const a = { id: 'course-a', title: 'Course A' };
const b = { id: 'course-b', title: 'Course B' };
const refs = {
  subjects: [{id:'subject-a',name:'Subject A'},{id:'subject-b',name:'Subject B'}],
  classrooms: [{id:'class-a',name:'Class A'},{id:'class-b',name:'Class B'}],
  teachers: [{id:'teacher-a',fullName:'Teacher A',isActive:true},{id:'teacher-b',fullName:'Teacher B',isActive:true},{id:'teacher-off',fullName:'Inactive Teacher',isActive:false}],
  terms: [{id:'term-a',name:'Term A'},{id:'term-b',name:'Term B'}],
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}
function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    if (typeof element.type === 'function' && element.type.name === 'Modal' && !element.props.isOpen) return [];
    return [element, ...elements(element.props.children)];
  });
}

// Real page and handlers; auth/API, unrelated attachment widgets, modal DOM and
// deterministic hook scheduling are boundaries. Promises are controlled per test.
async function host(role = 'ORG_ADMIN', overrides: Record<string, unknown> = {}) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  let updatesAfterDispose = 0;
  const cleanup = new Map<number, () => void>();
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: any) => {
        if (disposed) updatesAfterDispose++;
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
        dirty = true;
      }];
    },
    useRef(current: any) {
      const index = cursor++;
      return slots[index] ||= { current };
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((dep, i) => !Object.is(dep, slots[index][i]))) {
        queued.push(() => {
          cleanup.get(index)?.();
          const dispose = effect();
          if (typeof dispose === 'function') cleanup.set(index, dispose);
        });
      }
      slots[index] = deps;
    },
  };
  const api: any = {
    getCourses: async () => ({ data: [a,b] }),
    getSubjects: async () => ({ data: refs.subjects }),
    getClassrooms: async () => ({ data: refs.classrooms }),
    getUsers: async () => ({ data: refs.teachers }),
    getTerms: async () => ({ data: refs.terms }),
    ...overrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/CoursesListPage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'assignment-selection-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^assignment-selection-boundary$/ }, () => ({ path: 'assignment-selection-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('CoursesListPage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onResolve({ filter: /components\/(?:Modal|FileUploadZone|AttachmentViewer)$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'widget' }));
        builder.onLoad({ filter: /.*/, namespace: 'widget' }, args => ({ contents: args.path === 'Modal'
          ? "import React from 'react'; export function Modal(props) { return props.isOpen ? React.createElement('section',null,props.children) : null; }"
          : 'export function ' + args.path + '() { return null; }' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('assignment-selection-boundary').auth;"
          : args.path === 'api'
          ? "export const platformApi = require('assignment-selection-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('assignment-selection-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { CoursesListPage: (props: any) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', 'alert', result.outputFiles[0].text)(
    (name: string) => name === 'assignment-selection-boundary'
      ? { api, hooks, auth: { user: { id: 'fixture-user', role, fullName: 'Current User', isActive: true } } } : nativeRequire(name),
    module, module.exports, () => {},
  );
  const navigations: string[] = [];
  const navigationDetails: unknown[] = [];
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 8; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.CoursesListPage({ onNavigate: (page: string, detail?: unknown) => { navigations.push(page); navigationDetails.push(detail); } });
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Course hooks did not settle');
  };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async () => { render(); await new Promise<void>(resolve => setImmediate(resolve)); render(); };


  const button = (label: string) => {
    const found = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => { disposed = true; for (const close of cleanup.values()) close(); };
  await flush();
  return { api, render, controls, html, flush, button, dispose, navigations, navigationDetails,
    updatesAfterDispose: () => updatesAfterDispose };
}


function form(page: Awaited<ReturnType<typeof host>>) {
  const node = page.controls().find(node => node.type === 'form'); assert.ok(node); return node;
}
function modal(page: Awaited<ReturnType<typeof host>>) {
  const node = page.controls().find(node => typeof node.type === 'function' && node.type.name === 'Modal' && node.props.isOpen);
  assert.ok(node); return node;
}
function select(page: Awaited<ReturnType<typeof host>>, index: number) {
  const node = page.controls().filter(node => node.type === 'select')[index]; assert.ok(node); return node;
}
function title(page: Awaited<ReturnType<typeof host>>) {
  const node = page.controls().find(node => node.type === 'input' && node.props.type === 'text'); assert.ok(node); return node;
}
function fill(page: Awaited<ReturnType<typeof host>>, teacher = 'teacher-b') {
  title(page).props.onChange({target:{value:'New course'}});
  for (const [index,value] of ['subject-b','class-b',teacher,'term-b'].entries()) select(page,index).props.onChange?.({target:{value}});
}
async function open(page: Awaited<ReturnType<typeof host>>) {
  page.button('إنشاء مقرر دراسي جديد').props.onClick(); await page.flush();
}
for (const role of ['STUDENT','PARENT']) {
  it('loads visible courses for ' + role + ' without creation-only requests', async t => {
    let extras = 0;
    const fail = async () => { extras++; throw new Error('PRIVATE_REFERENCE'); };
    const page = await host(role,{getSubjects:fail,getClassrooms:fail,getUsers:fail,getTerms:fail}); t.after(page.dispose);
    assert.match(page.html(),/Course A/); assert.equal(extras,0);
    assert.ok(!page.controls().some(node => node.type === 'button' && renderToStaticMarkup(node).includes('إنشاء مقرر')));
  });
}
for (const endpoint of ['getSubjects','getClassrooms','getUsers','getTerms']) {
  it('keeps the course list visible when ' + endpoint + ' fails in the editor', async t => {
    const page = await host('ORG_ADMIN',{[endpoint]:async()=>{throw new Error('PRIVATE_REFERENCE');}}); t.after(page.dispose);
    assert.match(page.html(),/Course A/);
    await open(page);
    assert.match(page.html(),/Course A/);
    assert.ok(page.controls().some(node=>node.props.role==='alert'));
    assert.doesNotMatch(page.html(),/PRIVATE_REFERENCE/);
  });
}
it('requires explicit subject classroom teacher and term choices',async t=>{
  const page=await host();t.after(page.dispose);await open(page);
  for(let i=0;i<4;i++){assert.equal(select(page,i).props.value,'');assert.equal(select(page,i).props.required,true);}
  assert.doesNotMatch(page.html(),/بدون تعيين مباشر|Inactive Teacher/);
});
it('sends the chosen course references and a trimmed title',async t=>{
  const page=await host();t.after(page.dispose);let payload:any;
  page.api.createCourse=async(data:any)=>{payload=data;return{data:b};};
  await open(page);fill(page);title(page).props.onChange({target:{value:'  New course  '}});
  await form(page).props.onSubmit({preventDefault(){}});
  assert.deepEqual({title:payload.title,subject:payload.subjectId,classroom:payload.classroomId,teacher:payload.teacherId,term:payload.termId},
    {title:'New course',subject:'subject-b',classroom:'class-b',teacher:'teacher-b',term:'term-b'});
});
it('keeps teacher assignment fixed to the caller without loading the teacher directory',async t=>{
  let directory=0;let payload:any;
  const page=await host('TEACHER',{getUsers:async()=>{directory++;throw new Error('UNNEEDED_DIRECTORY');}});
  t.after(page.dispose);await open(page);
  assert.equal(directory,0);assert.equal(select(page,2).props.value,'fixture-user');assert.equal(select(page,2).props.disabled,true);
  fill(page,'teacher-b');
  page.api.createCourse=async(data:any)=>{payload=data;return{data:b};};
  await form(page).props.onSubmit({preventDefault(){}});
  assert.equal(payload.teacherId,'fixture-user');
});
it('allows an admin to explicitly assign themselves when no other teachers exist',async t=>{
  const page=await host('ORG_ADMIN',{getUsers:async()=>({data:[]})});t.after(page.dispose);
  await open(page);fill(page,'fixture-user');let teacher='';
  page.api.createCourse=async(data:any)=>{teacher=data.teacherId;return{data:b};};
  await form(page).props.onSubmit({preventDefault(){}});
  assert.equal(teacher,'fixture-user');
});
it('does not treat global super admin status as an eligible teacher',async t=>{
  const page=await host('SUPER_ADMIN',{getUsers:async()=>({data:[]})});t.after(page.dispose);
  await open(page);fill(page,'fixture-user');let calls=0;
  page.api.createCourse=async()=>{calls++;return{data:b};};
  await form(page).props.onSubmit({preventDefault(){}});
  assert.equal(calls,0);assert.match(page.html(),/لا يوجد معلم نشط/);
});
for(const invalid of ['subject','classroom','teacher','inactive','term','title']){
  it('rejects a missing invalid or inactive '+invalid+' before saving',async t=>{
    const page=await host();t.after(page.dispose);await open(page);fill(page);let calls=0;
    page.api.createCourse=async()=>{calls++;return{data:b};};
    if(invalid==='title')title(page).props.onChange({target:{value:'   '}});
    else select(page,invalid==='subject'?0:invalid==='classroom'?1:invalid==='term'?3:2).props.onChange({target:{value:invalid==='inactive'?'teacher-off':'missing'}});
    await form(page).props.onSubmit({preventDefault(){}});
    assert.equal(calls,0);assert.ok(page.controls().some(node=>node.props.role==='alert'));
  });
}
it('shows setup guidance and disables save when required reference data is empty',async t=>{
  const page=await host('ORG_ADMIN',{getSubjects:async()=>({data:[]})});t.after(page.dispose);await open(page);
  assert.match(page.html(),/أضف مادة/);
  assert.equal(page.controls().find(node=>node.type==='button'&&node.props.type==='submit')!.props.disabled,true);
});
it('retries failed references while retaining the entered title',async t=>{
  let fail=true;
  const page=await host('ORG_ADMIN',{getSubjects:async()=>{if(fail)throw new Error('PRIVATE_OPTIONS');return{data:refs.subjects};}});
  t.after(page.dispose);await open(page);title(page).props.onChange({target:{value:'Retained title'}});
  fail=false;page.button('إعادة تحميل بيانات المقرر').props.onClick();await page.flush();
  assert.equal(title(page).props.value,'Retained title');assert.ok(!page.controls().some(node=>node.props.role==='alert'));
});
it('serializes pending saves protects the draft and allows retry after failure',async t=>{
  const page=await host();t.after(page.dispose);await open(page);fill(page);
  const pending=deferred<any>();let calls=0;
  page.api.createCourse=()=>{calls++;return pending.promise;};
  const submit=form(page).props.onSubmit;
  const first=submit({preventDefault(){}});const second=submit({preventDefault(){}});
  try{
    assert.equal(calls,1);assert.equal(modal(page).props.isBusy,true);
    modal(page).props.onClose();page.button('إلغاء').props.onClick();page.button('إنشاء مقرر دراسي جديد').props.onClick();
    title(page).props.onChange({target:{value:'CHANGED-WHILE-SAVING'}});
    assert.equal(title(page).props.value,'New course');
    assert.equal(page.controls().find(node=>node.type==='fieldset')!.props.disabled,true);
  }finally{pending.reject(new Error('PRIVATE_SAVE'));await Promise.all([first,second]);}
  assert.equal(title(page).props.value,'New course');assert.doesNotMatch(page.html(),/PRIVATE_SAVE/);
  assert.ok(page.controls().some(node=>node.props.role==='alert'));
  page.api.createCourse=async()=>{calls++;return{data:b};};
  await form(page).props.onSubmit({preventDefault(){}});await page.flush();
  assert.equal(calls,2);assert.ok(!page.controls().some(node=>node.type==='form'));
});
it('keeps successful creation closed when the subsequent list refresh fails',async t=>{
  const page=await host();t.after(page.dispose);await open(page);fill(page);let creates=0;
  page.api.createCourse=async()=>{creates++;return{data:b};};
  page.api.getCourses=async()=>{throw new Error('PRIVATE_REFRESH');};
  await form(page).props.onSubmit({preventDefault(){}});await page.flush();
  assert.equal(creates,1);assert.ok(!page.controls().some(node=>node.type==='form'));
  assert.ok(page.controls().some(node=>node.props.role==='alert'));assert.doesNotMatch(page.html(),/PRIVATE_REFRESH/);
});
for(const finish of ['success','error']as const){
  it('ignores stale reference '+finish+' after close and reopen',async t=>{
    const page=await host();t.after(page.dispose);
    const old=deferred<any>();let calls=0;
    page.api.getSubjects=()=>++calls===1?old.promise:Promise.resolve({data:refs.subjects});
    await open(page);page.button('إلغاء').props.onClick();await open(page);
    title(page).props.onChange({target:{value:'New session'}});
    if(finish==='success')old.resolve({data:[{id:'stale-subject',name:'STALE-SUBJECT'}]});else old.reject(new Error('PRIVATE_OLD_OPTIONS'));
    await page.flush();
    assert.equal(calls,2);
    assert.equal(title(page).props.value,'New session');assert.doesNotMatch(page.html(),/STALE-SUBJECT|PRIVATE_OLD_OPTIONS/);
    assert.ok(!page.controls().some(node=>node.props.role==='alert'));
  });
}
for(const kind of ['list','references','save']as const){
  for(const finish of ['success','error']as const){
    it('does not update disposed '+kind+' '+finish,async()=>{
      const pending=deferred<any>();let requests=0;
      const page=await host('ORG_ADMIN',kind==='list'?{getCourses:()=>{requests++;return pending.promise;}}:{});
      if(kind==='references'){page.api.getSubjects=()=>{requests++;return pending.promise;};await open(page);}
      let saving:Promise<unknown>|undefined;
      if(kind==='save'){await open(page);fill(page);page.api.createCourse=()=>{requests++;return pending.promise;};saving=form(page).props.onSubmit({preventDefault(){}});}
      page.dispose();
      if(finish==='success')pending.resolve({data:kind==='save'?b:kind==='list'?[a,b]:refs.subjects});
      else pending.reject(new Error('PRIVATE_UNMOUNT'));
      await saving;await page.flush();
      assert.equal(requests,1);
      assert.equal(page.updatesAfterDispose(),0);
    });
  }
}
it('keeps the latest list retry result without changing an open editor',async t=>{
  const page=await host('ORG_ADMIN',{getCourses:async()=>{throw new Error('PRIVATE_LIST');}});
  t.after(page.dispose);
  const first=deferred<any>();const next=deferred<any>();let calls=0;
  page.api.getCourses=()=>++calls===1?first.promise:next.promise;
  const retry=page.button('إعادة تحميل المقررات').props.onClick;
  retry();retry();
  await open(page);fill(page);
  next.resolve({data:[b]});await page.flush();
  first.resolve({data:[a]});await page.flush();
  assert.match(page.html(),/Course B/);assert.doesNotMatch(page.html(),/Course A/);
  assert.equal(title(page).props.value,'New course');
  assert.equal(select(page,0).props.value,'subject-b');
});
it('does not invent a classroom name for a course without one',async t=>{
  const page=await host('STUDENT');t.after(page.dispose);assert.doesNotMatch(page.html(),/10-A/);
});

it('does not fetch staff creation references until the editor opens',async t=>{
  let calls=0;const counted=(data:any[])=>async()=>{calls++;return{data};};
  const page=await host('ORG_ADMIN',{getSubjects:counted(refs.subjects),getClassrooms:counted(refs.classrooms),getUsers:counted(refs.teachers),getTerms:counted(refs.terms)});
  t.after(page.dispose);assert.equal(calls,0);await open(page);assert.equal(calls,4);
});
it('resets all admin draft fields after successful creation and reopen',async t=>{
  const page=await host();t.after(page.dispose);await open(page);fill(page);
  page.controls().find(node=>node.type==='textarea')!.props.onChange({target:{value:'Previous description'}});
  page.api.createCourse=async()=>({data:b});
  await form(page).props.onSubmit({preventDefault(){}});await page.flush();await open(page);
  assert.equal(title(page).props.value,'');
  assert.equal(page.controls().find(node=>node.type==='textarea')!.props.value,'');
  for(let i=0;i<4;i++)assert.equal(select(page,i).props.value,'');
});

for (const [label, destination] of [['الدروس', 'lessons'], ['الواجبات', 'assignments']]) {
  it('course action ' + label + ' includes a durable course filter', async t => {
    const page = await host(); t.after(page.dispose);
    page.button(label).props.onClick();
    assert.equal(page.navigations.at(-1), destination);
    assert.deepEqual(page.navigationDetails.at(-1), { query: { courseId: 'course-a' } });
  });
}
