import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import pg from 'pg';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Migration 006 tests require a disposable loopback test database');
  }
}
const migrationPath = new URL('../src/db/migrations/006_ai_usage_membership_context.sql', import.meta.url);
const schema = () => fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
const history004 = ['001_initial_schema', '002_universal_identity_and_sis', '003_durable_identity', '004_attendance_session_notes'];
const fk = 'fk_ai_usage_membership_context';
const unique = 'uq_memberships_id_org_user';

describe('PostgreSQL migration 006 membership context without migration 005', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let client: pg.PoolClient;
  let legacy: Record<string, unknown>;
  let attendanceBefore: unknown;

  async function history() {
    return (await client.query('SELECT version FROM _schema_migrations ORDER BY version')).rows.map(row => row.version);
  }
  async function attendanceConstraints() {
    return (await client.query(`SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid IN ('attendance_records'::regclass,'attendance_sessions'::regclass) ORDER BY conname`)).rows;
  }
  async function apply() {
    assert.ok(fs.existsSync(migrationPath), 'the migration 006 SQL file must exist');
    // This is a transactional test of one SQL file, not a deployment/history runner.
    await client.query(fs.readFileSync(migrationPath, 'utf8'));
  }
  async function usage(id: string, member: string | null = null, org = 'a', user = 'owner') {
    return (await client.query(`INSERT INTO ai_usage(id,organization_id,user_id,membership_id,provider,model,feature_name,
      input_tokens,output_tokens,estimated_cost,latency_ms) VALUES($1,$2,$3,$4,'fixture','model','chat',7,3,0.123456,11) RETURNING *`,
    [id, org, user, member])).rows[0];
  }
  async function rejectsForeignKey(work: () => Promise<unknown>) {
    await client.query('SAVEPOINT invalid_reference');
    try { await assert.rejects(work, (error: any) => error.code === '23503' && error.constraint === fk); }
    finally { await client.query('ROLLBACK TO SAVEPOINT invalid_reference'); await client.query('RELEASE SAVEPOINT invalid_reference'); }
  }
  async function definition() {
    return {
      column: (await client.query(`SELECT data_type,character_maximum_length,is_nullable,column_default FROM information_schema.columns
        WHERE table_schema='public' AND table_name='ai_usage' AND column_name='membership_id'`)).rows,
      constraints: (await client.query(`SELECT conname,pg_get_constraintdef(oid) AS definition,convalidated,condeferrable,condeferred,
        confdeltype,confmatchtype FROM pg_constraint WHERE conname IN ($1,$2) ORDER BY conname`, [fk, unique])).rows,
      index: (await client.query("SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='idx_ai_usage_membership'" )).rows,
    };
  }

  before(async () => {
    pool = new pg.Pool({ connectionString, max: 2 });
    const setup = await pool.connect();
    try {
      await setup.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
      await setup.query(schema());
      // Reconstruct the pre-006 shape by removing ONLY the additive 006 objects.
      // This also works while developing against the original, unchanged schema.
      await setup.query(`ALTER TABLE ai_usage DROP CONSTRAINT IF EXISTS ${fk};
        DROP INDEX IF EXISTS idx_ai_usage_membership;
        ALTER TABLE ai_usage DROP COLUMN IF EXISTS membership_id;
        ALTER TABLE organization_memberships DROP CONSTRAINT IF EXISTS ${unique}`);
      await setup.query("INSERT INTO _schema_migrations(version) VALUES('001_initial_schema')");
      // Explicit allowlist: never discover or execute pending migrations, especially 005.
      for (const version of history004.slice(1)) {
        await setup.query(fs.readFileSync(new URL(`../src/db/migrations/${version}.sql`, import.meta.url), 'utf8'));
        await setup.query('INSERT INTO _schema_migrations(version) VALUES($1)', [version]);
      }
      for (const org of ['a', 'b']) await setup.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [org]);
      for (const user of ['owner', 'peer']) await setup.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,'a',$2,$1,'TEACHER')", [user, `${user}@example.test`]);
      for (const [id, user, org] of [['member_a', 'owner', 'a'], ['member_b', 'owner', 'b'], ['member_peer', 'peer', 'a']]) {
        await setup.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,is_default) VALUES($1,$2,$3,'TEACHER',true)", [id, user, org]);
      }
      legacy = (await setup.query(`INSERT INTO ai_usage(id,organization_id,user_id,provider,model,feature_name,input_tokens,estimated_cost)
        VALUES('legacy','a','owner','legacy-provider','legacy-model','chat',123,0.654321) RETURNING *`)).rows[0];
    } finally { setup.release(); }
  });
  beforeEach(async () => {
    client = await pool.connect();
    await client.query('BEGIN');
    assert.deepEqual(await history(), history004);
    assert.equal((await definition()).column.length, 0);
    attendanceBefore = await attendanceConstraints();
    assert.ok((attendanceBefore as any[]).some(row => row.conname === 'uq_attendance_records_unique'));
  });
  afterEach(async () => {
    try {
      await client.query('ROLLBACK');
      assert.deepEqual(await history(), history004);
      assert.equal((await definition()).column.length, 0, 'transaction rollback must restore the pre-006 schema');
      assert.equal((await definition()).constraints.length, 0);
      assert.equal((await definition()).index.length, 0);
      assert.deepEqual((await client.query('SELECT * FROM ai_usage')).rows, [legacy]);
      assert.deepEqual(await attendanceConstraints(), attendanceBefore);
    } finally { client?.release(); }
  });
  after(async () => { await pool?.end(); });

  it('upgrades pre-006 schema without losing or inventing historical membership data', async () => {
    await apply();
    const { membership_id, ...record } = (await client.query("SELECT * FROM ai_usage WHERE id='legacy'")).rows[0];
    assert.equal(membership_id, null);
    assert.deepEqual(record, legacy);
    const final = await definition();
    assert.deepEqual(final.column, [{ data_type: 'character varying', character_maximum_length: 64, is_nullable: 'YES', column_default: null }]);
    const reference = final.constraints.find(row => row.conname === fk);
    assert.equal(reference?.convalidated, true);
    assert.equal(reference?.condeferrable, true);
    assert.equal(reference?.condeferred, false);
    assert.equal(reference?.confdeltype, 'a'); // NO ACTION, not RESTRICT/CASCADE/SET NULL.
    assert.equal(reference?.confmatchtype, 's'); // MATCH SIMPLE permits a null membership.
    assert.equal(final.index.length, 1);
    assert.match(final.index[0].indexdef, /\(membership_id\) WHERE \(membership_id IS NOT NULL\)/);
  });

  it('accepts omitted/null membership and an exact membership/user/organization match', async () => {
    await apply();
    assert.equal((await usage('null')).membership_id, null);
    await client.query("INSERT INTO ai_usage(id,organization_id,user_id,provider,model,feature_name) VALUES('omitted','a','owner','p','m','chat')");
    const linked = await usage('valid', 'member_a');
    assert.equal(linked.membership_id, 'member_a');
    assert.equal(linked.user_id, 'owner');
    assert.equal(linked.organization_id, 'a');
    assert.equal(linked.estimated_cost, '0.123456');
  });

  it('rejects another user membership inside the same organization at the database boundary', async () => {
    await apply();
    await rejectsForeignKey(() => usage('bad-user', 'member_peer'));
  });
  it('rejects another organization membership even for the same user at the database boundary', async () => {
    await apply();
    await rejectsForeignKey(() => usage('bad-org', 'member_b'));
  });
  it('rejects a nonexistent membership and rejects an UPDATE to mismatched context', async () => {
    await apply();
    await rejectsForeignKey(() => usage('missing', 'does-not-exist'));
    await usage('valid', 'member_a');
    await rejectsForeignKey(() => client.query("UPDATE ai_usage SET user_id='peer' WHERE id='valid'"));
    await rejectsForeignKey(() => client.query("UPDATE ai_usage SET organization_id='b' WHERE id='valid'"));
  });

  it('preserves usage through the normal REVOKED lifecycle and accepts historical membership references', async () => {
    await apply();
    const original = await usage('linked', 'member_a');
    const repo = new PostgresIdentityRepository(() => pool, client);
    assert.equal(await repo.removeMembership('member_a', 'b'), false);
    assert.equal(await repo.removeMembership('member_a', 'a'), true);
    assert.deepEqual((await client.query("SELECT id,status,is_default FROM organization_memberships WHERE id='member_a'")).rows,
      [{ id: 'member_a', status: 'REVOKED', is_default: false }]);
    assert.deepEqual((await client.query("SELECT * FROM ai_usage WHERE id='linked'")).rows[0], original);
    assert.equal((await usage('historical', 'member_a')).membership_id, 'member_a');
    assert.equal(await repo.getMembershipById('member_a'), undefined);
  });

  it('blocks physical deletion of a referenced membership without erasing usage or membership ID', async () => {
    await apply();
    await usage('linked', 'member_a');
    await rejectsForeignKey(() => client.query("DELETE FROM organization_memberships WHERE id='member_a'"));
    assert.equal((await client.query("SELECT membership_id FROM ai_usage WHERE id='linked'")).rows[0].membership_id, 'member_a');
    assert.equal((await client.query("SELECT id FROM organization_memberships WHERE id='member_a'")).rowCount, 1);
    await client.query("DELETE FROM organization_memberships WHERE id='member_peer'");
  });

  it('explicit deferral cannot leave an orphan when the FK is checked again', async () => {
    await apply();
    await usage('linked', 'member_a');
    await client.query('SAVEPOINT deferred_reference');
    try {
      await client.query(`SET CONSTRAINTS ${fk} DEFERRED`);
      await client.query("DELETE FROM organization_memberships WHERE id='member_a'");
      await assert.rejects(() => client.query(`SET CONSTRAINTS ${fk} IMMEDIATE`),
        (error: any) => error.code === '23503' && error.constraint === fk);
    } finally { await client.query('ROLLBACK TO SAVEPOINT deferred_reference'); }
    assert.equal((await client.query("SELECT id FROM organization_memberships WHERE id='member_a'")).rowCount, 1);
  });

  it('preserves current global user deletion cascades across organizations without deleting peers', async () => {
    await apply();
    await usage('owner-a', 'member_a'); await usage('owner-b', 'member_b', 'b');
    await usage('peer', 'member_peer', 'a', 'peer');
    await client.query("DELETE FROM users WHERE id='owner'");
    assert.equal((await client.query("SELECT id FROM organization_memberships WHERE user_id='owner'")).rowCount, 0);
    assert.equal((await client.query("SELECT id FROM ai_usage WHERE user_id='owner'")).rowCount, 0);
    assert.deepEqual((await client.query('SELECT id FROM ai_usage')).rows, [{ id: 'peer' }]);
    assert.equal((await client.query("SELECT id FROM users WHERE id='peer'")).rowCount, 1);
  });

  it('preserves organization deletion cascades, global users, and another organization usage', async () => {
    await apply();
    await usage('owner-a', 'member_a'); await usage('owner-b', 'member_b', 'b');
    await client.query("DELETE FROM organizations WHERE id='a'");
    assert.equal((await client.query("SELECT id FROM ai_usage WHERE organization_id='a'")).rowCount, 0);
    assert.equal((await client.query("SELECT id FROM organization_memberships WHERE organization_id='a'")).rowCount, 0);
    assert.equal((await client.query("SELECT organization_id FROM users WHERE id='owner'")).rows[0].organization_id, null);
    assert.equal((await client.query("SELECT membership_id FROM ai_usage WHERE id='owner-b'")).rows[0].membership_id, 'member_b');
    assert.equal((await client.query("SELECT id FROM organization_memberships WHERE id='member_b'")).rowCount, 1);
    assert.equal((await client.query('SELECT id FROM users')).rowCount, 2);
  });

  it('does not run or mark 005 and leaves attendance schema and migration history unchanged', async () => {
    await apply();
    assert.deepEqual(await history(), history004);
    assert.deepEqual(await attendanceConstraints(), attendanceBefore);
    assert.equal((await client.query("SELECT 1 FROM _schema_migrations WHERE version LIKE '005%' OR version LIKE '006%'")).rowCount, 0);
  });

  it('replays safely and matches the fresh schema.sql definitions', async () => {
    await apply(); const migrated = await definition();
    await apply(); assert.deepEqual(await definition(), migrated);
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await client.query(schema());
    assert.deepEqual(await definition(), migrated);
    // Fresh bootstrap already contains the new DDL; running 006 must be safe there too.
    await apply(); assert.deepEqual(await definition(), migrated);
  });

  it('fails on an incompatible existing column and rolls back the attempted migration', async () => {
    await client.query('ALTER TABLE ai_usage ADD COLUMN membership_id TEXT');
    await client.query('SAVEPOINT incompatible_column');
    await assert.rejects(apply, /AI_USAGE_006_UNSUPPORTED_COLUMN/);
    await client.query('ROLLBACK TO SAVEPOINT incompatible_column');
    assert.equal((await definition()).column[0].data_type, 'text');
    assert.equal((await definition()).constraints.length, 0);
  });

  it('rejects a conflicting named unique constraint without retaining partial migration changes', async () => {
    await client.query(`ALTER TABLE organization_memberships ADD CONSTRAINT ${unique} UNIQUE (id)`);
    await client.query('SAVEPOINT incompatible_unique');
    await assert.rejects(apply, /AI_USAGE_006_UNSUPPORTED_UNIQUE/);
    await client.query('ROLLBACK TO SAVEPOINT incompatible_unique');
    assert.equal((await definition()).column.length, 0, 'the newly added column must roll back with the failed DDL');
  });

  it('rejects a conflicting named FK instead of accepting a weaker membership-only CASCADE reference', async () => {
    await apply();
    await client.query(`ALTER TABLE ai_usage DROP CONSTRAINT ${fk};
      ALTER TABLE ai_usage ADD CONSTRAINT ${fk} FOREIGN KEY (membership_id) REFERENCES organization_memberships(id) ON DELETE CASCADE`);
    await client.query('SAVEPOINT incompatible_fk');
    await assert.rejects(apply, /AI_USAGE_006_UNSUPPORTED_FK/);
    await client.query('ROLLBACK TO SAVEPOINT incompatible_fk');
  });
});
