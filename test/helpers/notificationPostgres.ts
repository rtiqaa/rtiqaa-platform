import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { closePostgresPool, getPostgresPool } from '../../src/db/postgres.ts';
import { createPostgresTlsFixture } from './postgresTls.ts';

const managed = ['NODE_ENV', 'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_CA_CERT', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSSLMODE', 'PGMAX_POOL'] as const;

export const createNotificationPostgresFixture = async (connectionString: string) => {
 const target = new URL(connectionString);
 if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(target.pathname)) throw new Error('Refusing nonisolated notification database');
 const original = Object.fromEntries(managed.map(key => [key, process.env[key]]));
 const suffix = randomUUID().replaceAll('-', '');
 const database = `rtiqa_identity_test_notif_${suffix}`;
 const role = `notif_${suffix}`;
 const admin = new pg.Pool({ connectionString });
 let databaseCreated = false;
 let roleCreated = false;
 let pool: pg.Pool | undefined;
 let tls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
 const close = async () => {
  try {
   await closePostgresPool();
   if (tls) await tls.close();
   if (pool) await pool.end();
   if (databaseCreated) await admin.query(`DROP DATABASE ${database}`);
   if (roleCreated) await admin.query(`DROP ROLE ${role}`);
  } finally {
   await admin.end();
   for (const key of managed) {
    const value = original[key];
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
   }
  }
 };
 try {
  await admin.query(`CREATE DATABASE ${database}`);
  databaseCreated = true;
  target.pathname = `/${database}`;
  pool = new pg.Pool({ connectionString: target.toString() });
  await pool.query('CREATE TABLE organizations(id VARCHAR(64) PRIMARY KEY); CREATE TABLE users(id VARCHAR(64) PRIMARY KEY)');
  await pool.query(readFileSync('src/db/migrations/009_durable_notifications.sql', 'utf8'));
  await pool.query("INSERT INTO organizations VALUES('a'),('b'); INSERT INTO users VALUES('reader'),('peer')");
  await admin.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT`);
  roleCreated = true;
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await pool.query(`GRANT SELECT,INSERT,UPDATE ON notifications TO ${role}`);
  tls = await createPostgresTlsFixture(target.toString());
  const restricted = new URL(tls.connectionString);
  restricted.searchParams.set('options', `-c role=${role}`);
  await closePostgresPool();
  for (const key of managed) Reflect.deleteProperty(process.env, key);
  process.env.NODE_ENV = 'production';
  process.env.DATABASE_URL = restricted.toString();
  process.env.POSTGRES_CA_CERT = tls.ca;
  process.env.PGMAX_POOL = '1';
  return {
   adminPool: pool,
   role,
   runtimePool: () => { const current = getPostgresPool(); assert.ok(current); return current; },
   close,
  };
 } catch (error) {
  await close();
  throw error;
 }
};
