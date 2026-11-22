# RBAC Integrity Audit

PR #43 starts from main `55cff63e027e46fd8c3e8597a2685093866236ab`.
This follow-up starts at `cc6bf044da7ebca5a5f6a11802b596deb2f8e1be`.
Scope is RBAC core, Assignments and Notifications only. Dashboard, Library,
Attendance, AI, general Auth, schema and migrations are unchanged.

## Authorization

The existing Auth middleware reconstructs organization context from current
membership, not a token's claimed school role. RBAC additionally checks the active
account, ACTIVE matching membership and active organization at the mutation
boundary. Global SUPER_ADMIN can select an active school without school membership.

A TEACHER's authority is either the course's current primary teacher relation or
an ACTIVE durable secondary assignment matching course, subject, classroom and
term academic year. Every academic reference must belong to the same organization.
Inactive, missing, revoked or mismatched grants provide no authority. The legacy
development adapter grants teaching scope from the current course owner only.

Actor, course/reference and selected secondary grant locks remain held through the
mutation. A committed revocation/reassignment is observed on the next request;
an already authorized in-flight mutation finishes before a conflicting revocation
can commit. No creator-based continuing privilege or permission cache is used.

## Assignments

`getSubmissionGradingScope` resolves submission, assignment and course in one
tenant-filtered PostgreSQL lookup, accepting the current transaction's query-only
connection. Grading rechecks authority and the locked assignment maximum, then
writes through that same connection. Course retargeting during the operation is
rejected. Admins and global SUPER_ADMIN retain authorized grading.

Scores must be finite JSON numbers, nonnegative, within the assignment maximum
and representable without rounding by NUMERIC(5,2). Maximums must be positive,
at most 999.99, with at most two decimal places. Invalid input cannot alter the
stored score, feedback or grading timestamp.

Creation checks authorization in its write transaction. Student submit checks
active account, ACTIVE STUDENT membership, SIS ACTIVE/PROBATION and ACTIVE matching
classroom/year enrollment under the existing lifecycle lock order. Student reads
use the same durable eligibility conditions. They do not use users' primary
organization as school eligibility. Parents and unsupported roles cannot enumerate
staff assignment/submission views.

## Notifications

Teachers must select an assigned classroom and may target STUDENT only. Omitted
role defaults to STUDENT; omitted classroom never becomes school-wide broadcast.
Admins retain legitimate school-wide broadcasts and optional filters. A classroom
from another tenant is rejected for every role.

Authorization locks remain held through dispatch. Recipient IDs come from active
accounts and ACTIVE memberships in the selected tenant/classroom. The route never
accepts client recipient lists. A small NotificationService integration uses this
server-resolved list without repeating legacy recipient-scope reads. Input and
permission refusals happen before any notification creation or delivery.

Storage/read state and multi-channel delivery remain in the legacy service. This
slice does not claim PostgreSQL notification durability or rollback of external
provider/partial delivery failures. A transactional outbox and durable secondary
assignment management remain separate workstreams.

## Verification

`test/rbac_integrity_postgres.test.ts` uses existing disposable loopback PostgreSQL
HTTP fixtures. It covers primary/secondary grants, invalid grant/account/membership
states, references and tenants, grading bounds/admins, immediate revocation,
scoped broadcasts and unchanged state after rejection. A real concurrent revocation
test proves the grant lock survives until the grading transaction commits; a valid
student submit tests durable read-after-write when the primary organization differs.
The official runner includes it; `--rbac` selects it alone.

Required checks: `npm run lint`, `npm run build`, `npm test`,
`node scripts/test-identity-postgres.mjs`, its `--rbac` variant,
`npm audit --audit-level=high`, existing security tests and `git diff --check`.
Build regenerates tracked `api/index.js`; after commit,
`git diff --exit-code -- api/index.js` must pass.

Existing PostgreSQL fixtures apply schema and identity 002/003 to fresh test
databases. A pre-existing migration-runner regression additionally executes 004
in another disposable database. The user explicitly permits these existing
fixtures/migrations only inside fresh isolated test databases discarded afterward.
The runner creates a new local container without existing database mounts and
removes deployment connection URLs from its test environment. Cleanup deletes the
test container and its anonymous database volume. No migration file
is changed; shared databases and Production are never used. PR state changes,
merges and deployments are outside this work.
