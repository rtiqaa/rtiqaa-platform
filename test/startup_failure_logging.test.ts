import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

type Application = (req: IncomingMessage, res: ServerResponse) => unknown;
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<unknown>;

// Exercise the real handler/cache; replace only startup and its external database dependency.
const fixture = async (testContext: TestContext, createApp: () => Promise<Application>, diagnostic?: string) => {
  const logs: unknown[][] = [];
  testContext.mock.method(console, 'error', (...values: unknown[]) => { logs.push(values); });
  const bundle = await build({
    entryPoints: ['server/vercelHandler.ts'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'startup-boundaries', setup(builder) {
      builder.onResolve({ filter: /^\.\.\/server\.ts$/ }, () => ({ path: 'app', namespace: 'fixture' }));
      builder.onResolve({ filter: /src\/db\/postgres\.ts$/ }, () => ({ path: 'postgres', namespace: 'fixture' }));
      builder.onResolve({ filter: /^startup-test-boundary$/ }, () => ({ path: 'startup-test-boundary', external: true }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'app'
        ? "export const createApp = require('startup-test-boundary').createApp;"
        : "export const getPostgresInitializationDiagnostic = () => require('startup-test-boundary').diagnostic;" }));
    } }],
  });
  const module = { exports: {} as { default: Handler } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (name: string) => name === 'startup-test-boundary' ? { createApp, diagnostic } : nativeRequire(name), module, module.exports,
  );
  const request = async () => {
    const incoming = new IncomingMessage(new Socket());
    incoming.url = '/api/v1/auth/login?token=synthetic-request-secret';
    const outgoing = new ServerResponse(incoming);
    let body = '';
    outgoing.end = (chunk?: unknown) => { body = String(chunk ?? ''); return outgoing; };
    await module.exports.default(incoming, outgoing);
    return { status: outgoing.statusCode, body };
  };
  return { request, logs };
};

const cases = [
  ['DATABASE_TLS_VERIFICATION_FAILED', 'DATABASE_TLS_VERIFICATION_FAILED'],
  ['DATABASE_CONNECTION_FAILED', 'DATABASE_CONNECTION_FAILED'],
  ['DATABASE_CONFIG_MISSING', 'DATABASE_CONFIG_MISSING'],
  ['DATABASE_URL_INVALID', 'DATABASE_URL_INVALID'],
  ['POOL_CONFIG_INVALID', 'POOL_CONFIG_INVALID'],
] as const;

for (const [diagnostic, expected] of cases) {
  it(`logs ${expected} without leaking the startup exception or request`, async testContext => {
    const failure = new Error('postgresql://fixture:synthetic-password@private.example.test/db?token=synthetic-token');
    failure.stack = 'synthetic-sensitive-stack';
    const environment = await fixture(testContext, () => Promise.reject(failure), diagnostic);
    const result = await environment.request();
    assert.equal(result.status, 503);
    assert.deepEqual(JSON.parse(result.body), { success: false, error: 'IDENTITY_DATABASE_UNAVAILABLE' });
    assert.equal(environment.logs.length, 1);
    assert.deepEqual(environment.logs[0], ['[Platform initialization failed]', { reason: expected }]);
    assert.doesNotMatch(JSON.stringify(environment.logs), /synthetic-|private\.example|postgresql:/);
  });
}

for (const [message, expected] of [
  ['[FATAL SECURITY ERROR] AUTH_SECRET environment variable is missing in production. synthetic-secret', 'AUTH_SECRET_MISSING'],
  ['IDENTITY_MIGRATION_REQUIRED_OR_DRIFTED', 'IDENTITY_SCHEMA_NOT_READY'],
  ['unexpected startup failure synthetic-secret', 'APPLICATION_INITIALIZATION_FAILED'],
] as const) {
  it(`uses a fixed safe reason for ${expected}`, async testContext => {
    const environment = await fixture(testContext, () => Promise.reject(new Error(message)));
    assert.equal((await environment.request()).status, 503);
    assert.deepEqual(environment.logs[0], ['[Platform initialization failed]', { reason: expected }]);
  });
}

it('does not log arbitrary diagnostic values or serialize non-Error failures', async testContext => {
  const failure = { toString() { throw new Error('synthetic-secret'); } };
  const environment = await fixture(testContext, () => Promise.reject(failure), 'synthetic-secret');
  assert.equal((await environment.request()).status, 503);
  assert.deepEqual(environment.logs, [['[Platform initialization failed]', { reason: 'APPLICATION_INITIALIZATION_FAILED' }]]);
});

it('logs once for a shared failed cold start and preserves retry and successful caching', async testContext => {
  let rejectFirst!: (error: Error) => void;
  const first = new Promise<Application>((_resolve, reject) => { rejectFirst = reject; });
  let starts = 0;
  const environment = await fixture(testContext, () => {
    starts += 1;
    return starts === 1 ? first : Promise.resolve((_req, res) => res.end('ready'));
  }, 'DATABASE_CONNECTION_FAILED');
  const one = environment.request(), two = environment.request();
  assert.equal(starts, 1);
  rejectFirst(new Error('synthetic-secret'));
  assert.deepEqual((await Promise.all([one, two])).map(result => result.status), [503, 503]);
  assert.equal(environment.logs.length, 1);
  assert.deepEqual(await environment.request(), { status: 200, body: 'ready' });
  assert.deepEqual(await environment.request(), { status: 200, body: 'ready' });
  assert.equal(starts, 2);
  assert.equal(environment.logs.length, 1);
});

it('does not report a successful cold start as a failure', async testContext => {
  const environment = await fixture(testContext, () => Promise.resolve((_req, res) => res.end('ready')));
  assert.deepEqual(await environment.request(), { status: 200, body: 'ready' });
  assert.deepEqual(environment.logs, []);
});

it('propagates application request failures without treating them as startup failures', async testContext => {
  const failure = new Error('Synthetic request failure');
  const environment = await fixture(testContext, () => Promise.resolve(() => Promise.reject(failure)));
  await assert.rejects(environment.request(), error => error === failure);
  assert.deepEqual(environment.logs, []);
});

it('waits for application request processing before completing the handler', async testContext => {
  let complete!: () => void;
  const processing = new Promise<void>(resolve => { complete = resolve; });
  const environment = await fixture(testContext, () => Promise.resolve(async (_req, res) => {
    await processing;
    res.end('processed');
  }));
  let finished = false;
  const pending = environment.request().then(result => { finished = true; return result; });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  complete();
  assert.deepEqual(await pending, { status: 200, body: 'processed' });
  assert.deepEqual(environment.logs, []);
});
