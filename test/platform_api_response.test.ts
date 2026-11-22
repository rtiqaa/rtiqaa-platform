import { promiseResult } from './helpers/promiseResult.ts';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { platformApi } from '../src/platform/services/api.ts';

// Exercise the response contract through an existing public client method.
// Only the external HTTP boundary is replaced; decoding is production code.
it('returns the complete successful API envelope without dropping metadata', async context => {
  const originalFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = () => promiseResult(() => new Response(JSON.stringify({
    success: true, years: [], requestId: 'synthetic-request',
  }), { status: 200 }));

  assert.deepEqual(await platformApi.getAcademicYears(), {
    success: true, years: [], requestId: 'synthetic-request',
  });
});

const rejectedResponses = [
  { name: 'malformed JSON', body: 'not JSON', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'empty body', body: '', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'null envelope', body: 'null', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'array envelope', body: '[]', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'string envelope', body: '"synthetic"', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'boolean envelope', body: 'true', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'numeric envelope', body: '42', status: 200, message: 'INVALID_RESPONSE' },
  { name: 'missing success', body: '{}', status: 200, message: 'فشلت معالجة الطلب' },
  { name: 'false success', body: '{"success":false}', status: 200, message: 'فشلت معالجة الطلب' },
  { name: 'string success', body: '{"success":"true"}', status: 200, message: 'فشلت معالجة الطلب' },
  { name: 'numeric success', body: '{"success":1}', status: 200, message: 'فشلت معالجة الطلب' },
  { name: 'message takes precedence over error', body: '{"success":false,"message":"Readable failure","error":"ERROR_CODE"}', status: 400, message: 'Readable failure' },
  { name: 'error without message', body: '{"success":false,"error":"ERROR_CODE"}', status: 200, message: 'ERROR_CODE' },
  { name: 'empty message falls back to error', body: '{"success":false,"message":"","error":"ERROR_CODE"}', status: 400, message: 'ERROR_CODE' },
  { name: 'non-string error is stringified', body: '{"success":false,"error":17}', status: 400, message: '17' },
  { name: 'HTTP failure overrides a successful envelope', body: '{"success":true,"message":"Upstream unavailable"}', status: 502, message: 'Upstream unavailable' },
  { name: 'malformed HTTP failure', body: '<html>Unavailable</html>', status: 502, message: 'INVALID_RESPONSE' },
];

for (const scenario of rejectedResponses) {
  it(`rejects API responses: ${scenario.name}`, async context => {
    const originalFetch = globalThis.fetch;
    context.after(() => { globalThis.fetch = originalFetch; });
    globalThis.fetch = () => promiseResult(() => new Response(scenario.body, { status: scenario.status }));

    await assert.rejects(platformApi.getAcademicYears(), {
      name: 'Error', message: scenario.message,
    });
  });
}
