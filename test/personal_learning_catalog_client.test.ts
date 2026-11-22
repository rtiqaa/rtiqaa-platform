import assert from 'node:assert/strict';
import { it } from 'node:test';
import { publicLearningCatalog } from '../src/platform/services/publicLearningCatalog.ts';

it('reads the public catalog with encoded filters and no credentials or tenant headers', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let requested = '';
  let options: RequestInit | undefined;
  const controller = new AbortController();
  globalThis.fetch = (url, init) => {
    requested = String(url); options = init;
    return Promise.resolve(Response.json({ success: true, data: [], total: 0, limit: 20, offset: 20 }));
  };
  await publicLearningCatalog.list({ search: 'خطة & study', locale: 'ar', offset: 20 }, controller.signal);
  const url = new URL(requested, 'http://fixture.test');
  assert.equal(url.pathname, '/api/v1/learning/catalog');
  assert.equal(url.searchParams.get('search'), 'خطة & study');
  assert.equal(url.searchParams.get('locale'), 'ar');
  assert.equal(url.searchParams.get('offset'), '20');
  assert.equal(options?.credentials, 'omit');
  assert.equal(options?.signal, controller.signal);
  assert.ok(options && !Object.hasOwn(options, 'headers'));
  assert.equal(options?.cache, 'no-store');
});

it('encodes a content identifier as one path segment and refreshes without cached bodies', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let requested = '';
  globalThis.fetch = url => {
    requested = String(url);
    return Promise.resolve(Response.json({ success: true, data: { id: 'a/b?', contentItemId: 'item-a', version: 1, kind: 'TEXT', title: 'A', locale: 'en', licenseType: 'CC_BY_4_0', publishedAt: '2026-11-13T00:00:00Z', allowedMarkets: [], body: '<script>text only</script>' } }));
  };
  const detail = await publicLearningCatalog.get('a/b?');
  assert.equal(requested, '/api/v1/learning/catalog/a%2Fb%3F');
  assert.equal(detail.body, '<script>text only</script>');
});

it('rejects unavailable, unsuccessful and malformed responses instead of inventing an empty catalog', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const response of [
    Response.json({ success: false, error: 'CATALOG_ITEM_NOT_FOUND' }, { status: 404 }),
    Response.json({ success: false, error: 'DATABASE_PRIVATE_DETAIL' }),
    Response.json({ success: true, data: null, total: 0 }),
    Response.json({ success: true, data: [], total: 'unknown' }),
  ]) {
    globalThis.fetch = () => Promise.resolve(response);
    await assert.rejects(publicLearningCatalog.list({}));
  }
  globalThis.fetch = () => Promise.resolve(Response.json({ success: true, data: { id: 'a', contentItemId: 'item-a', version: 1, kind: 'TEXT', title: 'A', locale: 'en', licenseType: 'CC_BY_4_0', publishedAt: '2026-11-13T00:00:00Z', body: 'Missing allowed markets' } }));
  await assert.rejects(publicLearningCatalog.get('a'), /INVALID_CATALOG_RESPONSE/);
});

it('rejects malformed displayed metadata instead of passing object children to React', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const field of ['summary', 'licenseType', 'attribution']) {
    const malformed = { id: 'a', contentItemId: 'item-a', version: 1, kind: 'TEXT', title: 'A', locale: 'en', licenseType: 'CC_BY_4_0', publishedAt: '2026-11-13T00:00:00Z', allowedMarkets: [], body: 'Plain text', [field]: { unsafe: 'object' } };
    globalThis.fetch = () => Promise.resolve(Response.json({ success: true, data: [malformed], total: 1, limit: 20, offset: 0 }));
    await assert.rejects(publicLearningCatalog.list({}), /INVALID_CATALOG_RESPONSE/);
    globalThis.fetch = () => Promise.resolve(Response.json({ success: true, data: malformed }));
    await assert.rejects(publicLearningCatalog.get('a'), /INVALID_CATALOG_RESPONSE/);
  }
});
