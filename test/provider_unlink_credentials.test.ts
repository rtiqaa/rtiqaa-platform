import { test } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';
import { hashPassword, verifyPassword } from '../server/platform/security.ts';

test('unlink removes usable email and phone credentials while preserving another login provider', () => {
  const password = 'UnlinkPassword2026!';
  const phone = '+967777000123';
  const user = db.createUser({
    email: 'unlink-memory@example.test', fullName: 'Provider lifecycle', role: 'GUEST',
    passwordHash: hashPassword(password), phone, phoneVerified: true,
    googleId: 'unlink-google-fixture', authProviders: ['email', 'phone', 'google'], isActive: true,
  });
  assert.equal(verifyPassword(password, user.passwordHash!), true);
  const emailResult = db.unlinkAccountProvider(user.id, 'email');
  assert.equal(emailResult.success, true);
  assert.equal(emailResult.user?.passwordHash, undefined);
  const phoneResult = db.unlinkAccountProvider(user.id, 'phone');
  assert.equal(phoneResult.success, true);
  assert.equal(phoneResult.user?.phone, undefined);
  assert.equal(phoneResult.user?.phoneVerified, false);
  assert.equal(db.findUserByPhone(phone), undefined);
  assert.equal(phoneResult.user?.googleId, 'unlink-google-fixture');
  assert.deepEqual(phoneResult.user?.authProviders, ['google']);
  assert.equal(db.unlinkAccountProvider(user.id, 'google').error, 'CANNOT_UNLINK_LAST_PROVIDER');
});
