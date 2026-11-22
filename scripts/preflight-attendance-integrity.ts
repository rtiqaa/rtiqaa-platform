import type pg from 'pg';
import { createAttendancePreflightClient, safeAttendancePreflightDiagnostic } from './attendance-preflight-tls.ts';
import { attendanceIntegrityPreflight, attendanceIntegrityVerification } from '../src/db/attendanceIntegrityPreflight.ts';

const mode = process.argv[2];
if (mode !== undefined && mode !== '--verify') throw new Error('Usage: preflight-attendance-integrity.ts [--verify]');
// Explicit direct URL only. This CLI reads data/schema and cannot apply migrations.
let client: pg.Client | undefined;
try {
  const connectionString = process.env.DIRECT_DATABASE_URL;
  if (!connectionString) throw Object.assign(new Error(), { code: 'ATTENDANCE_PREFLIGHT_CONFIGURATION_INVALID' });
  client = createAttendancePreflightClient(connectionString);
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const report = await (mode === '--verify' ? attendanceIntegrityVerification(client) : attendanceIntegrityPreflight(client));
  console.log(JSON.stringify(report, null, 2));
  await client.query('ROLLBACK');
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  const diagnostic = safeAttendancePreflightDiagnostic(error);
  console.error('Attendance integrity check failed. No changes were attempted.');
  console.error(JSON.stringify(diagnostic));
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => {});
}
