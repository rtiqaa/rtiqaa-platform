import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateInviteCode } from '../server/platform/security.ts';

it('new invitation bearer codes use 128 bits of secure randomness and fit the SQL column', () => {
  const codes = Array.from({ length: 100 }, () => generateInviteCode());
  for (const code of codes) {
    assert.match(code, /^RTIQA-(?:[A-F0-9]{8}-){3}[A-F0-9]{8}$/);
    assert.ok(code.length <= 64, 'invitations.invite_code is VARCHAR(64)');
  }
  assert.equal(new Set(codes).size, codes.length);
  const schema = readFileSync('src/db/schema.sql', 'utf8');
  assert.match(schema, /invite_code VARCHAR\(64\) UNIQUE NOT NULL/);
});

it('public invitation lookups are rate limited without changing existing code acceptance', () => {
  const routes = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  assert.match(routes, /verifyInviteLimiter = createRateLimiter/);
  assert.match(routes, /authRouter\.get\('\/invitations\/verify', verifyInviteLimiter,/);
  const sqlRepo = readFileSync('server/platform/identity/postgresRepository.ts', 'utf8');
  assert.match(sqlRepo, /upper\(invite_code\)=\$1/, 'old and new codes share their current lookup path');
});
