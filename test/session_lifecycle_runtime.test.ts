import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { build } from 'esbuild';

interface TestApi {
  getMe(): Promise<unknown>;
  setToken(token: string | null): void;
  getToken(): string | null;
  onSessionInvalidated(listener: () => void): () => void;
  getSessionGeneration(): number;
  syncTokenFromStorage(token: string | null): void;
}

const loadRealApiClient = async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  const result = await build({ entryPoints: ['src/platform/services/api.ts'], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const module = { exports: {} as { platformApi: TestApi } };
  new Function('module', 'exports', result.outputFiles[0].text)(module, module.exports);
  return {
    api: module.exports.platformApi,
    values,
    restore() {
      globalThis.fetch = originalFetch;
      if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    },
  };
};

const hostAuthProvider = async (api: object) => {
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
  const listeners = new Map<string, (event: StorageEvent) => void>();
  const oldWindow = globalThis.window;
  globalThis.window = {
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === 'storage' && typeof listener === 'function') listeners.set(type, listener as (event: StorageEvent) => void);
    },
    removeEventListener() {},
  } as unknown as Window & typeof globalThis;
  const path = 'src/platform/context/PlatformAuthContext.tsx';
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', plugins: [{
    name: 'auth-test-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /^test-boundary$/ }, () => ({ path: 'test-boundary', external: true }));
      builder.onResolve({ filter: /^react$/ }, args => {
        const importer = args.importer.replace(/\\/g, '/');
        const target = path.replace(/\\/g, '/');
        return importer === target || importer.endsWith(target)
          ? { path: 'hooks', namespace: 'fixture' } : { path: 'react', external: true };
      });
      builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'api'
        ? "export const platformApi = require('test-boundary').api;"
        : "import React from 'react'; export default React; export const {createContext,useContext} = React; export const {useState,useEffect,useCallback,useRef} = require('test-boundary').hooks;" }));
    },
  }] });
  const module = { exports: {} as Record<string, (props: object) => React.ReactElement> };
  const require = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    (name: string) => name === 'test-boundary' ? { api, hooks } : require(name), module, module.exports,
  );
  return {
    render() {
      cursor = 0;
      const element = module.exports.PlatformAuthProvider({ children: null });
      initialized = true;
      return (element.props as { value: { user: { id: string } | null } }).value;
    },
    async mount() {
      for (const effect of effects) effect();
      await new Promise(resolve => setImmediate(resolve));
    },
    dispatchStorage(event: Partial<StorageEvent>) {
      listeners.get('storage')?.(event as StorageEvent);
    },
    restore() { globalThis.window = oldWindow; },
  };
}

it('invalidates an authenticated session on 401 but keeps anonymous 401 responses from logging out', async () => {
  const { api, values, restore } = await loadRealApiClient();
  try {
    let invalidations = 0;
    api.onSessionInvalidated(() => { invalidations += 1; });
    api.setToken('expired-token');
    globalThis.fetch = async () => new Response(JSON.stringify({ success: false, message: 'Session expired' }), { status: 401 });
    await assert.rejects(api.getMe(), /Session expired/);
    assert.equal(api.getToken(), null);
    assert.equal(values.has('rtiqa_platform_token'), false);
    assert.equal(invalidations, 1);

    globalThis.fetch = async () => new Response(JSON.stringify({ success: false, message: 'Authentication required' }), { status: 401 });
    await assert.rejects(api.getMe(), /Authentication required/);
    assert.equal(invalidations, 1);
  } finally { restore(); }
});

it('ignores an old authenticated 401 after a newer identity has replaced its token', async () => {
  const { api, values, restore } = await loadRealApiClient();
  try {
    let invalidations = 0;
    api.onSessionInvalidated(() => { invalidations += 1; });
    api.setToken('old-identity-token');
    let resolveResponse!: (response: Response) => void;
    globalThis.fetch = () => new Promise<Response>(resolve => { resolveResponse = resolve; });
    const staleRequest = api.getMe();
    api.setToken('new-identity-token');
    resolveResponse(new Response(JSON.stringify({ success: false, message: 'Old session expired' }), { status: 401 }));

    await assert.rejects(staleRequest, /Old session expired/);
    assert.equal(api.getToken(), 'new-identity-token');
    assert.equal(values.get('rtiqa_platform_token'), 'new-identity-token');
    assert.equal(invalidations, 0);
  } finally { restore(); }
});

it('auth provider reloads the identity on cross-tab token changes and clears it on cross-tab logout', async () => {
  let token: string | null = 'tab-a-token';
  let generation = 0;
  let getMeCalls = 0;
  const syncedTokens: Array<string | null> = [];
  const invalidationListeners = new Set<() => void>();
  const api = {
    getTenantSlug: () => '',
    hasToken: () => Boolean(token),
    getSessionGeneration: () => generation,
    isCurrentSession: (value: number) => value === generation,
    setTenantSlug() {},
    setContextType() {},
    onSessionInvalidated(listener: () => void) {
      invalidationListeners.add(listener);
      return () => invalidationListeners.delete(listener);
    },
    syncTokenFromStorage(value: string | null) {
      token = value;
      generation += 1;
      syncedTokens.push(value);
      invalidationListeners.forEach(listener => listener());
    },
    async getMe() {
      getMeCalls += 1;
      return {
        success: true,
        user: { id: `user-for-${token}`, role: 'GUEST', memberships: [] },
        organization: null,
        activeContext: { type: 'PERSONAL', role: 'USER', isPersonal: true },
      };
    },
  };
  const provider = await hostAuthProvider(api);
  try {
    provider.render();
    await provider.mount();
    assert.equal(getMeCalls, 1);

    provider.dispatchStorage({ key: 'unrelated-storage-key', newValue: 'ignored' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(getMeCalls, 1);

    provider.dispatchStorage({ key: 'rtiqa_platform_token', newValue: 'tab-b-token' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(syncedTokens, ['tab-b-token']);
    assert.equal(token, 'tab-b-token');
    assert.equal(getMeCalls, 2);
    assert.equal(provider.render().user?.id, 'user-for-tab-b-token');

    provider.dispatchStorage({ key: 'rtiqa_platform_token', newValue: null });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(token, null);
    assert.deepEqual(syncedTokens, ['tab-b-token', null]);
    assert.equal(provider.render().user, null);
  } finally { provider.restore(); }
});
