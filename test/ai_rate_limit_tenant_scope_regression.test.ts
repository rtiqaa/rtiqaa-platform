import assert from 'node:assert/strict';
import test from 'node:test';

import { AIRateLimiterService } from '../server/platform/ai/limits/rateLimiter.ts';

test('user AI rate limits are isolated per organization membership scope', () => {
  AIRateLimiterService.resetLimits();

  for (let i = 0; i < 30; i += 1) {
    assert.equal(
      AIRateLimiterService.checkRateLimit('org-a', 'shared-user').allowed,
      true,
    );
  }

  const blockedInFirstOrganization = AIRateLimiterService.checkRateLimit('org-a', 'shared-user');
  assert.equal(blockedInFirstOrganization.allowed, false);
  assert.match(blockedInFirstOrganization.reason ?? '', /USER_RATE_LIMIT_EXCEEDED/);

  const independentSecondOrganization = AIRateLimiterService.checkRateLimit('org-b', 'shared-user');
  assert.equal(
    independentSecondOrganization.allowed,
    true,
    'using the same universal user id in another tenant must have an independent user rate-limit bucket',
  );

  AIRateLimiterService.resetLimits();
});
