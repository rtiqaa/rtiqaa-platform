# Production rollout for attendance migration 005

This runbook prepares the reviewed, manual rollout of
`005_attendance_session_integrity.sql`. It does not authorize running it. The
dedicated GitHub Actions workflow must be dispatched separately from an exact
reviewed commit on `main` through the `production` Environment.

## Prerequisites and safe ordering

1. Confirm a restorable Production backup and a tested recovery owner. Record
   the backup timestamp outside the repository. Do not start without it.
2. Merge and deploy the 005-compatible application before the migration. Confirm
   that all old application instances are drained. The compatible application
   uses session-based attendance writes and returns
   `ATTENDANCE_SCHEMA_UPGRADE_REQUIRED` for attendance writes while schema 004 is
   active. Reads remain available.
3. Enter a maintenance window that blocks attendance writes and prevents rollback
   to an old day-based application version. Other services need not be changed.
4. Run the standalone read-only Production attendance preflight and retain its
   reviewed report. A previous successful report is evidence only for that
   snapshot; the migration workflow repeats the checks.
5. First dispatch `Production attendance session integrity migration 005` from
   `main` with operation `PRE_MIGRATION_VERIFY`, confirmation
   `VERIFY_PRODUCTION_005`, and the exact reviewed 40-character commit SHA. This
   mode cannot schedule the APPLY job. Review and retain the GO/NO-GO report.
6. Only after separate approval, dispatch the same reviewed SHA with operation
   `APPLY_MIGRATION_005` and confirmation `MIGRATE_PRODUCTION_005`. GitHub
   Environment approval is still required and PRE-MIGRATION VERIFY runs again.
7. After the workflow's post-verification succeeds, smoke-test session creation,
   completion and tenant-scoped reads using the compatible application. Then end
   the maintenance window. Do not roll the application back below the
   005-compatible release.

Deploying the compatible application first deliberately creates a short period
where attendance writes fail closed on schema 004. Applying 005 first would let
old instances continue unsafe day-based writes, so that order is prohibited.

## GO / NO-GO contract

GO requires every condition below at the instant the migration transaction holds
the shared migration advisory lock:

- migration history is exactly 001, 002, 003 and 004; 005 is absent;
- the nullable `session_id`, old single-column foreign key and old day-based
  unique constraint exactly match the reviewed 004 schema;
- none of the new 005 constraints or legacy partial index is partially present;
- no legacy record has more than one matching session;
- no linked or uniquely backfillable record would create a duplicate
  organization/session/student group;
- every linked record references a session with the same tenant, classroom,
  date and null-safe course;
- the reviewed migration file hash and all runner/preflight dependency hashes
  match the workflow manifest;
- verified TLS, hostname verification, statement timeout and lock timeout remain
  active.

Unmatched legacy records with no candidate session are allowed. Migration 005
keeps them as explicit `session_id IS NULL` history under the legacy partial
unique index. It never invents a session. Any ambiguous, duplicate, inconsistent,
partially migrated, untracked, fresh or already-applied state is NO-GO. The
workflow stops without applying DDL or DML.

## Application and verification contract

The apply runner executes only the pinned 005 file and its history insert in one
transaction. It uses the same advisory lock as the existing migration system,
repeats PRE-MIGRATION VERIFY inside that transaction, sets bounded lock and
statement timeouts, and verifies all postconditions before commit. A separate
read-only connection then confirms:

- history is exactly 001 through 005;
- `uq_attendance_record_session_student` is valid;
- `fk_attendance_record_tenant_session` is valid and uses `ON DELETE RESTRICT`;
- the old day-based unique constraint is gone;
- `uq_attendance_legacy_record` is unique and valid;
- no ambiguous, duplicate or inconsistent attendance relationship exists.

The general migration runner is not used. Re-running the dedicated workflow
after 005 is present is rejected clearly rather than replaying SQL.

## Failure and recovery

If PRE-MIGRATION VERIFY fails, make no database change. Keep attendance writes
closed and reconcile the reported history/schema/data condition through a
separately reviewed plan before trying again.

If the migration fails before commit, PostgreSQL rolls back the backfill, DDL and
history marker together. Confirm the workflow reports rollback, run the read-only
preflight again, inspect database/platform logs without exposing credentials, and
do not retry until the cause is reviewed.

If the connection is lost while `COMMIT` is being acknowledged, treat the outcome
as unknown. Keep maintenance active, do not retry, and run the reviewed read-only
post-verification to determine whether history and all 005 constraints committed.

If commit succeeds but the application has a problem, keep attendance writes in
maintenance mode and keep the 005-compatible application deployed. Do not run an
automatic reverse migration: dropping constraints or clearing session links can
lose integrity and history. Prefer a forward application fix. Restore the
pre-migration backup only as an explicitly approved incident action with a known
data-loss window and coordinated application rollback.
