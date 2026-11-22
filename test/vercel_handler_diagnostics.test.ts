import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { getPreviewInitializationDiagnostic } from '../server/vercelHandler.ts';

const managed = ['NODE_ENV', 'VERCEL_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGMAX_POOL'] as const;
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

describe('Vercel cold-start diagnostics', () => {
  it('returns the safe cached diagnostic for Preview health only', () => {
    for (const key of managed) Reflect.deleteProperty(process.env, key);
    process.env.NODE_ENV = 'production';
    process.env.VERCEL_ENV = 'preview';
    process.env.DATABASE_URL = 'invalid URL containing preview-super-secret';

    const originalError = console.error;
    console.error = () => undefined;
    try {
      assert.equal(getPostgresPool(), null);
    } finally {
      console.error = originalError;
    }

    assert.equal(getPreviewInitializationDiagnostic('/api/health'), 'DATABASE_URL_INVALID');
    assert.equal(getPreviewInitializationDiagnostic('/api/health?probe=1'), 'DATABASE_URL_INVALID');
    assert.equal(typeof getPreviewInitializationDiagnostic('/api/v1/auth/login'), 'undefined');
  });

  it('never exposes diagnostics outside Preview', () => {
    for (const key of managed) Reflect.deleteProperty(process.env, key);
    process.env.NODE_ENV = 'production';
    process.env.VERCEL_ENV = 'production';
    process.env.DATABASE_URL = 'invalid URL containing production-super-secret';

    const originalError = console.error;
    console.error = () => undefined;
    try {
      assert.equal(getPostgresPool(), null);
    } finally {
      console.error = originalError;
    }

    assert.equal(typeof getPreviewInitializationDiagnostic('/api/health'), 'undefined');
  });
});
