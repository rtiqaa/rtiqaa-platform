import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import type { Server } from 'node:http';
import express from 'express';
import { dashboardRouter } from '../server/platform/routes/dashboardRoutes.ts';
import { durableAuditRouter } from '../server/platform/routes/durableAuditRoutes.ts';
import { identity } from '../server/platform/identity/index.ts';
import { listAuditLogs } from '../server/platform/auditLogPersistence.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import type { PlatformRequest } from '../server/platform/auth.ts';
import type { AuditLog, User } from '../server/platform/types.ts';
import { createOrganizationAuditFixture } from './helpers/organizationSettingsAudit.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
const runNode = promisify(execFile);
const actor: User = { id: 'fixture_admin', email: 'admin@example.test', fullName: 'Fixture Admin', role: 'ORG_ADMIN', isActive: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };

test('organization settings and existing durable audit commit or roll back together', { skip: !connectionString }, async t => {
 assert.ok(connectionString);
 const fixture = await createOrganizationAuditFixture(connectionString);
 let server: Server | undefined;
 try {
  const organization = await identity.getOrganizationById('a');
  assert.ok(organization);
  const app = express();
  app.use(express.json());
  // Trusted-session boundary fixture; actual guards/routes/repository/SQL remain real.
  app.use((req: PlatformRequest, _res, next) => {
   const role = req.get('x-fixture-role');
   if (role !== 'anonymous') req.user = { ...actor, role: role === 'STUDENT' ? 'STUDENT' : 'ORG_ADMIN' };
   req.organization = { ...organization };
   next();
  });
  app.use('/api/v1/dashboard', durableAuditRouter, dashboardRouter);
  server = app.listen(0, '127.0.0.1');
  const activeServer = server;
  await new Promise<void>(resolve => activeServer.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1/dashboard`;
  const update = (body: Record<string, unknown>, role = 'ORG_ADMIN') => fetch(`${baseUrl}/organization`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-fixture-role': role }, body: JSON.stringify(body) });
  await t.test('audit constraint failure leaves no committed organization change or audit event', async () => {
   const before = (await fixture.adminPool.query("SELECT * FROM organizations WHERE id='a'")).rows;
   await fixture.adminPool.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_reject_settings CHECK(action <> 'UPDATE_ORG_SETTINGS')");
   try {
    const response = await update({ name: 'Must not persist', timezone: 'UTC' });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { success: false, error: 'SERVER_ERROR' });
    assert.deepEqual((await fixture.adminPool.query("SELECT * FROM organizations WHERE id='a'")).rows, before);
    assert.equal((await fixture.adminPool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0');
   } finally { await fixture.adminPool.query('ALTER TABLE audit_logs DROP CONSTRAINT fixture_reject_settings'); }
  });
  await t.test('successful retry commits one event with server actor and organization', async () => {
   const response = await update({ name: 'Committed A', countryCode: ' gb ', timezone: 'UTC' });
   assert.equal(response.status, 200);
   const result = await response.json();
   assert.equal(result.data.name, 'Committed A');
   assert.equal(result.data.countryCode, 'GB');
   const logs = await listAuditLogs('a', 50, actor.id);
   assert.equal(logs.length, 1);
   assert.equal(logs[0].action, 'UPDATE_ORG_SETTINGS');
   assert.equal(logs[0].resourceId, 'a');
   assert.equal(logs[0].organizationId, 'a');
   assert.equal(logs[0].userId, actor.id);
   assert.equal(logs[0].userEmail, actor.email);
   assert.equal((await fixture.adminPool.query("SELECT name FROM organizations WHERE id='b'")).rows[0].name, 'Before B');
  });
  await t.test('invalid input and denied roles create neither mutation nor event', async () => {
   const before = (await fixture.adminPool.query('SELECT * FROM organizations ORDER BY id')).rows;
   assert.equal((await update({ name: 'Invalid', countryCode: 'INVALID' })).status, 400);
   assert.equal((await update({ name: 'Denied' }, 'anonymous')).status, 401);
   assert.equal((await update({ name: 'Denied' }, 'STUDENT')).status, 403);
   assert.deepEqual((await fixture.adminPool.query('SELECT * FROM organizations ORDER BY id')).rows, before);
   assert.equal((await listAuditLogs('a', 50, actor.id)).length, 1);
  });
  await t.test('body identity claims do not change audit scope or store arbitrary request fields', async () => {
   assert.equal((await update({ name: 'Scoped A', organizationId: 'b', userId: 'foreign', password: 'fixture-must-not-be-recorded' })).status, 200);
   const logs = await listAuditLogs('a', 50, actor.id);
   assert.equal(logs.length, 2);
   assert.ok(logs.every(log => log.organizationId === 'a' && log.userId === actor.id && log.resourceId === 'a'));
   assert.doesNotMatch(JSON.stringify(logs), /fixture-must-not-be-recorded/);
   assert.deepEqual(await listAuditLogs('b', 50, actor.id), []);
   assert.equal((await fixture.adminPool.query("SELECT name FROM organizations WHERE id='b'")).rows[0].name, 'Before B');
  });
  await t.test('audit listing uses the existing route and remains role restricted', async () => {
   const response = await fetch(`${baseUrl}/audit-logs`);
   assert.equal(response.status, 200);
   assert.equal((await response.json()).data.length, 2);
   assert.equal((await fetch(`${baseUrl}/audit-logs`, { headers: { 'x-fixture-role': 'STUDENT' } })).status, 403);
   const role = await fixture.runtimePool().query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user');
   assert.deepEqual(role.rows[0], { rolsuper: false, rolbypassrls: false });
   assert.equal((await fixture.runtimePool().query('SELECT id FROM audit_logs')).rowCount, 0);
  });
  await t.test('new pool and separate process recover committed settings and audit records', async () => {
   await closePostgresPool();
   assert.equal((await identity.getOrganizationById('a'))?.name, 'Scoped A');
   const script = `import { identity } from './server/platform/identity/index.ts'; import { listAuditLogs } from './server/platform/auditLogPersistence.ts'; import { closePostgresPool } from './src/db/postgres.ts'; const org=await identity.getOrganizationById('a'); const logs=await listAuditLogs('a',50,'fixture_admin'); console.log(JSON.stringify({name:org.name,logs})); await closePostgresPool();`;
   const child = await runNode(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', env: process.env, timeout: 30000 });
   const result: { name: string; logs: AuditLog[] } = JSON.parse(child.stdout.trim());
   assert.equal(result.name, 'Scoped A');
   assert.equal(result.logs.length, 2);
   assert.ok(result.logs.every(log => log.action === 'UPDATE_ORG_SETTINGS' && log.userId === actor.id));
  });
 } finally {
  server?.closeAllConnections();
  const running = server;
  if (running) await new Promise<void>((resolve, reject) => running.close(error => error ? reject(error) : resolve()));
  await fixture.close();
 }
});
