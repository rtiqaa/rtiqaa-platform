import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { Server } from 'node:http';
import express from 'express';
import pg from 'pg';
import { getMigrationStatus } from '../src/db/migrate.ts';
import { REQUIRED_MIGRATION_VERSION } from '../src/db/migrationRequirements.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { platformApiRouter } from '../server/platform/index.ts';
import { resetStorageServiceForTesting } from '../server/platform/storage/service.ts';
import { createPostgresTlsFixture } from './helpers/postgresTls.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
 const target = new URL(connectionString);
 if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(target.pathname)) throw new Error('Refusing nonisolated database');
}
const versions = readdirSync('src/db/migrations').filter(file => file.endsWith('.sql')).sort().map(file => file.slice(0, -4));
const managed = ['NODE_ENV', 'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_CA_CERT', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSSLMODE', 'PGMAX_POOL'] as const;
const restoreEnvironment = (original: Record<string, string | undefined>) => {
 for (const key of managed) {
  const value = original[key];
  if (value === undefined) Reflect.deleteProperty(process.env, key);
  else process.env[key] = value;
 }
};

test('release ledger readiness rejects partial history and drives production health safely', { skip: !connectionString }, async t => {
 assert.ok(connectionString);
 const original = Object.fromEntries(managed.map(key => [key, process.env[key]]));
 const admin = new pg.Pool({ connectionString });
 const database = `rtiqa_identity_test_health_${randomUUID().replaceAll('-', '')}`;
 const target = new URL(connectionString);
 target.pathname = `/${database}`;
 let pool: pg.Pool | undefined;
 let tls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
 let server: Server | undefined;
 const fixturePool = () => { assert.ok(pool); return pool; };
 try {
  await admin.query(`CREATE DATABASE ${database}`);
  pool = new pg.Pool({ connectionString: target.toString() });
  await pool.query('CREATE TABLE public._schema_migrations(id SERIAL PRIMARY KEY, version TEXT UNIQUE NOT NULL)');
  tls = await createPostgresTlsFixture(target.toString());
  await closePostgresPool();
  for (const key of managed) Reflect.deleteProperty(process.env, key);
  process.env.NODE_ENV = 'production';
  process.env.DATABASE_URL = tls.connectionString;
  process.env.POSTGRES_CA_CERT = tls.ca;
  resetStorageServiceForTesting({ provider: 's3', bucket: 'fixture-only', accessKeyId: 'fixture', secretAccessKey: 'fixture' });
  const app = express();
  app.use('/api/v1', platformApiRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server?.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const health = () => fetch(`http://127.0.0.1:${address.port}/api/v1/health`);
  const history = async (selected: string[]) => {
   await fixturePool().query('DELETE FROM public._schema_migrations');
   for (const version of selected) await fixturePool().query('INSERT INTO public._schema_migrations(version) VALUES($1)', [version]);
  };
  await t.test('one historical marker is not a complete release', async () => {
   await history([versions[0]]);
   assert.equal((await getMigrationStatus()).migrated, false);
   assert.equal((await health()).status, 503);
  });
  await t.test('latest marker alone does not cover historical gaps', async () => {
   await history(['012_personal_learning_progress']);
   assert.equal((await getMigrationStatus()).migrated, false);
  });
  await t.test('an unknown future marker does not cover a missing middle migration', async () => {
   await history([...versions.filter(version => version !== '005_attendance_session_integrity'), '999_future_fixture']);
   const status = await getMigrationStatus();
   assert.equal(status.migrated, false);
   assert.deepEqual(status.missingMigrations, ['005_attendance_session_integrity']);
   assert.equal(status.requiredVersion, REQUIRED_MIGRATION_VERSION);
   assert.equal((await health()).status, 503);
  });
  await t.test('complete reverse-order history is ready and is not changed by probing', async () => {
   await history([...versions].reverse());
   const before = await fixturePool().query('SELECT * FROM public._schema_migrations ORDER BY id');
   const status = await getMigrationStatus();
   assert.equal(status.migrated, true);
   assert.deepEqual(status.missingMigrations, []);
   assert.equal(status.version, versions[0]);
   assert.equal(status.tablesCount, 1, 'this is ledger readiness, not structural acceptance');
   assert.equal((await health()).status, 200);
   assert.deepEqual((await fixturePool().query('SELECT * FROM public._schema_migrations ORDER BY id')).rows, before.rows);
  });
  await t.test('empty ledger fails closed', async () => {
   await history([]);
   assert.equal((await getMigrationStatus()).migrated, false);
   assert.equal((await health()).status, 503);
  });
  await t.test('missing ledger returns safe diagnostics', async () => {
   await fixturePool().query('DROP TABLE public._schema_migrations');
   const status = await getMigrationStatus();
   assert.equal(status.migrated, false);
   assert.equal(status.error, 'MIGRATION_STATUS_UNAVAILABLE');
   const response = await health();
   assert.equal(response.status, 503);
   assert.doesNotMatch(await response.text(), /relation .*does not exist|password|postgres:\/\//i);
  });
  await t.test('unconfigured database fails closed', async () => {
   await closePostgresPool();
   Reflect.deleteProperty(process.env, 'DATABASE_URL');
   assert.equal((await getMigrationStatus()).migrated, false);
  });
 } finally {
  server?.closeAllConnections();
  if (server) await new Promise<void>((resolve, reject) => server?.close(error => error ? reject(error) : resolve()));
  await closePostgresPool();
  if (tls) await tls.close();
  if (pool) await pool.end();
  await admin.query(`DROP DATABASE IF EXISTS ${database}`);
  await admin.end();
  restoreEnvironment(original);
  resetStorageServiceForTesting({ provider: 'memory' });
 }
});
