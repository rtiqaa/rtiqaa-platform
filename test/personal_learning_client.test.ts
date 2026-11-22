import assert from 'node:assert/strict';
import { it } from 'node:test';
import { platformApi } from '../src/platform/services/api.ts';
import { personalLearningClient } from '../src/platform/services/personalLearning.ts';

it('uses current Bearer auth only, no cache or credentials, and unwraps state', async t => {
  t.mock.method(platformApi, 'getToken', () => 'fixture-token');
  t.mock.method(platformApi, 'getSessionGeneration', () => 7);
  t.mock.method(platformApi, 'isCurrentSession', (generation: number) => generation === 7);
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    assert.equal(url, '/api/v1/learning/progress/a%2Fb');
    assert.equal(init.credentials, 'omit'); assert.equal(init.cache, 'no-store');
    assert.deepEqual(init.headers, { Authorization: 'Bearer fixture-token' });
    return Promise.resolve(Response.json({ success: true, data: { activity: null, progress: null } }));
  });
  assert.deepEqual(await personalLearningClient.get('a/b'), { activity: null, progress: null });
});

it('rejects stale sessions after reading the response and preserves unavailable status', async t => {
  t.mock.method(platformApi, 'getToken', () => 'fixture-token');
  t.mock.method(platformApi, 'isCurrentSession', () => false);
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(Response.json({ success: true, data: { activity: null, progress: null } })));
  await assert.rejects(personalLearningClient.get('v'), /SESSION_CHANGED/);
});
it('posts the exact retry payload and preserves 404 without exposing server details', async t => {
  t.mock.method(platformApi, 'getToken', () => 'fixture-token');
  t.mock.method(platformApi, 'isCurrentSession', () => true);
  const payload = {eventId:'same-event',answerId:'a'};
  t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    assert.equal(init.method,'POST'); assert.deepEqual(JSON.parse(String(init.body)),payload);
    assert.deepEqual(init.headers,{Authorization:'Bearer fixture-token','Content-Type':'application/json'});
    return Promise.resolve(Response.json({success:false,error:'PRIVATE'}, {status:404}));
  });
  await assert.rejects(personalLearningClient.submit('v',payload), error => {
    assert.ok(error instanceof Error); assert.equal(error.message,'PRACTICE_REQUEST_FAILED');
    assert.equal((error as Error & {status: number}).status,404); return true;
  });
});
it('rejects malformed activity and progress instead of rendering objects or claiming saved', async t => {
  t.mock.method(platformApi,'getToken',() => 'fixture-token'); t.mock.method(platformApi,'isCurrentSession',() => true);
  const malformed = [{activity:{prompt:{private:true},options:[]},progress:null},{activity:null,progress:{completed:true,attempts:'one'} }];
  for (const data of malformed) {
    t.mock.method(globalThis,'fetch',() => Promise.resolve(Response.json({success:true,data})));
    await assert.rejects(personalLearningClient.get('v'), /PRACTICE_REQUEST_FAILED/);
  }
});
