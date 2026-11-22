import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { identity } from '../server/platform/identity/index.ts';
import { db } from '../server/platform/db.ts';
import { emailService } from '../server/platform/emailService.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

describe('complete provisioned account activation', () => {
  let server: Server;
  let base: string;
  let adminToken: string;
  const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const send = async (path: string, body: unknown, authenticated = true) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: `Bearer ${adminToken}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  before(async () => {
    process.env.NODE_ENV = 'test';
    server = await new Promise<Server>(async resolve => {
      const app = await createApp();
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    base = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;
    const suffix = unique();
    const response = await registerSchoolFixture(`${base}/auth/register-school`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schoolName: 'Setup School', slug: `setup-${suffix}`, adminName: 'Admin', adminEmail: `admin-${suffix}@example.test`, password: 'AdminPassword2026!', countryCode: 'YE' }),
    });
    assert.equal(response.status, 200);
    adminToken = (await response.json()).token;
  });

  after(async () => {
    server?.closeAllConnections();
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await closePostgresPool();
  });

  it('CSV sends owner setup only for new identities and preserves existing-identity invitations and invalid rows', async () => {
    const existingEmail = `existing-${unique()}@example.test`;
    await identity.createUser({ email: existingEmail, fullName: 'Existing owner', role: 'PENDING', isActive: true });
    const freshEmail = `csv-${unique()}@example.test`;
    const deliveries: string[] = [];
    const emailMock = mock.method(emailService, 'sendAccountSetupEmail', async (params: any) => { deliveries.push(params.to); return { success: true }; });
    try {
      const result = await send('/users/import-csv', { csvContent: `name,email\nNew Teacher,${freshEmail}\nExisting Teacher,${existingEmail}\nInvalid,not-an-email`, targetRole: 'TEACHER' });
      assert.equal(result.status, 200);
      assert.equal(result.body.summary.importedCount, 2);
      assert.equal(result.body.summary.failedCount, 1);
      const fresh = result.body.data.find((user: any) => user.email === freshEmail);
      assert.equal(fresh.credentialStatus, 'SETUP_REQUIRED');
      assert.equal(fresh.setupDelivery, 'SENT');
      assert.equal(result.body.data.find((user: any) => user.email === existingEmail).status, 'INVITED');
      assert.deepEqual(deliveries, [freshEmail]);
      assert.equal(Object.hasOwn(fresh, 'setupToken'), false);
      assert.equal((await identity.getActivePasswordResetTokens()).filter(t => t.userId === fresh.id).length, 1);
    } finally { emailMock.mock.restore(); }
  });

  it('SIS registration returns setup readiness and sends an owner link after registration', async () => {
    const email = `sis-${unique()}@example.test`;
    let deliveredToken = '';
    const emailMock = mock.method(emailService, 'sendAccountSetupEmail', async (params: any) => { deliveredToken = params.setupToken; return { success: true }; });
    try {
      const result = await send('/students', { email, fullName: 'SIS Student', nationalId: `N-${unique()}`, dateOfBirth: '2012-02-10', gender: 'FEMALE', emergencyContactName: 'Guardian', emergencyContactPhone: '+967700000001' });
      assert.equal(result.status, 201, JSON.stringify(result.body));
      assert.equal(result.body.data.student.credentialStatus, 'SETUP_REQUIRED');
      assert.equal(result.body.setupDelivery, 'SENT');
      assert.ok(deliveredToken);
      assert.equal(Object.hasOwn(result.body, 'setupToken'), false);
      const password = 'StudentPassword2026!';
      const weak = await send('/auth/reset-password', { token: deliveredToken, newPassword: '123' }, false);
      assert.equal(weak.body.error, 'WEAK_PASSWORD');
      const reset = await send('/auth/reset-password', { token: deliveredToken, newPassword: password }, false);
      assert.equal(reset.status, 200);
      const reused = await send('/auth/reset-password', { token: deliveredToken, newPassword: password }, false);
      assert.equal(reused.body.error, 'INVALID_OR_EXPIRED_TOKEN');
      const login = await send('/auth/login', { email, password }, false);
      assert.equal(login.status, 200);
      assert.equal(login.body.user.role, 'STUDENT');
      const directory = await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${adminToken}` } }).then(r => r.json());
      assert.equal(directory.data.find((u: any) => u.email === email).credentialStatus, 'READY');
    } finally { emailMock.mock.restore(); }
  });

  it('failed token issuance leaves manual provisioning successful and supports resend', async () => {
    const email = `issuance-${unique()}@example.test`;
    const tokenMock = mock.method(db, 'createPasswordResetToken', () => { throw new Error('isolated token-store failure'); });
    let created: any;
    try {
      const result = await send('/users', { email, fullName: 'Manual User', role: 'TEACHER' });
      assert.equal(result.status, 200);
      assert.equal(result.body.setupDelivery, 'FAILED');
      assert.equal(result.body.data.credentialStatus, 'SETUP_REQUIRED');
      created = result.body.data;
      assert.equal((await identity.findUserByEmail(email))?.id, created.id);
    } finally { tokenMock.mock.restore(); }
    const resend = await send(`/users/${created.id}/account-setup`, {});
    assert.equal(resend.status, 200);
    assert.equal(resend.body.data.delivery, 'SENT');
  });

  it('failed email delivery preserves the CSV account and exposes retryable delivery state', async () => {
    const email = `failed-email-${unique()}@example.test`;
    const emailMock = mock.method(emailService, 'sendAccountSetupEmail', async () => { throw new Error('isolated mail failure'); });
    try {
      const result = await send('/users/import-csv', { csvContent: `name,email\nTeacher,${email}`, targetRole: 'TEACHER' });
      assert.equal(result.status, 200);
      assert.equal(result.body.data[0].setupDelivery, 'FAILED');
      assert.ok(await identity.findUserByEmail(email));
    } finally { emailMock.mock.restore(); }
  });

  it('production without SMTP reports failure instead of claiming delivery', async () => {
    const saved = process.env.NODE_ENV;
    const readyMock = mock.method(emailService, 'isReady', () => false);
    process.env.NODE_ENV = 'production';
    try {
      const result = await emailService.sendAccountSetupEmail({ to: 'isolated@example.test', setupToken: 'test-only-token' });
      assert.equal(result.success, false);
      assert.equal(result.error, 'SMTP_NOT_CONFIGURED');
    } finally { process.env.NODE_ENV = saved; readyMock.mock.restore(); }
  });

  it('setup email escapes tenant-controlled display names so they cannot inject a credential link', async () => {
    let html = '';
    const emailMock = mock.method(emailService, 'sendMail', async (options: { html: string }) => { html = options.html; return { success: true }; });
    try {
      const displayName = '</p><a href="https://attacker.example">Fake setup</a><p>';
      await emailService.sendAccountSetupEmail({ to: 'owner@example.test', setupToken: 'test-only-token', recipientName: displayName, orgName: displayName });
      assert.doesNotMatch(html, /<a href="https:\/\/attacker\.example"/);
      assert.match(html, /&lt;\/p&gt;&lt;a href=&quot;https:\/\/attacker\.example&quot;&gt;/);
      assert.match(html, /\/platform\/setup-account\?token=test-only-token/);
    } finally { emailMock.mock.restore(); }
  });
});
