# Attendance session integrity

Base: `db22083475cc8c295a4a848a2188a0d63dc32d1d`. The existing
`feature/attendance-integrity` had no unique commits at `55cff63...`; it was
fast-forwarded to this base without rewriting history.

## Migration 005 and historical records

`005_attendance_session_integrity.sql` is the only new migration. Neither the
base schema file nor migrations 001–004 are changed. The official runner already
discovers numbered SQL files, records versions and runs them atomically.

At 004, `attendance_records.session_id` is nullable, with
`attendance_records_session_id_fkey` referencing `attendance_sessions(id)` and
`ON DELETE SET NULL`. `uq_attendance_records_unique` covers
`(organization_id,classroom_id,student_id,date,course_id)` while sessions have
`uq_attendance_sessions` including `period_number`. The old batch lookup used
the student/course/day tuple and could move an existing record between periods.
The UI also had a live direct-batch caller without session IDs.

005 locks both attendance tables against concurrent writes while it checks and
backfills. It refuses an unrecognized old constraint shape, inconsistent linked
session context/tenant, ambiguous legacy candidates, or duplicates that would
conflict with the new key. These failures roll back the migration and its marker.
No record is deleted, merged, relabeled or attached to a fabricated session.

An unlinked record is backfilled only when exactly one session matches its
organization, classroom, date and null-safe course. With zero candidates it
remains an explicitly unlinked historical record, readable under ordinary
privacy rules. With multiple candidates migration fails before any backfill.
Existing data already overwritten by the old application cannot be reconstructed
from current rows; reconciliation needs historical evidence/backups.

Changes:

- Remove `uq_attendance_records_unique` and the single-column session FK.
- Add `uq_attendance_session_tenant` on sessions `(organization_id,id)`.
- Add `uq_attendance_record_session_student` on records
  `(organization_id,session_id,student_id)`.
- Add `fk_attendance_record_tenant_session` referencing the same tenant/session
  with `ON DELETE RESTRICT`, preventing foreign-tenant links and deletion of
  sessions with records.
- Retain old uniqueness semantics for NULL-session legacy rows through partial
  index `uq_attendance_legacy_record`. `session_id` remains nullable.

The fresh database runner and upgrade from recorded 004 are tested, as are
framework no-op reruns and immediate SQL replay. No schema/migration has been
applied to Production or any shared database.

## Attendance transaction and state rules

Production uses `attendancePersistence` through `withTenantClient`: one
PostgreSQL transaction/connection owns actor validation, current academic scope,
authority locks, roster validation, attendance writes, completion and durable
`audit_logs`. No compensating deletes and no memory authorization are used.
Writes fail with explicit `503 ATTENDANCE_SCHEMA_UPGRADE_REQUIRED` if 005 is not
installed; reads remain available on the existing schema.

Actor checks require active account, active organization and ACTIVE contextual
membership with the matching role. SUPER_ADMIN retains its existing active
global-role behavior without requiring a school membership. Primary course
ownership or an ACTIVE secondary assignment matching organization, course,
subject, classroom and course term's academic year authorizes a teacher.
Authority rows remain locked until commit; a revocation that commits first denies
the request, and one arriving during an authorized transaction waits for it.
Creating a session grants no future mutation rights by itself.

Course sessions require matching tenant classroom/subject/term/year and a date
within the course's year. Class-wide sessions are retained for the UI: exactly
one tenant academic year must cover the session date, and a teacher needs a valid
current course assignment in that class/year. Explicit year/term references,
when supplied during creation, must match the resolved context. Ambiguous or
missing academic years are rejected, not guessed.

A transaction-scoped advisory lock on organization/class/course/date/period
prevents duplicate session creation, including NULL-course sessions that the old
SQL UNIQUE constraint does not cover. Row locks serialize completions/deletions.

Roster requires active account, ACTIVE STUDENT school membership, SIS ACTIVE or
PROBATION, matching membership classroom and an ACTIVE enrollment in the session
class/year. Identity, SIS and enrollment locks follow lifecycle's order; final
eligible rows are locked through commit. Only supported statuses are accepted.
Duplicate IDs, foreign/ineligible students and incomplete rosters yield 4xx
before writes. An existing partial record for a now-ineligible student requires
reconciliation (`409 ROSTER_CHANGED`), not silent deletion.

`OPEN -> COMPLETED` is the only completion transition. Exact retries are
read-only and return existing records with no duplicate audit. Different retries
are 409. LOCKED/COMPLETED cannot be edited; only empty OPEN sessions can be deleted.
There is no reopen/correction API in this slice. Counters are derived from saved
records, avoiding a second materialized counter write. Completed roster/totals
come from historical records and survive later student placement/lifecycle changes.

The direct POST remains compatible but creates/reuses a formal period-1 session
and performs the same complete roll-call in one transaction. A sessionId cannot
bypass reference, authority, eligibility or state checks. All new API writes are
session based. Low-level batch persistence also keys formal rows by session and
student and keeps unlinked legacy lookups separate.

## Reads and UI

Student reads are self-only. Parents use durable school `parent_student_links`
and student membership, including authorized historical child records. Teachers
need current academic scope; creator/recordedBy never widens it. Admins stay in
the selected tenant; SUPER_ADMIN retains contextual school selection. Session
records, roster and counters are filtered together for students/parents.

The UI loads the selected session's server roster/records instead of combining a
user list and whole-day attendance. Completed controls are disabled, stale roster
responses are ignored, and parent aggregate reads use the scoped summary endpoint.
Legacy API field names such as `totalDays` remain compatible, but count attendance
records/periods; the UI labels these as sessions. Existing summary rate semantics
(individual late=present; aggregate late=0.8) are retained.

Development-only demo storage still uses its existing fixtures. Its record key
includes tenant/session/student. It does not claim PostgreSQL atomicity.

## Verification and future rollout

Run `node scripts/test-identity-postgres.mjs --attendance` for migration plus
Attendance suites; the default runner includes both in the complete identity,
academic, student, gradebook and RBAC regressions. Each run creates a new local
PostgreSQL 17 container, randomized credentials and loopback port, inherits no
deployment URLs, reuses no existing volume, and removes its container and volume.
Existing fixtures/migrations including 004/005 are authorized only there.

`npm run lint`, `npm run build`, `npm test`, existing security tests,
`npm audit --audit-level=high`, whitespace and generated-file checks are required.
`api/index.js` is generated by the official build only.

For a separately authorized future database review, the read-only CLI is
`scripts/preflight-attendance-integrity.ts` (explicit DIRECT_DATABASE_URL only).
It reports total/unlinked/unique-backfillable/unmatched/ambiguous counts,
duplicate-session/student groups, invalid linked references, nullability and
constraint definitions. `--verify` checks the 005 history, unique constraint,
composite tenant FK, removal of the old constraint and legacy index. These CLI
paths are tested solely against isolated fixtures; no Production report exists.

Production requires reviewed preflight results, backup/reconciliation of
ambiguous/duplicate/inconsistent history, an authorized maintenance window for
DDL table locks, and coordinated migration/application rollout. Old application
versions retain unsafe day-based lookups and must not continue writing after 005.
The existing four-migration workflow remains unchanged and intentionally rejects
005. The dedicated, manual rollout contract and recovery plan are documented in
[`attendance-005-production-rollout.md`](attendance-005-production-rollout.md).
