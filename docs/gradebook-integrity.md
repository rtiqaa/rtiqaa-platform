# Gradebook integrity

The PostgreSQL gradebook uses the existing `assessments`, `assessment_grades`,
`courses`, `teacher_assignments`, student SIS/enrollment, assignment/submission and
`audit_logs` tables. No schema change or migration is required. The implementation
does not change Student Lifecycle, identity, attendance or parent/assignment CRUD.

## Persistence and transactions

`gradebookPersistence` owns the durable assessment CRUD, assessment roster,
batch grading, course matrix, CSV source and student performance reads.
Routes select it whenever PostgreSQL is configured. A database error never falls
back to legacy memory. Production without a configured pool fails closed.

Each composite operation uses one `withTenantClient` transaction and one connection,
with explicit organization predicates in addition to the existing tenant context/RLS.
Mutation audit records are mandatory writes in the same transaction. A failed
validation, grade write or audit write rolls back the complete operation; there are
no compensating deletes or independently committed subtransactions.

Batch grading validates every row before writing, locks student identity/membership,
SIS and enrollment in the lifecycle lock order and sorts student IDs. It locks the
assessment against concurrent closing/deletion and preserves the course/reference
and authorization checks until commit. Concurrent grade batches are serialized per
assessment. The existing unique `(organization_id, assessment_id, student_id)` key
supports safe upsert: regrading keeps the grade ID and replaces score and grading
actor/time. An omitted feedback field preserves the previous note; an explicit empty
value clears it. A student repeated in one batch is rejected rather than silently
overwritten. There is no optimistic version conflict feature; the last serialized
valid regrade wins.

## Authorization and eligibility

School staff/student/parent permissions require an active global account and the
matching active organization membership. A global SUPER_ADMIN retains the existing
ability to select an active school without its own school membership.

ORG_ADMIN and SUPER_ADMIN manage the selected school's gradebook. TEACHER permissions
come from the current durable course `teacher_id` or an exact ACTIVE durable
`teacher_assignments` row matching its course, subject, classroom and academic year.
`createdBy` never grants continuing authority after reassignment.

A grading student must have all of:

- An active global account and ACTIVE STUDENT membership in this organization.
- A StudentRecord in ACTIVE or PROBATION.
- Membership classroom equal to the course classroom.
- An ACTIVE enrollment in that classroom and the course term's academic year.

SUSPENDED, WITHDRAWN, TRANSFERRED and GRADUATED students are excluded from the active
roster. So are missing/invited/pending/revoked memberships, unplaced students and
students in another classroom or year. The academic year need not be the current
configuration year: an existing course retains its own term/year.

Assessment references must match the same tenant's course, including subject,
classroom, term and academic year. Existing assessment references that conflict
with a subsequently changed course are rejected for grading and roster use.
An existing assessment cannot be retargeted to another course; stored grade scope
and maximum cannot change after grades exist. Ungraded mismatches can be normalized
by an authorized edit; correcting a previously graded mismatch requires a separate
approved academic-history repair workflow. Legacy nullable references inherit the
course and may be filled without changing their effective scope.

Student views are self-only; a query parameter cannot switch a student's target.
Parent reads require a durable parent/student link in this tenant. Teachers see only
their authorized course portions of a student's performance. Historical recorded
work remains available to authorized readers after placement/lifecycle changes,
without adding unrelated school courses or pending work from a former placement.

## Scores and assessment state

Scores must be JSON numbers, finite, between zero and the assessment maximum, with
at most two decimal places. Strings, null, booleans, NaN/Infinity, negative/oversized
scores and values requiring PostgreSQL rounding are rejected with 4xx. Maximum
scores are positive and fit NUMERIC(6,2); weights fit 0–100 and two decimal places.
No score is clamped or silently converted to zero.

Only PUBLISHED assessments accept ordinary grade writes. DRAFT is preparation;
students/parents see PUBLISHED or CLOSED only. CLOSED and ARCHIVED block ordinary
grade/metadata changes and deletion. Reopening is an explicit status-only PATCH
to DRAFT or PUBLISHED by ORG_ADMIN/SUPER_ADMIN; teachers cannot reopen them.
Server errors distinguish domain refusals from unexpected failures.

The matrix and performance retain the existing points calculation:
`100 * sum(graded scores) / sum(maximums of graded items)`. Pending work is counted
but excluded from that denominator. Durable assignments/submissions are included.
`weightPercentage` remains metadata; this slice does not introduce a weighted GPA
policy. Hidden draft/archived assessments do not affect the displayed calculation.

## Checks and remaining boundaries

The PostgreSQL runner uses a new disposable loopback container, existing schema
and migrations 002/003 only. Run `node scripts/test-identity-postgres.mjs` for all
suites or append `--gradebook` for this slice. Also run `npm run lint`, `npm run build`,
`npm test`, `npm audit --audit-level=high` and `git diff --check`. The standard build
regenerates tracked `api/index.js`.

Teacher-assignment and parent-link management still uses legacy memory CRUD in other
routes. Memory-only secondary assignments/links do not grant PostgreSQL gradebook
permissions; durable management of those features is a separate slice. The
parent Gradebook UI does not yet select a linked child explicitly; its target-less
request fails safely rather than returning school-wide data. A permitted parent
can use the existing API with an explicit durable linked-child `studentId`.
Legacy assessment/grade history is not backfilled by this change. The development memory
adapter remains available without PostgreSQL and cannot provide its transactional
durability guarantees. No production database or deployment operation is involved.
