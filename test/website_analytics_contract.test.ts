import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('third-party analytics is inert on both public and authenticated routes', () => {
  const analytics = readFileSync('src/pwa/websiteAnalytics.ts', 'utf8');
  const entry = readFileSync('src/main.tsx', 'utf8');
  assert.match(analytics, /registerWebsiteAnalytics/);
  assert.match(analytics, /Deliberately inert/);
  assert.doesNotMatch(analytics, /document\.createElement|appendChild|fetch\(|sendBeacon\(|localStorage|sessionStorage|document\.cookie/);
  assert.doesNotMatch(entry, /registerWebsiteAnalytics/);
});
