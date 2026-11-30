import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedApiOrigin } from '../server/platform/security/originPolicy.ts';

test('allows the configured platform application origin', () => {
  assert.equal(isAllowedApiOrigin('https://app.rtiqa.com', 'https://app.rtiqa.com', undefined, true), true);
});

test('allows only explicitly configured additional origins', () => {
  assert.equal(isAllowedApiOrigin('https://admin.rtiqa.com', 'https://app.rtiqa.com', 'https://admin.rtiqa.com', true), true);
});

test('does not implicitly trust the marketing website origin', () => {
  assert.equal(isAllowedApiOrigin('https://rtiqa.com', 'https://app.rtiqa.com', undefined, true), false);
  assert.equal(isAllowedApiOrigin('https://www.rtiqa.com', 'https://app.rtiqa.com', undefined, true), false);
});

test('rejects untrusted, malformed, and insecure production origins', () => {
  assert.equal(isAllowedApiOrigin('https://attacker.example', 'https://app.rtiqa.com', undefined, true), false);
  assert.equal(isAllowedApiOrigin('not-a-url', 'https://app.rtiqa.com', undefined, true), false);
  assert.equal(isAllowedApiOrigin('http://app.rtiqa.com', 'https://app.rtiqa.com', undefined, true), false);
});

test('normalizes origins and rejects insecure configured production origins', () => {
  assert.equal(isAllowedApiOrigin('https://app.rtiqa.com', 'https://app.rtiqa.com/path', undefined, true), true);
  assert.equal(isAllowedApiOrigin('http://app.rtiqa.com', 'http://app.rtiqa.com', undefined, true), false);
});


test('allows only the current Vercel deployment origin in addition to the configured app origin', () => {
  assert.equal(
    isAllowedApiOrigin(
      'https://preview-123.vercel.app',
      'https://app.rtiqa.com',
      undefined,
      true,
      'https://preview-123.vercel.app',
    ),
    true,
  );
  assert.equal(
    isAllowedApiOrigin(
      'https://another-preview.vercel.app',
      'https://app.rtiqa.com',
      undefined,
      true,
      'https://preview-123.vercel.app',
    ),
    false,
  );
});

test('allows requests without an Origin header', () => {
  assert.equal(isAllowedApiOrigin(undefined, 'https://app.rtiqa.com', undefined, true), true);
});
