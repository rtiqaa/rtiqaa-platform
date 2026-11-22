import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { build } from 'esbuild';
import type { platformApi } from '../src/platform/services/api.ts';
import type { studentBehaviorApi } from '../src/platform/services/studentBehaviorApi.ts';

const record = {
  id: 'note', organizationId: 'school-a', studentId: 'student-a', status: 'RESOLVED',
  type: 'MERIT', title: 'Synthetic note', description: 'Synthetic description', points: 1,
  incidentDate: '2026-10-30', recordedBy: 'teacher', createdAt: '2026-10-30T00:00:00Z', actionTaken: 'Handled',
};

const fixture = async (testContext: TestContext) => {
  const originalFetch = globalThis.fetch;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key),
  } });
  testContext.after(() => {
    globalThis.fetch = originalFetch;
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor); else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const bundle = await build({ stdin: { contents: "export {platformApi} from './src/platform/services/api'; export {studentBehaviorApi} from './src/platform/services/studentBehaviorApi';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'cjs' });
  const module = { exports: {} as { platformApi: typeof platformApi; studentBehaviorApi: typeof studentBehaviorApi } };
  new Function('module', 'exports', bundle.outputFiles[0].text)(module, module.exports);
  const { platformApi: api, studentBehaviorApi: behavior } = module.exports;
  api.setToken('synthetic-token'); api.setTenantSlug('school-a');
  return { api, behavior, stored };
};
const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

it('behavior writes use the current token, tenant, encoded ID and expected method/body', async testContext => {
  const { behavior } = await fixture(testContext);
  const calls: { url: string; options?: RequestInit }[] = [];
  globalThis.fetch = (input, options) => { calls.push({ url: String(input), options }); return Promise.resolve(reply(200, { success: true, data: { ...record, id: 'note/a?' } })); };
  await behavior.updateStudentBehavior('note/a?', { status: 'RESOLVED', actionTaken: 'Handled' });
  await behavior.deleteStudentBehavior('note/a?');
  assert.equal(calls[0].url, '/api/v1/students/behavior/note%2Fa%3F');
  assert.equal(calls[0].options?.method, 'PUT');
  assert.deepEqual(JSON.parse(String(calls[0].options?.body)), { status: 'RESOLVED', actionTaken: 'Handled' });
  assert.equal(calls[1].url, calls[0].url); assert.equal(calls[1].options?.method, 'DELETE');
  for (const call of calls) {
    const headers = new Headers(call.options?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer synthetic-token');
    assert.equal(headers.get('X-Tenant-Slug'), 'school-a');
  }
});

it('rejects an incomplete or mismatched saved record instead of reporting success', async testContext => {
  const { behavior } = await fixture(testContext);
  const invalid: unknown[] = [
    undefined, null, [], {}, { id: 'note' }, { ...record, id: 'another-note' },
    { ...record, studentId: null }, { ...record, status: 'UNKNOWN' },
    { ...record, title: 17 }, { ...record, actionTaken: [] }, { ...record, points: '1' },
    { ...record, organizationId: '' }, { ...record, type: 'UNKNOWN' },
    { ...record, points: null },
  ];
  for (const data of invalid) {
    globalThis.fetch = () => Promise.resolve(reply(200, { success: true, data }));
    await assert.rejects(behavior.updateStudentBehavior('note', { status: 'RESOLVED' }), /INVALID_RESPONSE/);
  }
  globalThis.fetch = () => Promise.resolve(reply(200, { success: true, data: record }));
  assert.deepEqual((await behavior.updateStudentBehavior('note', { status: 'RESOLVED' })).data, record);
});

it('rejects non-boolean success flags for updates and deletion', async testContext => {
  const { behavior } = await fixture(testContext);
  for (const success of ['false', 'true', 1, {}, []]) {
    globalThis.fetch = () => Promise.resolve(reply(200, { success, data: record }));
    await assert.rejects(behavior.updateStudentBehavior('note', { status: 'RESOLVED' }));
    await assert.rejects(behavior.deleteStudentBehavior('note'));
  }
});

it('an authenticated behavior update 401 invalidates the current session once', async testContext => {
  const { api, behavior, stored } = await fixture(testContext);
  let invalidations = 0; api.onSessionInvalidated(() => { ++invalidations; });
  globalThis.fetch = () => Promise.resolve(reply(401, { success: false, message: 'Session expired' }));
  await assert.rejects(behavior.updateStudentBehavior('note', { status: 'RESOLVED' }), /Session expired/);
  assert.equal(api.getToken(), null); assert.equal(stored.has('rtiqa_platform_token'), false);
  assert.equal(invalidations, 1);
});

it('a malformed 401 response still invalidates the current session on deletion', async testContext => {
  const { api, behavior } = await fixture(testContext);
  globalThis.fetch = () => Promise.resolve(new Response('not JSON', { status: 401 }));
  await assert.rejects(behavior.deleteStudentBehavior('note'), /INVALID_RESPONSE/);
  assert.equal(api.getToken(), null);
});

it('a stale behavior 401 cannot invalidate a newer session', async testContext => {
  const { api, behavior, stored } = await fixture(testContext);
  let finish!: (response: Response) => void;
  let invalidations = 0; api.onSessionInvalidated(() => { ++invalidations; });
  globalThis.fetch = () => new Promise<Response>(resolve => { finish = resolve; });
  const request = behavior.deleteStudentBehavior('note');
  api.setToken('new-synthetic-token');
  finish(reply(401, { success: false, message: 'Old session expired' }));
  await assert.rejects(request, /Old session expired/);
  assert.equal(api.getToken(), 'new-synthetic-token'); assert.equal(stored.get('rtiqa_platform_token'), 'new-synthetic-token');
  assert.equal(invalidations, 0);
});

it('403 and network failures reject the write without destroying the authenticated session', async testContext => {
  const { api, behavior } = await fixture(testContext);
  globalThis.fetch = () => Promise.resolve(reply(403, { success: false, error: 'FORBIDDEN' }));
  await assert.rejects(behavior.updateStudentBehavior('note', { status: 'RESOLVED' }), /FORBIDDEN/);
  assert.equal(api.getToken(), 'synthetic-token');
  globalThis.fetch = () => { throw new Error('Synthetic offline'); };
  await assert.rejects(behavior.deleteStudentBehavior('note'), /Synthetic offline/);
  assert.equal(api.getToken(), 'synthetic-token');
});

it('invalid and unsuccessful responses never resolve a behavior write as successful', async testContext => {
  const { behavior } = await fixture(testContext);
  for (const data of [null, [], { success: false, error: 'WRITE_FAILED' }]) {
    globalThis.fetch = () => Promise.resolve(reply(200, data));
    await assert.rejects(behavior.updateStudentBehavior('note', { status: 'RESOLVED' }));
  }
  globalThis.fetch = () => Promise.resolve(new Response('invalid JSON', { status: 200 }));
  await assert.rejects(behavior.deleteStudentBehavior('note'), /INVALID_RESPONSE/);
});
