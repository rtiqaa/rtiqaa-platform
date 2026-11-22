-- Formal attendance belongs to a session, not a student/course/day tuple.
-- The runner executes this file and its history marker in one transaction.
-- No rows are deleted. Ambiguous or inconsistent history requires reconciliation.
LOCK TABLE attendance_sessions, attendance_records IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass
    AND conname='uq_attendance_records_unique'
    AND pg_get_constraintdef(oid)='UNIQUE (organization_id, classroom_id, student_id, date, course_id)')
    AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass
      AND conname='uq_attendance_record_session_student'
      AND pg_get_constraintdef(oid)='UNIQUE (organization_id, session_id, student_id)') THEN
    RAISE EXCEPTION 'ATTENDANCE_005_UNSUPPORTED_SCHEMA: inspect attendance constraints before applying 005';
  END IF;
  IF EXISTS (
    SELECT 1 FROM attendance_records r LEFT JOIN attendance_sessions s ON s.id=r.session_id
    WHERE r.session_id IS NOT NULL AND (s.id IS NULL OR r.organization_id<>s.organization_id
      OR r.classroom_id<>s.classroom_id OR r.date<>s.date OR r.course_id IS DISTINCT FROM s.course_id)
  ) THEN
    RAISE EXCEPTION 'ATTENDANCE_005_INVALID_SESSION_REFERENCE: reconcile linked historical records first';
  END IF;
  IF EXISTS (
    SELECT r.id FROM attendance_records r JOIN attendance_sessions s ON s.organization_id=r.organization_id
      AND s.classroom_id=r.classroom_id AND s.date=r.date AND s.course_id IS NOT DISTINCT FROM r.course_id
    WHERE r.session_id IS NULL GROUP BY r.id HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'ATTENDANCE_005_AMBIGUOUS_LEGACY: multiple candidate sessions; no automatic backfill is safe';
  END IF;
  IF EXISTS (
    SELECT r.organization_id,coalesce(r.session_id,s.id),r.student_id
    FROM attendance_records r LEFT JOIN attendance_sessions s ON r.session_id IS NULL
      AND s.organization_id=r.organization_id AND s.classroom_id=r.classroom_id
      AND s.date=r.date AND s.course_id IS NOT DISTINCT FROM r.course_id
    WHERE coalesce(r.session_id,s.id) IS NOT NULL
    GROUP BY r.organization_id,coalesce(r.session_id,s.id),r.student_id HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'ATTENDANCE_005_DUPLICATE_STUDENT_SESSION: reconcile duplicates before applying 005';
  END IF;
END $$;

-- A missing candidate remains an explicitly unlinked legacy record. It is not
-- attached to a fabricated session. Ambiguity was rejected before this UPDATE.
UPDATE attendance_records r SET session_id=s.id
FROM attendance_sessions s
WHERE r.session_id IS NULL AND s.organization_id=r.organization_id
  AND s.classroom_id=r.classroom_id AND s.date=r.date AND s.course_id IS NOT DISTINCT FROM r.course_id;

ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS uq_attendance_records_unique;
ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS attendance_records_session_id_fkey;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_sessions'::regclass AND conname='uq_attendance_session_tenant') THEN
    ALTER TABLE attendance_sessions ADD CONSTRAINT uq_attendance_session_tenant UNIQUE (organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass AND conname='uq_attendance_record_session_student') THEN
    ALTER TABLE attendance_records ADD CONSTRAINT uq_attendance_record_session_student UNIQUE (organization_id,session_id,student_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass AND conname='fk_attendance_record_tenant_session') THEN
    ALTER TABLE attendance_records ADD CONSTRAINT fk_attendance_record_tenant_session
      FOREIGN KEY (organization_id,session_id) REFERENCES attendance_sessions(organization_id,id) ON DELETE RESTRICT;
  END IF;
END $$;

-- Retain the old uniqueness semantics only for unlinked legacy records.
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_legacy_record
  ON attendance_records(organization_id,classroom_id,student_id,date,course_id) WHERE session_id IS NULL;
