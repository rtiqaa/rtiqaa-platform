import { it } from 'node:test';
import assert from 'node:assert/strict';
import contact from '../api/contact.ts';
import demo from '../api/demo.ts';

const handlers = [contact, demo];
const bodies = [
  { name: 'Test User', email: 'user@example.test', message: '<script>alert(1)</script>', organizationType: 'School' },
  { name: 'Test User', email: 'user@example.test', institution: '<script>School</script>', notes: '<script>alert(1)</script>' },
];

for (const [index, handler] of handlers.entries()) {
  const name = index === 0 ? 'contact' : 'demo';
  for (const scenario of ['method', 'validation', 'missing configuration', 'delivery', 'provider failure'] as const) {
    it(`${name} shared handler: ${scenario}`, async () => {
      const keys = ['RESEND_API_KEY', 'CONTACT_TO_EMAIL', 'CONTACT_FROM_EMAIL'];
      const saved = keys.map(key => process.env[key]);
      const originalFetch = globalThis.fetch;
      let status = 200;
      let response: any;
      let dispatched = false;
      const res = {
        status(value: number) { status = value; return this; },
        json(value: any) { response = value; },
      };
      try {
        keys.forEach((key, i) => { process.env[key] = i === 0 ? 'test-resend-key' : 'mail@example.test'; });
        if (scenario === 'missing configuration') delete process.env.RESEND_API_KEY;
        globalThis.fetch = (async (url, init) => {
          dispatched = true;
          assert.equal(String(url), 'https://api.resend.com/emails');
          const payload = JSON.parse(String(init?.body));
          assert.equal(payload.reply_to, 'user@example.test');
          assert.equal(payload.to[0], 'mail@example.test');
          assert.ok(payload.text);
          assert.ok(payload.html.includes('&lt;script&gt;'));
          assert.ok(!payload.html.includes('<script>'));
          return new Response('{}', { status: scenario === 'provider failure' ? 502 : 200 });
        }) as typeof fetch;
        await handler({ method: scenario === 'method' ? 'GET' : 'POST', body: scenario === 'validation' ? {} : bodies[index] }, res);
        const expected = { method: 405, validation: 400, 'missing configuration': 500, delivery: 200, 'provider failure': 502 };
        assert.equal(status, expected[scenario]);
        assert.equal(dispatched, scenario === 'delivery' || scenario === 'provider failure');
        assert.ok(!JSON.stringify(response).includes('test-resend-key'));
        if (scenario === 'delivery') assert.equal(response.success, true);
      } finally {
        globalThis.fetch = originalFetch;
        keys.forEach((key, i) => {
          if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
        });
      }
    });
  }
}
