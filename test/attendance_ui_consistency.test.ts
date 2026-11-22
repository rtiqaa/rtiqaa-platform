import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function host(
  role = 'TEACHER',
  organizationId = 'org-a',
  apiOverrides: Record<string, any> = {},
  props: { initialStudentId?: string } = {},
) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = false;
  let queued: (() => void)[] = [];
  let disposed = false;
  let updatesAfterDispose = 0;
  const cleanup = new Map<number, () => void>();
  const auth: any = { user: { id: 'user-a', role, organizationId }, activeContext: { organizationId } };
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
    getClassrooms: async () => ({ data: [{ id: 'class-a', name: 'Class A' }] }),
    getAttendanceSessions: async () => ({ data: [{ id: 'session-a', title: 'Morning', status: 'OPEN', presentCount: 1, totalStudents: 1 }] }),
    getAttendanceSessionById: async () => ({ data: { session: { id: 'session-a', title: 'Morning', status: 'OPEN', presentCount: 1, totalStudents: 1 }, roster: [{ studentId: 'student-a', studentName: 'Student A', studentIdNumber: 'S-1', status: 'PRESENT', notes: '' }] } }),
    createAttendanceSession: async () => ({ data: { id: 'session-new' } }),
    submitSessionRollCall: async () => ({ data: {} }),
    getAttendanceSummary: async () => ({ data: { attendanceRate: 80, totalDays: 5, presentDays: 4, absentDays: 1, lateDays: 0, excusedDays: 0, records: [] } }),
    getStudentAttendanceSummary: async () => ({ data: { attendanceRate: 80, totalDays: 5, presentDays: 4, absentDays: 1, lateDays: 0, excusedDays: 0, records: [] } }),
    ...apiOverrides,
  };
  const result = await build({
    entryPoints: ['src/platform/pages/AttendancePage.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'attendance-ui-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^attendance-ui-boundary$/ }, () => ({ path: 'attendance-ui-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args => args.importer.endsWith('AttendancePage.tsx')
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "export const usePlatformAuth = () => require('attendance-ui-boundary').auth;"
          : args.path === 'api'
          ? "export const platformApi = require('attendance-ui-boundary').api;"
          : "import React from 'react'; export default React; export const {useState,useRef,useEffect} = require('attendance-ui-boundary').hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { AttendancePage: (props?: { initialStudentId?: string }) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'attendance-ui-boundary' ? { api, hooks, auth } : nativeRequire(name), module, module.exports,
  );
  const previousAlert = globalThis.alert;
  globalThis.alert = (() => undefined) as typeof globalThis.alert;
  let tree: React.ReactNode;
  const render = () => {
    for (let count = 0; count < 10; count++) {
      cursor = 0; dirty = false; queued = [];
      tree = module.exports.AttendancePage(props);
      for (const effect of queued) effect();
      if (!dirty) return tree;
    }
    throw new Error('Attendance hooks did not settle');
  };
  const controls = () => elements(render());
  const html = () => renderToStaticMarkup(React.createElement(React.Fragment, null, render()));
  const flush = async (turns = 4) => {
    for (let turn = 0; turn < turns; turn++) {
      render();
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    render();
  };
  const button = (label: string) => {
    const found = controls().find(node => node.type === 'button' && renderToStaticMarkup(node).includes(label));
    assert.ok(found, 'button must exist: ' + label);
    return found;
  };
  const dispose = () => {
    disposed = true;
    for (const close of cleanup.values()) close();
    globalThis.alert = previousAlert;
  };
  await flush();
  return { api, auth, render, controls, html, flush, button, dispose, updatesAfterDispose: () => updatesAfterDispose };
}

const parentChildren = [
  { id: 'link-a', studentId: 'child-a', studentName: 'Child Alpha' },
  { id: 'link-b', studentId: 'child-b', studentName: 'Child Beta' },
];
const childSummary = (studentId: string) => ({
  studentId, attendanceRate: 100, totalDays: 1, presentDays: 1, absentDays: 0, lateDays: 0, excusedDays: 0,
  records: [{ id: 'record-' + studentId, date: '2026-10-29', status: 'PRESENT', notes: 'Attendance for ' + studentId }],
});
function childSelect(page: Awaited<ReturnType<typeof host>>) {
  const control = page.controls().find(node => node.type === 'select' && node.props['aria-label'] === 'اختر الطالب');
  assert.ok(control, 'parent must have a child selector');
  return control;
}

it('requests only the linked child selected by the parent dashboard URL', async t => {
  const reads: (string | undefined)[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async (id?: string) => { reads.push(id); return { data: childSummary(id!) }; },
  }, { initialStudentId: 'child-b' });
  t.after(page.dispose);
  assert.deepEqual(reads, ['child-b']);
  assert.match(page.html(), /Attendance for child-b/);
  assert.doesNotMatch(page.html(), /Attendance for child-a/);
  assert.equal(childSelect(page).props.value, 'child-b');
});

it('uses one linked child instead of an aggregate for a generic parent attendance page', async t => {
  const reads: (string | undefined)[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async (id?: string) => { reads.push(id); return { data: childSummary(id!) }; },
  });
  t.after(page.dispose);
  assert.deepEqual(reads, ['child-a']);
});

it('does not request attendance for an unavailable child or silently substitute another child', async t => {
  let reads = 0;
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async () => { reads++; return { data: childSummary('child-a') }; },
  }, { initialStudentId: 'not-linked' });
  t.after(page.dispose);
  assert.equal(reads, 0);
  assert.match(page.html(), /الطالب المطلوب غير مرتبط بحسابك/);
  assert.doesNotMatch(page.html(), /Attendance for child-a|100%/);
});

it('keeps the requested child after link loading fails and the parent retries', async t => {
  const reads: (string | undefined)[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => { throw new Error('PRIVATE_LINK_FAILURE'); },
    getAttendanceSummary: async (id?: string) => { reads.push(id); return { data: childSummary(id!) }; },
  }, { initialStudentId: 'child-b' });
  t.after(page.dispose);
  assert.doesNotMatch(page.html(), /PRIVATE_LINK_FAILURE/);
  page.api.getParentStudentLinks = async () => ({ data: parentChildren });
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.deepEqual(reads, ['child-b']);
  assert.match(page.html(), /Attendance for child-b/);
});

it('clears previous child records immediately and ignores a slower obsolete child response', async t => {
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async (id: string) => ({ data: childSummary(id) }),
  });
  t.after(page.dispose);
  const stale = deferred<any>();
  const latest = deferred<any>();
  page.api.getAttendanceSummary = (id: string) => id === 'child-b' ? stale.promise : latest.promise;
  const change = childSelect(page).props.onChange;
  const oldRead = change({ target: { value: 'child-b' } });
  await page.flush();
  assert.doesNotMatch(page.html(), /Attendance for child-a/);
  const newRead = childSelect(page).props.onChange({ target: { value: 'child-a' } });
  await page.flush();
  latest.resolve({ data: childSummary('child-a') });
  await newRead; await page.flush();
  stale.resolve({ data: childSummary('child-b') });
  await oldRead; await page.flush();
  assert.match(page.html(), /Attendance for child-a/);
  assert.doesNotMatch(page.html(), /Attendance for child-b/);
});

it('shows an unlinked-parent empty state without requesting an aggregate or inventing attendance', async t => {
  let reads = 0;
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: [] }),
    getAttendanceSummary: async () => { reads++; return { data: childSummary('child-a') }; },
  });
  t.after(page.dispose);
  assert.equal(reads, 0);
  assert.match(page.html(), /لا يوجد أبناء مرتبطون/);
  assert.doesNotMatch(page.html(), /100%|0 جلسة/);
});

it('shows a summary error without old-child data and retries only the selected child', async t => {
  const reads: string[] = [];
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async (id: string) => ({ data: childSummary(id) }),
  });
  t.after(page.dispose);
  page.api.getAttendanceSummary = async (id: string) => { reads.push(id); throw new Error('PRIVATE_SUMMARY_FAILURE'); };
  childSelect(page).props.onChange({ target: { value: 'child-b' } });
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /Attendance for child-a|0 جلسة|لا توجد سجلات حضور|PRIVATE_SUMMARY_FAILURE/);
  page.api.getAttendanceSummary = async (id: string) => { reads.push(id); return { data: childSummary(id) }; };
  await page.button('إعادة المحاولة').props.onClick(); await page.flush();
  assert.deepEqual(reads, ['child-b', 'child-b']);
  assert.match(page.html(), /Attendance for child-b/);
});

it('shows a genuine zero-session child summary without presenting perfect attendance', async t => {
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: [parentChildren[1]] }),
    getAttendanceSummary: async () => ({ data: { attendanceRate: null, totalDays: 0, presentDays: 0, absentDays: 0, lateDays: 0, excusedDays: 0, records: [] } }),
  });
  t.after(page.dispose);
  assert.match(page.html(), /0 جلسة/);
  assert.match(page.html(), /لا توجد سجلات حضور/);
  assert.doesNotMatch(page.html(), /100%/);
});

it('reloads teacher attendance when the active organization changes even if role is unchanged', async t => {
  const page = await host();
  t.after(page.dispose);
  let classroomsCalls = 0;
  page.api.getClassrooms = async () => ({ data: [{ id: `class-${++classroomsCalls}`, name: `Class ${classroomsCalls}` }] });
  page.auth.activeContext = { organizationId: 'org-b' };
  page.auth.user = { ...page.auth.user, organizationId: 'org-b' };
  page.render();
  await page.flush();
  assert.equal(classroomsCalls, 1);
  assert.match(page.html(), /Class 1/);
});

it('shows a retryable visible error when teacher attendance sessions fail to load', async t => {
  const page = await host();
  t.after(page.dispose);
  page.api.getAttendanceSessions = async () => { throw new Error('PRIVATE_SESSION_ERROR'); };
  const selects = page.controls().filter(node => node.type === 'select');
  assert.ok(selects.length > 0);
  await selects[0].props.onChange({ target: { value: 'class-a' } });
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_SESSION_ERROR/);
  page.api.getAttendanceSessions = async () => ({ data: [] });
  await page.button('إعادة المحاولة').props.onClick();
  await page.flush();
  assert.match(page.html(), /افتح جلسة لعرض كشف الحضور|لا توجد جلسات/);
});

it('retries the active roster directly instead of getting stuck on the same attendance session', async t => {
  const page = await host();
  t.after(page.dispose);
  const originalRoster = page.api.getAttendanceSessionById;
  page.api.getAttendanceSessionById = async () => { throw new Error('PRIVATE_ROSTER_ERROR'); };
  const dateInput = page.controls().find(node => node.type === 'input' && node.props.type === 'date');
  assert.ok(dateInput);
  await dateInput.props.onChange({ target: { value: '2026-10-19' } });
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_ROSTER_ERROR/);
  page.api.getAttendanceSessionById = originalRoster;
  await page.button('إعادة المحاولة').props.onClick();
  await page.flush();
  assert.match(page.html(), /Student A/);
  assert.doesNotMatch(page.html(), /animate-spin|PRIVATE_ROSTER_ERROR/);
});

it('does not display a fabricated 100 percent attendance rate when student summary loading fails', async t => {
  const page = await host('STUDENT', 'org-a', {
    getStudentAttendanceSummary: async () => { throw new Error('PRIVATE_SUMMARY_ERROR'); },
  });
  t.after(page.dispose);
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), />100%<|PRIVATE_SUMMARY_ERROR/);
});

it('prevents concurrent attendance saves before React state rerenders', async t => {
  const page = await host();
  t.after(page.dispose);
  const pending = deferred<any>();
  let saves = 0;
  page.api.submitSessionRollCall = () => { saves++; return pending.promise; };
  const save = page.button('حفظ واعتماد الكشف');
  const first = save.props.onClick();
  const second = save.props.onClick();
  assert.equal(saves, 1);
  pending.resolve({ data: {} });
  await Promise.all([first, second]);
  await page.flush();
  assert.match(page.html(), /Student A/);
  assert.doesNotMatch(page.html(), /animate-spin/);
});

it('keeps the current scope save locked when a stale prior-scope save finishes', async t => {
  const page = await host();
  t.after(page.dispose);
  const stale = deferred<any>();
  const current = deferred<any>();
  let saves = 0;
  page.api.submitSessionRollCall = () => {
    saves++;
    return saves === 1 ? stale.promise : current.promise;
  };

  const staleSave = page.button('حفظ واعتماد الكشف').props.onClick();
  assert.equal(saves, 1);

  page.auth.activeContext = { organizationId: 'org-b' };
  page.auth.user = { ...page.auth.user, organizationId: 'org-b' };
  page.render();
  await page.flush();

  const currentSave = page.button('حفظ واعتماد الكشف').props.onClick();
  assert.equal(saves, 2);

  stale.resolve({ data: {} });
  await staleSave;
  const duplicate = page.button('جاري الحفظ...').props.onClick();
  assert.equal(saves, 2);

  current.resolve({ data: {} });
  await Promise.all([currentSave, duplicate]);
  await page.flush();
});

it('keeps attendance input available and shows an inline retryable error after save failure', async t => {
  const page = await host();
  t.after(page.dispose);
  page.api.submitSessionRollCall = async () => { throw new Error('PRIVATE_SAVE_ERROR'); };
  await page.button('حفظ واعتماد الكشف').props.onClick();
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_SAVE_ERROR/);
  assert.match(page.html(), /Student A/);
});

it('prevents concurrent session creation and reports creation failure inline', async t => {
  const page = await host();
  t.after(page.dispose);
  const pending = deferred<any>();
  let creates = 0;
  page.api.createAttendanceSession = () => { creates++; return pending.promise; };
  page.button('جلسة نداء / حصة').props.onClick();
  page.render();
  const form = page.controls().find(node => node.type === 'form');
  assert.ok(form);
  const event = { preventDefault() {} };
  const first = form.props.onSubmit(event);
  const second = form.props.onSubmit(event);
  assert.equal(creates, 1);
  pending.reject(new Error('PRIVATE_CREATE_ERROR'));
  await Promise.allSettled([first, second]);
  await page.flush();
  assert.ok(page.controls().some(node => node.props.role === 'alert'));
  assert.doesNotMatch(page.html(), /PRIVATE_CREATE_ERROR/);
  assert.match(page.html(), /طابور الصباح والحضور اليومي/);
});

it('keeps the current scope session creation locked when a stale prior-scope create finishes', async t => {
  const page = await host();
  t.after(page.dispose);
  const stale = deferred<any>();
  const current = deferred<any>();
  let creates = 0;
  page.api.createAttendanceSession = () => {
    creates++;
    return creates === 1 ? stale.promise : current.promise;
  };
  const event = { preventDefault() {} };

  page.button('جلسة نداء / حصة').props.onClick();
  page.render();
  let form = page.controls().find(node => node.type === 'form');
  assert.ok(form);
  const staleCreate = form.props.onSubmit(event);
  assert.equal(creates, 1);

  page.auth.activeContext = { organizationId: 'org-b' };
  page.auth.user = { ...page.auth.user, organizationId: 'org-b' };
  page.render();
  await page.flush();

  page.button('جلسة نداء / حصة').props.onClick();
  page.render();
  form = page.controls().find(node => node.type === 'form');
  assert.ok(form);
  const currentCreate = form.props.onSubmit(event);
  assert.equal(creates, 2);

  stale.resolve({ data: { id: 'session-stale' } });
  await staleCreate;
  form = page.controls().find(node => node.type === 'form');
  assert.ok(form);
  const duplicate = form.props.onSubmit(event);
  assert.equal(creates, 2);

  current.resolve({ data: { id: 'session-current' } });
  await Promise.all([currentCreate, duplicate]);
  await page.flush();
});

it('ignores pending attendance responses after unmount', async () => {
  const page = await host();
  const pending = deferred<any>();
  page.api.getAttendanceSessions = () => pending.promise;
  const classroomSelect = page.controls().find(node => node.type === 'select');
  assert.ok(classroomSelect);
  const change = classroomSelect.props.onChange({ target: { value: 'class-a' } });
  page.dispose();
  pending.resolve({ data: [] });
  await change;
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(page.updatesAfterDispose(), 0);
});

for (const filter of ['classroom', 'date'] as const) {
  it('clears obsolete sessions and rejects captured session controls after changing ' + filter, async t => {
    const page = await host(); t.after(page.dispose);
    const oldSession = page.button('Morning').props.onClick;
    const pending = deferred<any>(); let rosterReads = 0;
    page.api.getAttendanceSessions = () => pending.promise;
    page.api.getAttendanceSessionById = async () => { rosterReads++; return { data: { session: { id:'session-a',status:'OPEN' }, roster: [] } }; };
    const control = page.controls().find(node => filter === 'classroom' ? node.type === 'select' : node.type === 'input' && node.props.type === 'date')!;
    const changing = control.props.onChange({target:{value:filter === 'classroom' ? 'class-b' : '2026-10-22'}});
    try {
      assert.ok(!page.controls().some(node => node.type === 'button' && renderToStaticMarkup(node).includes('Morning')));
      oldSession();
      await page.flush();
      assert.equal(rosterReads,0,'a captured old session control must not load its roster');
    } finally {
      pending.resolve({data:[]});
      await changing;
    }
    await page.flush();
    assert.doesNotMatch(page.html(),/Student A|Morning/);
  });
}
it('uses the latest date when initial classrooms finish loading', async t => {
  const pending = deferred<any>(); const dates:string[]=[];
  const page = await host('TEACHER','org-a',{
    getClassrooms:()=>pending.promise,
    getAttendanceSessions:async(args:any)=>{dates.push(args.date);return{data:[]};},
  }); t.after(page.dispose);
  const date=page.controls().find(node=>node.type==='input'&&node.props.type==='date')!;
  await date.props.onChange({target:{value:'2026-10-22'}});
  pending.resolve({data:[{id:'class-a',name:'Class A'}]}); await page.flush();
  assert.deepEqual(dates,['2026-10-22']);
});
it('ignores an initial classroom result after leaving and revisiting the same school',async t=>{
  const old=deferred<any>();let calls=0;
  const page=await host('TEACHER','org-a',{getClassrooms:()=>++calls===1?old.promise:Promise.resolve({data:[{id:'class-current-'+calls,name:'CURRENT-'+calls}]})});
  t.after(page.dispose);
  for(const org of ['org-b','org-a']){
    page.auth.activeContext={organizationId:org};page.auth.user={...page.auth.user,organizationId:org};
    page.render();await page.flush();
  }
  old.resolve({data:[{id:'class-obsolete',name:'OBSOLETE-CLASS'}]});await page.flush();
  assert.equal(page.controls().find(node=>node.type==='select')!.props.value,'class-current-3');
  assert.doesNotMatch(page.html(),/OBSOLETE-CLASS/);
});
for(const kind of ['save','create']as const){
  for(const finish of ['success','error']as const){
    it('ignores an old '+kind+' '+finish+' after school A to B to A while a current write is pending',async t=>{
      const page=await host();t.after(page.dispose);
      const old=deferred<any>();const current=deferred<any>();let writes=0;
      page.api.submitSessionRollCall=()=>++writes===1?old.promise:current.promise;
      page.api.createAttendanceSession=()=>++writes===1?old.promise:current.promise;
      const start=()=>{
        if(kind==='save')return page.button('حفظ واعتماد الكشف').props.onClick();
        page.button('جلسة نداء / حصة').props.onClick();
        return page.controls().find(node=>node.type==='form')!.props.onSubmit({preventDefault(){}});
      };
      const first=start();
      for(const org of ['org-b','org-a']){
        page.auth.activeContext={organizationId:org};page.auth.user={...page.auth.user,organizationId:org};
        page.render();await page.flush();
      }
      const second=start();let reads=0;
      page.api.getAttendanceSessions=async()=>{reads++;return{data:[]};};
      page.api.getAttendanceSessionById=async()=>{reads++;return{data:{session:{id:'session-a',status:'OPEN'},roster:[]}};};
      try{
        if(finish==='success')old.resolve({data:{id:'old-session'}});else old.reject(new Error('PRIVATE_STALE_WRITE'));
        await first;await page.flush();
        assert.equal(reads,0,'an obsolete write cannot refresh the revisited school');
        assert.ok(!page.controls().some(node=>node.props.role==='alert'));
        if(kind==='save')assert.equal(page.button('جاري الحفظ...').props.disabled,true);
        else{
          assert.ok(page.controls().some(node=>node.type==='form'));
          assert.equal(page.button('جاري الإنشاء...').props.disabled,true);
        }
      }finally{
        current.resolve({data:{id:'current-session'}});
        await Promise.allSettled([first,second]);await page.flush();
      }
    });
  }
}

it('reloads parent attendance after membership changes within the same school', async t => {
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async (id: string) => ({ data: childSummary(id) }),
  });
  t.after(page.dispose);
  const nextLinks = deferred<any>();
  page.api.getParentStudentLinks = () => nextLinks.promise;
  page.auth.activeContext = { organizationId: 'org-a', membershipId: 'membership-b', type: 'SCHOOL', role: 'PARENT' };
  await page.flush();
  assert.doesNotMatch(page.html(), /Attendance for child-a|Child Alpha/);
  nextLinks.resolve({ data: [parentChildren[1]] });
  await page.flush();
  assert.match(page.html(), /Attendance for child-b/);
});

it('ignores a late attendance summary from a previous membership', async t => {
  const oldSummary = deferred<any>();
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: () => oldSummary.promise,
  });
  t.after(page.dispose);
  page.api.getParentStudentLinks = async () => ({ data: [parentChildren[1]] });
  page.api.getAttendanceSummary = async (id: string) => ({ data: childSummary(id) });
  page.auth.activeContext = { organizationId: 'org-a', membershipId: 'membership-b' };
  await page.flush();
  oldSummary.resolve({ data: childSummary('child-a') });
  await page.flush();
  assert.match(page.html(), /Attendance for child-b/);
  assert.doesNotMatch(page.html(), /Attendance for child-a/);
});

it('rejects retained parent child controls after leaving and revisiting the same school', async t => {
  let reads = 0;
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async (id: string) => { reads++; return { data: childSummary(id) }; },
  });
  t.after(page.dispose);
  const oldChange = childSelect(page).props.onChange;
  page.auth.activeContext.organizationId = 'org-b';
  await page.flush();
  page.auth.activeContext.organizationId = 'org-a';
  await page.flush();
  const before = reads;
  oldChange({ target: { value: 'child-b' } });
  await page.flush();
  assert.equal(reads, before);
  assert.equal(childSelect(page).props.value, 'child-a');
  childSelect(page).props.onChange({ target: { value: 'child-b' } });
  await page.flush();
  assert.equal(reads, before + 1);
  assert.match(page.html(), /Attendance for child-b/);
});

it('rejects a retained parent retry after leaving and revisiting the same school', async t => {
  let reads = 0;
  const page = await host('PARENT', 'org-a', {
    getParentStudentLinks: async () => ({ data: parentChildren }),
    getAttendanceSummary: async () => { reads++; throw new Error('offline'); },
  });
  t.after(page.dispose);
  const oldRetry = page.button('إعادة المحاولة').props.onClick;
  page.auth.activeContext.organizationId = 'org-b';
  await page.flush();
  page.auth.activeContext.organizationId = 'org-a';
  await page.flush();
  const before = reads;
  await oldRetry();
  await page.flush();
  assert.equal(reads, before);
  page.api.getAttendanceSummary = async (id: string) => { reads++; return { data: childSummary(id) }; };
  await page.button('إعادة المحاولة').props.onClick();
  await page.flush();
  assert.equal(reads, before + 1);
  assert.match(page.html(), /Attendance for child-a/);
});
