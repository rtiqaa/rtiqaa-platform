import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { authRouter } from '../server/platform/routes/authRoutes.ts';
import { withIdentityRepository, type IdentityRepository } from '../server/platform/identity/index.ts';
import { db } from '../server/platform/db.ts';
import { emailService } from '../server/platform/emailService.ts';

const safeMessage = 'إذا كان البريد الإلكتروني مسجلاً لدينا، فستتلقى تعليمات استعادة كلمة المرور قريباً.';
const expected = { success: true, message: safeMessage };

describe('password recovery delivery stays inside the HTTP request', () => {
  let server: Server;
  let base: string;
  let finished = false;
  let previousEnvironment: string | undefined;
  // Use the real router and memory persistence only; never connect to a live DB.
  const repository = {
    findUserByEmail: async (email: string) => db.findUserByEmail(email),
    createPasswordResetToken: async (...args: Parameters<typeof db.createPasswordResetToken>) => db.createPasswordResetToken(...args),
    getOrganizationById: async (id: string) => db.getOrganizationById(id),
  } as IdentityRepository;
  before(async () => {
    previousEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      finished = false;
      res.once('finish', () => { finished = true; });
      withIdentityRepository(repository, next);
    });
    app.use('/auth', authRouter);
    server = await new Promise<Server>(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  });
  function user(active = true) {
    return db.createUser({ email: `recovery-${crypto.randomUUID()}@example.test`, fullName: 'Recovery fixture', role: 'PENDING', isActive: active, authProviders: ['email'] });
  }
  async function request(email: string) {
    const response = await fetch(`${base}/auth/forgot-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    return { status: response.status, body: await response.json() };
  }

  it('does not finish the response while the mail provider is still pending', async () => {
    const owner = user();
    let release!: (value: { success: boolean }) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const provider = new Promise<{ success: boolean }>(resolve => { release = resolve; });
    const send = mock.method(emailService, 'sendPasswordResetEmail', async () => { entered(); return provider; });
    const response = request(owner.email);
    try {
      await started;
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(finished, false, 'Vercel must not end the request before email sending settles');
    } finally {
      release({ success: true });
      const result = await response;
      send.mock.restore();
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, expected, 'production must never expose reset tokens');
    }
  });

  for (const failure of ['result', 'exception']) it(`keeps a safe response and a secret-free diagnostic on mail ${failure} failure`, async () => {
    const owner = user();
    const secret = 'PRIVATE_PROVIDER_CREDENTIAL_AND_RESET_TOKEN';
    const send = mock.method(emailService, 'sendPasswordResetEmail', async () => {
      if (failure === 'exception') throw new Error(secret);
      return { success: false, error: secret };
    });
    const log = mock.method(console, 'error', () => {});
    try {
      assert.deepEqual(await request(owner.email), { status: 200, body: expected });
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [['[Auth] Password reset email delivery failed']]);
    } finally { send.mock.restore(); log.mock.restore(); }
  });

  it('does not reveal whether a missing or inactive account exists', async () => {
    const inactive = user(false);
    const send = mock.method(emailService, 'sendPasswordResetEmail', async () => { throw new Error('Must not send'); });
    try {
      assert.deepEqual(await request('missing-recovery@example.test'), { status: 200, body: expected });
      assert.deepEqual(await request(inactive.email), { status: 200, body: expected });
      assert.equal(send.mock.callCount(), 0);
    } finally { send.mock.restore(); }
  });
});
