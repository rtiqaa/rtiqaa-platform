import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { mountJourneyPage } from './helpers/pageJourneyHost.ts';

const reply = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status < 400, data, error: 'Synthetic failure' }), { status, headers: { 'Content-Type': 'application/json' } });
const deferred = () => {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(yes => { resolve = yes; });
  return { promise, resolve };
};
const link = (id: string) => ({ id: `link-${id}`, studentId: id, studentName: `Child ${id}` });
const dossier = (id: string) => ({ behaviorRecords: [{ id: `note-${id}`, studentId: id, title: `Note for ${id}`, status: 'UNDER_REVIEW', actionTaken: `Action for ${id}` }] });

const fixture = async (testContext: TestContext) => {
  const oldFetch = globalThis.fetch;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key),
  } });
  const links: ReturnType<typeof deferred>[] = [];
  const dossiers: { studentId: string; response: ReturnType<typeof deferred> }[] = [];
  globalThis.fetch = (input, options) => {
    assert.equal(options?.method ?? 'GET', 'GET', 'parent view must never mutate data');
    const url = new URL(String(input), 'https://fixture.test');
    if (url.pathname === '/api/v1/academic/parent-links') {
      const result = deferred(); links.push(result); return result.promise;
    }
    const match = url.pathname.match(/^\/api\/v1\/students\/([^/]+)\/dossier$/);
    assert.ok(match, `Unexpected URL ${url.pathname}`);
    const response = deferred(); dossiers.push({ studentId: match[1], response }); return response.promise;
  };
  const page = await mountJourneyPage('src/platform/components/ParentBehaviorStatusPanel.tsx', 'ParentBehaviorStatusPanel', { id: 'parent-a', role: 'PARENT', organizationId: 'school-a' });
  testContext.after(() => {
    page.dispose(); globalThis.fetch = oldFetch;
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor); else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const flush = async () => { for (let i = 0; i < 5; i++) { await new Promise<void>(resolve => setImmediate(resolve)); page.render(); } };
  return { page, links, dossiers, flush };
};

it('clears previous school records and reloads only the active parent membership', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.links[0].resolve(reply([link('a')])); await environment.flush();
  environment.dossiers[0].response.resolve(reply(dossier('a'))); await environment.flush();
  assert.match(environment.page.html(), /Note for a/);
  environment.page.auth.activeContext.organizationId = 'school-b';
  environment.page.auth.activeContext.membershipId = 'membership-b'; environment.page.render();
  assert.doesNotMatch(environment.page.html(), /Note for a|Child a|Action for a/);
  assert.equal(environment.links.length, 2);
  environment.links[1].resolve(reply([link('b')])); await environment.flush();
  environment.dossiers[1].response.resolve(reply(dossier('b'))); await environment.flush();
  assert.match(environment.page.html(), /Note for b/); assert.doesNotMatch(environment.page.html(), /Note for a/);
});

it('ignores a previous account dossier response after the new account has loaded', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.links[0].resolve(reply([link('a')])); await environment.flush();
  environment.page.auth.user.id = 'parent-b'; environment.page.render();
  assert.equal(environment.links.length, 2);
  environment.links[1].resolve(reply([link('b')])); await environment.flush();
  environment.dossiers[1].response.resolve(reply(dossier('b'))); await environment.flush();
  environment.dossiers[0].response.resolve(reply(dossier('a'))); await environment.flush();
  assert.match(environment.page.html(), /Child b/); assert.doesNotMatch(environment.page.html(), /Child a|Note for a/);
});

it('does not request dossiers from stale links or show school records in personal/non-parent contexts', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.page.auth.activeContext.role = 'TEACHER'; environment.page.render();
  assert.equal(environment.page.controls().length, 0);
  environment.links[0].resolve(reply([link('a')])); await environment.flush();
  assert.equal(environment.dossiers.length, 0, 'cancelled parent links must not trigger child reads');
  environment.page.auth.activeContext.role = 'PARENT';
  environment.page.auth.activeContext.type = 'PERSONAL'; environment.page.render();
  assert.equal(environment.page.controls().length, 0);
  assert.equal(environment.links.length, 1);
});

it('keeps each child result separate when one dossier fails and offers no mutation controls', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.links[0].resolve(reply([link('a'), link('b')])); await environment.flush();
  assert.deepEqual(environment.dossiers.map(item => item.studentId), ['a', 'b']);
  environment.dossiers[0].response.resolve(reply(dossier('a')));
  environment.dossiers[1].response.resolve(reply(null, 403)); await environment.flush();
  const html = environment.page.html();
  assert.match(html, /Child a/); assert.match(html, /Note for a/); assert.match(html, /UNDER_REVIEW/);
  assert.match(html, /Child b/); assert.match(html, /تعذر تحميل السجل لهذا الطالب/);
  assert.doesNotMatch(html, /Note for b/);
  assert.equal(environment.page.controls().some(e => e.type === 'button' || e.type === 'input' || e.type === 'select'), false);
});

it('shows a links error rather than an empty-family claim when loading fails', { timeout: 10000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.links[0].resolve(reply(null, 503)); await environment.flush();
  assert.match(environment.page.html(), /تعذر تحميل حالات السلوك/);
  assert.doesNotMatch(environment.page.html(), /لا يوجد أبناء/);
  assert.equal(environment.dossiers.length, 0);
});
