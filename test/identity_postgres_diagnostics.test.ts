import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { assertProductionIdentitySchema } from '../server/platform/identity/index.ts';

const managed = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGMAX_POOL'] as const;
const original = Object.fromEntries(managed.map((key) => [key, process.env[key]]));

const restoreEnvironment = () => {
  for (const key of managed) {
    const value = original[key];
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
};

afterEach(async () => {
  await closePostgresPool();
  restoreEnvironment();
});

const captureIdentityDiagnostic = async (configure: () => void) => {
  for (const key of managed) Reflect.deleteProperty(process.env, key);
  process.env.NODE_ENV = 'production';
  configure();

  const messages: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => messages.push(args.map(String).join(' '));
  try {
    await assert.rejects(assertProductionIdentitySchema, /IDENTITY_DATABASE_UNAVAILABLE/);
  } finally {
    console.error = originalError;
  }
  return messages;
};

describe('production identity PostgreSQL diagnostics', () => {
  it('logs DATABASE_URL_INVALID without exposing the malformed URL', async () => {
    const messages = await captureIdentityDiagnostic(() => {
      process.env.DATABASE_URL = 'invalid URL containing super-secret-value';
    });

    assert.ok(messages.some((message) => message.includes('[Identity Database Unavailable]: DATABASE_URL_INVALID')));
    assert.equal(messages.some((message) => message.includes('super-secret-value')), false);
  });

  it('logs POOL_CONFIG_INVALID without exposing the invalid pool value', async () => {
    const messages = await captureIdentityDiagnostic(() => {
      process.env.DATABASE_URL = 'postgresql://fixture:fixture@db.example.test/rtiqa';
      process.env.PGMAX_POOL = 'invalid-secret-pool-value';
    });

    assert.ok(messages.some((message) => message.includes('[Identity Database Unavailable]: POOL_CONFIG_INVALID')));
    assert.equal(messages.some((message) => message.includes('invalid-secret-pool-value')), false);
  });

  it('logs DATABASE_CONFIG_MISSING when PostgreSQL configuration is absent', async () => {
    const messages = await captureIdentityDiagnostic(() => undefined);

    assert.ok(messages.some((message) => message.includes('[Identity Database Unavailable]: DATABASE_CONFIG_MISSING')));
  });

  it('re-emits the cached diagnostic when identity schema assertion sees an unavailable initialized pool', async () => {
    for (const key of managed) Reflect.deleteProperty(process.env, key);
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'invalid URL containing cached-super-secret-value';

    const originalError = console.error;
    console.error = () => undefined;
    try {
      assert.equal(getPostgresPool(), null);
    } finally {
      console.error = originalError;
    }

    const messages: string[] = [];
    console.error = (...args: unknown[]) => messages.push(args.map(String).join(' '));
    try {
      await assert.rejects(assertProductionIdentitySchema, /IDENTITY_DATABASE_UNAVAILABLE/);
    } finally {
      console.error = originalError;
    }

    assert.ok(messages.some((message) => message.includes('[Identity Database Unavailable]: DATABASE_URL_INVALID')));
    assert.equal(messages.some((message) => message.includes('cached-super-secret-value')), false);
  });
});