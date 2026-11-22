import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { closePostgresPool, getPostgresPool } from '../../src/db/postgres.ts';
import { createPostgresTlsFixture } from './postgresTls.ts';

const managed = ['NODE_ENV', 'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_CA_CERT', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSSLMODE', 'PGMAX_POOL'] as const;
const restoreEnvironment = (original: Record<string, string | undefined>) => {
 for (const key of managed) {
  const value = original[key];
  if (value === undefined) Reflect.deleteProperty(process.env, key);
  else process.env[key] = value;
 }
};
export const createOrganizationAuditFixture = async (connectionString: string) => {
 const target = new URL(connectionString);
 if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(target.pathname)) throw new Error('Refusing nonisolated organization audit database');
 const original = Object.fromEntries(managed.map(key => [key, process.env[key]]));
 const suffix = randomUUID().replaceAll('-', '');
 const database = `rtiqa_identity_test_org_${suffix}`;
 const role = `org_audit_${suffix}`;
 const admin = new pg.Pool({ connectionString });
 let databaseCreated = false;
 let roleCreated = false;
 let pool: pg.Pool | undefined;
 let tls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
 const close = async () => {
  const errors: unknown[] = [];
  const attempt = async (work: () => Promise<unknown>) => { try { await work(); } catch (error) { errors.push(error); } };
  await attempt(closePostgresPool);
  if (tls) await attempt(tls.close);
  if (pool) await attempt(() => pool?.end() ?? Promise.resolve());
  if (databaseCreated) await attempt(() => admin.query(`DROP DATABASE ${database}`));
  if (roleCreated) await attempt(() => admin.query(`DROP ROLE ${role}`));
  await attempt(() => admin.end());
  restoreEnvironment(original);
  if (errors.length) throw new AggregateError(errors, 'Organization audit fixture cleanup failed');
 };
 try {
  await admin.query(`CREATE DATABASE ${database}`);
  databaseCreated = true;
  target.pathname = `/${database}`;
  pool = new pg.Pool({ connectionString: target.toString() });
  await pool.query(readFileSync('src/db/schema.sql', 'utf8'));
  await pool.query("INSERT INTO organizations(id,slug,name) VALUES('a','fixture-a','Before A'),('b','fixture-b','Before B')");
  await admin.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT`);
  roleCreated = true;
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await pool.query(`GRANT SELECT,UPDATE ON organizations TO ${role}`);
  await pool.query(`GRANT SELECT,INSERT ON audit_logs TO ${role}`);
  tls = await createPostgresTlsFixture(target.toString());
  const restricted = new URL(tls.connectionString);
  restricted.searchParams.set('options', `-c role=${role}`);
  await closePostgresPool();
  for (const key of managed) Reflect.deleteProperty(process.env, key);
  process.env.NODE_ENV = 'production';
  process.env.DATABASE_URL = restricted.toString();
  process.env.POSTGRES_CA_CERT = tls.ca;
  process.env.PGMAX_POOL = '1';
  return { adminPool: pool, close, runtimePool: () => { const current = getPostgresPool(); assert.ok(current); return current; } };
 } catch (error) {
  await close();
  throw error;
 }
};
