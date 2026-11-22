import pg from 'pg';

const connectionString = process.env.DIRECT_DATABASE_URL;
if (!connectionString) throw new Error('DIRECT_DATABASE_URL is required for attendance-notes preflight');

const client = new pg.Client({
  connectionString,
  ssl: process.env.PGSSLMODE === 'require' || connectionString.includes('sslmode=require')
    ? { rejectUnauthorized: false }
    : undefined,
});

try {
  await client.connect();
  await client.query('BEGIN READ ONLY');

  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  try {
    const migrationRows = await client.query<{ version: string }>(
      'SELECT version FROM public._schema_migrations ORDER BY id',
    );
    const versions = migrationRows.rows.map((row) => row.version);
    const versionSet = new Set(versions);
    const supportedVersions = new Set([
      '001_initial_schema',
      '002_universal_identity_and_sis',
      '003_durable_identity',
      '004_attendance_session_notes',
    ]);
    const unknownVersions = versions.filter((version) => !supportedVersions.has(version));
    const baselineRecorded = [
      '001_initial_schema',
      '002_universal_identity_and_sis',
      '003_durable_identity',
    ].every((version) => versionSet.has(version));
    add(
      'migration_history_at_003',
      baselineRecorded && unknownVersions.length === 0,
      baselineRecorded && unknownVersions.length === 0
        ? 'required migrations 001/002/003 are recorded; no unsupported later migration found'
        : `expected recorded migrations 001/002/003; unsupported versions: ${unknownVersions.join(', ') || 'none'}`,
    );

    const table = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('public.attendance_sessions') IS NOT NULL AS exists",
    );
    add(
      'attendance_sessions_table',
      table.rows[0]?.exists === true,
      table.rows[0]?.exists === true ? 'public.attendance_sessions exists' : 'public.attendance_sessions is missing',
    );

    const column = await client.query<{ data_type: string; is_nullable: string }>(`
      SELECT data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'attendance_sessions'
        AND column_name = 'notes'
    `);
    const notesColumnExists = column.rowCount === 1;
    const notesColumnCompatible = !notesColumnExists
      || (column.rows[0].data_type === 'text' && column.rows[0].is_nullable === 'YES');
    add(
      'attendance_notes_column',
      notesColumnCompatible,
      !notesColumnExists
        ? 'notes column is absent and ready for migration 004'
        : notesColumnCompatible
          ? 'notes column is text and nullable'
          : `notes column has incompatible definition: ${column.rows[0].data_type}, nullable=${column.rows[0].is_nullable}`,
    );

    const migration004Recorded = versionSet.has('004_attendance_session_notes');
    add(
      'migration_004_state_consistent',
      migration004Recorded === notesColumnExists,
      migration004Recorded === notesColumnExists
        ? migration004Recorded
          ? 'migration 004 is already recorded and its column exists'
          : 'migration 004 is not recorded and its column is absent'
        : 'migration 004 history and notes column disagree; reconcile before continuing',
    );
  } finally {
    await client.query('ROLLBACK');
  }

  for (const check of checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}: ${check.detail}`);
  if (!checks.every((check) => check.ok)) {
    console.error('Attendance-notes preflight failed. Migration 004 was not run.');
    process.exitCode = 1;
  }
} catch {
  console.error('Attendance-notes preflight could not complete. No database changes were attempted.');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
