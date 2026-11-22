import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function withPlatformApi(run: (api: {
  getMe: () => Promise<unknown>;
  setToken: (token: string | null) => void;
  hasToken: () => boolean;
  getToken: () => string | null;
  getSessionGeneration: () => number;
  onSessionInvalidated: (listener: () => void) => () => void;
  syncTokenFromStorage: (token: string | null) => void;
  joinSchool: (code: string) => Promise<{ token: string }>;
  acceptInvitation: (data: { code: string; password: string }) => Promise<{ token: string }>;
  login: (email: string, password?: string) => Promise<{ token: string }>;
  logout: () => Promise<void>;
}, stored: Map<string, string>) => Promise<void>) {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
  });

  try {
    const result = await build({
      entryPoints: ['src/platform/services/api.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
    });
    const module = { exports: {} as { platformApi: Parameters<typeof run>[0] } };
    new Function('module', 'exports', result.outputFiles[0].text)(module, module.exports);
    await run(module.exports.platformApi, stored);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

it('invalidates an authenticated session after a current-session 401', async () => {
  await withPlatformApi(async (api, stored) => {
    let invalidations = 0;
    api.onSessionInvalidated(() => { invalidations += 1; });
    api.setToken('expired-token');
    globalThis.fetch = async () => new Response(
      JSON.stringify({ success: false, message: 'Session expired' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    );

    await assert.rejects(api.getMe(), /Session expired/);

    assert.equal(api.hasToken(), false);
    assert.equal(api.getToken(), null);
    assert.equal(stored.has('rtiqa_platform_token'), false);
    assert.equal(invalidations, 1);
  });
});

it('does not let a stale 401 invalidate a newer authenticated session', async () => {
  await withPlatformApi(async (api, stored) => {
    let invalidations = 0;
    let finishRequest!: (response: Response) => void;
    api.onSessionInvalidated(() => { invalidations += 1; });
    api.setToken('old-token');
    globalThis.fetch = () => new Promise(resolve => { finishRequest = resolve; });

    const oldRequest = api.getMe();
    api.setToken('new-token');
    finishRequest(new Response(
      JSON.stringify({ success: false, message: 'Old session expired' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    ));
    await assert.rejects(oldRequest, /Old session expired/);

    assert.equal(api.getToken(), 'new-token');
    assert.equal(stored.get('rtiqa_platform_token'), 'new-token');
    assert.equal(invalidations, 0);
  });
});

it('does not invalidate a session for an unauthenticated 401 and notifies on cross-tab token changes', async () => {
  await withPlatformApi(async (api, stored) => {
    let invalidations = 0;
    api.onSessionInvalidated(() => { invalidations += 1; });
    globalThis.fetch = async () => new Response(
      JSON.stringify({ success: false, message: 'Not signed in' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    );

    await assert.rejects(api.getMe(), /Not signed in/);
    assert.equal(api.hasToken(), false);
    assert.equal(invalidations, 0);

    api.setToken('old-tab-token');
    const generation = api.getSessionGeneration();
    // A browser storage event is emitted after localStorage already contains the new value.
    stored.set('rtiqa_platform_token', 'new-tab-token');
    api.syncTokenFromStorage('new-tab-token');

    assert.equal(api.getToken(), 'new-tab-token');
    assert.equal(stored.get('rtiqa_platform_token'), 'new-tab-token');
    assert.equal(api.getSessionGeneration(), generation + 1);
    assert.equal(invalidations, 1);
  });
});


const authEnvelope = (token: string, userId: string) => new Response(JSON.stringify({
  success: true,
  token,
  user: { id: userId, email: `${userId}@example.test`, memberships: [] },
  organization: null,
  activeContext: { type: 'PERSONAL', role: 'USER', isPersonal: true },
}), { status: 200, headers: { 'Content-Type': 'application/json' } });

it('a delayed joinSchool response cannot overwrite a newer login', async () => {
  await withPlatformApi(async (api, stored) => {
    api.setToken('old-account-token');
    let finishJoin!: (response: Response) => void;
    globalThis.fetch = (input) => {
      const path = String(input);
      if (path.includes('/auth/join-school')) {
        return new Promise<Response>(resolve => { finishJoin = resolve; });
      }
      if (path.includes('/auth/login')) return Promise.resolve(authEnvelope('new-account-token', 'new-user'));
      throw new Error(`Unexpected request: ${path}`);
    };

    const pendingJoin = api.joinSchool('valid-invite-code');
    await api.login('new@example.test', 'Password-2026!');
    finishJoin(authEnvelope('outdated-join-token', 'old-user'));

    await assert.rejects(pendingJoin, /STALE_AUTH_RESPONSE/);
    assert.equal(api.getToken(), 'new-account-token');
    assert.equal(stored.get('rtiqa_platform_token'), 'new-account-token');
  });
});

it('an anonymous logout invalidates pending invitation acceptance before its HTTP response', async () => {
  await withPlatformApi(async (api, stored) => {
    let finishAccept!: (response: Response) => void;
    globalThis.fetch = (input) => {
      const path = String(input);
      if (path.includes('/auth/invitations/accept')) {
        return new Promise<Response>(resolve => { finishAccept = resolve; });
      }
      if (path.includes('/auth/logout')) return Promise.resolve(new Response(
        JSON.stringify({ success: true }), { status: 200 },
      ));
      throw new Error(`Unexpected request: ${path}`);
    };

    const generation = api.getSessionGeneration();
    const pendingAccept = api.acceptInvitation({ code: 'test-code', password: 'Password-2026!' });
    await api.logout();
    assert.ok(api.getSessionGeneration() > generation, 'logout must invalidate even a token-free auth attempt');
    finishAccept(authEnvelope('obsolete-accept-token', 'old-user'));

    await assert.rejects(pendingAccept, /STALE_AUTH_RESPONSE/);
    assert.equal(api.getToken(), null);
    assert.equal(stored.has('rtiqa_platform_token'), false);
  });
});

it('a cross-tab account change prevents an older invitation response from restoring the prior tenant', async () => {
  await withPlatformApi(async (api, stored) => {
    api.setToken('initial-tenant-token');
    let finishJoin!: (response: Response) => void;
    globalThis.fetch = () => new Promise<Response>(resolve => { finishJoin = resolve; });
    const pendingJoin = api.joinSchool('tenant-a-invite');
    stored.set('rtiqa_platform_token', 'other-tab-token');
    api.syncTokenFromStorage('other-tab-token');
    finishJoin(authEnvelope('stale-tenant-token', 'old-tenant-user'));
    await assert.rejects(pendingJoin, /STALE_AUTH_RESPONSE/);
    assert.equal(api.getToken(), 'other-tab-token');
  });
});

it('a late server logout cannot clear credentials from a newer login', async () => {
  await withPlatformApi(async (api, stored) => {
    api.setToken('account-a-token');
    let finishLogout!: (response: Response) => void;
    globalThis.fetch = (input) => {
      const path = String(input);
      if (path.includes('/auth/logout')) {
        return new Promise<Response>(resolve => { finishLogout = resolve; });
      }
      if (path.includes('/auth/login')) return Promise.resolve(authEnvelope('account-b-token', 'account-b'));
      throw new Error(`Unexpected request: ${path}`);
    };

    const pendingLogout = api.logout();
    assert.equal(api.getToken(), null, 'logout must revoke locally before the provider responds');
    await api.login('account-b@example.test', 'Password-2026!');
    finishLogout(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await pendingLogout;

    assert.equal(api.getToken(), 'account-b-token');
    assert.equal(stored.get('rtiqa_platform_token'), 'account-b-token');
  });
});
