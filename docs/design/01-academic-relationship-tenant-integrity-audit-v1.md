# Academic Relationship & Tenant Integrity Audit V1

- **Repository:** `rtiqaa/rtiqaa-platform`
- **Source branch:** `main`
- **Source commit inspected:** `064834b3dacb464c97eb0c679cdad580569c6e0c`
- **Audit branch:** `docs/academic-architecture-baseline-v1`
- **Scope:** read-only source, SQL schema, route, persistence, and test inspection
- **Status:** source audit; no application/schema/production changes; tests were inspected, not executed

> This audit distinguishes database-enforced invariants from checks implemented only in application code. A passing route test does not prove that a direct SQL write or a different persistence path is equally protected.

## 1. Executive assessment

The repository has meaningful tenant-aware application controls: academic routes require an authenticated organization context; most academic reads and writes pass an explicit organization ID; selected persistence operations validate referenced records in that organization; PostgreSQL transactions set `app.current_tenant_id`; and the schema enables Row-Level Security (RLS) on the academic tables inspected.

However, **tenant ownership is not consistently enforced by relational constraints**. Most academic foreign keys reference a globally unique row ID without including `organization_id` in the foreign key. Consequently, the database schema itself does not express the invariant that both sides of a relationship belong to the same tenant. Application validation currently carries much of that burden. This is a material integrity gap for defense in depth, especially for future routes, background jobs, imports, and direct SQL operations.

There is also a separate history-retention concern: multiple academic and learner-history tables use `ON DELETE CASCADE`, while application-level delete guards cover only selected paths and selected record types. The schema's RLS declarations use `ENABLE ROW LEVEL SECURITY`; the inspected schema does not issue `FORCE ROW LEVEL SECURITY`. Table owners can therefore bypass ordinary RLS enforcement unless the runtime role is deliberately separated from ownership and/or policies are forced.

**Decision:** do not begin a broad migration immediately. First close the evidence gaps, define the production database role model, add adversarial database-level tests, and then implement tenant-safe composite constraints in small, reversible migrations.

## 2. Evidence inspected

### Database and persistence
- `src/db/schema.sql` (1,157 lines)
- `src/db/postgres.ts` — `withTenantClient` transaction and tenant session context
- `server/platform/academicPersistence.ts`
- `server/platform/academicCalendarPersistence.ts`
- `server/platform/types.ts`

### Routes
- `server/platform/routes/academicRoutes.ts`
- `server/platform/routes/academicYearsRoutes.ts`
- `server/platform/routes/academicTermsRoutes.ts`
- `server/platform/routes/academicGradeLevelsRoutes.ts`
- `server/platform/routes/academicClassroomsRoutes.ts`
- `server/platform/routes/academicSubjectsRoutes.ts`
- `server/platform/routes/academicEnrollmentsRoutes.ts`
- `server/platform/routes/academicTeacherAssignmentsRoutes.ts`

### Tests inspected (not run)
- `test/academic_calendar_postgres_integrity.test.ts`
- `test/academic_enrollments_postgres_regression.test.ts`
- `test/academic_structure_integrity.test.ts`
- `test/academic_structure_persistence.test.ts`
- `test/academic_persistence.test.ts`
- `test/academic_year_term_hardening.test.ts`
- `test/course_teacher_integrity_postgres.test.ts`
- `test/student_enrollment_postgres.test.ts`
- `test/parent_student_integrity_postgres.test.ts`

The package test command is `tsx --test --test-concurrency=1 test/*.test.ts`. Some PostgreSQL integration tests are explicitly skipped when `RTIQA_IDENTITY_TEST_DATABASE_URL` is not configured. This audit did not execute the suite or connect to a database.

## 3. Academic table and relationship inventory

The following is the academic/SIS relationship set identified in the schema. “FK tenant-safe” means the FK itself includes the tenant key (for example, `(organization_id, grade_level_id)` references a matching unique key on the parent). The inspected relationships generally do **not** meet that definition.

| Child table | Relationship / FK | Delete action | Tenant-safe FK? |
| --- | --- | --- | --- |
| `academic_years` | organization | CASCADE | Parent ownership only |
| `terms` | organization; academic year | CASCADE; CASCADE | No: year FK is ID-only |
| `grade_levels` | organization | CASCADE | Parent ownership only |
| `classrooms` | organization; grade level | CASCADE; CASCADE | No: grade FK is ID-only |
| `subjects` | organization | CASCADE | Parent ownership only |
| `courses` | organization; subject; term; teacher user; classroom | CASCADE; RESTRICT; RESTRICT; RESTRICT; RESTRICT | No: all entity FKs are ID-only |
| `teacher_assignments` | organization; teacher; course; subject; classroom; academic year | CASCADE; CASCADE; CASCADE; CASCADE; CASCADE; SET NULL | No |
| `student_enrollments` | organization; student; classroom; academic year | CASCADE; CASCADE; CASCADE; CASCADE | No |
| `parent_student_links` | organization; parent; student | CASCADE; CASCADE; CASCADE | No |
| `student_records` | organization; student | CASCADE; CASCADE | No |
| `student_behavior_records` | organization; student; recorder | CASCADE; CASCADE; CASCADE | No |
| `student_lifecycle_events` | organization; student; actor | CASCADE; CASCADE; CASCADE | No |
| `lessons` | organization; course | CASCADE; CASCADE | No |
| `assignments` | organization; course | CASCADE; CASCADE | No |
| `submissions` | organization; assignment; student | CASCADE; CASCADE; CASCADE | No |
| `attendance_sessions` | organization; classroom; course; opener | CASCADE; CASCADE; SET NULL; CASCADE | No |
| `attendance_records` | organization; session; course; classroom; student; recorder | CASCADE; SET NULL; SET NULL; CASCADE; CASCADE; SET NULL | No |
| `assessments` | organization; course; subject; classroom; term; year; creator | CASCADE; CASCADE; CASCADE; CASCADE; CASCADE; SET NULL; SET NULL | No |
| `assessment_grades` | organization; assessment; student; grader | CASCADE; CASCADE; CASCADE; SET NULL | No |
| `curriculum_units` | organization; course | CASCADE; CASCADE | No |
| `library_resources` | organization; subject; grade; course; unit; lesson; storage object; uploader | CASCADE; SET NULL for optional links; CASCADE for uploader | No |
| `resource_activities` | organization; resource; user; course; lesson | CASCADE; CASCADE; CASCADE; SET NULL; SET NULL | No |
| `student_profiles` | organization; grade; classroom; claimed user | CASCADE; SET NULL; SET NULL; SET NULL | No |
| `parent_link_tokens` | organization; student profile; used-by user | CASCADE; CASCADE; SET NULL | No |

Notes:
- The table inventory includes the main academic, SIS, attendance, assessment, curriculum, and learning-resource relationships identified in the reviewed schema. It is not a complete inventory of every non-academic table in the database.
- `organization_id` being a foreign key to `organizations` proves that the tenant exists; it does not prove that every other referenced row belongs to that same tenant.
- Several unique constraints are tenant-scoped (for example, subject code and student/year enrollment uniqueness), but uniqueness does not replace tenant-safe foreign keys.
- `student_profiles` and `parent_link_tokens` appear later in the schema and are included because they hold institutional learner/guardian relationships.

## 4. Tenant integrity findings

### TIA-01 — Missing composite tenant foreign keys
**Severity: High (P1; integrity boundary)**

Examples in the current schema:
- `terms(academic_year_id)` references `academic_years(id)`, not `(organization_id, academic_year_id)`.
- `classrooms(grade_level_id)` references `grade_levels(id)` only.
- `courses` references subject, term, teacher, and classroom by ID only.
- `student_enrollments` references student, classroom, and year by ID only.
- `teacher_assignments`, parent links, assessments, grades, attendance, lessons, submissions, and resources follow the same general pattern.

Some persistence functions explicitly check tenant ownership before writing. For example, course creation checks subject, term, and classroom under the supplied organization; classroom creation checks the grade; enrollment routes check student and classroom and the persistence flow checks the academic year; teacher-assignment normalization checks teacher membership and related academic references.

Those checks are valuable but are not a substitute for database constraints. A future write path, import, script, job, or direct SQL statement can create a cross-tenant relationship if it knows a valid foreign row ID and the database only checks that the ID exists.

**Required invariant:** each tenant-owned child row must only reference parent rows with the same `organization_id`. Enforce this in PostgreSQL using tenant-scoped unique keys and composite foreign keys, in addition to application validation.

### TIA-02 — RLS is enabled but not forced
**Severity: High (P1; depends on runtime role)**

The schema enables RLS on academic tables including years, terms, grades, classrooms, subjects, courses, teacher assignments, enrollments, parent links, student records, behavior/lifecycle, attendance, assessments, grades, curriculum units, and library resources. The reviewed SQL uses `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`; no corresponding `ALTER TABLE ... FORCE ROW LEVEL SECURITY` was found in the inspected schema.

PostgreSQL table owners normally bypass RLS unless row security is forced. Superusers and roles with `BYPASSRLS` also bypass it. Therefore, RLS is only a reliable defense if the deployed application connection uses a least-privilege non-owner role without `BYPASSRLS`, and tenant context is set transaction-locally as intended.

The `withTenantClient` helper starts a transaction and sets `app.current_tenant_id` using transaction-local `set_config(..., true)`, which is the correct general pattern for pooled connections. The deployment role and ownership configuration were not inspected, so effective RLS enforcement in production remains **unverified**.

### TIA-03 — Tenant checks differ by relationship and write path
**Severity: Medium–High (P1)**

- Academic routes are mounted behind `requireAuth` and an organization-context guard. The guard rejects requests without an organization, with mismatched user/organization context, or with pending/guest membership.
- Year and term routes pass the active organization to reads and writes; term creation/update resolves its academic year within that organization.
- Classroom routes validate the referenced grade within the active organization.
- Enrollment creation validates student and classroom in the active organization; the PostgreSQL persistence path must also validate the year and duplicate state transactionally.
- Teacher-assignment persistence validates active teaching membership and verifies subject/classroom/year or course-derived values.
- Course persistence validates the subject, term, classroom, and teacher eligibility before insert.
- These protections are spread across route and persistence layers. They need a single contract test per relationship, including the direct persistence boundary and raw database boundary.

### TIA-04 — RLS policy exceptions need explicit review
**Severity: Medium (P2)**

The `organizations` policy permits access when `app.current_tenant_id` is empty (global/unbound resolution mode). The `invitations` policy also allows unbound mode. The `organization_memberships` policy permits rows for the current user in addition to the current tenant. These may be intentional for identity resolution, invitation acceptance, or membership switching, but they are broader than a strict tenant-only policy and need dedicated, narrowly scoped tests and role review.

Do not remove these exceptions blindly: first identify the identity/bootstrap workflows that require them, then isolate those workflows behind narrowly privileged database functions or a separate connection role if appropriate.

## 5. Route → authorization → validation → persistence matrix

| Route group | Read access | Write access | Validation / persistence evidence | Audit conclusion |
| --- | --- | --- | --- | --- |
| `/academic/years` | Authenticated active organization context | ORG_ADMIN / SUPER_ADMIN for mutations | Org-scoped persistence; date-order validation; delete checks for terms and enrollments | Good app scoping; DB tenant FK gap remains |
| `/academic/terms` | Authenticated active organization context | ORG_ADMIN / SUPER_ADMIN | Year resolved within org; term dates checked against year; delete checks courses and assessments | Good app scoping; parent FK is not tenant-safe |
| `/academic/grades` | Authenticated active organization context | ORG_ADMIN / SUPER_ADMIN | Org-scoped persistence; route-level dependency checks before deletion | Verify direct persistence and database cascade paths |
| `/academic/classrooms` | Authenticated active organization context | ORG_ADMIN / SUPER_ADMIN | Grade ownership checked; delete route checks linked courses/enrollments/assessments | Persistence delete itself issues tenant-scoped DELETE; historical protections are not fully DB-enforced |
| `/academic/subjects` | Authenticated active organization context | ORG_ADMIN / SUPER_ADMIN | Org-scoped reads/writes; delete route checks course/assessment dependencies | Assignment and assessment FKs can cascade if delete reaches DB outside guarded path |
| `/academic/teacher-assignments` | ORG_ADMIN / SUPER_ADMIN / TEACHER; teacher is forced to own ID | ORG_ADMIN / SUPER_ADMIN | Persistence checks active membership, subject/classroom/year or course consistency, role/status/hours | Stronger validation; direct DB cross-tenant relation remains possible |
| `/academic/enrollments` | Authenticated context; student self, parent-child scope, teacher classroom scope | ORG_ADMIN / SUPER_ADMIN | Student and classroom validated; year and duplicate enrollment handled in transaction; delete removes enrollment row | API cross-tenant cases covered by regression test; raw DB relationship remains unprotected |
| `/academic/parent-links` | Mounted under academic tenant guard; route-specific parent/child checks | Admin-controlled mutations (route-specific) | Dedicated PostgreSQL parent/student integrity tests exist | Review route file and DB composite constraints in implementation phase |

**Authorization note:** the root academic router requires authentication and rejects missing or mismatched organization context before mounting child routers. Route-level role checks are present for the inspected mutation endpoints. This does not prove every non-academic or alternate API path uses the same guard.

## 6. Deletion and historical-retention risks

### DLR-01 — Academic calendar
- SQL defines `terms.academic_year_id` with `ON DELETE CASCADE`.
- `academicCalendarPersistence.deleteAcademicYear` locks the year and rejects deletion when terms or student enrollments exist.
- `deleteTerm` locks the term and rejects deletion when courses or assessments exist.
- PostgreSQL tests cover these application-level guards and invalid date boundaries.
- The database itself still permits cascade semantics if a privileged/direct SQL delete bypasses the application method. Assessments use a cascading term FK; course references use RESTRICT.

### DLR-02 — Grade/classroom and subject dependencies
- SQL defines `classrooms.grade_level_id` with `ON DELETE CASCADE`; deleting a grade directly can erase its classrooms.
- Courses RESTRICT deletion of referenced subject/term/classroom, but teacher assignments and assessments contain cascading references to subject/classroom/term.
- Route-level deletion guards exist for selected dependencies. The persistence methods for classroom/subject perform tenant-scoped DELETE statements; they do not independently reproduce every route-level historical precondition.
- Route tests for several deletion cases use the in-memory adapter or mocked persistence, so they do not prove the full PostgreSQL cascade graph is blocked.

### DLR-03 — Learner identity and official history
- Student enrollments, student records, behavior records, lifecycle events, parent links, assessment grades, submissions, and attendance records contain cascading references to users and/or organizations.
- Deleting a student user or organization can therefore remove institutional records and historical evidence.
- Enrollment DELETE is a hard delete. This may be appropriate for an erroneous draft registration, but it is not an adequate default for an official historical enrollment. Prefer status transitions (withdrawn/transferred/cancelled) plus an audit event, with hard deletion restricted to explicitly permitted cleanup.
- Behavior/lifecycle rows are not immutable at the schema level and their user/actor FKs cascade. Retention, legal hold, correction, and anonymization policy must be defined separately.

### DLR-04 — Course, assignment, and assessment history
- Lessons, assignments, curriculum units, and assessments cascade from courses.
- Submissions cascade from assignments and users; assessment grades cascade from assessments and students.
- Assessment metadata includes a nullable academic-year FK with `ON DELETE SET NULL`, while term/subject/classroom/course references include cascading behavior.
- These rules are unsafe as a universal retention policy for official grades, submitted work, transcripts, or evidence of completion.

**Recommendation:** use soft-retirement/archive states for academic structures; preserve official results and learner events through immutable or append-only records; use restrictive FKs for official history; and perform any legally required erasure through a separately authorized, audited retention workflow. Do not globally replace every CASCADE with RESTRICT without a dependency and operational review.

## 7. Existing test coverage mapped to AC-T01–AC-T12

Status labels below describe source coverage only: **Partial**, **Gap**, or **Not applicable to current school model**. No test status here means “passed in this audit.”

| Baseline test | Existing evidence found | Coverage assessment | Missing proof |
| --- | --- | --- | --- |
| AC-T01 Cross-tenant relation injection | Enrollment regression tests reject foreign classroom/year via API; calendar tests reject cross-tenant year reference; parent/student and course-teacher tests exercise tenant/membership boundaries | **Partial** | Direct SQL inserts/updates for every FK must fail for foreign tenant rows; include teacher, parent, assessment, attendance, resource, lesson and submission relationships |
| AC-T02 School compatibility | Academic core, route runtime, structure persistence, enrollment, and calendar tests exist | **Partial** | Run the full PostgreSQL and memory suites on the current commit and verify critical school workflows end-to-end |
| AC-T03 Historical transfer | Enrollment update regression and student lifecycle PostgreSQL tests exist | **Partial** | Prove old placement, grades, attendance, and audit history remain available after transfer, unplacement, suspension, and account deactivation |
| AC-T04 Academic year deletion | Calendar PostgreSQL integrity test; structure deletion tests | **Partial** | Direct SQL delete/cascade tests for all academic parents and historical child tables; production-role behavior |
| AC-T05 Period hierarchy | Calendar tests cover year bounds, term bounds, and concurrent current-term selection | **Partial** | Explicit overlap policy and tests for overlapping sibling terms, concurrent boundary edits, and timezone/calendar semantics |
| AC-T06 University offering | No university offering domain in the reviewed academic model | **Not applicable to current school model** | Add only with the generic offering model; must not require school classroom/grade |
| AC-T07 Concurrent capacity | Classroom capacity test exists | **Gap for registration capacity** | Transactional last-seat race test for offerings/cohorts and waitlist behavior |
| AC-T08 Teacher assignment | Course-teacher integrity and teacher-assignment regression tests exist | **Partial** | Composite tenant FK proof, effective-date scope, concurrent membership revocation, and full assignment-to-offering constraints |
| AC-T09 Independent learner | Separate personal-learning tests exist in repository inventory | **Not audited here** | Verify personal learning remains available without organization membership and is not accidentally scoped by academic router |
| AC-T10 Adapter parity | Academic persistence and calendar memory/PostgreSQL tests exist | **Partial** | Shared contract suite for all operations, including error codes, delete semantics, tenant mismatch, and concurrency |
| AC-T11 Version immutability | Optional global reference/version fields exist in types | **Gap** | No reviewed proof of immutable catalogue/curriculum/program version enforcement |
| AC-T12 Local time | Academic dates are stored as SQL DATE and mapped as date-only values | **Partial** | Explicit IANA timezone policy and DST tests for scheduled instants; date-only fields must not be converted through server-local time |

### Test execution status
- Source files were inspected only.
- No local runtime, PostgreSQL/PGlite database, or CI run was started by this audit.
- Tests that require `RTIQA_IDENTITY_TEST_DATABASE_URL` may skip if the variable is absent.
- The next implementation phase must run the targeted tests in an isolated disposable database and record the exact command, environment, and result.

## 8. Required database-level test additions

Before adding composite constraints, create tests that prove the database rejects cross-tenant links even when application validation is bypassed. At minimum:

1. Tenant A term → Tenant B academic year.
2. Tenant A classroom → Tenant B grade level.
3. Tenant A course → Tenant B subject, term, classroom, and teacher.
4. Tenant A teacher assignment → Tenant B teacher/course/subject/classroom/year.
5. Tenant A enrollment → Tenant B student/classroom/year.
6. Tenant A parent link → Tenant B parent or student.
7. Tenant A assessment/grade → Tenant B course/student/assessment.
8. Tenant A attendance session/record → Tenant B classroom/course/student.
9. Tenant A lesson/assignment/submission → Tenant B course/assignment/student.
10. Tenant A curriculum/resource/activity → Tenant B course/unit/lesson/resource/user.

Also test:
- runtime database role is not table owner and does not have `BYPASSRLS`;
- tenant context is transaction-local and does not leak between pooled connections;
- missing tenant context denies tenant-bound reads and writes;
- cross-tenant deletes and updates cannot affect foreign rows;
- cascade behavior preserves all official academic evidence according to the retention policy.

## 9. Safe migration sequence (proposal only)

No migration is authorized or created by this audit. The following is the recommended sequence after the test gaps and production role model are confirmed.

### M0 — Inventory and preflight
- Query PostgreSQL catalogs for actual deployed FK definitions, constraints, indexes, table owners, grants, RLS flags, and policies.
- Detect orphaned and cross-tenant relationships using joins on both ID and `organization_id`.
- Produce counts and sample IDs without exporting personal data.
- Stop if any invalid relationship exists; remediate with an approved data-repair plan before adding constraints.

### M1 — Add tenant-scoped candidate keys
- Add unique constraints/indexes on parent `(organization_id, id)` where needed.
- Keep existing primary keys and API IDs unchanged.
- Use concurrent index creation where supported and operationally appropriate; account for PostgreSQL transaction restrictions.

### M2 — Add composite foreign keys as NOT VALID
- Add composite FKs on child `(organization_id, foreign_id)` to parent `(organization_id, id)`.
- Initially use `NOT VALID` where PostgreSQL supports it, so new writes are checked while historical rows are validated separately.
- Choose delete actions deliberately per relationship; do not inherit current CASCADE behavior automatically.

### M3 — Validate constraints
- Validate each FK after preflight confirms legacy data is clean.
- Add supporting indexes on child FK columns if missing.
- Verify query plans and write latency.

### M4 — Harden RLS/runtime roles
- Verify the application role is not owner and has no `BYPASSRLS`.
- Separate migration/owner credentials from runtime credentials.
- Evaluate `FORCE ROW LEVEL SECURITY` per table after testing bootstrap, identity resolution, migrations, and administrative operations.
- Narrow unbound/global policies only after mapping required workflows.

### M5 — History and deletion policy
- Replace destructive route semantics for official records with status transitions and audit events.
- Change FK delete actions only after dependency mapping, data preflight, and explicit retention rules.
- Add restore/rollback procedures and test them on a production-like copy.

### Rollback principles
- Prefer additive constraints and indexes first.
- Keep old application checks during rollout.
- If a new constraint causes unexpected failures, drop only the new constraint after confirming the exact name and deployment version; do not remove existing constraints or data.
- Never run cleanup DELETE/UPDATE statements as part of a schema migration without a reviewed, separately backed-up repair plan.
- Production migration requires a separate approval gate.

## 10. Prioritized engineering actions

| Priority | Action | Exit evidence |
| --- | --- | --- |
| P0 | Confirm actual production DB role, table ownership, RLS and grants | Catalog report proves runtime role cannot bypass intended tenant policies |
| P0 | Add direct-SQL cross-tenant FK regression tests | All relationship injection cases fail at the database boundary |
| P0 | Build schema relationship audit query and run against isolated production-like data | Zero unexplained cross-tenant links/orphans, or approved remediation list |
| P1 | Design composite FK set and delete-action policy | Reviewed relationship matrix and migration plan |
| P1 | Add memory/PostgreSQL contract tests for academic operations | Equivalent outcomes and error semantics |
| P1 | Close history deletion gaps for enrollments and learner records | Transfer/cancel/erase scenarios preserve required official history |
| P2 | Tighten global RLS exceptions and add pool-context leakage tests | Documented bootstrap model and regression coverage |

## 11. Final conclusion

The application layer already contains substantial tenant-scoped controls and relevant regression tests. The main weakness is not “no tenant isolation”; it is that the **database relationship model does not independently guarantee same-tenant references**, while RLS effectiveness depends on a runtime role configuration not proven by the inspected repository files. Historical retention is also uneven because cascade deletion remains present beneath selected route-level guards.

The next safe engineering task is a focused **tenant-safe relational constraints and test phase**, not a rewrite of the academic module and not an immediate production migration. Preserve the existing API and school workflows while adding database-level guarantees incrementally.

---
**Audit status:** source inspection complete for the listed files; test execution, production catalog inspection, database migration, and production verification are not claimed.
