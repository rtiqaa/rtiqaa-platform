import { before, beforeEach, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFile } from 'node:child_process';
import {
  applyAttendanceMigration005,
  attendanceMigration005Postcheck,
  attendanceMigration005Precheck,
  AttendanceMigration005Error,
} from '../src/db/attendanceMigration005.ts';
import { attendanceTestUrl, migration005, resetAttendanceSchema, attendanceFixtures, seedSession } from './helpers/attendanceFixtures.ts';
import { certificateFixture, postgresTlsFixture } from './helpers/attendanceTlsFixture.ts';

describe('Dedicated PostgreSQL migration 005 rollout contract', { skip: !attendanceTestUrl }, () => {
  let pool: pg.Pool;
  before(() => { pool = new pg.Pool({ connectionString: attendanceTestUrl }); });
  beforeEach(async () => { await resetAttendanceSchema(pool, false); await attendanceFixtures(pool); });
  after(async () => { await pool?.end(); });

  async function row(id: string, sessionId: string | null, org = 'a', student = 'student_a', course: string | null = `course_${org}`) {
    await pool.query(`INSERT INTO attendance_records(id,organization_id,session_id,course_id,classroom_id,student_id,recorded_by,date,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,'2026-10-15','PRESENT')`, [id, org, sessionId, course, `class_${org}`, student, `teacher_${org}`]);
  }

  async function schemaSnapshot() {
    return {
      records: (await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows,
      history: (await pool.query('SELECT version FROM _schema_migrations ORDER BY version')).rows,
      constraints: (await pool.query("SELECT conname FROM pg_constraint WHERE conrelid='attendance_records'::regclass ORDER BY conname")).rows,
    };
  }

  async function expectNoWriteFailure(expectedStage: AttendanceMigration005Error['stage']) {
    const before = await schemaSnapshot();
    const client = await pool.connect();
    try {
      await assert.rejects(() => applyAttendanceMigration005(client, migration005), (error: unknown) =>
        error instanceof AttendanceMigration005Error && error.stage === expectedStage);
    } finally { client.release(); }
    assert.deepEqual(await schemaSnapshot(), before);
  }

  it('rejects a fresh or untracked database before any migration write', async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    const report = await attendanceMigration005Precheck(pool);
    assert.equal(report.ok, false);
    assert.equal(report.state, 'FRESH_OR_UNTRACKED');
    const client = await pool.connect();
    try {
      await assert.rejects(() => applyAttendanceMigration005(client, migration005), (error: unknown) =>
        error instanceof AttendanceMigration005Error && error.stage === 'PRECONDITION');
    } finally { client.release(); }
    assert.equal((await pool.query("SELECT to_regclass('public._schema_migrations') AS name")).rows[0].name, null);
  });

  it('applies only 005 from exact 004, preserves unmatched history and verifies durable postconditions', async () => {
    await seedSession(pool);
    await row('unique', null);
    await row('unmatched', null, 'b', 'student_b');
    const before = await attendanceMigration005Precheck(pool);
    assert.equal(before.ok, true);
    assert.equal(before.state, 'READY_AT_004');
    assert.equal(before.counts?.uniqueBackfillRecords, 1);
    assert.equal(before.counts?.unmatchedLegacyRecords, 1);

    const client = await pool.connect();
    const result = await applyAttendanceMigration005(client, migration005).finally(() => client.release());
    assert.equal(result.postcheck.ok, true);
    assert.equal((await attendanceMigration005Postcheck(pool)).state, 'VERIFIED_AT_005');
    assert.deepEqual((await pool.query('SELECT id,session_id FROM attendance_records ORDER BY id')).rows, [
      { id: 'unique', session_id: 'session_a' },
      { id: 'unmatched', session_id: null },
    ]);
  });

  it('rejects an already-applied 005 clearly without replay or mutation', async () => {
    const applyClient = await pool.connect();
    await applyAttendanceMigration005(applyClient, migration005).finally(() => applyClient.release());
    const before = await schemaSnapshot();
    const report = await attendanceMigration005Precheck(pool);
    assert.equal(report.ok, false);
    assert.equal(report.state, 'ALREADY_APPLIED');
    const retryClient = await pool.connect();
    try {
      await assert.rejects(() => applyAttendanceMigration005(retryClient, migration005), (error: unknown) =>
        error instanceof AttendanceMigration005Error && error.stage === 'PRECONDITION');
    } finally { retryClient.release(); }
    assert.deepEqual(await schemaSnapshot(), before);
  });

  it('fails before writes for ambiguous legacy records', async () => {
    await seedSession(pool);
    await seedSession(pool, 'session_second', 'a', 2);
    await row('ambiguous', null);
    assert.equal((await attendanceMigration005Precheck(pool)).checks.noAmbiguousLegacy, false);
    await expectNoWriteFailure('PRECONDITION');
  });

  it('fails before writes for duplicate session/student groups', async () => {
    await seedSession(pool, 'class_session', 'a', 1, null);
    await row('linked', 'class_session', 'a', 'student_a', null);
    await row('legacy', null, 'a', 'student_a', null);
    assert.equal((await attendanceMigration005Precheck(pool)).checks.noDuplicateSessionStudent, false);
    await expectNoWriteFailure('PRECONDITION');
  });

  it('fails before writes for inconsistent or cross-tenant linked sessions', async () => {
    await seedSession(pool, 'foreign', 'b');
    await row('bad', 'foreign');
    assert.equal((await attendanceMigration005Precheck(pool)).checks.noInvalidSessionReferences, false);
    await expectNoWriteFailure('PRECONDITION');
  });

  it('rolls back migration DDL, backfill and history if apply fails before commit', async () => {
    await seedSession(pool);
    await row('legacy', null);
    const before = await schemaSnapshot();
    const client = await pool.connect();
    try {
      await assert.rejects(() => applyAttendanceMigration005(client, `${migration005}\nSELECT missing_rollout_fixture();`), (error: unknown) =>
        error instanceof AttendanceMigration005Error && error.stage === 'APPLY');
    } finally { client.release(); }
    assert.deepEqual(await schemaSnapshot(), before);
    assert.equal((await pool.query("SELECT session_id FROM attendance_records WHERE id='legacy'")).rows[0].session_id, null);
  });

  it('executes pre-verify, apply and post-verify through the verified-TLS CLI', async () => {
    await seedSession(pool);
    await row('legacy', null);
    const certificates = certificateFixture();
    let proxy: Awaited<ReturnType<typeof postgresTlsFixture>> | undefined;
    try {
      const direct = new URL(attendanceTestUrl!);
      proxy = await postgresTlsFixture(certificates.directory, { host: direct.hostname, port: Number(direct.port || 5432) });
      direct.hostname = 'localhost';
      direct.port = String(proxy.port);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        DIRECT_DATABASE_URL: direct.toString(),
        NODE_EXTRA_CA_CERTS: `${certificates.directory}/root.pem`,
        PGSSLMODE: 'verify-full',
      };
      delete env.DATABASE_URL;
      delete env.DATABASE_CA_CERT;
      delete env.POSTGRES_CA_CERT;
      delete env.NODE_TLS_REJECT_UNAUTHORIZED;
      const run = (mode: '--pre-verify' | '--apply' | '--post-verify') => new Promise<Record<string, any>>((resolve, reject) => {
        execFile(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/migrate-attendance-integrity-005.ts', mode], { env, timeout: 15000 }, (error, stdout) => {
          if (error) reject(new Error(`Isolated migration 005 CLI failed in ${mode}.`));
          else resolve(JSON.parse(stdout));
        });
      });
      assert.equal((await run('--pre-verify')).state, 'READY_AT_004');
      assert.equal((await run('--apply')).state, 'VERIFIED_AT_005');
      assert.equal((await run('--post-verify')).state, 'VERIFIED_AT_005');
      assert.equal((await pool.query("SELECT session_id FROM attendance_records WHERE id='legacy'")).rows[0].session_id, 'session_a');
    } finally {
      await proxy?.dispose();
      certificates.dispose();
    }
  });
});
