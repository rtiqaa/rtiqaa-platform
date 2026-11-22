import type { PoolClient } from 'pg';
import { attendanceIntegrityPreflight, attendanceIntegrityVerification } from './attendanceIntegrityPreflight.ts';

type Query = Pick<PoolClient, 'query'>;

export const ATTENDANCE_MIGRATION_005 = '005_attendance_session_integrity';
export const ATTENDANCE_MIGRATION_LOCK_ID = 8274619;
const HISTORY_AT_004 = [
  '001_initial_schema',
  '002_universal_identity_and_sis',
  '003_durable_identity',
  '004_attendance_session_notes',
];
const HISTORY_AT_005 = [...HISTORY_AT_004, ATTENDANCE_MIGRATION_005];

function sameHistory(actual: string[], expected: string[]) {
  return actual.length === expected.length && expected.every((value, index) => actual[index] === value);
}

async function migrationHistory(client: Query): Promise<string[]> {
  const table = await client.query("SELECT to_regclass('public._schema_migrations')::text AS name");
  if (!table.rows[0]?.name) return [];
  return (await client.query('SELECT version FROM public._schema_migrations ORDER BY version')).rows.map(row => String(row.version));
}

export async function attendanceMigration005Precheck(client: Query) {
  const history = await migrationHistory(client);
  const historyAt004 = sameHistory(history, HISTORY_AT_004);
  const alreadyApplied = history.includes(ATTENDANCE_MIGRATION_005);
  if (!historyAt004) {
    return {
      ok: false,
      state: alreadyApplied ? 'ALREADY_APPLIED' : history.length ? 'UNSUPPORTED_HISTORY' : 'FRESH_OR_UNTRACKED',
      history,
      checks: {
        historyAt004: false,
        schemaAt004: false,
        noAmbiguousLegacy: false,
        noDuplicateSessionStudent: false,
        noInvalidSessionReferences: false,
      },
    };
  }

  const preflight = await attendanceIntegrityPreflight(client);
  const schema = (await client.query(`SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance_records'
      AND column_name='session_id' AND is_nullable='YES') AS session_id_nullable,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.attendance_records'::regclass
      AND conname='attendance_records_session_id_fkey'
      AND pg_get_constraintdef(oid)='FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE SET NULL') AS old_session_fk,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.attendance_records'::regclass
      AND conname='uq_attendance_records_unique'
      AND pg_get_constraintdef(oid)='UNIQUE (organization_id, classroom_id, student_id, date, course_id)') AS old_unique,
    NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.attendance_records'::regclass
      AND conname IN ('uq_attendance_record_session_student','fk_attendance_record_tenant_session')) AS new_record_constraints_absent,
    NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.attendance_sessions'::regclass
      AND conname='uq_attendance_session_tenant') AS new_session_constraint_absent,
    to_regclass('public.uq_attendance_legacy_record') IS NULL AS legacy_index_absent`)).rows[0];
  const checks = {
    historyAt004,
    schemaAt004: Object.values(schema).every(Boolean),
    noAmbiguousLegacy: preflight.ambiguous_records === 0,
    noDuplicateSessionStudent: preflight.duplicate_session_students === 0,
    noInvalidSessionReferences: preflight.invalid_session_references === 0,
  };
  return {
    ok: Object.values(checks).every(Boolean),
    state: Object.values(checks).every(Boolean) ? 'READY_AT_004' : 'NO_GO',
    history,
    checks,
    counts: {
      totalRecords: preflight.total_records,
      unlinkedRecords: preflight.unlinked_records,
      uniqueBackfillRecords: preflight.unique_backfill_records,
      unmatchedLegacyRecords: preflight.unmatched_legacy_records,
      ambiguousRecords: preflight.ambiguous_records,
      duplicateSessionStudents: preflight.duplicate_session_students,
      invalidSessionReferences: preflight.invalid_session_references,
    },
  };
}

export async function attendanceMigration005Postcheck(client: Query) {
  const history = await migrationHistory(client);
  const verification = await attendanceIntegrityVerification(client);
  const checks = { historyAt005: sameHistory(history, HISTORY_AT_005), verification: verification.ok };
  return { ok: Object.values(checks).every(Boolean), state: Object.values(checks).every(Boolean) ? 'VERIFIED_AT_005' : 'POSTCHECK_FAILED', history, checks, verification };
}

export class AttendanceMigration005Error extends Error {
  readonly code = 'ATTENDANCE_005_ROLLOUT_FAILED';
  constructor(readonly stage: 'PRECONDITION' | 'APPLY' | 'POSTCONDITION' | 'COMMIT_OUTCOME_UNKNOWN') {
    super(`Attendance migration 005 ${stage.toLowerCase()} failed.`);
  }
}

export async function applyAttendanceMigration005(client: Query, migrationSql: string) {
  let commitAttempted = false;
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL search_path = public, pg_catalog; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '5min'; SET LOCAL idle_in_transaction_session_timeout = '6min'");
    await client.query('SELECT pg_advisory_xact_lock($1)', [ATTENDANCE_MIGRATION_LOCK_ID]);
    const precheck = await attendanceMigration005Precheck(client);
    if (!precheck.ok) throw new AttendanceMigration005Error('PRECONDITION');
    try {
      await client.query(migrationSql);
      await client.query('INSERT INTO public._schema_migrations(version) VALUES($1)', [ATTENDANCE_MIGRATION_005]);
    } catch {
      throw new AttendanceMigration005Error('APPLY');
    }
    const postcheck = await attendanceMigration005Postcheck(client);
    if (!postcheck.ok) throw new AttendanceMigration005Error('POSTCONDITION');
    commitAttempted = true;
    await client.query('COMMIT');
    return { precheck, postcheck };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof AttendanceMigration005Error) throw error;
    if (commitAttempted) throw new AttendanceMigration005Error('COMMIT_OUTCOME_UNKNOWN');
    throw new AttendanceMigration005Error('APPLY');
  }
}
