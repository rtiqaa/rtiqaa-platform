import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('organization invitations require tenant context and return truthful provider acceptance status', () => {
  const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const start = auth.indexOf('// POST /api/v1/auth/invitations');
  const end = auth.indexOf('// GET /api/v1/auth/invitations/pending-for-me', start);
  const route = auth.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(route, /requireAuth,\s*requireOrg,\s*requireRoles/);
  assert.match(route, /await createInstitutionInvitation\(/);
  const deliveryStart = auth.indexOf('const sendInstitutionInvitationEmail = async');
  const deliveryEnd = auth.indexOf('// POST /api/v1/auth/invitations', deliveryStart);
  assert.ok(deliveryStart >= 0 && deliveryEnd > deliveryStart);
  const delivery = auth.slice(deliveryStart, deliveryEnd);
  assert.match(route, /const emailSent = await sendInstitutionInvitationEmail\(/);
  assert.ok(route.indexOf('await createInstitutionInvitation(') < route.indexOf('await sendInstitutionInvitationEmail('),
    'the invitation must be committed before email delivery');
  assert.match(delivery, /await emailService\.sendSchoolInvitationEmail\(/);
  assert.match(delivery, /return delivery\.success/);
  assert.match(route, /emailSent,/);
  assert.doesNotMatch(delivery, /sendSchoolInvitationEmail\([\s\S]*?\)\.catch\(/);
  assert.doesNotMatch(route, /\{ email: normalizedEmail, role, inviteCode \}/,
    'Raw invitation codes must not appear in audit log details');
  const helper = readFileSync('server/platform/routes/institutionAccountProvisioning.ts', 'utf8');
  assert.match(helper, /pg_advisory_xact_lock/);
  assert.match(helper, /serializeMemoryEmail\(email, \(\) => work\(undefined\)\)/);
  assert.match(helper, /createInstitutionInvitation[\s\S]*getPendingInvitationsByEmail/);
});

it('invitation form distinguishes created invitation from actual email provider acceptance', () => {
  const api = readFileSync('src/platform/services/api.ts', 'utf8');
  const modal = readFileSync('src/platform/components/InviteUserModal.tsx', 'utf8');
  assert.match(api, /success: boolean; emailSent: boolean; data: Invitation/);
  assert.match(modal, /setEmailSent\(res\.emailSent\)/);
  assert.match(modal, /emailSent === false/);
  assert.match(modal, /emailSent === true/);
  assert.match(modal, /تم إنشاء الدعوة، لكن تعذر تأكيد إرسال البريد/);
});

it('invitation expiry accepts only bounded whole-day values before persistence', () => {
  const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const start = auth.indexOf('// POST /api/v1/auth/invitations');
  const end = auth.indexOf('// GET /api/v1/auth/invitations/pending-for-me', start);
  const route = auth.slice(start, end);
  assert.match(auth, /Number\.isSafeInteger\(inviteLifetimeDays\)/);
  assert.match(auth, /inviteLifetimeDays < 1 \|\| inviteLifetimeDays > 30/);
  const validationStart = auth.indexOf('const validateInstitutionInvitationInput = async');
  const validationEnd = auth.indexOf('const sendInstitutionInvitationEmail = async', validationStart);
  assert.ok(validationStart >= 0 && validationEnd > validationStart);
  const validation = auth.slice(validationStart, validationEnd);
  assert.match(validation, /const expiresAt = getInstitutionInvitationExpiry\(expiresInDays\)/);
  assert.match(validation, /if \(!expiresAt\) return \{ ok: false, error: 'INVALID_INVITATION_EXPIRY' \}/);
  assert.match(route, /await validateInstitutionInvitationInput\(req\.body, organization\.id\)/);
  assert.match(route, /if \(!input\.ok\)[\s\S]*?return res\.status\(400\)\.json/);
  assert.ok(route.indexOf('await validateInstitutionInvitationInput(') < route.indexOf('await createInstitutionInvitation('),
    'validation must complete before persisting an invitation');
  assert.doesNotMatch(route, /Math\.max\(1, Number\(expiresInDays\)\)/);
});

it('accept and join flows keep invite secrets out of audit details and scope sessions to membership', () => {
  const source = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const accept = source.slice(source.indexOf("authRouter.post('/invitations/accept'"), source.indexOf("// POST /api/v1/auth/join-school"));
  const acceptResponse = source.slice(source.indexOf('const buildAcceptedInvitationResponse = async ('), source.indexOf('const sendInviteAcceptanceFailure = ('));
  const join = source.slice(source.indexOf("authRouter.post('/join-school'"));
  assert.match(accept, /buildAcceptedInvitationResponse\(invitation, newUser\)/);
  assert.match(acceptResponse, /acceptedMembership\.id, 'ORGANIZATION'/);
  assert.match(join, /activeMembership\.id, 'ORGANIZATION'/);
  assert.match(acceptResponse, /membershipId: acceptedMembership\.id/);
  assert.doesNotMatch(accept, /\{ inviteCode: invitation\.inviteCode, role:/);
  assert.doesNotMatch(join, /\{ inviteCode: invitation\.inviteCode, role:/);
});

it('copying invitation links reports success only after the browser confirms clipboard access', () => {
  const modal = readFileSync('src/platform/components/InviteUserModal.tsx', 'utf8');
  assert.match(modal, /const handleCopy = async \(\) =>/);
  assert.match(modal, /await navigator\.clipboard\.writeText\(fullUrl\);\s*setCopied\(true\)/);
  assert.match(modal, /if \(!navigator\.clipboard\?\.writeText\)/);
  assert.match(modal, /تعذر النسخ التلقائي\. حدّد رابط الدعوة وانسخه يدويًا/);
});

it('existing account invitation claim checks email ownership before changing membership', () => {
  const src = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const join = src.slice(src.indexOf("authRouter.post('/join-school'"));
  const eligibility = src.slice(src.indexOf('const assertExistingAccountCanJoin = async ('), src.indexOf('const acceptInvitationForExistingAccount = ('));
  const claim = src.slice(src.indexOf('const acceptInvitationForExistingAccount = ('), src.indexOf("// POST /api/v1/auth/join-school"));
  assert.match(join, /acceptInvitationForExistingAccount\(inviteCode, user.id, req.ip\)/);
  assert.match(eligibility, /const account = await identity.getUserById\(userId\)/);
  assert.match(eligibility, /account.emailVerified !== true/);
  assert.match(eligibility, /EMAIL_VERIFICATION_REQUIRED/);
  assert.match(eligibility, /account.email.trim\(\).toLowerCase\(\)/);
  assert.match(claim, /await assertExistingAccountCanJoin\(userId, invitation\)/);
  assert.match(claim, /await identity.addMembership\(/);
  assert.match(claim, /await recordInvitationAcceptance\(invitation, userId, 'JOIN_SCHOOL_INVITATION'/);
  assert.match(src, /!Number.isFinite\(expiry\) \|\| expiry <= Date.now\(\)/);
  assert.match(src, /isExpiredInstitutionInvitation\(invitation.expiresAt\)/);
});
