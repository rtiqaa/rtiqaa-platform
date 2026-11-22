import fs from 'node:fs';
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { createAttendancePreflightClient, safeAttendancePreflightDiagnostic } from './attendance-preflight-tls.ts';
import {
  applyAttendanceMigration005,
  attendanceMigration005Postcheck,
  attendanceMigration005Precheck,
  AttendanceMigration005Error,
} from '../src/db/attendanceMigration005.ts';

const mode = process.argv[2];
if (!['--pre-verify', '--apply', '--post-verify'].includes(mode ?? '')) {
  throw new Error('Usage: migrate-attendance-integrity-005.ts --pre-verify|--apply|--post-verify');
}

const migrationPath = 'src/db/migrations/005_attendance_session_integrity.sql';
const expectedMigrationSha256 = 'abc3331463388d963e449e2686c0d684ea83cdb6197b394472f37c32de277679';
let client: pg.Client | undefined;
let transaction = false;
try {
  const connectionString = process.env.DIRECT_DATABASE_URL;
  if (!connectionString) throw Object.assign(new Error(), { code: 'ATTENDANCE_PREFLIGHT_CONFIGURATION_INVALID' });
  client = createAttendancePreflightClient(connectionString);
  await client.connect();

  if (mode === '--apply') {
    const migrationSql = fs.readFileSync(migrationPath, 'utf8');
    if (createHash('sha256').update(migrationSql).digest('hex') !== expectedMigrationSha256) {
      throw new AttendanceMigration005Error('PRECONDITION');
    }
    const result = await applyAttendanceMigration005(client, migrationSql);
    console.log(JSON.stringify({ ok: true, state: result.postcheck.state, counts: result.precheck.counts }, null, 2));
  } else {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transaction = true;
    await client.query("SET LOCAL search_path = public, pg_catalog; SET LOCAL statement_timeout = '2min'; SET LOCAL lock_timeout = '5s'");
    const report = mode === '--pre-verify'
      ? await attendanceMigration005Precheck(client)
      : await attendanceMigration005Postcheck(client);
    console.log(JSON.stringify(report, null, 2));
    await client.query('ROLLBACK');
    transaction = false;
    if (!report.ok) process.exitCode = 1;
  }
} catch (error) {
  if (transaction) await client?.query('ROLLBACK').catch(() => undefined);
  if (error instanceof AttendanceMigration005Error) {
    console.error(error.stage === 'COMMIT_OUTCOME_UNKNOWN'
      ? 'Attendance migration 005 commit outcome is unknown. Keep maintenance active and run reviewed read-only verification.'
      : 'Attendance migration 005 stopped safely. No uncommitted changes were retained.');
    console.error(JSON.stringify({ name: 'Error', message: 'Attendance migration 005 did not pass its reviewed rollout contract.', code: error.code, stage: error.stage }));
  } else {
    console.error('Attendance migration 005 connection or verification failed. No credentials were logged.');
    console.error(JSON.stringify(safeAttendancePreflightDiagnostic(error)));
  }
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => undefined);
}
