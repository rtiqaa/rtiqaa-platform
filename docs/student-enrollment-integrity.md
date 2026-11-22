# Student enrollment integrity

Registration and core student profile/placement changes use the existing PostgreSQL
identity transaction. No schema or migration changes are needed. Migration 004 is
not part of this change, and application builds do not run migrations.

## One connection and one commit

`PostgresIdentityRepository.transaction()` supplies a repository and a query-only
`IdentityConnection` (`Pick<PoolClient, "query">`). The identity facade passes that
capability to student orchestration and binds the tenant and actor locally to the
transaction. Nested identity operations reuse the physical connection without
another `BEGIN` or an independent commit.

The capability and repository methods expire when their callback settles, before
commit/rollback and client release. Capturing them cannot use the released client.
SIS helpers accept that capability and never own a connection or transaction.

POST checks classroom/year references, then writes the universal user, organization
membership, StudentRecord and optional initial StudentEnrollment in that transaction.
A failure rolls back every write; there are no compensating deletes. No response
is sent before commit.

A classroom requires an explicitly selected school year or the tenant's current
PostgreSQL year. Missing/foreign references reject the entire registration. Empty
form selections mean placement later or the current year. A year without a classroom
is rejected; omitting both permits an unplaced student with durable SIS and membership.
An existing global identity without school membership receives the established
invitation (`202`); no SIS record or enrollment is created.

## Tenant and placement invariants

References and reads use explicit organization predicates. New enrollment requires
an active universal account and ACTIVE STUDENT membership in this school, independent
of primary-school/global-role fields. User/member rows are locked during placement;
classroom/year references stay locked until commit.

Profile updates keep SIS, contextual membership classroom/student number and
enrollment placement in the same transaction. The selected/current year's enrollment
is updated or created. Other ACTIVE enrollments become TRANSFERRED without changing
their historical classrooms. Clearing placement clears the membership classroom and
transfers active enrollments. Historical rows remain readable but are not current placement.

Core lifecycle state and batch promotion also use durable SIS/enrollment storage,
so these routes cannot update memory while directory/detail/dossier read PostgreSQL.
A duplicate student/year rejects the entire PostgreSQL promotion batch. Universal
fullName/phone fields remain protected in the SIS profile endpoint. Completing an
invited account's SIS record requires real required demographic/contact fields.

Nationality is explicitly NULL when absent, overriding the existing schema default
without changing schema. The student form/display do not invent nationality. DATE
fields retain YYYY-MM-DD; timestamps retain ISO format.

## Expected API failures

- `400 NATIONAL_ID_EXISTS`: national ID already used in this organization.
- `409 ENROLLMENT_EXISTS`: student already enrolled for this organization's year.
- `400 EMAIL_EXISTS`: existing school membership or concurrent identity creation conflict.
- `400 INVALID_CLASSROOM` / `INVALID_ACADEMIC_YEAR`: missing or foreign placement reference.
- `400 INVALID_DATE` / `INVALID_STUDENT_RECORD`: malformed PostgreSQL input.
- `400 STUDENT_RECORD_REQUIRED`: incomplete SIS data for an account without a record.
- `404 STUDENT_NOT_FOUND`: no contextual student identity in this tenant.

Constraints `uq_student_records_org_national_id` and `uq_enrollments_student_year`
remain the final authority, including concurrent writes. The same national ID can
exist in different organizations. Infrastructure failures remain server errors.

## Checks and remaining scope

Run `npm run lint`, `npm run build`, `npm test` and
`node scripts/test-identity-postgres.mjs`. The PostgreSQL runner creates/removes its
own named loopback database and runs real identity, academic, course and student
regressions without deployment credentials. Fixtures use the existing schema plus
migrations 002/003 only. Build regenerates tracked `api/index.js`.

The lifecycle follow-up makes admission, lifecycle, placement and promotion events
and enrollment snapshots durable within the same core transaction. Dossier reads
that history, suspended reactivation safely resumes an annual enrollment, and the
profile UI sends only school fields. See student-lifecycle-integrity.md for the
state rules, explicit placement requirements and history contract.

Behavior/parent features and non-placement profile audit retain legacy stores.
Absent aggregate statistics remain unavailable in the UI. The memory adapter is
for development and does not provide PostgreSQL atomicity. Invitation acceptance
still does not create SIS data. The attendance roster uses contextual membership
classroom; its legacy session counter may differ from that roster. No attendance
or general authentication logic is changed.

The documented trusted backend connection contract remains in effect; no RLS
policies/grants or production configuration are altered.
