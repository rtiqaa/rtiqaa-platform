import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import express from 'express';
import { TwilioSmsProvider, type SmsSendResult } from '../server/platform/smsService.ts';
import { verifyOtp } from '../server/platform/security.ts';

const phone = '+967700000001';
const fixtureApplication = async (fullApp: boolean) => {
  if (fullApp) return (await import('../server.ts')).createApp();
  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', (await import('../server/platform/routes/authRoutes.ts')).authRouter);
  return app;
};

const fixture = async (testContext: TestContext, fullApp = false) => {
  const keys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'SMS_PROVIDER', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER'] as const;
  const saved = new Map(keys.map(key => [key, process.env[key]]));
  const originalSend = TwilioSmsProvider.prototype.sendOtp;
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  process.env.NODE_ENV = 'test';
  for (const key of ['DATABASE_URL', 'PGHOST', 'PGDATABASE']) Reflect.deleteProperty(process.env, key);
  Object.assign(process.env, { SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'synthetic-sid', TWILIO_AUTH_TOKEN: 'synthetic-token', TWILIO_PHONE_NUMBER: '+967700000002' });
  await closePostgresPool();
  const { db } = await import('../server/platform/db.ts');
  db.resetData();
  const calls: { phone: string; code: string }[] = [];
  let send: () => Promise<SmsSendResult> = () => Promise.resolve(({ success: true, provider: 'twilio', isSimulated: false }));
  // Only the outbound provider boundary is replaced. Real routes, hashing and
  // memory identity persistence run, and no real provider/network SMS is sent.
  TwilioSmsProvider.prototype.sendOtp = (target, code) => {
    calls.push({ phone: target, code }); return Promise.resolve(send());
  };
  const app = await fixtureApplication(fullApp);
  const server = app.listen(0, '127.0.0.1');
  testContext.after(async () => {
    TwilioSmsProvider.prototype.sendOtp = originalSend;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePostgresPool(); db.resetData();
    for (const [key, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, key); else process.env[key] = value;
    }
  });
  if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const request = (body: unknown = { phone }) => fetch(`http://127.0.0.1:${address.port}/api/v1/auth/phone/otp/send`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { db, calls, request, setSend: (handler: typeof send) => { send = handler; } };
};

it('authRouter invalidates a rejected delivery and permits an immediate retry', { timeout: 15000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.setSend(() => Promise.resolve(({ success: false, provider: 'twilio', error: 'synthetic provider rejection' })));
  const failed = await environment.request();
  assert.equal(failed.status, 502);
  const body = await failed.json();
  assert.equal(body.success, false); assert.equal(body.error, 'OTP_DELIVERY_FAILED');
  assert.equal(typeof body.devOtpCode, 'undefined');
  assert.equal(typeof environment.db.getLatestActivePhoneOtp(phone), 'undefined', 'undelivered OTP must be unusable');
  environment.setSend(() => Promise.resolve(({ success: true, provider: 'twilio', isSimulated: false })));
  assert.equal((await environment.request()).status, 200, 'delivery failure must not impose the success cooldown');
  assert.equal(environment.calls.length, 2);
});

it('the full application invalidates a thrown delivery and permits an immediate retry', { timeout: 15000 }, async testContext => {
  const environment = await fixture(testContext, true);
  environment.setSend(() => { throw new Error('synthetic provider outage'); });
  const response = await environment.request();
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.success, false); assert.equal(body.error, 'OTP_DELIVERY_UNAVAILABLE');
  assert.equal(typeof environment.db.getLatestActivePhoneOtp(phone), 'undefined');
  environment.setSend(() => Promise.resolve(({ success: true, provider: 'twilio' })));
  assert.equal((await environment.request()).status, 200);
});

it('successful real-provider delivery stores only a hash, hides the code and enforces cooldown', { timeout: 15000 }, async testContext => {
  const environment = await fixture(testContext, true);
  const response = await environment.request();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true); assert.equal(body.isSimulated, false);
  assert.equal(typeof body.devOtpCode, 'undefined'); assert.equal(body.cooldownSeconds, 60);
  const record = environment.db.getLatestActivePhoneOtp(phone); assert.ok(record);
  assert.equal(environment.calls[0].phone, phone);
  assert.notEqual(record.otpHash, environment.calls[0].code);
  assert.equal(verifyOtp(environment.calls[0].code, record.otpHash), true);
  const cooldown = await environment.request();
  assert.equal(cooldown.status, 429);
  assert.equal((await cooldown.json()).error, 'OTP_COOLDOWN');
  assert.equal(environment.calls.length, 1, 'cooldown must prevent another paid request');
});

it('invalid phone input never reaches the provider or creates an active OTP', { timeout: 15000 }, async testContext => {
  const environment = await fixture(testContext);
  for (const invalid of [{}, { phone: 'abc' }, { phone: 123 }, { phone: [] }]) {
    assert.equal((await environment.request(invalid)).status, 400);
  }
  assert.equal(environment.calls.length, 0);
  assert.equal(typeof environment.db.getLatestActivePhoneOtp(phone), 'undefined');
});
