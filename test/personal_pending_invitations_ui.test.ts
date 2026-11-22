import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function pendingRoute(source: string) {
  const start = source.indexOf("authRouter.get('/invitations/pending-for-me'");
  const end = source.indexOf('// GET /api/v1/auth/invitations', start + 1);
  assert.ok(start >= 0 && end > start, 'pending-for-me route must exist before organization invitation listing');
  return source.slice(start, end);
}

it('personal pending invitations endpoint is authenticated and scopes lookup to the authenticated identity email', async () => {
  const route = pendingRoute(await readFile('server/platform/routes/authRoutes.ts', 'utf8'));
  assert.match(route, /requireAuth/);
  assert.match(route, /identity\.getUserById\(req\.user!\.id\)/);
  assert.match(route, /identity\.getPendingInvitationsByEmail\(user\.email\)/);
  assert.doesNotMatch(route, /req\.(?:body|query|params).*email/);
});

it('personal pending invitation response exposes only fields needed to join', async () => {
  const route = pendingRoute(await readFile('server/platform/routes/authRoutes.ts', 'utf8'));
  assert.match(route, /code: invitation\.inviteCode/);
  assert.match(route, /organizationId: invitation\.organizationId/);
  assert.match(route, /role: invitation\.role/);
  assert.match(route, /expiresAt: invitation\.expiresAt/);
  assert.doesNotMatch(route, /email: invitation\.email|fullName: invitation\.fullName|studentIdNumber: invitation\.studentIdNumber/);
});

it('personal space loads pending invitations and accepts them through authenticated join flow', async () => {
  const source = await readFile('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
  assert.match(source, /platformApi\.getMyPendingInvitations\(\)/);
  assert.match(source, /await joinSchool\(invitation\.code\)/);
  assert.match(source, /الدعوات المعلقة/);
  assert.match(source, /قبول الدعوة والانضمام/);
  assert.doesNotMatch(source, /acceptInvitation\(/);
});

it('pending invitation bearer codes require verified ownership of the account email', async () => {
  const route = pendingRoute(await readFile('server/platform/routes/authRoutes.ts', 'utf8'));
  assert.match(route, /user\.emailVerified !== true/);
  assert.match(route, /EMAIL_VERIFICATION_REQUIRED/);
  assert.ok(route.indexOf('EMAIL_VERIFICATION_REQUIRED') < route.indexOf('identity.getPendingInvitationsByEmail'),
    'email ownership must be checked before looking up invite codes');
  const personal = await readFile('src/platform/pages/PersonalSpacePage.tsx', 'utf8');
  assert.match(personal, /user\.emailVerified !== true/);
  assert.match(personal, /وثّق بريد حسابك لعرض الدعوات المعلقة/);
});

it('pending invitation list omits inactive organizations and already active memberships', async () => {
  const source = await readFile('server/platform/routes/authRoutes.ts', 'utf8');
  const route = pendingRoute(source);
  assert.match(route, /Cache-Control', 'no-store'/);
  assert.match(route, /if \(!organization\?\.isActive\) return null/);
  assert.match(route, /existingMembership\?\.status === 'ACTIVE'/);
  assert.match(route, /candidates\.filter\(\(item\) => item !== null\)/);
});
