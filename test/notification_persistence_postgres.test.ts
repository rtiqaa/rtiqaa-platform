import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { notificationPersistence as notifications } from '../server/platform/notificationPersistence.ts';
import { NotificationService } from '../server/platform/notificationService.ts';
import { identity } from '../server/platform/identity/index.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { createNotificationPostgresFixture } from './helpers/notificationPostgres.ts';
import type { NotificationItem } from '../server/platform/types.ts';

const runNode = promisify(execFile);
const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
const input = (organizationId: string, recipientId: string, title: string): Omit<NotificationItem, 'id' | 'createdAt' | 'isRead'> => ({
 organizationId, recipientId, recipientRole: 'STUDENT', type: 'SYSTEM_ALERT', title,
 body: 'تنبيه اصطناعي محفوظ', data: { lesson: 'fixture', revision: 1 }, channels: ['IN_APP'],
});
const isolatedIds = (items: NotificationItem[]) => items.map(item => item.id).sort();

test('real notification adapter persists across application restart with tenant RLS and recipient isolation', { skip: !connectionString }, async t => {
 assert.ok(connectionString);
 const fixture = await createNotificationPostgresFixture(connectionString);
 try {
  const first = await NotificationService.send(input('a', 'reader', 'First'));
  const second = await NotificationService.send(input('a', 'reader', 'Second'));
  const peer = await NotificationService.send(input('a', 'peer', 'Peer'));
  const other = await NotificationService.send(input('b', 'reader', 'Other tenant'));
  await t.test('actual application role cannot bypass forced tenant RLS', async () => {
   const result = await fixture.runtimePool().query("SELECT r.rolsuper,r.rolbypassrls,c.relrowsecurity,c.relforcerowsecurity,c.relowner=r.oid AS owns_table FROM pg_roles r CROSS JOIN pg_class c WHERE r.rolname=current_user AND c.oid='public.notifications'::regclass");
   assert.deepEqual(result.rows[0], { rolsuper: false, rolbypassrls: false, relrowsecurity: true, relforcerowsecurity: true, owns_table: false });
   assert.equal((await fixture.runtimePool().query('SELECT id FROM notifications')).rowCount, 0);
  });
  await t.test('service round trip maps JSON, channels, timestamps and recipient filters', async () => {
   const items = await notifications.getNotifications('a', 'reader');
   assert.deepEqual(isolatedIds(items), [first.id, second.id].sort());
   assert.equal(items[0].id, second.id);
   assert.equal(items[0].body, 'تنبيه اصطناعي محفوظ');
   assert.equal(items[0].recipientRole, 'STUDENT');
   assert.deepEqual(items[0].data, { lesson: 'fixture', revision: 1 });
   assert.deepEqual(items[0].channels, ['IN_APP']);
   assert.equal(new Date(items[0].createdAt).toISOString(), items[0].createdAt);
   assert.equal((await notifications.getNotifications('a', 'reader', { limit: 1 }))[0].id, second.id);
   assert.equal(await notifications.getUnreadCount('a', 'reader'), 2);
   assert.deepEqual(db.getNotifications('a', 'reader'), [], 'SQL sends do not write the memory adapter');
  });
  await t.test('read and read-all affect only the selected recipient and tenant', async () => {
   assert.equal(await notifications.markAsRead(peer.id, 'a', 'reader'), false);
   assert.equal(await notifications.markAsRead(other.id, 'a', 'reader'), false);
   assert.equal(await notifications.markAsRead(first.id, 'a', 'reader'), true);
   const readAt = (await notifications.getNotifications('a', 'reader')).find(item => item.id === first.id)?.readAt;
   assert.ok(readAt);
   assert.equal(await notifications.markAsRead(first.id, 'a', 'reader'), false);
   assert.equal((await notifications.getNotifications('a', 'reader')).find(item => item.id === first.id)?.readAt, readAt);
   assert.deepEqual(isolatedIds(await notifications.getNotifications('a', 'reader', { unreadOnly: true })), [second.id]);
   assert.equal(await notifications.markAllAsRead('a', 'reader'), 1);
   assert.equal(await notifications.markAllAsRead('a', 'reader'), 0);
   assert.equal(await notifications.getUnreadCount('a', 'reader'), 0);
   assert.equal(await notifications.getUnreadCount('a', 'peer'), 1);
   assert.equal(await notifications.getUnreadCount('b', 'reader'), 1);
  });
  await t.test('new pool and separate Node process recover persisted read state', async () => {
   await closePostgresPool();
   assert.equal((await notifications.getNotifications('a', 'reader')).length, 2);
   const script = `import { notificationPersistence as n } from './server/platform/notificationPersistence.ts'; import { closePostgresPool } from './src/db/postgres.ts'; const items=await n.getNotifications('a','reader'); const count=await n.getUnreadCount('a','reader'); console.log(JSON.stringify({items:items.map(i=>({id:i.id,isRead:i.isRead,readAt:i.readAt})),count})); await closePostgresPool();`;
   const child = await runNode(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', env: process.env });
   const result: { items: Array<{ id: string; isRead: boolean; readAt?: string }>; count: number } = JSON.parse(child.stdout.trim());
   assert.deepEqual(result.items.map(item => item.id).sort(), [first.id, second.id].sort());
   assert.ok(result.items.every(item => item.isRead && item.readAt));
   assert.equal(result.count, 0);
  });
  await t.test('alternating concurrent scopes never leak through the reused connection', async () => {
   const scopes = [['a', 'reader', 0], ['a', 'peer', 1], ['b', 'reader', 1]] as const;
   await Promise.all(Array.from({ length: 18 }, async (_, index) => {
    const [org, recipient, unread] = scopes[index % scopes.length];
    const items = await notifications.getNotifications(org, recipient);
    assert.ok(items.every(item => item.organizationId === org && item.recipientId === recipient));
    assert.equal(await notifications.getUnreadCount(org, recipient), unread);
   }));
   const state = await fixture.runtimePool().query("SELECT current_setting('app.current_tenant_id',true) AS tenant,current_setting('app.current_user_id',true) AS actor");
   assert.ok(!state.rows[0].tenant && !state.rows[0].actor);
   assert.equal((await fixture.runtimePool().query('SELECT id FROM notifications')).rowCount, 0);
  });
  await t.test('wrong tenant SQL reads, updates and inserts are blocked by the actual role', async () => {
   await identity.transaction(async client => {
    assert.ok(client);
    assert.equal((await client.query('SELECT id FROM notifications WHERE id=$1', [first.id])).rowCount, 0);
    assert.equal((await client.query('UPDATE notifications SET is_read=false WHERE id=$1', [first.id])).rowCount, 0);
   }, 'b', 'reader');
   await assert.rejects(identity.transaction(client => {
    assert.ok(client);
    return client.query("INSERT INTO notifications(id,organization_id,recipient_id,type,title,body) VALUES('forbidden','a','reader','SYSTEM_ALERT','Forbidden','Fixture')");
   }, 'b', 'reader'), /row-level security/);
  });
  await t.test('enclosing transaction failure rolls back an adapter insert', async () => {
   await assert.rejects(identity.transaction(async () => {
    await notifications.create(input('a', 'reader', 'Must roll back'));
    throw new Error('FIXTURE_ROLLBACK');
   }, 'a', 'reader'), /FIXTURE_ROLLBACK/);
   assert.equal((await notifications.getNotifications('a', 'reader')).length, 2);
  });
  await t.test('SQL failures propagate for all operations without a memory-only write', async () => {
   await fixture.adminPool.query(`REVOKE ALL ON notifications FROM ${fixture.role}`);
   try {
    const operations = [
     () => NotificationService.send(input('a', 'reader', 'Must not be stored in memory')),
     () => notifications.getNotifications('a', 'reader'),
     () => notifications.getUnreadCount('a', 'reader'),
     () => notifications.markAsRead(first.id, 'a', 'reader'),
     () => notifications.markAllAsRead('a', 'reader'),
    ];
    for (const operation of operations) await assert.rejects(operation, /permission denied/);
    assert.deepEqual(db.getNotifications('a', 'reader'), []);
   } finally { await fixture.adminPool.query(`GRANT SELECT,INSERT,UPDATE ON notifications TO ${fixture.role}`); }
   assert.equal((await notifications.getNotifications('a', 'reader')).length, 2);
   assert.equal((await fixture.adminPool.query('SELECT count(*) FROM notifications')).rows[0].count, '4');
  });
 } finally { await fixture.close(); }
});
