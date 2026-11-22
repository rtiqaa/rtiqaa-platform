import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
export async function attendanceIntegrityPreflight(client: Query) {
  // Count candidates without aggregating IDs: PostgreSQL has no min(uuid).
  // Rejoin only a unique candidate, retaining native keys and tenant scope.
  const counts = await client.query(`WITH candidates AS (
    SELECT r.id,count(s.id)::int AS candidates
    FROM attendance_records r LEFT JOIN attendance_sessions s ON s.organization_id=r.organization_id
      AND s.classroom_id=r.classroom_id AND s.date=r.date AND s.course_id IS NOT DISTINCT FROM r.course_id
    WHERE r.session_id IS NULL GROUP BY r.id
  ), duplicates AS (
    SELECT r.organization_id,coalesce(r.session_id,s.id),r.student_id
    FROM attendance_records r LEFT JOIN candidates c ON c.id=r.id AND c.candidates=1
    LEFT JOIN attendance_sessions s ON r.session_id IS NULL AND c.candidates=1
      AND s.organization_id=r.organization_id AND s.classroom_id=r.classroom_id
      AND s.date=r.date AND s.course_id IS NOT DISTINCT FROM r.course_id
    WHERE coalesce(r.session_id,s.id) IS NOT NULL
    GROUP BY r.organization_id,coalesce(r.session_id,s.id),r.student_id HAVING count(*)>1
  ) SELECT
    (SELECT count(*)::int FROM attendance_records) AS total_records,
    (SELECT count(*)::int FROM candidates) AS unlinked_records,
    (SELECT count(*)::int FROM candidates WHERE candidates=1) AS unique_backfill_records,
    (SELECT count(*)::int FROM candidates WHERE candidates=0) AS unmatched_legacy_records,
    (SELECT count(*)::int FROM candidates WHERE candidates>1) AS ambiguous_records,
    (SELECT count(*)::int FROM duplicates) AS duplicate_session_students,
    (SELECT count(*)::int FROM attendance_records r LEFT JOIN attendance_sessions s ON s.id=r.session_id
      WHERE r.session_id IS NOT NULL AND (s.id IS NULL OR s.organization_id<>r.organization_id
        OR s.classroom_id<>r.classroom_id OR s.date<>r.date OR s.course_id IS DISTINCT FROM r.course_id)) AS invalid_session_references`);
  const report = counts.rows[0];
  const schema = await client.query(`SELECT
    (SELECT is_nullable FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='attendance_records' AND column_name='session_id') AS session_id_nullable,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='attendance_records'::regclass
      AND conname='attendance_records_session_id_fkey') AS old_session_fk,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='attendance_records'::regclass
      AND conname='uq_attendance_records_unique') AS old_unique,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='attendance_records'::regclass
      AND conname='uq_attendance_record_session_student') AS session_unique`);
  const shape=schema.rows[0];
  const schemaSupported=shape.old_unique==='UNIQUE (organization_id, classroom_id, student_id, date, course_id)' ||
    shape.session_unique==='UNIQUE (organization_id, session_id, student_id)';
  return { ok: schemaSupported && report.ambiguous_records===0 && report.duplicate_session_students===0 && report.invalid_session_references===0, ...report, schema:shape };
}

export async function attendanceIntegrityVerification(client: Query) {
  const preflight = await attendanceIntegrityPreflight(client);
  const result = await client.query(`SELECT
    EXISTS (SELECT 1 FROM _schema_migrations WHERE version='005_attendance_session_integrity') AS history,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass
      AND conname='uq_attendance_record_session_student' AND contype='u' AND convalidated
      AND pg_get_constraintdef(oid)='UNIQUE (organization_id, session_id, student_id)') AS session_unique,
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass
      AND conname='fk_attendance_record_tenant_session' AND contype='f' AND convalidated
      AND pg_get_constraintdef(oid)='FOREIGN KEY (organization_id, session_id) REFERENCES attendance_sessions(organization_id, id) ON DELETE RESTRICT') AS tenant_fk,
    NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass AND conname='uq_attendance_records_unique') AS old_unique_removed,
    EXISTS (SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('uq_attendance_legacy_record') AND indisvalid AND indisunique) AS legacy_index`);
  const checks = result.rows[0];
  return { ...preflight, checks, ok: preflight.ok && Object.values(checks).every(Boolean) };
}
