import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlatformUrl, clearIntendedDestination, getIntendedDestination, parsePlatformRoute,
  parseQueryString, setIntendedDestination, shouldRememberIntendedDestination,
} from '../src/platform/router/platformRouter';

it('restores an intended destination including its query after login', () => {
  const route = parsePlatformRoute({ pathname: '/platform/lessons?courseId=course-42', search: '', hash: '' });
  assert.equal(route.page, 'lessons');
  assert.equal(route.query.courseId, 'course-42');
});

it('restores a legacy hash destination with its course filter', () => {
  const route = parsePlatformRoute({ pathname: '/', search: '', hash: '#platform/assignments?courseId=course-42' });
  assert.equal(route.isPlatform, true);
  assert.equal(route.page, 'assignments');
  assert.equal(route.query.courseId, 'course-42');
});

it('round trips encoded identifiers and query values', () => {
  const id = 'مقرر / 1';
  const url = new URL(buildPlatformUrl('courses', { id, query: { q: 'جبر = 1' } }), 'https://rtiqa.test');
  const route = parsePlatformRoute({ pathname: url.pathname, search: url.search, hash: '' });
  assert.equal(route.id, id);
  assert.equal(route.query.q, 'جبر = 1');
});

it('round trips an explicit invitation callback through session storage', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  try {
    const destination = buildPlatformUrl('accept-invite', { query: { code: 'invite-code' } });
    setIntendedDestination(destination);
    assert.equal(getIntendedDestination(), destination);
    clearIntendedDestination();
    assert.equal(getIntendedDestination(), null);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousStorage) Object.defineProperty(globalThis, 'sessionStorage', previousStorage);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

it('keeps equals signs, decodes spaces and tolerates malformed query escapes', () => {
  assert.equal(parseQueryString('?token=one=two').token, 'one=two');
  assert.equal(parseQueryString('?q=linear+algebra').q, 'linear algebra');
  assert.doesNotThrow(() => parseQueryString('?q=%E0%A4%A'));
});

it('marks unknown platform paths without treating them as a real dashboard', () => {
  for (const url of [
    { pathname: '/platform/not-built', search: '', hash: '' },
    { pathname: '/app/not-built', search: '', hash: '' },
    { pathname: '/', search: '', hash: '#/platform/not-built' },
    { pathname: '/platform', search: '', hash: '#platform/not-built' },
    { pathname: '/app', search: '', hash: '#app/not-built' },
  ]) {
    const route = parsePlatformRoute(url);
    assert.equal(route.isPlatform, true);
    assert.equal(route.invalidPage, 'not-built', url.pathname + url.hash);
  }
  assert.equal(parsePlatformRoute({ pathname: '/platform', search: '', hash: '' }).invalidPage, undefined);
  assert.equal(parsePlatformRoute({ pathname: '/platform/dashboard', search: '', hash: '' }).invalidPage, undefined);
  assert.equal(parsePlatformRoute({ pathname: '/platform/catalog-item/lesson-v1', search: '', hash: '' }).invalidPage, undefined);
});

it('remembers protected legacy hash routes but not bare app entry or public discovery', () => {
  for (const url of [
    { pathname: '/', search: '', hash: '#/platform/settings' },
    { pathname: '/platform', search: '', hash: '#platform/settings?section=users' },
    { pathname: '/app', search: '', hash: '#app/personal?section=account' },
  ]) {
    const route = parsePlatformRoute(url);
    assert.equal(shouldRememberIntendedDestination(route, url.pathname), true, url.hash);
  }
  for (const url of [
    { pathname: '/platform', search: '', hash: '' },
    { pathname: '/platform', search: '', hash: '#/platform/catalog' },
    { pathname: '/app', search: '', hash: '#app/reset-password?token=secret' },
    { pathname: '/', search: '', hash: '#/platform/not-implemented' },
  ]) {
    const route = parsePlatformRoute(url);
    assert.equal(shouldRememberIntendedDestination(route, url.pathname), false, url.hash);
  }
});

it('treats email ownership confirmation as an auth flow, not a saved login redirect', () => {
  for (const url of [
    { pathname: '/platform/verify-email', search: '?token=mail-secret', hash: '' },
    { pathname: '/', search: '', hash: '#/platform/verify-email?token=mail-secret' },
  ]) {
    const route = parsePlatformRoute(url);
    assert.equal(route.isPlatform, true);
    assert.equal(route.page, 'verify-email');
    assert.equal(route.query.token, 'mail-secret');
    assert.equal(shouldRememberIntendedDestination(route, url.pathname), false);
  }
});

it('does not interpret unrelated hash anchors as platform routes', () => {
  assert.equal(parsePlatformRoute({ pathname: '/', search: '', hash: '#application' }).isPlatform, false);
});

it('keeps malformed encoded path segments from crashing navigation', () => {
  assert.doesNotThrow(() => parsePlatformRoute({ pathname: '/platform/courses/%E0%A4%A', search: '', hash: '' }));
});

it('retains outer query parameters for legacy hashes and lets hash filters override them', () => {
  const outer = parsePlatformRoute({ pathname: '/', search: '?token=one%3Dtwo&courseId=old', hash: '#platform/reset-password' });
  assert.equal(outer.query.token, 'one=two');
  const merged = parsePlatformRoute({ pathname: '/', search: '?tenant=school&courseId=old', hash: '#platform/lessons?courseId=new' });
  assert.deepEqual(merged.query, { tenant: 'school', courseId: 'new' });
});
