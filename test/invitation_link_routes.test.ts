import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PUBLIC_PAGES, buildPlatformUrl, parsePlatformRoute, shouldRememberIntendedDestination,
} from '../src/platform/router/platformRouter.ts';

it('both existing invitation link formats resolve to the same acceptance destination', () => {
  const code = 'RTIQA-TEST-CODE';
  const paths = [
    `/platform/invite/${code}`,
    `/platform/join?code=${code}`,
    `/platform/accept-invite?code=${code}`,
  ];
  for (const path of paths) {
    const url = new URL(path, 'https://rtiqa.invalid');
    const route = parsePlatformRoute({ pathname: url.pathname, hash: url.hash, search: url.search });
    assert.equal(route.page, 'accept-invite');
    assert.equal(route.invalidPage, undefined);
    assert.equal(route.query.code, code);
    assert.equal(PUBLIC_PAGES.has(route.page), true);
    assert.equal(shouldRememberIntendedDestination(route, url.pathname), false);
  }
  assert.equal(buildPlatformUrl('accept-invite', { query: { code } }),
    `/platform/accept-invite?code=${code}`);
  const signin = parsePlatformRoute({ pathname: '/platform/dashboard', search: '?mode=login', hash: '' });
  assert.equal(shouldRememberIntendedDestination(signin, '/platform/dashboard'), false,
    'explicit login must not overwrite the saved invite callback');
  const registration = parsePlatformRoute({ pathname: '/platform/dashboard', search: '?mode=register', hash: '' });
  assert.equal(shouldRememberIntendedDestination(registration, '/platform/dashboard'), false);
  const protectedDashboard = parsePlatformRoute({ pathname: '/platform/dashboard', search: '', hash: '' });
  assert.equal(shouldRememberIntendedDestination(protectedDashboard, '/platform/dashboard'), true);
});

it('invitation acceptance is dispatched before the auth gate for both new and existing users', () => {
  const app = readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  const start = app.indexOf("if (currentPage === 'accept-invite')");
  const auth = app.indexOf("if (!isAuthenticated || !user) {", start);
  assert.ok(start >= 0 && auth > start);
  const section = app.slice(start, auth);
  assert.match(section, /initialInviteCode=\{invitationCode\}/);
  assert.match(section, /initialCode=\{invitationCode\}/);
  assert.match(section, /setIntendedDestination\(buildPlatformUrl\('accept-invite'/);
  assert.match(section, /onSuccess=\{\(\) => navigate\('dashboard'/);
  const wizard = readFileSync('src/platform/pages/OnboardingWizardPage.tsx', 'utf8');
  assert.match(wizard, /const \[inviteCode, setInviteCode\] = useState\(initialInviteCode\)/);
});

it('invitation callbacks survive sign-in and mutation errors without replacing their forms', () => {
  const router = readFileSync('src/platform/router/platformRouter.ts', 'utf8');
  assert.match(router, /route\.page === 'accept-invite'\) return Boolean\(route\.query\.code\)/);
  const inviteRoute = parsePlatformRoute({ pathname: '/platform/accept-invite', search: '?code=safe-code', hash: '' });
  assert.equal(shouldRememberIntendedDestination(inviteRoute, '/platform/accept-invite'), false);

  const auth = readFileSync('src/platform/context/PlatformAuthContext.tsx', 'utf8');
  for (const [startMarker, endMarker] of [
    ['const joinSchool =', 'const acceptInvitation ='],
    ['const acceptInvitation =', 'const logout ='],
  ]) {
    const start = auth.indexOf(startMarker);
    const end = auth.indexOf(endMarker, start + startMarker.length);
    assert.ok(start >= 0 && end > start);
    assert.doesNotMatch(auth.slice(start, end), /setIsLoading\(/);
  }
});

it('invitation verification drops stale results after the user edits or replaces the code', () => {
  const screen = readFileSync('src/platform/pages/AcceptInvitePage.tsx', 'utf8');
  assert.match(screen, /const verificationGeneration = useRef\(0\)/);
  assert.match(screen, /const requestId = \+\+verificationGeneration\.current/);
  assert.match(screen, /if \(requestId !== verificationGeneration\.current\) return/);
  assert.match(screen, /verificationGeneration\.current \+= 1/);
  assert.match(screen, /res\.data\.code\.toUpperCase\(\) !== requestedCode\.toUpperCase\(\)/);
});

it('preserves the verified code through login from either invitation entry point', () => {
  const invite = readFileSync('src/platform/pages/AcceptInvitePage.tsx', 'utf8');
  assert.match(invite, /onBackToLogin\(inviteDetails\?\.code\)/);
  for (const file of ['src/platform/AppPlatform.tsx', 'src/platform/pages/PlatformLoginPage.tsx']) {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /onBackToLogin=\{\(verifiedCode\) =>/);
    assert.match(source, /query: \{ code: verifiedCode \}/);
  }
});
