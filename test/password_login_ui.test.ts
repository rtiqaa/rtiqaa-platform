import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

async function renderLogin(mode: 'production' | 'development', tenantSlug: string, error: string | null = null) {
  const result = await build({
    entryPoints: ['src/platform/pages/PlatformLoginPage.tsx'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    define: { 'process.env.NODE_ENV': JSON.stringify(mode) },
    plugins: [{
      name: 'isolated-login-render',
      setup(builder) {
        builder.onResolve({ filter: /PlatformAuthContext|platformRouter|AcceptInvitePage|OnboardingWizardPage|(?:components\/)?auth\// }, args => ({ path: args.path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
          if (args.path.includes('PlatformAuthContext')) return { contents: `export const usePlatformAuth = () => ({ tenantSlug: ${JSON.stringify(tenantSlug)}, isLoading: false, error: ${JSON.stringify(error)}, login() {}, demoSwitch() {}, clearError() {}, setTenantSlug() {} });` };
          if (args.path.includes('platformRouter')) return { contents: 'export const getIntendedDestination = () => null; export const setIntendedDestination = () => {}; export const clearIntendedDestination = () => {}; export const parsePlatformRoute = () => ({ page: "dashboard", query: {}, isPlatform: true, fullPath: "/platform" }); export const navigateToPlatform = () => {}; export const buildPlatformUrl = () => "/platform"; export const isRouteAllowedForRole = () => true; export const isRouteAllowedForContext = () => true;' };
          const name = args.path.split('/').pop();
          return { contents: `export const ${name} = () => null;` };
        });
      },
    }],
  });
  const module = { exports: {} as { PlatformLoginPage: React.ComponentType<{ onBackToMarketing: () => void }> } };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  return renderToStaticMarkup(React.createElement(module.exports.PlatformLoginPage, { onBackToMarketing() {} }));
}

it('production password login renders no demo school selector, including with a stored real tenant', async () => {
  for (const slug of ['horizon', 'rtiqa-test-2026']) {
    const html = await renderLogin('production', slug);
    assert.match(html, /type="password"/);
    assert.doesNotMatch(html, /المدرسة المستهدفة|Horizon Smart Schools|Elite Academy|<select/);
  }
});

it('production login source does not bind real password sign-in to the demo tenant', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile('src/platform/pages/PlatformLoginPage.tsx', 'utf8'));
  assert.match(source, /await login\(identifier, password \|\| undefined\);/);
  assert.doesNotMatch(source, /await login\(identifier, password \|\| undefined, selectedTenant\)/);
});

it('development retains demo tenant selection', async () => {
  const html = await renderLogin('development', 'elite');
  assert.match(html, /Horizon Smart Schools/);
  assert.match(html, /value="elite" selected=""/);
});


it('production authentication is account-first and does not advertise school creation as an auth tab', async () => {
  const html = await renderLogin('production', 'horizon');
  assert.match(html, /رتقاء — هويتك التعليمية/);
  assert.match(html, /حساب واحد للتعلم والعمل والانضمام إلى المؤسسات التعليمية/);
  assert.doesNotMatch(html, />مدرسة<|name@school\.edu\.sa/);
});


it('personal pending invitations are identity-scoped and do not accept a caller-supplied email', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile('server/platform/routes/authRoutes.ts', 'utf8'));
  const start = source.indexOf("authRouter.get('/invitations/pending-for-me'");
  const end = source.indexOf('// GET /api/v1/auth/invitations', start + 1);
  assert.ok(start >= 0 && end > start, 'Missing personal pending invitations route');
  const route = source.slice(start, end);
  assert.match(route, /requireAuth/);
  assert.match(route, /getUserById\(req\.user!\.id\)/);
  assert.match(route, /getPendingInvitationsByEmail\(user\.email\)/);
  assert.doesNotMatch(route, /req\.(body|query|params).*email/);
});

it('personal space exposes pending invitations without allowing role selection', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile('src/platform/pages/PersonalSpacePage.tsx', 'utf8'));
  assert.match(source, /getMyPendingInvitations\(\)/);
  assert.match(source, /joinSchool\(invitation\.code\)/);
  assert.match(source, /الدعوات المعلقة/);
  assert.match(source, /قبول الدعوة والانضمام/);
  assert.doesNotMatch(source, /setRole|name=["']role["']|<select[^>]*role/);
});


it('client invalidates the current authenticated session on 401 and ignores stale 401 responses', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile('src/platform/services/api.ts', 'utf8'));
  assert.match(source, /const requestGeneration = this\.sessionGeneration/);
  assert.match(source, /response\.status === 401 && headers\['Authorization'\]/);
  assert.match(source, /this\.invalidateSession\(requestGeneration\)/);
  assert.match(source, /if \(!this\.isCurrentSession\(expectedGeneration\)\) return/);
});

it('auth context rejects stale refresh and OAuth results and synchronizes cross-tab session changes', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile('src/platform/context/PlatformAuthContext.tsx', 'utf8'));
  assert.match(source, /platformApi\.getSessionGeneration\(\)/);
  assert.match(source, /platformApi\.isCurrentSession\(generation\)/);
  assert.match(source, /platformApi\.onSessionInvalidated\(clearAuthState\)/);
  assert.match(source, /event\.key !== 'rtiqa_platform_token'/);
  assert.match(source, /platformApi\.syncTokenFromStorage\(event\.newValue\)/);
  assert.match(source, /platformApi\.isCurrentSession\(pending\.sessionGeneration\)/);
  assert.match(source, /oauthPopup\.current\?\.close\(\)/);
});



it('password sign-in fields have associated labels, autofill hints, and require a password', async () => {
  const html = await renderLogin('production', '');
  assert.match(html, /<label[^>]*for="login-identifier"/);
  assert.match(html, /<input[^>]*id="login-identifier"[^>]*autoComplete="username"/);
  assert.match(html, /<label[^>]*for="login-password"/);
  const passwordInput = html.match(/<input[^>]*type="password"[^>]*>/)?.[0];
  assert.ok(passwordInput);
  assert.match(passwordInput, /id="login-password"/);
  assert.match(passwordInput, /autoComplete="current-password"/);
  assert.match(passwordInput, /required=""/);
});

it('offers country-neutral identifier guidance and announces the active login option', async () => {
  const html = await renderLogin('production', '');
  assert.doesNotMatch(html, /\+967/);
  assert.match(html, /id="login-identifier-help"/);
  const identifier = html.match(/<input[^>]*id="login-identifier"[^>]*>/)?.[0];
  assert.ok(identifier);
  assert.match(identifier, /aria-describedby="login-identifier-help"/);
  assert.match(identifier, /dir="ltr"/);
  const navigation = html.match(/<div[^>]*role="group"[^>]*aria-label="خيارات الدخول وإنشاء الحساب"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  assert.ok(navigation);
  assert.equal((navigation.match(/<button/g) || []).length, 4);
  assert.equal((navigation.match(/aria-pressed="true"/g) || []).length, 1);
  assert.match(navigation, /aria-pressed="true"[^>]*>كلمة المرور<\/button>/);
});

it('all password sign-ins offer Google and password recovery guidance without identifying an account provider', async () => {
  let initialHelp: string | undefined;
  for (const error of [null, 'كلمة المرور غير صحيحة']) {
    const html = await renderLogin('production', '', error);
    const help = html.match(/<p[^>]*id="password-login-help"[^>]*>([\s\S]*?)<\/p>/)?.[1];
    assert.ok(help, 'Recovery help must be visible before and after a login failure');
    assert.match(help, /Google/);
    assert.match(help, /نسيت كلمة المرور/);
    assert.match(help, /كلمة مرور Google لا تُستخدم مباشرةً هنا/);
    if (error === null) initialHelp = help;
    else assert.equal(help, initialHelp, 'Guidance must not disclose account-specific provider state');
    assert.match(html, /aria-describedby="password-login-help/);
  }
});

it('a failed sign-in announces the error and associates it with the password field', async () => {
  const html = await renderLogin('production', '', 'كلمة المرور غير صحيحة');
  assert.match(html, /<div[^>]*id="password-login-error"[^>]*role="alert"/);
  assert.match(html, /aria-describedby="password-login-help password-login-error"/);
  const initial = await renderLogin('production', '');
  assert.doesNotMatch(initial, /id="password-login-error"/);
  assert.doesNotMatch(initial, /aria-describedby="[^"]*password-login-error/);
});

it('password change rotates the current client token only for its original session generation', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile('src/platform/services/api.ts', 'utf8'));
  const begin = source.indexOf('async changePassword(currentPassword: string, newPassword: string)');
  const end = source.indexOf('async sendEmailVerification()', begin);
  const section = source.slice(begin, end);
  assert.ok(begin >= 0 && end > begin);
  assert.match(section, /const generation = this\.getSessionGeneration\(\)/);
  assert.match(section, /res\.token && this\.isCurrentSession\(generation\)/);
  assert.match(section, /this\.setToken\(res\.token\)/);
});
