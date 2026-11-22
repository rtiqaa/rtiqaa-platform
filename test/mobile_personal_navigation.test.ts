import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement<any>(child)) return [];
    return [child, ...elements((child as React.ReactElement<{ children?: React.ReactNode }>).props.children)];
  });
}

// Render the real root and layout independently so provider loading can unmount
// the layout without losing root state. Network/auth/router are boundary fixtures.
async function host(role = 'STUDENT', allowed = true, personalContext = false) {
  const scopes: Record<string, any[]> = { root: [], layout: [] };
  let current: any[] = [];
  let cursor = 0;
  const hooks = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in current)) current[index] = typeof initial === 'function' ? initial() : initial;
      const scope = current;
      return [scope[index], (value: any) => { scope[index] = typeof value === 'function' ? value(scope[index]) : value; }];
    },
    useRef(value: any) {
      const index = cursor++;
      return current[index] ||= { current: value };
    },
    useEffect() {},
  };
  const navigations: string[] = [];
  const state: any = {
    currentPage: allowed ? 'dashboard' : 'students',
    user: { id: 'fixture-user', role, fullName: 'Fixture User', email: 'fixture@example.test', memberships: [] },
    isAuthenticated: true,
    isLoading: false,
    activeContext: personalContext ? { type: 'PERSONAL', role: 'USER' } : { type: 'ORGANIZATION', role, organizationId: 'fixture-school' },
    organization: { id: 'fixture-school', name: 'Fixture School', slug: 'fixture' },
    tenantSlug: 'fixture',
    error: null,
  };
  let calls = 0;
  let switchResult: () => Promise<void> = async () => {};
  const auth = () => ({
    ...state,
    logout: async () => {},
    demoSwitch: async () => {},
    setTenantSlug() {},
    switchMembership: async () => {},
    switchToPersonal: async () => {
      calls++;
      state.isLoading = true;
      try {
        await switchResult();
        state.activeContext = { type: 'PERSONAL', role: 'USER' };
      } finally {
        state.isLoading = false;
      }
    },
  });
  const router = () => ({
    currentPage: state.currentPage, query: state.query || {}, detailId: state.detailId,
    navigate(page: string, detail?: unknown) { navigations.push(page); state.currentPage = page; state.navigationDetail = detail; },
    isAllowed: () => allowed,
    getIntendedDestination: () => null,
    clearIntendedDestination() {},
    setIntendedDestination() {},
  });
  const result = await build({
    entryPoints: ['src/platform/AppPlatform.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{
      name: 'personal-navigation-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^personal-navigation-boundary$/ }, () => ({ path: 'personal-navigation-boundary', external: true }));
        builder.onResolve({ filter: /^react$/ }, args =>
          /(?:AppPlatform|PlatformLayout)\.tsx$/.test(args.importer)
            ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true });
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
        builder.onResolve({ filter: /usePlatformRouter$/ }, () => ({ path: 'router', namespace: 'fixture' }));
        builder.onResolve({ filter: /usePlatformLocale(?:\.ts)?$/ }, () => ({ path: 'locale', namespace: 'fixture' }));
        builder.onResolve({ filter: /\/pages\/[^/]+$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'page-fixture' }));
        builder.onResolve({ filter: /(?:UserProfileModal|NotificationCenter)$/ }, args => ({ path: args.path.split('/').pop()!, namespace: 'page-fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'page-fixture' }, args => ({
          contents: 'export function ' + args.path + '() { return null; }',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'auth'
          ? "const b = require('personal-navigation-boundary'); export const usePlatformAuth = b.auth; export const PlatformAuthProvider = () => null;"
          : args.path === 'router'
          ? "export const usePlatformRouter = require('personal-navigation-boundary').router;"
          : args.path === 'locale'
          ? "export const usePlatformLocale = () => ({ locale: 'ar', setLocale() {} });"
          : "import React from 'react'; const hooks = require('personal-navigation-boundary').hooks; export default {...React,useEffect:hooks.useEffect}; export const {useState,useRef,useEffect} = hooks;" }));
      },
    }],
  });
  const module = { exports: {} as { AppPlatform: (props: any) => React.ReactElement<any> } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'personal-navigation-boundary' ? { auth, router, hooks } : nativeRequire(name),
    module, module.exports,
  );
  const app = module.exports.AppPlatform({ onExitPlatform() {} });
  const rootElement = app.props.children;
  const root = (): any => {
    current = scopes.root; cursor = 0;
    return rootElement.type(rootElement.props);
  };
  const layout = (): React.ReactNode => {
    const view = root();
    assert.equal(view.type.name, 'PlatformLayout', 'school layout must remain reachable');
    current = scopes.layout; cursor = 0;
    return view.type(view.props);
  };
  const controls = () => elements(layout());
  const drawer = () => controls().find(node => node.type === 'div' && node.props.className?.startsWith('md:hidden fixed'));
  const open = () => controls().find(node => node.props['aria-label'] === 'القائمة الجانبية')!.props.onClick();
  const personal = (mobile: boolean) => {
    const nodes = mobile ? elements(drawer()?.props.children) : controls();
    const button = nodes.find(node => node.type === 'button' && renderToStaticMarkup(node).includes('مساحتي الشخصية'));
    assert.ok(button, mobile ? 'mobile drawer must expose personal space and invitations' : 'desktop must expose personal space');
    return button;
  };
  return {
    root, controls, drawer, open, personal, state, navigations,
    calls: () => calls,
    switchResult: (action: () => Promise<void>) => { switchResult = action; },
    unmountLayout: () => { scopes.layout = []; },
  };
}

for (const role of ['STUDENT', 'ORG_ADMIN']) {
  it('exposes personal space and invitation guidance in the mobile drawer for ' + role, async () => {
    const page = await host(role);
    page.open();
    assert.match(renderToStaticMarkup(page.personal(true)), /الدعوات/);
  });
}

it('waits for context switch before navigation and blocks duplicate clicks across provider loading', async () => {
  const page = await host();
  let release!: () => void;
  page.switchResult(() => new Promise<void>(resolve => { release = resolve; }));
  page.open();
  const click = page.personal(true).props.onClick;
  const first = click();
  const second = click();
  try {
    assert.equal(page.calls(), 1);
    assert.deepEqual(page.navigations, []);
    assert.equal(page.state.isLoading, true);
    assert.match(renderToStaticMarkup(page.root()), /جاري/);
    page.unmountLayout();
  } finally {
    release();
    await Promise.all([first, second]);
  }
  assert.deepEqual(page.navigations, ['personal']);
  assert.equal(page.state.activeContext.type, 'PERSONAL');
  const personalView = elements(page.root());
  assert.ok(personalView.some((node) => typeof node.type === 'function' && Reflect.get(node.type, 'name') === 'GlobalAppHome'), 'new learner home should render');
  assert.ok(personalView.some((node) => typeof node.type === 'function' && Reflect.get(node.type, 'name') === 'PersonalAccountPanel'), 'existing personal functions remain accessible');
});

it('keeps a visible retryable error after provider loading unmounts the drawer', async () => {
  const page = await host();
  let reject!: (reason: Error) => void;
  page.switchResult(() => new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise; }));
  page.open();
  const pending = page.personal(true).props.onClick();
  assert.equal(page.state.isLoading, true);
  page.root();
  page.unmountLayout();
  reject(new Error('PRIVATE_PROVIDER_ERROR'));
  await pending;
  assert.deepEqual(page.navigations, []);
  assert.equal(page.state.activeContext.type, 'ORGANIZATION');
  const alert = page.controls().find(node => node.props.role === 'alert');
  assert.ok(alert, 'root-owned error must survive layout remount');
  assert.match(renderToStaticMarkup(alert), /تعذر.*الشخصية/);
  assert.doesNotMatch(renderToStaticMarkup(alert), /PRIVATE_PROVIDER_ERROR/);
  page.open();
  assert.ok(elements(page.drawer()!.props.children).some(node => node.props.role === 'alert'));
  page.switchResult(async () => {});
  await page.personal(true).props.onClick();
  assert.equal(page.calls(), 2);
  assert.deepEqual(page.navigations, ['personal']);
});

it('uses the same awaited context switch for the desktop entry', async () => {
  const page = await host('ORG_ADMIN');
  await page.personal(false).props.onClick();
  assert.equal(page.calls(), 1);
  assert.deepEqual(page.navigations, ['personal']);
});

it('keeps personal space reachable from the permission-denied school layout', async () => {
  const page = await host('STUDENT', false);
  page.open();
  await page.personal(true).props.onClick();
  assert.deepEqual(page.navigations, ['personal']);
});

it('does not mount institutional chrome for an independent learner denied an institution-only route', async () => {
  const page = await host('GUEST', false, true);
  const denied = page.root();
  assert.equal(denied.type, 'div', 'personal route errors use the global mobile shell');
  const buttons = elements(denied);
  const action = buttons.find(node => node.type === 'button' && renderToStaticMarkup(node).includes('العودة لمساحتي الشخصية'));
  assert.ok(action, 'denied personal users need a safe navigation action');
  await action.props.onClick();
  assert.deepEqual(page.navigations, ['personal']);
  assert.equal(page.calls(), 0, 'already personal users must not trigger another context switch');
});

it('sends denied users to an accessible personal space rather than a forbidden dashboard loop', async () => {
  const page = await host('STUDENT', false);
  const denied = page.root();
  const action = elements(denied).find(node => node.type === 'button' && renderToStaticMarkup(node).includes('العودة لمساحتي الشخصية'));
  assert.ok(action, 'denied page needs a safe fallback action');
  await action.props.onClick();
  assert.equal(page.calls(), 1);
  assert.deepEqual(page.navigations, ['personal']);
});

it('does not mount personal account data before the organization context switch completes', async () => {
  const page = await host('STUDENT');
  page.state.currentPage = 'personal';
  page.state.query = { section: 'account' };
  const waiting = renderToStaticMarkup(page.root());
  assert.match(waiting, /جاري فتح المساحة الشخصية/);
  assert.doesNotMatch(waiting, /حسابي ودروسي المحفوظة والمؤسسات/);
  page.state.activeContext = { type: 'PERSONAL', role: 'USER' };
  const ready = renderToStaticMarkup(page.root());
  assert.match(ready, /حسابي ودروسي المحفوظة والمؤسسات/);
});

for (const pageName of ['lessons', 'assignments']) {
  it('opens ' + pageName + ' with the URL course after refresh and history changes', async () => {
    const page = await host();
    page.state.currentPage = pageName;
    page.state.query = { courseId: 'course-a' };
    const first = page.root().props.children;
    assert.equal(first.props.initialCourseId, 'course-a');
    page.state.query = { courseId: 'course-b' };
    const second = page.root().props.children;
    assert.equal(second.props.initialCourseId, 'course-b');
    assert.notEqual(first.key, second.key, 'a new URL course must reset the page filter');
    page.state.query = {};
    assert.equal(page.root().props.children.props.initialCourseId, undefined);
  });
}
it('opens a course detail link in lessons rather than the admin dashboard', async () => {
  const page = await host();
  page.state.currentPage = 'course-detail';
  page.state.detailId = 'course-a';
  const view = page.root().props.children;
  assert.equal(view.type.name, 'LessonsManagerPage');
  assert.equal(view.props.initialCourseId, 'course-a');
});
it('course card navigation writes the course into the destination URL', async () => {
  const page = await host();
  page.state.currentPage = 'courses';
  const courses = page.root().props.children;
  // The real root delegates its handler to the router; inspect the resulting route below
  // through a captured navigation detail instead of relying on hidden component state.
  courses.props.onNavigate('lessons', { query: { courseId: 'course-a' } });
  assert.deepEqual(page.state.navigationDetail, { query: { courseId: 'course-a' } });
});
