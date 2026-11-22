import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

// Run the real provider/page functions with deterministic hook scheduling and
// an API boundary. No network or database is used by these component tests.
const host = async (path: string, api: object, auth: object = {}) => {
  const states: unknown[] = [];
  const effects: (() => void)[] = [];
  let cursor = 0;
  let initialized = false;
  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], (value: unknown) => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useEffect(effect: () => void) { if (!initialized) effects.push(effect); },
    useCallback: (callback: unknown) => callback,
    useRef: (current: unknown) => ({ current }),
  };
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', plugins: [{
    name: 'component-boundaries', setup(builder) {
      builder.onResolve({ filter: /^test-boundary$/ }, () => ({ path: 'test-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => {
        const importer = args.importer.replace(/\\/g, '/');
        const target = path.replace(/\\/g, '/');
        return importer === target || importer.endsWith(target)
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true };
      });
      builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onResolve({ filter: /context\/PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      // The page calls the real locale hook, but this lightweight harness
      // invokes page functions without React's dispatcher. Reuse the same
      // deterministic boundary for locale rather than faking React globally.
      builder.onResolve({ filter: /components\/usePlatformLocale(?:\.ts)?$/ }, () => ({ path: 'locale', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'api'
        ? "export const platformApi = require('test-boundary').api;"
        : args.path === 'auth' ? "export const usePlatformAuth = () => require('test-boundary').auth; export const PlatformAuthProvider = ({children}) => children;"
        : args.path === 'locale' ? "export const usePlatformLocale = () => ({ locale: 'ar', setLocale() {} });"
        : "import React from 'react'; export default React; export const {createContext, useContext} = React; export const {useState,useEffect,useCallback,useRef} = require('test-boundary').hooks;" }));
    },
  }] });
  const module = { exports: {} as Record<string, (props: object) => React.ReactElement> };
  const require = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'test-boundary' ? { api, auth, hooks } : require(name), module, module.exports,
  );
  return {
    render(name: string, props: object = {}) { cursor = 0; const tree = module.exports[name](props); initialized = true; return tree; },
    async mount() { for (const effect of effects) effect(); await new Promise(resolve => setImmediate(resolve)); },
  };
}

it('real auth provider keeps global loading false during failed school submission and installs new context on success', async () => {
  let reject!: (reason: Error) => void;
  const organization = { id: 'new-org', slug: 'new-school' };
  const user = { id: 'admin', role: 'ORG_ADMIN', memberships: [{ organizationId: organization.id, role: 'ORG_ADMIN', status: 'ACTIVE' }] };
  let fail = true;
  const api = { getTenantSlug: () => 'old-school', hasToken: () => false, getSessionGeneration: () => 0, isCurrentSession: () => true,
    setTenantSlug() {}, setContextType() {},
    onSessionInvalidated: () => () => {},
    syncTokenFromStorage() {},
    registerSchool: () => fail ? new Promise((_, rejected) => { reject = rejected; }) : Promise.resolve({ user, organization, activeContext: { type: 'ORGANIZATION', organizationId: organization.id, membershipId: 'new-member', role: 'ORG_ADMIN', isPersonal: false } }) };
  const oldWindow = globalThis.window;
  globalThis.window = { addEventListener() {}, removeEventListener() {} } as unknown as Window & typeof globalThis;
  try {
    const provider = await host('src/platform/context/PlatformAuthContext.tsx', api);
    const value = () => (provider.render('PlatformAuthProvider').props as { value: {
      isLoading: boolean; user: unknown; organization: unknown; tenantSlug: string;
      activeContext: { organizationId: string; role: string }; error: string;
      registerSchool: (data: object) => Promise<void>;
    } }).value;
    value(); await provider.mount();
    assert.equal(value().isLoading, false);
    const submission = value().registerSchool({});
    assert.equal(value().isLoading, false, 'PlatformRoot must keep its wizard mounted');
    reject(new Error('Actual registration failure'));
    await assert.rejects(submission, /Actual registration failure/);
    assert.equal(value().isLoading, false);
    assert.equal(value().error, 'Actual registration failure');
    fail = false;
    await value().registerSchool({});
    assert.deepEqual(value().user, user);
    assert.deepEqual(value().organization, organization);
    assert.equal(value().tenantSlug, organization.slug);
    assert.equal(value().activeContext.organizationId, organization.id);
    assert.equal(value().activeContext.role, 'ORG_ADMIN');
  } finally { globalThis.window = oldWindow; }
});

it('does not apply a stale auth/me response after a newer session replaces it', async () => {
  let sessionGeneration = 0;
  let resolveMe!: (value: unknown) => void;
  const staleUser = { id: 'previous-account', email: 'previous@example.test', role: 'GUEST' };
  const api = {
    getTenantSlug: () => '',
    hasToken: () => true,
    getSessionGeneration: () => sessionGeneration,
    isCurrentSession: (generation: number) => generation === sessionGeneration,
    getMe: () => new Promise(resolve => { resolveMe = resolve; }),
    setToken() {},
    setTenantSlug() {},
    setContextType() {},
    onSessionInvalidated: () => () => {},
    syncTokenFromStorage() {},
  };
  const oldWindow = globalThis.window;
  globalThis.window = { addEventListener() {}, removeEventListener() {} } as unknown as Window & typeof globalThis;
  try {
    const provider = await host('src/platform/context/PlatformAuthContext.tsx', api);
    const value = () => (provider.render('PlatformAuthProvider').props as { value: {
      isLoading: boolean; user: unknown; activeContext: unknown;
    } }).value;
    value();
    await provider.mount();
    assert.equal(value().isLoading, true, 'initial auth lookup remains pending');

    sessionGeneration += 1;
    resolveMe({ success: true, user: staleUser, organization: null,
      activeContext: { type: 'PERSONAL', role: 'USER', isPersonal: true } });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(value().user, null, 'the previous account is not restored into the newer session');
    assert.equal(value().activeContext, null);
    assert.equal(value().isLoading, false);
  } finally {
    globalThis.window = oldWindow;
  }
});

for (const name of ['AdminDashboardPage', 'CoursesListPage']) {
  it(`real ${name} renders after loading empty academic collections`, async () => {
    const api = new Proxy({}, { get: (_, key) => async () => ({ success: true, data: key === 'getDashboardStats' ? {} : [] }) });
    const page = await host(`src/platform/pages/${name}.tsx`, api, { user: { role: 'ORG_ADMIN' } });
    page.render(name, { onNavigate() {} });
    await page.mount();
    const markup = renderToStaticMarkup(page.render(name, { onNavigate() {} }));
    assert.ok(markup.length > 100);
    assert.ok(!markup.includes('min-h-[400px]'), 'Must render the loaded page, not its loading placeholder');
  });
}

it('real AcademicStructurePage shows the tenant-scoped loading state for an authorized institution', async () => {
  const api = {
    getSessionGeneration: () => 1,
    getToken: () => 'test-session-token',
    getTenantSlug: () => 'school-one',
    getPreferredContextType: () => 'ORGANIZATION',
  };
  const user = { id: 'school-admin', role: 'ORG_ADMIN' };
  const auth = {
    user,
    tenantSlug: 'school-one',
    activeContext: {
      type: 'ORGANIZATION',
      organizationId: 'school-one-id',
      membershipId: 'active-school-membership',
      role: 'ORG_ADMIN',
      isPersonal: false,
    },
  };
  const page = await host('src/platform/pages/AcademicStructurePage.tsx', api, auth);
  const markup = renderToStaticMarkup(page.render('AcademicStructurePage'));
  assert.match(markup, /النواة والهيكل الأكاديمي الشامل/);
  assert.match(markup, /جارٍ تحميل بيانات القسم/);
  assert.doesNotMatch(markup, /اختر مؤسسة تعليمية لعرض الهيكل الأكاديمي/);
  // SSR does not run useEffect, so the lazy academic read must not be
  // misrepresented as completed. Data-load success is covered by domain tests.
});

it('real AcademicStructurePage rejects a missing institutional context', async () => {
  const api = { getSessionGeneration: () => 1 };
  const auth = { user: { id: 'school-admin', role: 'ORG_ADMIN' }, tenantSlug: 'school-one' };
  const page = await host('src/platform/pages/AcademicStructurePage.tsx', api, auth);
  const markup = renderToStaticMarkup(page.render('AcademicStructurePage'));
  assert.match(markup, /اختر مؤسسة تعليمية لعرض الهيكل الأكاديمي/);
  assert.doesNotMatch(markup, /النواة والهيكل الأكاديمي الشامل/);
});

it('real API client persists returned registration token/tenant and uses them for fresh auth/me', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  } });
  const organization = { id: 'registered-org', slug: 'registered-slug' };
  const user = { id: 'registered-user', role: 'ORG_ADMIN' };
  const requests: { url: string; options?: RequestInit }[] = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    const personal = String(url).endsWith('/switch-context') || String(url).endsWith('/login');
    return new Response(JSON.stringify({ success: true, token: 'returned-session-token', user,
      organization: personal ? null : organization,
      activeContext: personal ? { type: 'PERSONAL', role: 'USER', isPersonal: true }
        : { type: 'ORGANIZATION', organizationId: organization.id, membershipId: 'registered-member', role: 'ORG_ADMIN', isPersonal: false } }), { status: 200 });
  };
  try {
    const result = await build({ entryPoints: ['src/platform/services/api.ts'], bundle: true, write: false, platform: 'node', format: 'cjs' });
    const instantiate = () => {
      const module = { exports: {} as { platformApi: {
        registerSchool: (data: object) => Promise<unknown>; getMe: () => Promise<unknown>;
        switchContext: (data: object) => Promise<unknown>; login: (email: string, password: string) => Promise<unknown>;
      } } };
      new Function('module', 'exports', result.outputFiles[0].text)(module, module.exports);
      return module.exports.platformApi;
    };
    await instantiate().registerSchool({ schoolName: 'School', slug: organization.slug, countryCode: 'YE' });
    assert.equal(stored.get('rtiqa_platform_token'), 'returned-session-token');
    assert.equal(stored.get('rtiqa_tenant_slug'), organization.slug);
    await instantiate().getMe();
    assert.equal(requests[1].url, '/api/v1/auth/me');
    const headers = new Headers(requests[1].options?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer returned-session-token');
    assert.equal(headers.get('X-Tenant-Slug'), organization.slug);
    await instantiate().switchContext({ contextType: 'PERSONAL' });
    assert.equal(stored.get('rtiqa_context_type'), 'PERSONAL');
    assert.equal(stored.get('rtiqa_tenant_slug'), '');
    await instantiate().login('global@example.test', 'GlobalPassword2026!');
    assert.equal(JSON.parse(String(requests.at(-1)?.options?.body)).contextType, 'PERSONAL', 'A fresh client must retain the personal login preference');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

it('real global signup has no institutional selector and sends only the global account contract', async () => {
  const calls: object[] = [];
  const page = await host('src/platform/components/auth/RegisterUserForm.tsx', {}, {
    isLoading: false, error: null, clearError() {}, async register(data: object) { calls.push(data); },
  });
  type Props = { children?: React.ReactNode; type?: string; value?: string; onChange?: (e: { target: { value: string } }) => void; onSubmit?: (e: { preventDefault: () => void }) => Promise<void> };
  const elements = (node: React.ReactNode): React.ReactElement<Props>[] => React.Children.toArray(node).flatMap(child => React.isValidElement<Props>(child) ? [child, ...elements(child.props.children)] : []);
  let tree = page.render('RegisterUserForm');
  const markup = renderToStaticMarkup(tree);
  assert.doesNotMatch(markup, /نوع الحساب|ولي أمر|معلم|طالب|<select/);
  const change = (type: string, value: string) => {
    const input = elements(tree).find(e => e.type === 'input' && e.props.type === type);
    assert.ok(input?.props.onChange); input.props.onChange({ target: { value } });
    tree = page.render('RegisterUserForm');
  };
  const submit = async () => {
    const form = elements(tree).find(e => e.type === 'form');
    assert.ok(form?.props.onSubmit); await form.props.onSubmit({ preventDefault() {} });
    tree = page.render('RegisterUserForm');
  };
  change('text', 'Independent Account'); change('email', 'independent@example.test');
  change('password', 'short'); await submit(); assert.equal(calls.length, 0);
  change('password', 'GlobalPassword2026!'); await submit();
  assert.deepEqual(calls, [{ fullName: 'Independent Account', email: 'independent@example.test', password: 'GlobalPassword2026!' }]);
});

for (const role of ['PENDING', 'GUEST', 'ORG_ADMIN', 'TEACHER']) {
  it(`real AppPlatform sends authenticated PERSONAL ${role} to PersonalSpace without institutional onboarding`, async () => {
    const user = { id: 'global-user', fullName: 'Independent Account', email: 'global@example.test', role, globalRole: 'USER', memberships: role === 'TEACHER' ? [{ id: 'membership', organizationId: 'org', organizationName: 'Existing Organization', role: 'TEACHER', status: 'ACTIVE' }] : [] };
    const page = await host('src/platform/AppPlatform.tsx', {}, { user, organization: null, activeContext: { type: 'PERSONAL', role: 'USER', isPersonal: true }, isAuthenticated: true, isLoading: false, error: null, switchToPersonal() {}, switchMembership() {}, logout() {} });
    const markup = renderToStaticMarkup(page.render('AppPlatform', { onExitPlatform() { return Promise.resolve(); } }));
    assert.match(markup, /مرحبًا بك في رتقاء/);
    assert.match(markup, /حسابي ودروسي المحفوظة والمؤسسات/);
    assert.match(markup, /href="\/platform\/personal\?section=account"/);
    assert.doesNotMatch(markup, /مساحتي الشخصية في رتقاء/, 'account data remains unmounted until the account panel opens');
    assert.doesNotMatch(markup, /اسم المدرسة \/ المؤسسة|type="password"|لوحة القيادة الإدارية/);
  });
}

it('the personal account deep link exposes learning history, invitations and membership actions without onboarding', async () => {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const observedListeners = new Set<string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { pathname: '/platform/personal', search: '?section=account', hash: '' },
      addEventListener(eventName: string) { observedListeners.add(eventName); },
      removeEventListener(eventName: string) { observedListeners.delete(eventName); },
    },
  });
  try {
    const user = {
      id: 'learner-with-school',
      fullName: 'Independent Account',
      email: 'learner@example.test',
      role: 'TEACHER',
      globalRole: 'USER',
      memberships: [{
        id: 'membership',
        organizationId: 'org',
        organizationName: 'Existing Organization',
        role: 'TEACHER',
        status: 'ACTIVE',
      }],
    };
    const page = await host('src/platform/AppPlatform.tsx', {}, {
      user, organization: null,
      activeContext: { type: 'PERSONAL', role: 'USER', isPersonal: true },
      isAuthenticated: true, isLoading: false, error: null,
      switchToPersonal() { return Promise.resolve(); },
      switchMembership() { return Promise.resolve(); },
      logout() { return Promise.resolve(); },
    });
    const markup = renderToStaticMarkup(page.render('AppPlatform', { onExitPlatform() { return Promise.resolve(); } }));
    assert.match(markup, /مساحتي الشخصية في رتقاء/);
    assert.match(markup, /إنشاء مؤسسة/);
    assert.match(markup, /الانضمام إلى مؤسسة/);
    assert.match(markup, /Existing Organization/);
    assert.doesNotMatch(markup, /اسم المدرسة \/ المؤسسة|type="password"|لوحة القيادة الإدارية/);
  } finally {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

it('real auth provider installs PERSONAL immediately after signup with no organization or memberships', async () => {
  const user = { id: 'global', role: 'GUEST', globalRole: 'USER', memberships: [] };
  const activeContext = { type: 'PERSONAL', role: 'USER', isPersonal: true };
  const api = { getTenantSlug: () => 'stale-org', hasToken: () => false, getSessionGeneration: () => 0, isCurrentSession: () => true, setTenantSlug() {}, setContextType() {}, onSessionInvalidated: () => () => {}, syncTokenFromStorage() {}, async register() { return { success: true, user, organization: null, activeContext }; } };
  const provider = await host('src/platform/context/PlatformAuthContext.tsx', api);
  const value = () => (provider.render('PlatformAuthProvider').props as { value: { user: unknown; organization: unknown; activeContext: unknown; tenantSlug: string; isAuthenticated: boolean; register: (data: object) => Promise<unknown> } }).value;
  await value().register({ fullName: 'Independent', email: 'independent@example.test', password: 'GlobalPassword2026!' });
  assert.equal(value().isAuthenticated, true);
  assert.deepEqual(value().user, user);
  assert.equal(value().organization, null);
  assert.equal(value().tenantSlug, '');
  assert.deepEqual(value().activeContext, activeContext);
});

for (const role of ['ORG_ADMIN', 'TEACHER', 'GUEST', 'SUPER_ADMIN'] as const) {
  it(`real provider preserves authorized context through every account mutation (${role})`, async () => {
    const organization = role === 'GUEST' ? null : { id: 'context-b', slug: 'context-b' };
    const activeContext = organization
      ? { type: 'ORGANIZATION', role, organizationId: organization.id, membershipId: role === 'SUPER_ADMIN' ? undefined : 'member-b', isPersonal: false }
      : { type: 'PERSONAL', role: 'USER', isPersonal: true };
    const initial = { id: 'same-identity', role, organizationId: organization?.id, globalRole: role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'USER', fullName: 'Initial', memberships: [] };
    let returned = initial;
    const calls: string[] = [];
    const mutation = (name: string) => async () => { calls.push(name); return { success: true, user: returned }; };
    const api = { getTenantSlug: () => '', hasToken: () => true, getSessionGeneration: () => 0, isCurrentSession: () => true, setTenantSlug() {}, setContextType() {}, onSessionInvalidated: () => () => {}, syncTokenFromStorage() {},
      getMe() { return Promise.resolve({ success: true, user: initial, organization, activeContext }); },
      updateProfile: mutation('profile'), changePassword: mutation('password'),
      confirmEmailVerification: () => { calls.push('email'); return Promise.resolve({ success: true }); },
      linkGoogle: mutation('google'), linkPhone: mutation('phone'), unlinkProvider: mutation('unlink') };
    const oldWindow = globalThis.window;
    globalThis.window = { addEventListener() {}, removeEventListener() {} } as unknown as Window & typeof globalThis;
    try {
      const provider = await host('src/platform/context/PlatformAuthContext.tsx', api);
      const value = () => (provider.render('PlatformAuthProvider').props as { value: {
        user: typeof initial; organization: unknown; activeContext: typeof activeContext;
        updateProfile: (data: object) => Promise<void>; changePassword: (old: string, next: string) => Promise<void>;
        confirmEmailVerification: (token: string) => Promise<void>; linkProvider: (provider: string, data: object) => Promise<void>;
        unlinkProvider: (provider: string) => Promise<void>;
      } }).value;
      value(); await provider.mount();
      const mutations = [
        () => value().updateProfile({ fullName: 'Changed' }),
        () => value().changePassword('old', 'new'),
        () => value().confirmEmailVerification('verified'),
        () => value().linkProvider('google', { credential: 'verified' }),
        () => value().linkProvider('phone', { phone: '+966500000001', code: '123456' }),
        () => value().unlinkProvider('google'),
      ];
      for (let index = 0; index < mutations.length; index++) {
        returned = { ...initial, fullName: `Updated ${index}` };
        const before = value().user;
        await mutations[index]();
        if (index === 2) {
          assert.deepEqual(value().user, before, 'Public email confirmation never returns an identity to apply');
        } else {
          assert.deepEqual(value().user, returned, 'Must apply actual updated identity fields');
        }
        assert.deepEqual(value().activeContext, activeContext);
        assert.deepEqual(value().organization, organization);
        assert.equal(value().user.role, organization ? value().activeContext.role : 'GUEST');
      }
      assert.deepEqual(calls, ['profile', 'password', 'email', 'google', 'phone', 'unlink']);
      returned = { ...initial, id: 'another-email-token-owner' };
      await value().confirmEmailVerification('other-account-token');
      assert.equal(value().user.id, initial.id, 'Public confirmation must not replace the signed-in identity');
      assert.deepEqual(value().activeContext, activeContext);
    } finally { globalThis.window = oldWindow; }
  });
}
