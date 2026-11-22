import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { generateToken } from '../server/platform/auth.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Global accounts and optional organization contexts', () => {
  let server: Server;
  let base: string;
  const previousMode = process.env.NODE_ENV;
  before(async () => {
    process.env.NODE_ENV = 'test';
    db.resetData();
    server = (await createApp()).listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    base = `http://127.0.0.1:${address.port}/api/v1`;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePostgresPool();
    if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
  });
  const post = async (route: string, data: object, token?: string) => {
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(data) });
    return { status: response.status, body: await response.json() };
  };
  const signup = async () => post('/auth/register', { fullName: 'Global User', email: `global-${crypto.randomUUID()}@example.test`, password: 'GlobalPassword2026!' });

  it('requires a valid password and ignores role/organization injection in global registration', async () => {
    for (const password of [undefined, '', 'short']) {
      const email = `invalid-${crypto.randomUUID()}@example.test`;
      assert.equal((await post('/auth/register', { fullName: 'Global User', email, password })).status, 400);
      assert.equal(db.findUserByEmail(email), undefined);
    }
    const organizations = db.getAllOrganizations().length;
    const registered = await post('/auth/register', { fullName: 'Independent User', email: `independent-${crypto.randomUUID()}@example.test`, password: 'GlobalPassword2026!', role: 'ORG_ADMIN', tenantSlug: 'horizon', organizationId: 'org_horizon_001' });
    assert.equal(registered.status, 201);
    assert.equal(registered.body.user.globalRole, 'USER');
    assert.equal(registered.body.organization, null);
    assert.deepEqual(registered.body.user.memberships, []);
    assert.equal(registered.body.activeContext.type, 'PERSONAL');
    assert.equal(registered.body.activeContext.role, 'USER');
    assert.equal(registered.body.requiresOnboarding, false);
    assert.equal(db.getAllOrganizations().length, organizations);
    const login = await post('/auth/login', { email: registered.body.user.email, password: 'GlobalPassword2026!' });
    assert.equal(login.status, 200);
    assert.equal(login.body.activeContext.type, 'PERSONAL');
    const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${login.body.token}` } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).activeContext.role, 'USER');
  });

  it('in-memory email and phone tenant lookups use memberships, not a legacy user organizationId', () => {
    const organization = db.createOrganization({
      name: 'Membership lookup fixture', slug: `membership-lookup-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar', isActive: true,
    });
    const user = db.createUser({
      email: `membership-email-${crypto.randomUUID()}@example.test`,
      fullName: 'Global identity', phone: '+967777123456',
      role: 'PENDING', isActive: true,
    });
    assert.equal(user.organizationId, undefined);
    assert.equal(db.findUserByEmail(user.email, organization.id), undefined);
    const membership = db.addMembership({
      userId: user.id, organizationId: organization.id, role: 'TEACHER',
      status: 'ACTIVE', isDefault: true,
    });
    const byEmail = db.findUserByEmail(user.email.toUpperCase(), organization.id);
    assert.equal(byEmail?.id, user.id);
    assert.equal(byEmail?.role, 'TEACHER');
    assert.equal(byEmail?.isActive, true);
    assert.ok(user.phone);
    assert.equal(db.findUserByPhone(user.phone, organization.id)?.id, user.id);
    db.updateMembership(membership.id, { status: 'SUSPENDED' });
    assert.equal(db.findUserByEmail(user.email, organization.id)?.isActive, false);
    assert.equal(db.findUserByEmail(user.email, 'non-member-org'), undefined);
  });

  it('rejects malformed invitation codes at the HTTP boundary instead of raising server errors', async () => {
    const registered = await signup();
    assert.equal(registered.status, 201);
    const badQuery = await fetch(base + '/auth/invitations/verify?code=one&code=two');
    assert.equal(badQuery.status, 400);
    const verifyBody = await badQuery.json();
    assert.equal(verifyBody.error, 'CODE_REQUIRED');
    for (const code of [42, ['not-a-string'], { bogus: true }, '']) {
      const accepted = await post('/auth/invitations/accept', { code, password: 'StrongPassword2026!' });
      assert.equal(accepted.status, 400);
      const joined = await post('/auth/join-school', { inviteCode: code }, registered.body.token);
      assert.equal(joined.status, 400);
    }
  });

  it('rejects anonymous organization creation without writes', async () => {
    const before = db.getAllOrganizations().length;
    assert.equal((await post('/auth/register-school', { schoolName: 'Forbidden', slug: 'forbidden-global', adminName: 'Admin', adminEmail: 'forbidden@example.test', password: 'Password2026!' })).status, 401);
    assert.equal(db.getAllOrganizations().length, before);
    assert.equal(db.findUserByEmail('forbidden@example.test'), undefined);
  });

  it('creates only organization/membership for the same identity and PERSONAL never inherits legacy tenant roles', async () => {
    const registered = await signup();
    assert.equal(registered.status, 201);
    const before = { ...db.getUserById(registered.body.user.id)! };
    const created = await post('/auth/register-school', { schoolName: 'Optional organization', slug: `optional-${crypto.randomUUID()}`, countryCode: 'YE', adminName: 'Ignored Name', adminEmail: 'ignored@example.test', password: 'IgnoredPassword2026!' }, registered.body.token);
    assert.equal(created.status, 200);
    assert.equal(created.body.user.id, before.id);
    const stored = db.getUserById(before.id)!;
    for (const field of ['email', 'fullName', 'passwordHash', 'role', 'organizationId'] as const) assert.equal(stored[field], before[field], field);
    assert.equal(created.body.activeContext.role, 'ORG_ADMIN');
    assert.ok(created.body.activeContext.membershipId);
    assert.equal(db.getAcademicYears(created.body.organization.id).length, 0);
    for (const role of ['ORG_ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'PENDING', 'GUEST'] as const) {
      db.updateUser(before.id, undefined, { role });
      const personal = await post('/auth/switch-context', { contextType: 'PERSONAL' }, generateToken(db.getUserById(before.id)!));
      assert.equal(personal.status, 200);
      assert.equal(personal.body.user.role, 'GUEST');
      assert.equal(personal.body.activeContext.role, 'USER');
      const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${personal.body.token}`, 'X-Tenant-Slug': 'horizon' } });
      assert.equal((await me.json()).activeContext.role, 'USER');
      const denied = await fetch(base + '/dashboard/stats', { headers: { Authorization: `Bearer ${personal.body.token}` } });
      assert.equal(denied.status, 403);
      const login = await post('/auth/login', { email: before.email, password: 'GlobalPassword2026!', contextType: 'PERSONAL' });
      assert.equal(login.body.activeContext.role, 'USER');
    }
  });
  it('an explicit USER global role cannot use a stale SUPER_ADMIN marker to enter another tenant', async () => {
    const user = db.createUser({
      email: `demoted-global-${crypto.randomUUID()}@example.test`,
      fullName: 'Scoped user', role: 'SUPER_ADMIN', globalRole: 'USER', isActive: true,
    });
    // A legacy token may still carry the old role, but must not grant
    // access to an organization where the identity has no membership.
    const token = generateToken(user, 'org_elite_002', 'SUPER_ADMIN', undefined, 'ORGANIZATION');
    const response = await fetch(base + '/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const session = await response.json();
    assert.equal(session.activeContext.type, 'PERSONAL');
    assert.equal(session.activeContext.role, 'USER');
    assert.equal(session.organization, null);
    assert.equal(session.user.globalRole, 'USER');
    const denied = await fetch(base + '/dashboard/stats', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(denied.status, 403);
  });

  it('changing a password revokes the previous token just like durable PostgreSQL', async () => {
    const registered = await signup();
    assert.equal(registered.status, 201);
    const oldToken = registered.body.token;
    const previous = db.getUserById(registered.body.user.id);
    assert.ok(previous);
    const changed = await post('/auth/change-password', {
      currentPassword: 'GlobalPassword2026!',
      newPassword: 'UpdatedGlobalPassword2026!',
    }, oldToken);
    assert.equal(changed.status, 200);
    assert.ok(changed.body.token, 'password change must rotate the current session');
    assert.notEqual(changed.body.token, oldToken);
    assert.equal((db.getUserById(previous.id)?.authVersion || 0), (previous.authVersion || 0) + 1);
    const current = await fetch(base + '/auth/me', {
      headers: { Authorization: `Bearer ${changed.body.token}` },
    });
    assert.equal(current.status, 200);
    const stale = await fetch(base + '/auth/me', {
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    assert.equal(stale.status, 401);
    const reauthenticated = await post('/auth/login', {
      email: previous.email,
      password: 'UpdatedGlobalPassword2026!',
    });
    assert.equal(reauthenticated.status, 200);
    const refreshed = await fetch(base + '/auth/me', {
      headers: { Authorization: `Bearer ${reauthenticated.body.token}` },
    });
    assert.equal(refreshed.status, 200);
  });

  it('the first email ownership confirmation invalidates the prior personal session', async () => {
    const registered = await signup();
    assert.equal(registered.status, 201);
    const before = db.getUserById(registered.body.user.id);
    assert.ok(before);
    assert.equal(before.emailVerified, false);
    const sent = await post('/auth/verify-email/send', {}, registered.body.token);
    assert.equal(sent.status, 200);
    assert.ok(sent.body.devVerificationToken);
    const confirmed = await post('/auth/verify-email/confirm', {
      token: sent.body.devVerificationToken,
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.user, undefined);
    const after = db.getUserById(before.id);
    assert.ok(after);
    assert.equal(after.emailVerified, true);
    assert.equal(after.authVersion, (before.authVersion || 0) + 1);
    const stale = await fetch(base + '/auth/me', {
      headers: { Authorization: `Bearer ${registered.body.token}` },
    });
    assert.equal(stale.status, 401);
    const relogin = await post('/auth/login', {
      email: before.email, password: 'GlobalPassword2026!',
    });
    assert.equal(relogin.status, 200);
    assert.equal(relogin.body.user.emailVerified, true);
  });

  it('personal super-admin requests to institution user routes are denied before any tenant lookup', async () => {
    const admin = db.createUser({
      email: `personal-user-routes-${crypto.randomUUID()}@example.test`,
      fullName: 'Global Administrator', role: 'SUPER_ADMIN',
      globalRole: 'SUPER_ADMIN', emailVerified: true, isActive: true,
    });
    const token = generateToken(admin, undefined, 'SUPER_ADMIN', undefined, 'PERSONAL');
    for (const route of [
      { method: 'GET', path: '/users' },
      { method: 'POST', path: '/users', body: { email: 'test@example.test', role: 'TEACHER', fullName: 'Test' } },
      { method: 'DELETE', path: '/users/unknown-user' },
    ]) {
      const result = await fetch(base + route.path, {
        method: route.method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(route.body ? { body: JSON.stringify(route.body) } : {}),
      });
      assert.equal(result.status, 403, route.method + ' ' + route.path);
      assert.equal((await result.json()).error, 'NO_ORGANIZATION_MEMBERSHIP');
    }
  });

  it('manual account creation and CSV import cannot reissue a pending invitation for the same identity', async () => {
    const manager = await signup();
    const invitee = await signup();
    const created = await post('/auth/register-school', {
      schoolName: 'Unified invitation policy', slug: `unified-invite-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, manager.body.token);
    assert.equal(created.status, 200);
    const targetEmail = invitee.body.user.email;
    const payload = { email: targetEmail, fullName: 'Existing independent learner', role: 'TEACHER' };
    const first = await post('/users', payload, created.body.token);
    assert.equal(first.status, 202);
    const repeated = await post('/users', payload, created.body.token);
    assert.equal(repeated.status, 409);
    assert.equal(repeated.body.error, 'INVITATION_ALREADY_PENDING');
    const preview = await post('/users/import-csv/preview', {
      targetRole: 'TEACHER',
      csvContent: `Name,Email\nExisting teacher,${targetEmail}`,
    }, created.body.token);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.summary.validCount, 0);
    assert.equal(preview.body.summary.errorCount, 1);
    assert.equal(preview.body.preview[0].isValid, false);
    assert.match(preview.body.preview[0].errorMessage, /دعوة صالحة/);
    const csv = await post('/users/import-csv', {
      targetRole: 'TEACHER',
      csvContent: `Name,Email\nExisting teacher,${targetEmail}`,
    }, created.body.token);
    assert.equal(csv.status, 200);
    assert.equal(csv.body.summary.importedCount, 0);
    assert.equal(csv.body.summary.failedCount, 1);
    assert.equal(db.getPendingInvitationsByEmail(targetEmail).filter(inv =>
      inv.organizationId === created.body.organization.id).length, 1);
  });

  it('concurrent manual and CSV provisioning of one email creates a single tenant membership', async () => {
    const manager = await signup();
    const created = await post('/auth/register-school', {
      schoolName: 'Concurrent user provisioning', slug: 'provision-race-' + crypto.randomUUID(),
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, manager.body.token);
    assert.equal(created.status, 200);
    const email = 'provision-race-' + crypto.randomUUID() + '@example.test';
    const [manual, bulk] = await Promise.all([
      post('/users', { email, fullName: 'Concurrent Learner', role: 'STUDENT' }, created.body.token),
      post('/users/import-csv', {
        targetRole: 'STUDENT', csvContent: 'Name,Email\nConcurrent Learner,' + email,
      }, created.body.token),
    ]);
    assert.equal(bulk.status, 200);
    assert.equal(Number(manual.status === 200) + bulk.body.summary.importedCount, 1);
    assert.ok(manual.status === 200 || (manual.status === 400 && manual.body.error === 'EMAIL_EXISTS'));
    const account = db.findUserByEmail(email);
    assert.ok(account);
    assert.ok(db.getMembership(account.id, created.body.organization.id));
  });

  it('concurrent manual and CSV invites cannot issue duplicate pending invitations', async () => {
    const manager = await signup();
    const independent = await signup();
    const created = await post('/auth/register-school', {
      schoolName: 'Concurrent invitations', slug: 'pending-race-' + crypto.randomUUID(),
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, manager.body.token);
    assert.equal(created.status, 200);
    const email = independent.body.user.email;
    const [manual, bulk] = await Promise.all([
      post('/users', { email, fullName: 'Independent', role: 'TEACHER' }, created.body.token),
      post('/users/import-csv', {
        targetRole: 'TEACHER', csvContent: 'Name,Email\nIndependent,' + email,
      }, created.body.token),
    ]);
    assert.equal(bulk.status, 200);
    assert.ok(manual.status === 202 || (manual.status === 409 && manual.body.error === 'INVITATION_ALREADY_PENDING'));
    assert.equal(Number(manual.status === 202) + bulk.body.summary.importedCount, 1);
    assert.equal(db.getPendingInvitationsByEmail(email).filter(inv =>
      inv.organizationId === created.body.organization.id).length, 1);
  });

  it('malformed CSV fails before any user is created, even when a valid record precedes it', async () => {
    const registered = await signup();
    const org = await post('/auth/register-school', {
      schoolName: 'CSV preflight integrity school', slug: `csv-preflight-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, registered.body.token);
    assert.equal(org.status, 200);
    const uniqueEmail = `preflight-${crypto.randomUUID()}@example.test`;
    const csvContent = `Name,Email\nValid learner,${uniqueEmail}\n"Unterminated,broken@example.test`;
    for (const path of ['/users/import-csv/preview', '/users/import-csv']) {
      const response = await post(path, { csvContent, targetRole: 'STUDENT' }, org.body.token);
      assert.equal(response.status, 400);
      assert.equal(response.body.error, 'INVALID_CSV');
      assert.equal(db.findUserByEmail(uniqueEmail), undefined);
    }
  });

  it('CSV preview and commit reject unsupported roles and mismatched classrooms consistently', async () => {
    const registered = await signup();
    assert.equal(registered.status, 201);
    const org = await post('/auth/register-school', {
      schoolName: 'Scoped CSV training school',
      slug: `csv-scoped-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, registered.body.token);
    assert.equal(org.status, 200);
    const csvContent = 'Name,Email\\nLearner,learner-csv@example.test';
    const cases = [
      { targetRole: 'ORG_ADMIN', expectedError: 'INVALID_ROLE' },
      { targetRole: 'TEACHER', targetClassroomId: 'class-other-tenant', expectedError: 'INVALID_CLASSROOM' },
      { targetRole: 'STUDENT', targetClassroomId: 'class-other-tenant', expectedError: 'INVALID_CLASSROOM' },
    ];
    for (const input of cases) {
      for (const path of ['/users/import-csv/preview', '/users/import-csv']) {
        const response = await post(path, { csvContent, ...input }, org.body.token);
        assert.equal(response.status, 400, path);
        assert.equal(response.body.error, input.expectedError, path);
      }
    }
  });

  it('refuses institution invitation management from a personal super-admin session', async () => {
    const user = db.createUser({
      email: `personal-invitations-${crypto.randomUUID()}@example.test`,
      fullName: 'Global Administrator', role: 'SUPER_ADMIN',
      globalRole: 'SUPER_ADMIN', emailVerified: true, isActive: true,
    });
    const token = generateToken(user, undefined, 'SUPER_ADMIN', undefined, 'PERSONAL');
    const routes: Array<{ method: string; path: string; body?: object }> = [
      { method: 'GET', path: '/auth/invitations' },
      { method: 'POST', path: '/auth/invitations', body: { email: 'staff@example.test', role: 'TEACHER' } },
      { method: 'DELETE', path: '/auth/invitations/unknown-invitation' },
    ];
    for (const route of routes) {
      const response = await fetch(base + route.path, {
        method: route.method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(route.body ? { body: JSON.stringify(route.body) } : {}),
      });
      const body = await response.json();
      assert.equal(response.status, 403, route.method + ' ' + route.path);
      assert.equal(body.error, 'NO_ORGANIZATION_MEMBERSHIP');
    }
    const personal = await fetch(base + '/auth/invitations/pending-for-me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(personal.status, 200, 'own pending invitations do not require tenant context');
  });

  it('users endpoint returns the active institution identity for each scoped member', async () => {
    const account = await signup();
    assert.equal(account.status, 201);
    const created = await post('/auth/register-school', {
      schoolName: 'Users response organization',
      slug: `users-response-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, account.body.token);
    assert.equal(created.status, 200);
    const response = await fetch(base + '/users', {
      headers: { Authorization: `Bearer ${created.body.token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.ok(body.data.some((member: { id: string }) => member.id === account.body.user.id));
    assert.ok(body.data.every((member: { organizationId: string }) =>
      member.organizationId === created.body.organization.id));
  });

  it('a retried invitation does not create a second valid code for the same institution and email', async () => {
    const account = await signup();
    assert.equal(account.status, 201);
    const created = await post('/auth/register-school', {
      schoolName: 'Invite retry training institution',
      slug: `invite-retry-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, account.body.token);
    assert.equal(created.status, 200);
    const inviteeEmail = `retry-${crypto.randomUUID()}@example.test`;
    const invitation = { email: inviteeEmail, role: 'TEACHER' };
    const first = await post('/auth/invitations', invitation, created.body.token);
    assert.equal(first.status, 200);
    assert.ok(first.body.data.inviteCode);
    const second = await post('/auth/invitations', invitation, created.body.token);
    assert.equal(second.status, 409);
    assert.equal(second.body.error, 'INVITATION_ALREADY_PENDING');
    assert.equal(db.getPendingInvitationsByEmail(inviteeEmail).filter(inv =>
      inv.organizationId === created.body.organization.id).length, 1);
  });

  it('concurrent direct invitation requests create only one live code', async () => {
    const manager = await signup();
    const created = await post('/auth/register-school', {
    schoolName: 'Concurrent direct invitations', slug: 'direct-invite-race-' + crypto.randomUUID(),
    countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, manager.body.token);
    assert.equal(created.status, 200);
    const email = `direct-invite-${crypto.randomUUID()}@example.test`;
    const payload = { email, role: 'TEACHER' };
    const [first, second] = await Promise.all([
    post('/auth/invitations', payload, created.body.token),
    post('/auth/invitations', payload, created.body.token),
    ]);
    assert.deepEqual([first.status, second.status].sort((a, b) => a - b), [200, 409]);
    assert.equal(db.getPendingInvitationsByEmail(email).filter(inv =>
    inv.organizationId === created.body.organization.id).length, 1);
  });

  it('manual and CSV provisioning preserve invitations for previously unknown identities', async () => {
    const manager = await signup();
    const created = await post('/auth/register-school', {
    schoolName: 'Pending invitation provisioning policy', slug: 'pending-provision-' + crypto.randomUUID(),
    countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar',
    }, manager.body.token);
    assert.equal(created.status, 200);
    const email = `pending-provision-${crypto.randomUUID()}@example.test`;
    const invite = await post('/auth/invitations', { email, role: 'TEACHER' }, created.body.token);
    assert.equal(invite.status, 200);

    const csvContent = `Name,Email\nInvited Teacher,${email}`;
    const preview = await post('/users/import-csv/preview', { csvContent, targetRole: 'TEACHER' }, created.body.token);
    assert.equal(preview.body.summary.errorCount, 1);
    assert.equal(preview.body.preview[0].isValid, false);

    const manual = await post('/users', { email, fullName: 'Invited Teacher', role: 'TEACHER' }, created.body.token);
    const bulk = await post('/users/import-csv', { csvContent, targetRole: 'TEACHER' }, created.body.token);
    assert.equal(manual.status, 409);
    assert.equal(manual.body.error, 'INVITATION_ALREADY_PENDING');
    assert.equal(bulk.body.summary.importedCount, 0);
    assert.equal(bulk.body.summary.failedCount, 1);
    assert.equal(db.findUserByEmail(email), undefined);
    const pending = db.getPendingInvitationsByEmail(email).filter(inv =>
    inv.organizationId === created.body.organization.id);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].inviteCode, invite.body.data.inviteCode);
  });

  it('pending personal invitations exclude inactive institutions and already-joined memberships', async () => {
    const account = await signup();
    assert.equal(account.status, 201);
    const user = db.getUserById(account.body.user.id);
    assert.ok(user);
    db.updateUser(user.id, undefined, { emailVerified: true });
    const verifiedUser = db.getUserById(user.id);
    assert.ok(verifiedUser);
    const credential = generateToken(verifiedUser);
    const active = db.createOrganization({
      name: 'Active member institution', slug: `active-pending-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar', isActive: true,
    });
    const inactive = db.createOrganization({
      name: 'Disabled member institution', slug: `inactive-pending-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar', isActive: false,
    });
    const expiresAt = new Date(Date.now() + 3600000).toISOString();
    for (const organization of [active, inactive]) {
      db.createInvitation({
        organizationId: organization.id, email: user.email,
        role: 'STUDENT', inviteCode: `PENDING-${crypto.randomUUID()}`,
        createdBy: user.id, expiresAt,
      });
    }
    const pending = async () => {
      const response = await fetch(base + '/auth/invitations/pending-for-me', {
        headers: { Authorization: `Bearer ${credential}` },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return (await response.json()).data as Array<{ organizationId: string }>;
    };
    const first = await pending();
    assert.equal(first.some(item => item.organizationId === active.id), true);
    assert.equal(first.some(item => item.organizationId === inactive.id), false);
    db.addMembership({ userId: user.id, organizationId: active.id, role: 'STUDENT', isDefault: true, status: 'ACTIVE' });
    assert.equal((await pending()).some(item => item.organizationId === active.id), false);
  });

  it('inactive organizations cannot be previewed or joined with a previously issued invite code', async () => {
    const account = await signup();
    assert.equal(account.status, 201);
    const org = db.createOrganization({
      name: 'Suspended training institution', slug: `suspended-${crypto.randomUUID()}`,
      countryCode: 'YE', timezone: 'Asia/Aden', locale: 'ar', isActive: false,
    });
    const expiry = new Date(Date.now() + 3600000).toISOString();
    const codeForNewUser = `INACTIVE-${crypto.randomUUID()}`;
    const newEmail = `inactive-${crypto.randomUUID()}@example.test`;
    db.createInvitation({
      organizationId: org.id, email: newEmail, role: 'STUDENT',
      inviteCode: codeForNewUser, createdBy: account.body.user.id, expiresAt: expiry,
    });
    const preview = await fetch(base + '/auth/invitations/verify?code=' + encodeURIComponent(codeForNewUser));
    assert.equal(preview.status, 404);
    assert.equal((await preview.json()).error, 'ORGANIZATION_INACTIVE');
    const accepted = await post('/auth/invitations/accept', {
      code: codeForNewUser, password: 'StrongPassword2026!',
    });
    assert.equal(accepted.status, 400);
    assert.equal(accepted.body.error, 'ORGANIZATION_INACTIVE');
    assert.equal(db.findUserByEmail(newEmail), undefined);
    assert.equal(db.getInvitationByCode(codeForNewUser)?.isUsed, false);

    const memberCode = `INACTIVE-${crypto.randomUUID()}`;
    db.createInvitation({
      organizationId: org.id, email: account.body.user.email, role: 'TEACHER',
      inviteCode: memberCode, createdBy: account.body.user.id, expiresAt: expiry,
    });
    const join = await post('/auth/join-school', { inviteCode: memberCode }, account.body.token);
    assert.equal(join.status, 400);
    assert.equal(join.body.error, 'ORGANIZATION_INACTIVE');
    assert.equal(db.getMembership(account.body.user.id, org.id), undefined);
    assert.equal(db.getInvitationByCode(memberCode)?.isUsed, false);
  });

  it('global SUPER_ADMIN authority survives an ordinary institutional membership context', async () => {
    const user = db.createUser({ email: `platform-admin-${crypto.randomUUID()}@example.test`, fullName: 'Platform Admin', role: 'SUPER_ADMIN', isActive: true });
    const membership = db.addMembership({ userId: user.id, organizationId: 'org_horizon_001', role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true });
    const token = generateToken(user, 'org_horizon_001', 'ORG_ADMIN', membership.id, 'ORGANIZATION');
    const switched = await post('/auth/switch-context', { organizationSlug: 'elite' }, token);
    assert.equal(switched.status, 200);
    assert.equal(switched.body.user.globalRole, 'SUPER_ADMIN');
    assert.equal(switched.body.activeContext.role, 'SUPER_ADMIN');
    const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${switched.body.token}` } });
    assert.equal((await me.json()).activeContext.role, 'SUPER_ADMIN');
  });

  it('profile editor does not send unverified phone changes and accepts ordinary identity updates', async () => {
    const registered = await signup();
    assert.equal(registered.status, 201);
    const allowed = await fetch(base + '/auth/profile', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${registered.body.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Updated learner identity' }),
    });
    assert.equal(allowed.status, 200);
    assert.equal((await allowed.json()).user.fullName, 'Updated learner identity');

    const denied = await fetch(base + '/auth/profile', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${registered.body.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Should not save', phone: '+967712345678' }),
    });
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).error, 'PHONE_VERIFICATION_REQUIRED');
    assert.equal(db.getUserById(registered.body.user.id)?.fullName, 'Updated learner identity');
  });

  it('profile modal saves only editable fields and renders verified phone without an edit control', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/platform/components/auth/UserProfileModal.tsx', 'utf8');
    assert.match(source, /updateProfile\(\{ fullName: fullName\.trim\(\), avatarUrl \}\)/);
    assert.doesNotMatch(source, /updateProfile\(\{[^}]*phone/);
    assert.match(source, /user\.phone \|\| 'غير مرتبط'/);
    assert.doesNotMatch(source, /onChange=\{\(e\) => setPhone/);
    assert.match(source, /\[isOpen, user\?\.id\]/);
  });
});
