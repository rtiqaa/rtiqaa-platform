import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import * as emailModule from '../server/platform/emailService.ts';

const keys = ['NODE_ENV', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'CONTACT_FROM_EMAIL', 'APP_URL'] as const;
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.NODE_ENV = 'production';
});
afterEach(() => {
  mock.restoreAll();
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function makeService() {
  const Constructor = emailModule.emailService.constructor as new () => typeof emailModule.emailService;
  return new Constructor();
}
function configureResend() {
  process.env.RESEND_API_KEY = 're_test_only_not_a_real_key';
  process.env.CONTACT_FROM_EMAIL = 'info@example.test';
  process.env.APP_URL = 'https://school.example.test';
}

describe('platform email through existing Resend configuration', () => {
  it('uses existing server Resend key and contact sender without requiring SMTP', async () => {
    configureResend();
    let request: { url?: string; init?: RequestInit } = {};
    mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      request = { url, init };
      return new Response(JSON.stringify({ id: 'email-fixture-id' }), { status: 200 });
    });
    const service = makeService();
    assert.equal(service.isReady(), true);
    const result = await service.sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Private message</p>', text: 'Private message' });
    assert.deepEqual(result, { success: true, messageId: 'email-fixture-id' });
    assert.equal(request.url, 'https://api.resend.com/emails');
    assert.equal(request.init?.method, 'POST');
    assert.equal(new Headers(request.init?.headers).get('Authorization'), `Bearer ${process.env.RESEND_API_KEY}`);
    assert.deepEqual(JSON.parse(request.init!.body as string), { from: 'info@example.test', to: ['owner@example.test'], subject: 'Fixture', html: '<p>Private message</p>', text: 'Private message' });
    assert.ok(request.init?.signal instanceof AbortSignal, 'provider requests must have a deadline');
  });

  it('uses an explicit platform Resend sender before the existing contact sender', async () => {
    configureResend();
    process.env.RESEND_FROM_EMAIL = 'School <school@example.test>';
    let from = '';
    mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => { from = JSON.parse(init.body as string).from; return new Response('{"id":"fixture"}'); });
    await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Message</p>' });
    assert.equal(from, 'School <school@example.test>');
  });

  it('reports safe failure on provider rejection without exposing response bodies or retrying', async () => {
    configureResend();
    const provider = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: 'private-setup-token re_test_only_not_a_real_key' }), { status: 429 }));
    const log = mock.method(console, 'error', () => {});
    const result = await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>private-setup-token</p>' });
    assert.deepEqual(result, { success: false, error: 'RESEND_SEND_FAILED' });
    assert.equal(provider.mock.callCount(), 1);
    assert.equal(log.mock.callCount(), 0);
  });

  it('reports safe failure on network errors without returning or logging provider secrets', async () => {
    configureResend();
    mock.method(globalThis, 'fetch', async () => { throw new Error('private-setup-token re_test_only_not_a_real_key'); });
    const log = mock.method(console, 'error', () => {});
    const result = await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>private-setup-token</p>' });
    assert.deepEqual(result, { success: false, error: 'RESEND_SEND_FAILED' });
    assert.equal(log.mock.callCount(), 0);
  });

  it('rejects a successful HTTP response without a provider message ID', async () => {
    configureResend();
    mock.method(globalThis, 'fetch', async () => new Response('{}'));
    assert.deepEqual(await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Message</p>' }), { success: false, error: 'RESEND_SEND_FAILED' });
  });

  it('aborts an unresponsive provider at the configured deadline without retrying', async () => {
    configureResend();
    const controller = new AbortController();
    mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.equal(milliseconds, 10_000); return controller.signal; });
    const provider = mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('private-provider-timeout')), { once: true });
      controller.abort();
    }));
    const result = await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Message</p>' });
    assert.deepEqual(result, { success: false, error: 'RESEND_SEND_FAILED' });
    assert.equal(provider.mock.callCount(), 1);
  });

  it('sends usable setup, reset and invitation links in the plain-text email part', async () => {
    configureResend();
    const payloads: any[] = [];
    mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => { payloads.push(JSON.parse(init.body as string)); return new Response('{"id":"fixture"}'); });
    const service = makeService();
    await service.sendAccountSetupEmail({ to: 'owner@example.test', setupToken: 'fixture-token' });
    await service.sendPasswordResetEmail({ to: 'owner@example.test', resetToken: 'fixture-token' });
    await service.sendSchoolInvitationEmail({ to: 'owner@example.test', inviteCode: 'fixture-code', role: 'TEACHER' });
    for (const [index, path] of ['/platform/setup-account?token=fixture-token', '/platform/reset-password?token=fixture-token', '/platform/join?code=fixture-code'].entries()) {
      assert.ok(payloads[index].text.includes(`https://school.example.test${path}`));
      assert.deepEqual(payloads[index].to, ['owner@example.test']);
    }
  });

  it('delivers the ownership link from the configured site with a manual verification page', async () => {
    configureResend();
    const payloads: Array<{ to: string[]; text: string; html: string }> = [];
    mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      payloads.push(JSON.parse(init.body as string));
      return Promise.resolve(new Response('{"id":"email-verified-provider-acceptance"}', { status: 200 }));
    });
    const delivery = await makeService().sendEmailVerificationEmail({
      to: 'owner@example.test',
      verificationToken: 'one-time-ownership-code',
    });
    assert.equal(delivery.success, true);
    assert.equal(payloads.length, 1);
    assert.deepEqual(payloads[0].to, ['owner@example.test']);
    assert.ok(payloads[0].text.includes('https://school.example.test/platform/verify-email?token=one-time-ownership-code'));
    assert.ok(payloads[0].html.includes('/platform/verify-email?token=one-time-ownership-code'));
    assert.doesNotMatch(payloads[0].text, /\/api\/v1\/auth\/verify-email\/confirm/,
      'a GET email link must not consume the verification token');
  });

  it('never claims ownership email was sent after a provider rejection', async () => {
    configureResend();
    mock.method(globalThis, 'fetch', () => Promise.resolve(new Response('{"message":"private-provider-debug"}', { status: 503 })));
    const delivery = await makeService().sendEmailVerificationEmail({
      to: 'owner@example.test',
      verificationToken: 'private-verification-token',
    });
    assert.deepEqual(delivery, { success: false, error: 'RESEND_SEND_FAILED' });
    assert.ok(!JSON.stringify(delivery).includes('private-verification-token'));
  });

  it('rejects non-HTTPS ownership links in production without contacting the provider', async () => {
    configureResend();
    process.env.APP_URL = 'http://untrusted.example.test';
    const provider = mock.method(globalThis, 'fetch', () => Promise.reject(new Error('Unexpected send')));
    const delivery = await makeService().sendEmailVerificationEmail({
      to: 'owner@example.test',
      verificationToken: 'secret',
    });
    assert.deepEqual(delivery, { success: false, error: 'INVALID_APP_URL' });
    assert.equal(provider.mock.callCount(), 0);
  });

  it('does not send or claim success in production when neither provider is configured', async () => {
    const provider = mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network'); });
    const result = await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Message</p>' });
    assert.deepEqual(result, { success: false, error: 'SMTP_NOT_CONFIGURED' });
    assert.equal(provider.mock.callCount(), 0);
  });

  it('keeps explicitly configured SMTP ahead of Resend and never duplicates an SMTP failure via HTTP', async () => {
    configureResend();
    Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'fixture', SMTP_PASS: 'test-only-password', SMTP_FROM: 'smtp@example.test' });
    let from = '';
    mock.method(nodemailer, 'createTransport', () => ({ sendMail: async (options: any) => { from = options.from; throw new Error('ISOLATED_SMTP_FAILURE'); } }) as any);
    const provider = mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected HTTP fallback'); });
    const log = mock.method(console, 'error', () => {});
    const result = await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Message</p>' });
    assert.deepEqual(result, { success: false, error: 'SMTP_SEND_FAILED' });
    assert.deepEqual(log.mock.calls.map(call => call.arguments), [['[EmailService] SMTP delivery failed']]);
    assert.equal(from, 'smtp@example.test');
    assert.equal(provider.mock.callCount(), 0);
  });

  it('keeps development simulation network-free when there is no provider configuration', async () => {
    process.env.NODE_ENV = 'development';
    const provider = mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network'); });
    mock.method(console, 'log', () => {});
    assert.equal((await makeService().sendMail({ to: 'owner@example.test', subject: 'Fixture', html: '<p>Message</p>' })).success, true);
    assert.equal(provider.mock.callCount(), 0);
  });
});
