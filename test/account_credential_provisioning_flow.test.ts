import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { identity } from '../server/platform/identity/index.ts';
import { emailService } from '../server/platform/emailService.ts';
import { registerSchoolFixture } from './helpers/registerSchool.ts';

type SchoolSession = { token: string; organizationId: string };

async function createSchool(baseUrl: string, label: string): Promise<SchoolSession> {
  const suffix = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const response = await registerSchoolFixture(`${baseUrl}/auth/register-school`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schoolName: `Credential ${label}`,
      slug: `credential-${suffix}`,
      adminName: `Admin ${label}`,
      adminEmail: `admin-${suffix}@example.test`,
      password: 'AdminPassword2026!',
      countryCode: 'YE',
    }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  return { token: body.token, organizationId: body.organization.id };
}

async function createManualTeacher(baseUrl: string, token: string, label: string) {
  const email = `manual-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const response = await fetch(`${baseUrl}/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      email,
      fullName: `Manual ${label}`,
      role: 'TEACHER',
      teacherSpecialization: 'Mathematics',
    }),
  });
  return { response, email };
}

describe('provisioned account credential setup API', () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api/v1`;
  });

  after(async () => {
    if (server) {
      if (typeof (server as any).closeAllConnections === 'function') (server as any).closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
  });

  it('manual creation keeps membership active while reporting SETUP_REQUIRED and issuing setup delivery', async () => {
    const school = await createSchool(baseUrl, 'manual');
    const { response } = await createManualTeacher(baseUrl, school.token, 'teacher');

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.equal(body.data.isActive, true);
    assert.equal(body.data.credentialStatus, 'SETUP_REQUIRED');
    assert.equal(body.setupDelivery, 'SENT');
    assert.equal(Object.hasOwn(body, 'setupToken'), false);

    const activeTokens = await identity.getActivePasswordResetTokens();
    assert.equal(activeTokens.filter((token) => token.userId === body.data.id).length, 1);
  });

  it('failed setup email does not erase saved manual or CSV accounts or misreport CSV rows', async () => {
    const school = await createSchool(baseUrl, 'delivery-failure');
    const original = emailService.sendAccountSetupEmail;
    emailService.sendAccountSetupEmail = () => Promise.resolve({ success: false, error: 'TEST_DELIVERY_UNAVAILABLE' });
    try {
      const manual = await createManualTeacher(baseUrl, school.token, 'delivery-failure');
      assert.equal(manual.response.status, 200);
      const manualBody = await manual.response.json();
      assert.equal(manualBody.setupDelivery, 'FAILED');
      assert.ok(await identity.findUserByEmail(manual.email, school.organizationId));

      const csvEmail = 'csv-delivery-failed-' + Date.now() + '-' +
        Math.random().toString(36).slice(2, 8) + '@example.test';
      const response = await fetch(baseUrl + '/users/import-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + school.token },
        body: JSON.stringify({
          targetRole: 'TEACHER',
          csvContent: 'Name,Email\nCSV Teacher,' + csvEmail,
        }),
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.summary.importedCount, 1);
      assert.equal(body.summary.failedCount, 0);
      assert.equal(body.summary.uncertainCount, 0);
      assert.equal(body.data[0].setupDelivery, 'FAILED');
      assert.equal(body.data[0].passwordHash, undefined);
      assert.ok(await identity.findUserByEmail(csvEmail, school.organizationId));
    } finally {
      emailService.sendAccountSetupEmail = original;
    }
  });

  it('reports a new account and a pending invitation as separate CSV outcomes', async () => {
    const school = await createSchool(baseUrl, 'csv-outcomes');
    const existingEmail = 'csv-existing@example.test';
    const newEmail = 'csv-new@example.test';
    await identity.createUser({ email: existingEmail, fullName: 'Existing', role: 'STUDENT', isActive: true });
    const response = await fetch(baseUrl + '/users/import-csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + school.token },
      body: JSON.stringify({ csvContent: 'Name,Email\nExisting,' + existingEmail + '\nNew,' + newEmail }),
    });
    assert.equal(response.status, 200);
    const { summary, data } = await response.json();
    assert.equal(summary.importedCount, 2);
    assert.equal(summary.createdCount, 1);
    assert.equal(summary.invitedCount, 1);
    const invitation = data.find((row: { status?: string }) => row.status === 'INVITED');
    assert.equal(invitation.email, existingEmail);
    assert.ok(invitation.inviteCode);
    assert.equal(await identity.findUserByEmail(existingEmail, school.organizationId), undefined);
    assert.ok(await identity.findUserByEmail(newEmail, school.organizationId));
  });

  it('rejects a non-string classroom identifier before provisioning a manual account', async () => {
    const school = await createSchool(baseUrl, 'invalid-classroom');
    const email = 'invalid-classroom@example.test';
    const response = await fetch(baseUrl + '/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + school.token },
      body: JSON.stringify({ email, fullName: 'Student', role: 'STUDENT', classroomId: { id: 'invalid' } }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'INVALID_CLASSROOM');
    assert.equal(await identity.findUserByEmail(email), undefined);
  });

  it('rejects a blank name before provisioning a manual account', async () => {
    const school = await createSchool(baseUrl, 'blank-name');
    const email = 'blank-name@example.test';
    const response = await fetch(baseUrl + '/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + school.token },
      body: JSON.stringify({ email, fullName: '   ', role: 'STUDENT' }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'MISSING_FIELDS');
    assert.equal(await identity.findUserByEmail(email), undefined);
  });

  it('user directory exposes credential readiness separately from active school membership', async () => {
    const school = await createSchool(baseUrl, 'directory');
    const { response, email } = await createManualTeacher(baseUrl, school.token, 'directory');
    assert.equal(response.status, 200);

    const listResponse = await fetch(`${baseUrl}/users`, {
      headers: { Authorization: `Bearer ${school.token}` },
    });
    assert.equal(listResponse.status, 200);
    const list = await listResponse.json();
    const user = list.data.find((item: any) => item.email === email);
    assert.ok(user);
    assert.equal(user.isActive, true);
    assert.equal(user.credentialStatus, 'SETUP_REQUIRED');
  });

  it('account setup resend is tenant-scoped and never exposes the raw token', async () => {
    const schoolA = await createSchool(baseUrl, 'tenant-a');
    const schoolB = await createSchool(baseUrl, 'tenant-b');
    const { response } = await createManualTeacher(baseUrl, schoolA.token, 'tenant-target');
    const created = await response.json();

    const ownResend = await fetch(`${baseUrl}/users/${created.data.id}/account-setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${schoolA.token}` },
    });
    assert.equal(ownResend.status, 200);
    const ownBody = await ownResend.json();
    assert.equal(ownBody.success, true);
    assert.equal(ownBody.data.credentialStatus, 'SETUP_REQUIRED');
    assert.equal(ownBody.data.delivery, 'SENT');
    assert.equal(Object.hasOwn(ownBody.data, 'setupToken'), false);

    const foreignResend = await fetch(`${baseUrl}/users/${created.data.id}/account-setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${schoolB.token}` },
    });
    assert.equal(foreignResend.status, 404);
    const foreignBody = await foreignResend.json();
    assert.equal(foreignBody.error, 'USER_NOT_FOUND');
  });

  it('rejects invalid membership roles and non-boolean activity flags without changing a tenant account', async () => {
    const school = await createSchool(baseUrl, 'update-validation');
    const { response } = await createManualTeacher(baseUrl, school.token, 'update-validation');
    assert.equal(response.status, 200);
    const created = (await response.json()).data;

    for (const { payload, code } of [
      { payload: { role: 'SUPER_ADMIN' }, code: 'INVALID_ROLE' },
      { payload: { role: 'UNKNOWN_ROLE' }, code: 'INVALID_ROLE' },
      { payload: { isActive: 'false' }, code: 'INVALID_ACTIVE_STATUS' },
      { payload: { isActive: 1 }, code: 'INVALID_ACTIVE_STATUS' },
    ]) {
      const update = await fetch(`${baseUrl}/users/${created.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${school.token}` },
        body: JSON.stringify(payload),
      });
      assert.equal(update.status, 400);
      assert.equal((await update.json()).error, code);
    }

    const unchanged = await identity.getUserById(created.id, school.organizationId);
    assert.equal(unchanged?.role, 'TEACHER');
    assert.equal(unchanged?.isActive, true);

    const suspend = await fetch(`${baseUrl}/users/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${school.token}` },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(suspend.status, 200);
    assert.equal((await suspend.json()).data.isActive, false);
  });

  it('account setup resend refuses an identity that already has a password credential', async () => {
    const school = await createSchool(baseUrl, 'ready');
    const email = `ready-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

    const invitationResponse = await fetch(`${baseUrl}/auth/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${school.token}` },
      body: JSON.stringify({ email, fullName: 'Ready Teacher', role: 'TEACHER' }),
    });
    assert.equal(invitationResponse.status, 200);
    const invitation = await invitationResponse.json();

    const acceptResponse = await fetch(`${baseUrl}/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: invitation.data.inviteCode,
        fullName: 'Ready Teacher',
        password: 'TeacherPassword2026!',
      }),
    });
    assert.equal(acceptResponse.status, 200);
    const accepted = await acceptResponse.json();

    const resend = await fetch(`${baseUrl}/users/${accepted.user.id}/account-setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${school.token}` },
    });
    assert.equal(resend.status, 409);
    const body = await resend.json();
    assert.equal(body.error, 'CREDENTIAL_ALREADY_READY');
  });
});
