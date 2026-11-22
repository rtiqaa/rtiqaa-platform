import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

it('performance diagnostics are development-only and never transmit personal data', () => {
  const source = readFileSync('src/pwa/performanceDiagnostics.ts', 'utf8');
  const entry = readFileSync('src/main.tsx', 'utf8');
  assert.match(source, /import\.meta\.env\.DEV/);
  assert.match(source, /largest-contentful-paint/);
  assert.match(source, /layout-shift/);
  assert.match(source, /responseStart - navigation\.requestStart/);
  assert.doesNotMatch(source, /fetch\(|sendBeacon\(|localStorage|sessionStorage/);
  assert.match(entry, /registerWebsitePerformanceDiagnostics\(\)/);
});
