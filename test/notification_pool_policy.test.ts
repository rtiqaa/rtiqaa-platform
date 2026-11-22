import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, beforeEach, describe, test } from 'node:test';
import { notificationPersistence } from '../server/platform/notificationPersistence.ts';
import { NotificationService } from '../server/platform/notificationService.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import type { NotificationItem } from '../server/platform/types.ts';

const managed = ['NODE_ENV', 'DATABASE_URL', 'POSTGRES_URL', 'PGHOST', 'PGDATABASE', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGMAX_POOL'] as const;
const original = Object.fromEntries(managed.map(key => [key, process.env[key]]));
const organizationId = `org_${randomUUID().replaceAll('-', '')}`;
const recipientId = 'fixture_recipient';
const input: Omit<NotificationItem, 'id' | 'createdAt' | 'isRead'> = {
 organizationId, recipientId, type: 'SYSTEM_ALERT', title: 'Fixture alert', body: 'Fixture only', channels: ['IN_APP'],
};

beforeEach(async () => {
 await closePostgresPool();
 for (const key of managed) Reflect.deleteProperty(process.env, key);
 process.env.NODE_ENV = 'production';
});
after(async () => {
 await closePostgresPool();
 for (const key of managed) {
  const value = original[key];
  if (value === undefined) Reflect.deleteProperty(process.env, key);
  else process.env[key] = value;
 }
});

const operations = [
 ['create', () => notificationPersistence.create(input)],
 ['list', () => notificationPersistence.getNotifications(organizationId, recipientId)],
 ['count', () => notificationPersistence.getUnreadCount(organizationId, recipientId)],
 ['read', () => notificationPersistence.markAsRead('fixture', organizationId, recipientId)],
 ['read-all', () => notificationPersistence.markAllAsRead(organizationId, recipientId)],
 ['service send', () => NotificationService.send(input)],
] as const;

describe('Production notifications require durable SQL', () => {
 for (const [name, operation] of operations) {
  test(`${name} rejects unavailable SQL instead of using memory`, async () => {
   const before = db.getNotifications(organizationId, recipientId);
   await assert.rejects(operation, { message: 'NOTIFICATIONS_DATABASE_UNAVAILABLE' });
   assert.deepEqual(db.getNotifications(organizationId, recipientId), before);
  });
 }
 test('invalid database configuration does not allow memory-only success', async () => {
  process.env.DATABASE_URL = 'invalid-fixture-url';
  await assert.rejects(notificationPersistence.create(input), { message: 'NOTIFICATIONS_DATABASE_UNAVAILABLE' });
 });
 test('development memory adapter retains create/list/read behavior', async () => {
  process.env.NODE_ENV = 'test';
  const devOrg = `${organizationId}_dev`;
  const item = await notificationPersistence.create({ ...input, organizationId: devOrg });
  assert.equal((await notificationPersistence.getNotifications(devOrg, recipientId))[0].id, item.id);
  assert.equal(await notificationPersistence.getUnreadCount(devOrg, recipientId), 1);
  assert.equal(await notificationPersistence.markAsRead(item.id, devOrg, recipientId), true);
  assert.equal(await notificationPersistence.getUnreadCount(devOrg, recipientId), 0);
 });
});
