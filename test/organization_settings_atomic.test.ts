import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import express from 'express';
import { dashboardRouter } from '../server/platform/routes/dashboardRoutes.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import type { PlatformRequest } from '../server/platform/auth.ts';
import type { User } from '../server/platform/types.ts';

const managed = ['NODE_ENV', 'DATABASE_URL', 'POSTGRES_URL', 'PGHOST', 'PGDATABASE'] as const;
const original = Object.fromEntries(managed.map(key => [key, process.env[key]]));
let server: Server;
let baseUrl: string;
const org = db.createOrganization({ slug: `settings_${randomUUID()}`, name: 'Before', countryCode: 'SA', timezone: 'Asia/Riyadh', locale: 'ar', isActive: true });
const actor: User = { id: 'fixture_admin', email: 'admin@example.test', fullName: 'Fixture Admin', role: 'ORG_ADMIN', isActive: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };

before(async () => {
 await closePostgresPool();
 for (const key of managed) Reflect.deleteProperty(process.env, key);
 process.env.NODE_ENV = 'test';
 const app = express();
 app.use(express.json());
 app.use((req: PlatformRequest, _res, next) => {
  const role = req.get('x-fixture-role');
  if (role !== 'anonymous') req.user = { ...actor, role: role === 'STUDENT' ? 'STUDENT' : 'ORG_ADMIN' };
  req.organization = org;
  next();
 });
 app.use('/api/v1/dashboard', dashboardRouter);
 server = app.listen(0, '127.0.0.1');
 await new Promise<void>(resolve => server.once('listening', resolve));
 const address = server.address();
 assert.ok(address && typeof address !== 'string');
 baseUrl = `http://127.0.0.1:${address.port}/api/v1/dashboard/organization`;
});
after(async () => {
 server?.closeAllConnections();
 if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
 await closePostgresPool();
 for (const key of managed) {
  const value = original[key];
  if (value === undefined) Reflect.deleteProperty(process.env, key);
  else process.env[key] = value;
 }
});
const update = (body: Record<string, unknown>, role = 'ORG_ADMIN') => fetch(baseUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-fixture-role': role }, body: JSON.stringify(body) });

test('invalid country after valid fields changes neither organization nor audit history', async () => {
 const before = { ...org };
 const logs = db.getAuditLogs(org.id);
 const response = await update({ name: 'Must not change', legalName: 'Changed', timezone: 'UTC', locale: 'en', logoUrl: 'https://example.test/logo.png', countryCode: 'INVALID' });
 assert.equal(response.status, 400);
 assert.deepEqual(db.getOrganizationById(org.id), before);
 assert.deepEqual(db.getAuditLogs(org.id), logs);
});

test('anonymous and student settings requests remain denied without writes', async () => {
 const before = { ...org };
 assert.equal((await update({ name: 'Denied' }, 'anonymous')).status, 401);
 assert.equal((await update({ name: 'Denied' }, 'STUDENT')).status, 403);
 assert.deepEqual(db.getOrganizationById(org.id), before);
 assert.equal(db.getAuditLogs(org.id).length, 0);
});

test('valid administrator update keeps trimming and existing memory audit behavior', async () => {
 const response = await update({ name: ' Updated ', countryCode: ' gb ', timezone: 'UTC', locale: 'en' });
 assert.equal(response.status, 200);
 const result = await response.json();
 assert.equal(result.data.name, 'Updated');
 assert.equal(result.data.countryCode, 'GB');
 assert.equal(db.getOrganizationById(org.id)?.timezone, 'UTC');
 const logs = db.getAuditLogs(org.id);
 assert.equal(logs.length, 1);
 assert.equal(logs[0].action, 'UPDATE_ORG_SETTINGS');
 assert.equal(logs[0].userId, actor.id);
});
