import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import type { StudentBehaviorRecord } from '../src/platform/types.ts';
import { mountJourneyPage } from './helpers/pageJourneyHost.ts';

const record = (studentId: string): StudentBehaviorRecord => ({
  id: `note-${studentId}`, organizationId: 'school', studentId, title: `Note ${studentId}`,
  type: 'MERIT', description: 'Synthetic note', points: 1, incidentDate: '2026-10-30',
  recordedBy: 'teacher', status: 'OPEN', createdAt: '2026-10-30T00:00:00Z',
});
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status < 400, data, error: status >= 400 ? 'Synthetic failure' : undefined }), {
  status, headers: { 'Content-Type': 'application/json' },
});
const deferred = () => {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(yes => { resolve = yes; });
  return { promise, resolve };
};

const fixture = async (testContext: TestContext, role = 'TEACHER') => {
  const oldFetch = globalThis.fetch;
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key),
  } });
  const reads: { studentId: string; result: ReturnType<typeof deferred> }[] = [];
  const writes: { method: string; path: string; result: ReturnType<typeof deferred> }[] = [];
  globalThis.fetch = (input, options) => {
    const url = new URL(String(input), 'https://fixture.test');
    const method = options?.method ?? 'GET';
    if (method !== 'GET') {
      assert.match(url.pathname, /^\/api\/v1\/students\/behavior\/note-[ab]$/);
      const result = deferred(); writes.push({ method, path: url.pathname, result }); return Promise.resolve(result.promise);
    }
    if (url.pathname === '/api/v1/students') return Promise.resolve(response([{ id: 'a', fullName: 'Student A' }, { id: 'b', fullName: 'Student B' }]));
    const match = url.pathname.match(/^\/api\/v1\/students\/([ab])\/behavior$/);
    assert.ok(match, `Unexpected request ${url.pathname}`);
    const result = deferred(); reads.push({ studentId: match[1], result }); return Promise.resolve(result.promise);
  };
  const page = await mountJourneyPage('src/platform/components/StudentBehaviorManager.tsx', 'StudentBehaviorManager', { id: 'actor', role, organizationId: 'school' });
  testContext.after(() => {
    page.dispose(); globalThis.fetch = oldFetch;
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor); else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const flush = async () => { for (let i = 0; i < 5; i++) { await new Promise<void>(resolve => setImmediate(resolve)); page.render(); } };
  const rows = () => page.controls().filter(e => typeof e.type === 'function' && e.props.record).map(e => e.props as {
    record: StudentBehaviorRecord; disabled: boolean; isAdmin: boolean;
    onSave: (record: StudentBehaviorRecord, status: 'RESOLVED', action: string) => Promise<void>;
    onDelete: (id: string) => Promise<void>;
  });
  const select = (id: string) => {
    const control = page.controls().find(e => e.type === 'select'); assert.ok(control);
    control.props.onChange({ target: { value: id } }); page.render();
  };
  page.button('إدارة حالات السلوك').props.onClick(); page.render(); await flush();
  assert.equal(reads[0].studentId, 'a');
  reads[0].result.resolve(response([record('a')])); await flush();
  return { page, reads, writes, flush, rows, select };
};

it('clears the previous student records when the next student load fails', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  assert.equal(environment.rows()[0].record.studentId, 'a');
  environment.select('b'); environment.reads[1].result.resolve(response(null, 503)); await environment.flush();
  assert.equal(environment.rows().length, 0, 'student A records must not appear under student B');
  assert.ok(environment.page.controls().some(e => e.props.role === 'alert'));
});

it('ignores pending records after clearing the student selection or closing the dialog', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.select('b'); environment.select('');
  environment.reads[1].result.resolve(response([record('b')])); await environment.flush();
  assert.equal(environment.rows().length, 0);
  environment.select('a');
  const close = environment.page.controls().find(e => e.type === 'button' && e.props['aria-label'] === 'إغلاق إدارة حالات السلوك');
  assert.ok(close); close.props.onClick(); environment.page.render();
  environment.reads[2].result.resolve(response([record('a')])); await environment.flush();
  assert.equal(environment.rows().length, 0);
});

it('serializes rapid save/delete calls and ignores stale callbacks after changing students', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext, 'ORG_ADMIN');
  const row = environment.rows()[0];
  const saving = row.onSave(row.record, 'RESOLVED', 'Handled');
  // Call the same render's callbacks before React can update savingId.
  const duplicateSave = row.onSave(row.record, 'RESOLVED', 'Handled twice');
  const duplicateDelete = row.onDelete(row.record.id);
  assert.equal(environment.writes.length, 1);
  assert.equal(environment.rows()[0].disabled, true);
  environment.select('b'); environment.reads[1].result.resolve(response([record('b')])); await environment.flush();
  environment.writes[0].result.resolve(response({ ...record('a'), status: 'RESOLVED' }));
  await Promise.all([saving, duplicateSave, duplicateDelete]); await environment.flush();
  assert.equal(environment.rows()[0].record.studentId, 'b');
  await row.onSave(row.record, 'RESOLVED', 'Stale callback');
  assert.equal(environment.writes.length, 1);
});

it('keeps the persisted status on save failure, unlocks retry and allows only admins to delete', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  let row = environment.rows()[0];
  await row.onDelete(row.record.id); assert.equal(environment.writes.length, 0);
  const saving = row.onSave(row.record, 'RESOLVED', 'Handled');
  environment.writes[0].result.resolve(response(null, 503)); await saving; await environment.flush();
  row = environment.rows()[0];
  assert.equal(row.record.status, 'OPEN'); assert.equal(row.disabled, false); assert.equal(row.isAdmin, false);
  const retry = row.onSave(row.record, 'RESOLVED', 'Retry');
  environment.writes[1].result.resolve(response({ ...record('a'), status: 'RESOLVED', actionTaken: 'Retry' }));
  await retry; await environment.flush(); assert.equal(environment.rows()[0].record.status, 'RESOLVED');
});

it('administrator deletion keeps a failed row and removes it only after a successful retry', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext, 'ORG_ADMIN');
  const row = environment.rows()[0];
  const deleting = row.onDelete(row.record.id);
  const duplicate = row.onDelete(row.record.id);
  assert.equal(environment.writes.length, 1);
  assert.equal(environment.writes[0].method, 'DELETE'); assert.equal(environment.rows().length, 1);
  environment.writes[0].result.resolve(response(null, 503)); await Promise.all([deleting, duplicate]); await environment.flush();
  assert.equal(environment.rows().length, 1); assert.equal(environment.rows()[0].disabled, false);
  const retry = environment.rows()[0].onDelete(row.record.id);
  environment.writes[1].result.resolve(response(null)); await retry; await environment.flush();
  assert.equal(environment.rows().length, 0);
});

it('a failed write for the previous student does not show an error on the new student', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  const row = environment.rows()[0];
  const saving = row.onSave(row.record, 'RESOLVED', 'Handled');
  environment.select('b'); environment.reads[1].result.resolve(response([record('b')])); await environment.flush();
  environment.writes[0].result.resolve(response(null, 503)); await saving; await environment.flush();
  assert.equal(environment.rows()[0].record.studentId, 'b');
  assert.equal(environment.page.controls().some(e => e.props.role === 'alert'), false);
});

it('keeps the original row when a save response is incomplete or belongs to another student/school', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  for (const data of [undefined, { ...record('a'), status: 'RESOLVED', studentId: 'b' }, { ...record('a'), status: 'RESOLVED', organizationId: 'other-school' }]) {
    const row = environment.rows()[0];
    const saving = row.onSave(row.record, 'RESOLVED', 'Handled');
    const request = environment.writes.at(-1); assert.ok(request);
    request.result.resolve(response(data)); await saving; await environment.flush();
    assert.equal(environment.rows()[0].record.studentId, 'a');
    assert.equal(environment.rows()[0].record.status, 'OPEN');
    assert.equal(environment.rows()[0].disabled, false);
    assert.ok(environment.page.controls().some(e => e.props.role === 'alert'));
  }
});

it('uses the active school role rather than the account role for behavior management', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext, 'ORG_ADMIN');
  environment.page.auth.activeContext.role = 'TEACHER'; environment.page.render();
  environment.page.button('إدارة حالات السلوك').props.onClick(); environment.page.render(); await environment.flush();
  const teacherRead = environment.reads.at(-1); assert.ok(teacherRead);
  teacherRead.result.resolve(response([record('a')])); await environment.flush();
  assert.equal(environment.rows()[0].isAdmin, false, 'a teacher membership must not inherit account admin delete controls');
  const count = environment.writes.length;
  await environment.rows()[0].onDelete('note-a'); assert.equal(environment.writes.length, count);
  environment.page.auth.user.role = 'PARENT'; environment.page.render();
  assert.equal(environment.rows().length, 1, 'the active teacher membership controls access even if the account role differs');
  environment.page.auth.activeContext.role = 'PARENT'; environment.page.render();
  assert.equal(environment.page.controls().length, 0, 'a parent membership has no staff behavior controls');
  environment.page.auth.activeContext.type = 'PERSONAL';
  environment.page.auth.activeContext.role = 'ORG_ADMIN'; environment.page.render();
  assert.equal(environment.page.controls().length, 0, 'personal context never exposes school management');
});

it('clears school state and ignores stale writes when the active membership changes', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext, 'ORG_ADMIN');
  const row = environment.rows()[0];
  const saving = row.onSave(row.record, 'RESOLVED', 'School A');
  const readsBeforeSwitch = environment.reads.length;
  environment.page.auth.activeContext.organizationId = 'school-b';
  environment.page.auth.activeContext.membershipId = 'school-b-membership';
  environment.page.render();
  assert.equal(environment.rows().length, 0);
  assert.equal(environment.reads.length, readsBeforeSwitch, 'must not load the previous student in the new school');
  const writesBefore = environment.writes.length;
  await row.onDelete(row.record.id); assert.equal(environment.writes.length, writesBefore);
  environment.page.button('إدارة حالات السلوك').props.onClick(); environment.page.render(); await environment.flush();
  assert.ok(environment.reads.length > readsBeforeSwitch, 'new school loads only after reopening');
  const schoolRead = environment.reads.at(-1); assert.ok(schoolRead);
  schoolRead.result.resolve(response([{ ...record('a'), organizationId: 'school-b' }])); await environment.flush();
  const nextRow = environment.rows()[0];
  const nextSaving = nextRow.onSave(nextRow.record, 'RESOLVED', 'School B');
  assert.equal(environment.writes.length, 2, 'the new school must not remain locked by the old request');
  environment.writes[0].result.resolve(response(null, 503)); await saving; await environment.flush();
  assert.equal(environment.page.controls().some(e => e.props.role === 'alert'), false);
  assert.equal(environment.rows()[0].disabled, true, 'old completion must not unlock the new in-flight write');
  environment.writes[1].result.resolve(response({ ...record('a'), organizationId: 'school-b', status: 'RESOLVED' }));
  await nextSaving; await environment.flush(); assert.equal(environment.rows()[0].disabled, false);
});

it('ignores a save result after closing and reopening the same student dialog', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  const row = environment.rows()[0];
  const saving = row.onSave(row.record, 'RESOLVED', 'Old dialog');
  const close = environment.page.controls().find(element => element.props['aria-label'] === 'إغلاق إدارة حالات السلوك');
  assert.ok(close);
  close.props.onClick(); environment.page.render();
  environment.page.button('إدارة حالات السلوك').props.onClick(); environment.page.render();
  await environment.flush();
  const reopenedRead = environment.reads.at(-1); assert.ok(reopenedRead);
  assert.equal(environment.reads.length, 2);
  reopenedRead.result.resolve(response([{ ...record('a'), actionTaken: 'Fresh read' }]));
  await environment.flush();
  assert.equal(environment.rows()[0].disabled, true);
  environment.writes[0].result.resolve(response({ ...record('a'), status: 'RESOLVED', actionTaken: 'Old dialog' }));
  await saving; await environment.flush();
  assert.equal(environment.rows()[0].record.status, 'OPEN');
  assert.equal(environment.rows()[0].record.actionTaken, 'Fresh read');
  assert.equal(environment.rows()[0].disabled, false);
  assert.equal(environment.writes.length, 1);
});
