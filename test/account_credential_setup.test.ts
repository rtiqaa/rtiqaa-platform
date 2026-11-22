import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { credentialStatusOf } from '../server/platform/credentialStatus.ts';
import { issueAccountCredentialSetup } from '../server/platform/accountCredentialSetup.ts';
import { identity } from '../server/platform/identity/index.ts';
import { hashPassword } from '../server/platform/security.ts';

process.env.NODE_ENV = 'test';

describe('credentialStatusOf', () => {
  it('reports READY when a password credential exists', () => {
    assert.equal(credentialStatusOf({ passwordHash: 'hash', authProviders: ['email'] }), 'READY');
  });

  it('reports READY only for a linked Google provider with google identity', () => {
    assert.equal(credentialStatusOf({ googleId: 'google-sub', authProviders: ['google'] }), 'READY');
    assert.equal(credentialStatusOf({ googleId: 'google-sub', authProviders: ['email'] }), 'SETUP_REQUIRED');
  });

  it('reports READY only for a verified linked phone credential', () => {
    assert.equal(
      credentialStatusOf({ phone: '+967700000001', phoneVerified: true, authProviders: ['phone'] }),
      'READY',
    );
    assert.equal(
      credentialStatusOf({ phone: '+967700000001', phoneVerified: false, authProviders: ['phone'] }),
      'SETUP_REQUIRED',
    );
  });

  it('does not treat an email provider without a password as ready', () => {
    assert.equal(credentialStatusOf({ authProviders: ['email'] }), 'SETUP_REQUIRED');
  });
});

describe('issueAccountCredentialSetup', () => {
  it('issues a seven-day one-time password setup token for a setup-required identity', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await identity.createUser({
      email: `setup-${suffix}@example.test`,
      fullName: 'Setup Required User',
      role: 'PENDING',
      authProviders: ['email'],
      isActive: true,
    });
    const rawToken = `setup-token-${suffix}`;
    let deliveredToken = '';
    const before = Date.now();

    const result = await issueAccountCredentialSetup(
      { user, organization: { name: 'Credential Test School', slug: 'credential-test' } },
      {
        generateToken: () => rawToken,
        sendEmail: async (params) => {
          deliveredToken = params.setupToken;
          return { success: true };
        },
      },
    );

    assert.equal(result.credentialStatus, 'SETUP_REQUIRED');
    assert.equal(result.delivery, 'SENT');
    assert.equal(deliveredToken, rawToken);

    const token = (await identity.getActivePasswordResetTokens()).find((item) => item.userId === user.id);
    assert.ok(token);
    const expectedExpiry = before + 10_080 * 60_000;
    assert.ok(Math.abs(new Date(token.expiresAt).getTime() - expectedExpiry) < 5_000);

    const passwordHash = hashPassword('FirstPassword2026!');
    const consumed = await identity.consumePasswordReset(rawToken, passwordHash);
    assert.equal(consumed?.id, user.id);
    assert.equal(consumed?.passwordHash, passwordHash);
    assert.equal(await identity.consumePasswordReset(rawToken, hashPassword('AnotherPassword2026!')), undefined);
  });

  it('does not issue setup credentials for an identity that is already ready', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await identity.createUser({
      email: `ready-${suffix}@example.test`,
      fullName: 'Ready User',
      passwordHash: hashPassword('ExistingPassword2026!'),
      role: 'PENDING',
      authProviders: ['email'],
      isActive: true,
    });
    let emailCalls = 0;

    const result = await issueAccountCredentialSetup(
      { user },
      {
        generateToken: () => `must-not-be-issued-${suffix}`,
        sendEmail: async () => {
          emailCalls += 1;
          return { success: true };
        },
      },
    );

    assert.equal(result.credentialStatus, 'READY');
    assert.equal(result.delivery, 'NOT_REQUIRED');
    assert.equal(emailCalls, 0);
    assert.equal(
      (await identity.getActivePasswordResetTokens()).some((item) => item.userId === user.id),
      false,
    );
  });
});
