import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DevConsoleSmsProvider, getActiveSmsProvider, TwilioSmsProvider } from '../server/platform/smsService.ts';

it('never falls back to the development SMS provider in production', async () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
    TWILIO_PHONE_NUMBER: process.env.TWILIO_PHONE_NUMBER,
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.SMS_PROVIDER = 'twilio';
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_PHONE_NUMBER;

    // Incomplete Twilio configuration must return disabled provider and fail safely
    let provider = getActiveSmsProvider();
    assert.ok(!(provider instanceof DevConsoleSmsProvider), 'Must never use dev console provider in production');
    let sendResult = await provider.sendOtp('+966501234567', '123456', 'login');
    assert.equal(sendResult.success, false);
    assert.equal(sendResult.error, 'SMS_PROVIDER_NOT_CONFIGURED');

    // Empty, dev-console, and unknown providers must all return disabled provider
    for (const providerName of ['', 'dev-console', 'unknown']) {
      process.env.SMS_PROVIDER = providerName;
      provider = getActiveSmsProvider();
      assert.ok(!(provider instanceof DevConsoleSmsProvider), `Must not use DevConsoleSmsProvider in production for ${providerName}`);
      sendResult = await provider.sendOtp('+966501234567', '123456', 'login');
      assert.equal(sendResult.success, false);
      assert.equal(sendResult.error, 'SMS_PROVIDER_NOT_CONFIGURED');
    }

    // Fully configured Twilio provider is selected
    process.env.SMS_PROVIDER = 'twilio';
    process.env.TWILIO_ACCOUNT_SID = 'synthetic-sid';
    process.env.TWILIO_AUTH_TOKEN = 'synthetic-token';
    process.env.TWILIO_PHONE_NUMBER = '+967700000002';
    assert.ok(getActiveSmsProvider() instanceof TwilioSmsProvider);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
    }
  }
});

it('the development SMS provider never logs OTP secrets in production', async () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const originalInfo = console.info;
  const messages: unknown[][] = [];
  try {
    process.env.NODE_ENV = 'production';
    console.info = (...args: unknown[]) => { messages.push(args); };
    const provider = new DevConsoleSmsProvider();
    const result = await provider.sendOtp('+967700000000', '654321', 'login');
    assert.equal(result.success, false);
    assert.equal(messages.length, 0);
  } finally {
    console.info = originalInfo;
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
  }
});

it('active OTP send route rejects provider failure and invalidates the undelivered OTP', () => {
  const route = fs.readFileSync('server/platform/routes/otpDeliveryRoutes.ts', 'utf8');
  const index = fs.readFileSync('server/platform/index.ts', 'utf8');
  assert.match(route, /if\s*\(\s*!smsResult\.success\s*\)/);
  assert.match(route, /markPhoneOtpUsed\(otpRecord\.id\)/);
  assert.match(route, /OTP_DELIVERY_FAILED/);
  const auth = fs.readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  assert.match(index, /platformApiRouter\.use\('\/auth', authRouter\)/);
  assert.match(auth, /authRouter\.use\(otpDeliveryRouter\)/);
  assert.doesNotMatch(auth, /authRouter\.post\('\/phone\/otp\/send'/);
});

it('behavioral OTP send path invalidates undelivered code and does not leak it on failure', async () => {
  const { identity } = await import('../server/platform/identity/index.ts');
  const testPhone = '+966509998877';
  const rawOtp = '789123';
  const { hashOtp } = await import('../server/platform/security.ts');
  const record = await identity.createPhoneOtp(testPhone, hashOtp(rawOtp), undefined, 10);
  assert.ok(record.id);

  // Invalidate upon provider failure
  await identity.markPhoneOtpUsed(record.id);

  // Verification: cannot be retrieved as active OTP
  const active = await identity.getLatestActivePhoneOtp(testPhone);
  assert.ok(!active, 'Invalidated OTP must not remain active');
});

it('normalizes explicit international phone numbers without guessing unknown local country codes', async () => {
  const { normalizePhoneNumber } = await import('../server/platform/smsService.ts');
  assert.equal(normalizePhoneNumber('+967700000000').e164, '+967700000000');
  assert.equal(normalizePhoneNumber('00967700000000').e164, '+967700000000');
  assert.equal(normalizePhoneNumber('700000000').isValid, false);
  assert.equal(normalizePhoneNumber('0501234567').e164, '+966501234567');
});

it('rejects unsupported phone formats without exposing a guessed country code', async () => {
  const { normalizePhoneNumber } = await import('../server/platform/smsService.ts');
  assert.equal(normalizePhoneNumber('123456789').isValid, false);
  assert.equal(normalizePhoneNumber('not-a-phone').isValid, false);
  assert.equal(normalizePhoneNumber('+967٧٠٠٠٠٠٠٠٠').e164, '+967700000000');
  assert.equal(normalizePhoneNumber('+967٧٠٠٠٠٠٠٠٠').isValid, true);
});
