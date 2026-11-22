import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
const mailer = readFileSync('server/platform/emailService.ts', 'utf8');

it('registration reports verification delivery only after the email provider accepted the message', () => {
  const start = auth.indexOf("authRouter.post('/register'");
  const end = auth.indexOf('// 2. PHONE NUMBER', start);
  const body = auth.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(body, /await emailService\.sendEmailVerificationEmail\(/);
  assert.match(body, /verificationSent = delivery\.success/);
  assert.doesNotMatch(body, /verificationSent = true/);
  assert.match(body, /verificationSent = false/);
});

it('resend verification is authenticated, rate-limited and returns a failure if transport fails', () => {
  const start = auth.indexOf("authRouter.post('/verify-email/send'");
  const end = auth.indexOf("// POST /api/v1/auth/verify-email/confirm", start);
  const body = auth.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(body, /emailVerificationSendLimiter, requireAuth/);
  assert.match(body, /await emailService\.sendEmailVerificationEmail\(/);
  assert.match(body, /if \(!delivered\)/);
  assert.match(body, /res\.status\(503\)\.json\(/);
  assert.match(body, /EMAIL_DELIVERY_UNAVAILABLE/);
  assert.doesNotMatch(body, /console\.(log|error)\([^\n]*rawToken/);
  assert.match(body, /process\.env\.NODE_ENV !== 'production'/);
});

it('email ownership can only be confirmed by consuming the one-time token', () => {
  const start = auth.indexOf("authRouter.post('/verify-email/confirm'");
  const end = auth.indexOf('// 5. ACCOUNT LINKING', start);
  const body = auth.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(body, /emailVerificationConfirmLimiter/);
  assert.match(body, /identity\.consumeEmailVerification\(token\)/);
  assert.match(body, /INVALID_OR_EXPIRED_TOKEN/);
  assert.match(body, /Cache-Control.*no-store/);
  assert.doesNotMatch(body, /formatAccountUserResponse\(updated, req\)/,
    'a public ownership link must never disclose the account or its memberships');
});

it('verification messages contain the canonical one-time link and not an API GET side effect', () => {
  assert.match(mailer, /sendEmailVerificationEmail/);
  assert.match(mailer, /new URL\('\/platform\/verify-email', origin\)/);
  assert.match(mailer, /destination\.searchParams\.set\('token', params\.verificationToken\)/);
  assert.doesNotMatch(mailer, /new URL\('\/api\/v1\/auth\/verify-email\/confirm'/);
});

it('global admin display uses platform authority rather than institutional role', () => {
  const source = readFileSync('src/platform/pages/OnboardingWizardPage.tsx', 'utf8');
  assert.match(source, /user\.globalRole === 'SUPER_ADMIN'/);
  assert.match(source, /user\?\.globalRole === 'SUPER_ADMIN'/);
  assert.doesNotMatch(source, /user\.role === 'SUPER_ADMIN'/);
  assert.doesNotMatch(source, /user\?\.role === 'SUPER_ADMIN'/);
  // Authorization is server-owned: this check protects only UI copy.
  assert.match(auth, /user\.emailVerified && isSuperAdminEmail\(user\.email\)/);
});

it('unverified independent learners receive an account verification action without entering a school', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  const prompt = readFileSync('src/platform/components/AccountEmailVerificationPrompt.tsx', 'utf8');
  assert.match(app, /<AccountEmailVerificationPrompt accountId=\{user\?\.id\}/);
  assert.match(app, /onRequest=\{sendEmailVerification\}/);
  assert.match(prompt, /if \(!accountId \|\| emailVerified\) return null/);
  assert.match(prompt, /await onRequest\(\)/);
  assert.match(prompt, /role="alert"/);
});
