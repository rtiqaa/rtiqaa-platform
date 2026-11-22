import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import pg from 'pg';

const url = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (url) {
 const parsed = new URL(url);
 if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(parsed.pathname)) throw new Error('Refusing nonisolated database');
}
const sql = readFileSync('scripts/sql/personal-learning-012-preflight.sql', 'utf8');
const inventory = async (client: pg.Client) => {
 const results = await client.query(sql);
 assert.ok(Array.isArray(results));
 return results.flatMap(result => result.rows);
};

test('012 read-only inventory distinguishes prerequisites, applied schema and RLS drift without mutation', { skip: !url }, async () => {
 const client = new pg.Client({ connectionString: url });
 const schema = `preflight_${randomUUID().replaceAll('-', '')}`;
 await client.connect();
 try {
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}`);
  await assert.rejects(inventory(client), /Migration ledger missing/);
  await client.query('ROLLBACK');
  await client.query(`CREATE SCHEMA ${schema}_fallback`);
  await client.query(`CREATE TABLE ${schema}_fallback._schema_migrations(version TEXT PRIMARY KEY)`);
  await client.query(`INSERT INTO ${schema}_fallback._schema_migrations VALUES ('011_content_publication')`);
  await client.query(`SET search_path TO ${schema}, ${schema}_fallback`);
  await assert.rejects(inventory(client), /Migration ledger missing/);
  await client.query('ROLLBACK');
  await client.query(`SET search_path TO ${schema}`);
  await client.query('CREATE TABLE _schema_migrations(version TEXT PRIMARY KEY)');
  await client.query('CREATE TABLE users(id VARCHAR(64) PRIMARY KEY)');
  await client.query(readFileSync('src/db/migrations/011_content_publication.sql', 'utf8'));
  await client.query("INSERT INTO _schema_migrations VALUES ('011_content_publication')");
  const before = await inventory(client);
  assert.equal(before.find(row => row.version === '011_content_publication')?.recorded, true);
  assert.equal(before.find(row => row.version === '012_personal_learning_progress')?.recorded, false);
  assert.equal(before.find(row => row.table_name === 'personal_learning_activity_progress' && 'present' in row)?.present, false);
  assert.equal(before.find(row => 'transaction_read_only' in row)?.transaction_read_only, 'on');
  assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'off');
  await client.query(readFileSync('src/db/migrations/012_personal_learning_progress.sql', 'utf8'));
  const unrecorded = await inventory(client);
  assert.equal(unrecorded.find(row => row.table_name === 'personal_learning_activity_progress' && 'present' in row)?.present, true);
  assert.equal(unrecorded.find(row => row.version === '012_personal_learning_progress')?.recorded, false);
  await client.query("INSERT INTO _schema_migrations VALUES ('012_personal_learning_progress')");
  const applied = await inventory(client);
  assert.equal(applied.find(row => row.version === '012_personal_learning_progress')?.recorded, true);
  assert.equal(applied.filter(row => row.relforcerowsecurity === true).length, 2);
  const practiceForeignKeys = applied.filter(row => row.contype === 'f' && row.relation_label.startsWith('personal_learning_'));
  assert.equal(practiceForeignKeys.length, 4);
  assert.ok(practiceForeignKeys.every(row => row.referenced_schema === schema));
  assert.deepEqual(new Set(practiceForeignKeys.map(row => row.referenced_table)), new Set(['users', 'published_content_versions']));
  assert.equal(applied.filter(row => 'policyname' in row).length, 2);
  await client.query('ALTER TABLE personal_learning_activity_progress NO FORCE ROW LEVEL SECURITY');
  const drift = await inventory(client);
  assert.equal(drift.find(row => row.table_name === 'personal_learning_activity_progress' && 'present' in row)?.relforcerowsecurity, false);
  assert.equal((await client.query('SELECT count(*) FROM _schema_migrations')).rows[0].count, '2');
  assert.equal((await client.query('SELECT count(*) FROM personal_learning_attempts')).rows[0].count, '0');
 } finally {
  await client.query('ROLLBACK');
  await client.query(`DROP SCHEMA ${schema} CASCADE`);
  await client.query(`DROP SCHEMA IF EXISTS ${schema}_fallback CASCADE`);
  await client.end();
 }
});
