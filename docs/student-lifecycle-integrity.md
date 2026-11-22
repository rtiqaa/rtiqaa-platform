# Student lifecycle integrity

This slice uses the existing schema, identity transaction capability and trusted
backend connection. No migration, schema, RLS, general identity or production
configuration changes are needed.

## Separate state meanings

StudentRecord.status describes school lifecycle. Organization membership status
gates school access. Contextual identity activity combines global users.is_active
with membership ACTIVE. Lifecycle operations never change global account activity
or a membership in another school, including teacher/admin memberships.

| SIS status | School membership | Enrollment and contextual classroom |
| --- | --- | --- |
| ACTIVE | ACTIVE | Zero deliberately unplaced, or one valid ACTIVE annual enrollment |
| PROBATION | ACTIVE | Preserve the student's enrollment; probation is not withdrawal |
| SUSPENDED | SUSPENDED | Suspend ACTIVE enrollment; remember classroom for a safe resume |
| WITHDRAWN | SUSPENDED | Clear classroom; close ACTIVE/SUSPENDED enrollment as TRANSFERRED |
| TRANSFERRED | SUSPENDED | Clear classroom; close ACTIVE/SUSPENDED enrollment as TRANSFERRED |
| GRADUATED | SUSPENDED | Clear classroom; close ACTIVE/SUSPENDED enrollment as GRADUATED |

Enrollment has no WITHDRAWN enum value. Its TRANSFERRED value closes placement;
the distinct withdrawal meaning remains in SIS and durable lifecycle events.
Existing closed annual rows and original enrolled_at dates are retained.

## Reactivation and placement

An already ACTIVE/PROBATION student keeps a single valid existing enrollment on a
status-only change, including after the current-year configuration rolls forward.
This operation does not promote the student into a new year.

SUSPENDED reactivation without explicit placement restores one remembered valid
current-year annual row. If a valid classroom is remembered but enrollment history
is absent, a single configured current year permits creating the missing placement.
Stale, missing or ambiguous placement returns 409 PLACEMENT_REQUIRED before writes.

The transition API accepts optional classroomId and academicYearId for ACTIVE or
PROBATION. Explicit classroomId:null deliberately activates without placement.
A terminal student with closed placement history needs an explicit new placement
or that explicit unplaced choice. An explicit class/year must belong to this school;
omitted year retains the existing default-current-year selection contract.

Activation rejects globally disabled accounts and pending/invited memberships;
this endpoint cannot approve invitation consent. Existing real SIS data is required.
The UI supplies explicit placement choices and displays actionable domain errors.

Profile classroom changes require SIS ACTIVE/PROBATION, ACTIVE membership and an
active global account. Profile edits cannot implicitly reactivate a suspended or
terminal student. Promotion uses the same placement rules, preserves PROBATION,
closes prior annual placement as GRADUATED and fails the whole batch on duplicate
target enrollment or another tenant's student.

## Atomic history without another annual row

The existing unique organization/student/year key permits only one canonical annual
enrollment. Same-year transfers update that row rather than creating a duplicate.
Before/after snapshots in audit_logs.details retain exact enrollment id, classroom,
year and status, school membership/classroom and SIS status. Each snapshot links to
an event in student_lifecycle_events. Dossier placementHistory and lifecycleHistory
read these durable rows; the UI shows prior/current classroom history.

Admission, lifecycle, profile placement and promotion write history inside the same
query-only identity transaction as their state changes. User/member/SIS/enrollment
locks serialize mutations. Reference SHARE locks prevent tenant reference changes
before commit. A late event/audit failure rolls back state and history together;
there are no compensating deletes and no second independent transaction.

Application guards prevent a second ACTIVE enrollment across years while the
existing unique key prevents duplicates within a year. Batch students are locked
in sorted order. Event/audit clock_timestamp() follows actual serialized write order.

## Checks and limits

Run npm run lint, npm run build, npm test, node scripts/test-identity-postgres.mjs,
npm audit --audit-level=high and git diff --check. The runner includes real lifecycle
regressions in a disposable named loopback PostgreSQL database, using existing
schema/migrations 002/003 only. Build regenerates tracked api/index.js.

There is no new database-wide cross-year ACTIVE uniqueness constraint: direct SQL
and unrelated legacy memory writers do not receive the application lock guarantees.
The low-level enrollment patch helper remains internal; supported API paths use the
lifecycle/placement orchestration. Existing lost memory history cannot be backfilled.
The development memory adapter retains legacy behavior and is not the PostgreSQL
atomicity guarantee. Behavior/parent features and non-placement profile audit remain
outside this slice. Invitation acceptance still does not automatically create SIS.
The existing attendance session counter can differ from its membership-based roster;
attendance implementation is unchanged.
