# Academic Architecture Baseline V1 — Source Reality & Transition

- **Repository:** `rtiqaa/rtiqaa-platform`
- **Baseline branch:** `docs/academic-architecture-baseline-v1`
- **Source branch inspected:** `main`
- **Source commit inspected:** `064834b3dacb464c97eb0c679cdad580569c6e0c`
- **Status:** Engineering baseline / review artifact. This document changes no runtime behavior and authorizes no schema migration.
- **Purpose:** Separate verified current implementation from the intended global academic architecture, and define safe next engineering steps.

> This is a source inspection, not a production-readiness certification. A listed source file proves that code or a schema declaration exists; it does not prove every route, integration, deployment, or user journey works end to end.

## 1. Executive decision

Retain and evolve the existing academic implementation. Do not replace it wholesale. The current domain is school-shaped in several important relationships, while the repository's design documents already describe a broader target for schools, universities, training providers, and independent learners.

The engineering task is therefore a controlled domain evolution:
1. Preserve current school workflows and historical records.
2. Establish a shared academic foundation with institution-independent terminology.
3. Separate reusable academic definitions from institution-specific deliveries and learner registrations.
4. Add university and training capabilities as explicit domain extensions, not as overloaded classroom fields.
5. Keep personal learning independent of institutional membership.

No production schema changes, destructive cleanup, or merge are part of this baseline.

## 2. Evidence inspected

The following source files were inspected on `main` at the source commit above:

- `server/platform/types.ts`
- `server/platform/academicPersistence.ts`
- `server/platform/academicCalendarPersistence.ts`
- `server/platform/routes/academicRoutes.ts`
- `server/platform/routes/academicEnrollmentsRoutes.ts`
- `server/platform/routes/academicTeacherAssignmentsRoutes.ts`
- `src/platform/pages/AcademicStructurePage.tsx`
- `src/platform/pages/academic/academicDataLoaders.ts`
- `src/platform/pages/academic/useAcademicStructureData.ts`
- `src/platform/pages/academic/AcademicCalendarSection.tsx`
- `src/platform/pages/academic/AcademicGradesClassroomsSection.tsx`
- `src/db/schema.sql`
- `docs/design/02-institution-academics.md`
- `docs/design/09-data-model.md`
- `docs/design/README.md`

The current-state findings below refer to the implementation files and SQL schema. The target-state recommendations are aligned with, and do not supersede, the design intent already documented in `docs/design/02-institution-academics.md` and `docs/design/09-data-model.md`.

## 3. Verified current model

### 3.1 Current TypeScript domain types

The inspected `server/platform/types.ts` defines:

| Type | Observed shape / implication |
| --- | --- |
| `AcademicYear` | organization-scoped name, start/end dates, current flag |
| `Term` | organization-scoped and attached to an academic year |
| `GradeLevel` | organization-scoped name and sequence order |
| `Classroom` | organization-scoped and requires a `gradeLevelId` |
| `Subject` | organization-scoped name/code, with optional global reference/version fields |
| `Course` | requires subject, term, and classroom identifiers; teacher identifier is optional in the TypeScript type |
| `TeacherAssignment` | requires teacher, subject, and classroom; course/year are optional in the type |
| `StudentEnrollment` | requires student, classroom, and academic year; has enrollment status |

Important distinction: TypeScript optionality is not proof that the database, route validation, or every persistence adapter permits the same omission.

### 3.2 Current PostgreSQL schema

The inspected `src/db/schema.sql` contains these concrete constraints:

- `academic_years` belongs to an organization.
- `terms` belongs to an organization and an academic year.
- `grade_levels` belongs to an organization.
- `classrooms` requires a `grade_level_id`.
- `subjects` is organization-scoped and unique by organization + code.
- `courses` requires subject, term, teacher, and classroom foreign keys.
- `teacher_assignments` requires a classroom and subject; course and academic year are nullable.
- `student_enrollments` requires a classroom and academic year and has a unique organization + student + academic-year constraint.
- Several current foreign keys use cascading deletion. The academic calendar persistence code includes explicit checks before deleting an academic year with linked terms or enrollments; that application-level protection must be tested against all deletion paths and the deployed schema.

This means the current relational model is strongly oriented around a school class placement. A university offering or self-paced learning cohort cannot safely be represented by simply pretending it is a school classroom.

### 3.3 Current application behavior evidenced

- The academic UI has dedicated sections for calendar and grade/classroom management.
- Calendar persistence supports both PostgreSQL and an in-memory adapter.
- Academic-year creation validates date order; current-year selection uses a transaction-scoped advisory lock in PostgreSQL.
- Year-boundary updates check that existing terms remain inside the year.
- Academic enrollment routes validate the year against the active organization and detect duplicate student/year enrollment.
- Teacher assignment routes restrict writes to organization administrators and validate assignment-related errors in the persistence layer.
- Teacher reads are scoped to the authenticated teacher's own assignments in the inspected route.

These are useful foundations. They do not establish complete tenant isolation or full end-to-end correctness for every academic endpoint.

## 4. Current-state gaps and risks

| ID | Finding | Evidence / impact | Priority |
| --- | --- | --- | --- |
| ACB-01 | Classroom is structurally mandatory in core learning records | Course, enrollment, and teacher-assignment SQL relationships require classroom links | P0 |
| ACB-02 | Academic calendar is limited to year + term | Current types do not represent a generic hierarchy of period kinds, timezone, state, or parent-child periods | P0 |
| ACB-03 | School grade hierarchy is embedded in classroom | Classroom requires grade level; unsuitable as the universal unit for faculties, departments, programs, cohorts, and independent study | P0 |
| ACB-04 | Course definition and course delivery are conflated | Current Course combines subject, term, teacher, and classroom; reusable catalogue definition and scheduled offering are not cleanly separated | P0 |
| ACB-05 | Student enrollment is school-placement-shaped | Enrollment requires classroom and academic year; does not model registration in a university course offering | P0 |
| ACB-06 | Teacher assignment is classroom-shaped | Assignment requires classroom and subject even where course is optional | P1 |
| ACB-07 | Global subject/course support is not proven as a complete catalogue | Optional global reference/version fields exist in types, but complete catalogue governance, localization, provenance, and lifecycle were not verified | P1 |
| ACB-08 | Historical retention must be proven across delete paths | Schema contains cascading foreign keys; application checks exist for selected academic-year deletes | P0 |
| ACB-09 | Dual persistence adapters increase parity risk | Academic calendar uses PostgreSQL and memory paths; both need contract-equivalent tests | P1 |
| ACB-10 | Tenant integrity requires relationship-level verification | organization_id filters and tenant-aware clients are present in inspected code; composite FK/RLS coverage across every academic relation was not fully audited here | P0 |

### 4.1 Explicitly not concluded

This inspection did not establish that:
- every API endpoint has a tenant-isolation defect;
- every cascading foreign key is reachable through an exposed deletion route;
- the global subject fields are unused;
- no university or training functionality exists anywhere else in the repository;
- all current school journeys are broken;
- the application is or is not production-ready.

These questions require targeted repository-wide searches and executable tests.

## 5. Target domain boundaries

Use the following conceptual separation. These are target domain boundaries, not a claim that all entities already exist in code.

### 5.1 Shared academic foundation

- AcademicCalendar / AcademicPeriod: typed periods, hierarchy, dates, timezone, lifecycle state.
- AcademicCatalogue: subjects, catalogue courses, competencies, curriculum references, versioning and localization.
- LearningGroup: a generic cohort/section independent of physical rooms.
- Offering: a concrete delivery of a catalogue course or learning unit in a period, with capacity and lifecycle.
- TeachingAssignment: instructor-to-offering assignment with effective dates and role.
- LearnerRecord: institutional academic identity, optionally linked to a personal account.
- Enrollment / Registration: explicit registration against a learning placement or offering, with history.
- Assessment, grading policy, official result and transcript: versioned and auditable academic records.
- Schedule and resources: separate from course catalogue and cohort identity.

### 5.2 Education profiles

| Profile | Domain-specific concepts |
| --- | --- |
| School | stages/grades, sections, school-year placement, promotion, transfer |
| University | campuses, faculties, departments, programs, program versions, credit systems, prerequisites, course offerings, waitlists, graduation audit, transcript |
| Training | programs, cohorts/batches, skill outcomes, attendance/completion evidence, certificates |
| Independent learning | personal goals, pathways, progress and achievements owned by the learner; institutional membership is not required |

A physical room is a resource, not the definition of a class or cohort. A learner may be enrolled in multiple offerings without being placed into one school classroom.

## 6. Architectural invariants

All future academic work must preserve these invariants:

1. **Tenant boundary:** every institutional record and relationship is scoped to its owning organization; cross-tenant references must be rejected by application validation and database constraints where possible.
2. **Personal independence:** personal learning and account ownership do not require an organization, school, or university.
3. **Stable identity:** a personal account may link to multiple institutional learner records; institutional suspension does not disable the global personal account.
4. **History preservation:** transfer, withdrawal, re-enrollment, grade correction, program-version change, and closure must append or supersede auditable history rather than erase prior official facts.
5. **Version pinning:** published curricula, program requirements, grading policies, and official results refer to immutable versions.
6. **No school assumptions in shared core:** no mandatory classroom, grade level, national curriculum, September start, two-term year, or single grading scale in generic academic entities.
7. **Authorization by context:** role, active membership, unit scope, learner relationship, effective dates, and record state are checked on every protected operation.
8. **Transactional capacity:** enrollment, waitlist, room/instructor scheduling, and other capacity-limited operations use transaction-safe locking and idempotency.
9. **Localized time:** store date-only academic dates as dates and scheduled instants in UTC with an explicit IANA timezone for local interpretation.
10. **No silent data loss:** destructive operations are restricted when records are referenced; retention/erasure follows an approved policy rather than generic cascade.
11. **Adapter parity:** memory and PostgreSQL implementations satisfy the same contract wherever both are supported.
12. **No invented legal equivalence:** country-specific accreditation, curriculum, grading, privacy, and credential rules require separately reviewed market policy packs.

## 7. Safe transition strategy

### Phase 0 — Evidence and protection (first implementation gate)

- Inventory every academic table, FK, unique constraint, index, trigger, RLS policy, route, and delete/update operation.
- Map route → authorization → validation → persistence → database constraint → UI workflow.
- Build a relationship matrix for organization ownership and cross-tenant references.
- Add/verify contract tests for PostgreSQL and memory adapters.
- Test deletion, transfer, and historical-record preservation using realistic linked data.
- Do not change production schema in this phase.

**Exit criteria:** all current school records and routes have an evidence-backed dependency map; critical tenant and history invariants have executable tests.

### Phase 1 — Generic calendar and learning-group foundation

- Introduce generic period semantics while preserving `AcademicYear` and `Term` compatibility.
- Separate `LearningGroup/Section` from physical `Room`.
- Add explicit organization type and academic-unit hierarchy only after checking existing organization/unit models.
- Provide compatibility reads/writes or a reversible migration plan for existing school records.

**Exit criteria:** existing school calendar and classroom workflows pass unchanged; non-school period and cohort examples pass domain tests.

### Phase 2 — Catalogue and offering separation

- Separate catalogue course/subject identity from a scheduled offering.
- Allow an offering to exist before a teacher is assigned.
- Model optional cohort, room, instructor assignment, capacity, and period as separate relationships.
- Pin catalogue and curriculum versions on offerings.

**Exit criteria:** school course delivery remains compatible; university and training offerings work without fake school classroom dependencies.

### Phase 3 — Enrollment profiles

- Keep school placement as a school-specific enrollment profile.
- Add offering registration for university/training, including eligibility checks, prerequisites, capacity, waitlist and transaction-safe enrollment.
- Preserve institutional learner records independently from account credentials.

**Exit criteria:** school transfer and promotion retain history; university registration handles concurrent last-seat attempts correctly.

### Phase 4 — University academic lifecycle

- Organization units: campus/faculty/department.
- Program and immutable program versions.
- Credit systems and grading policy versions.
- Prerequisites, co-requisites, waivers and substitutions with approvals.
- Graduation audit and immutable transcript snapshots.

**Exit criteria:** end-to-end program enrollment, course registration, results, graduation check and transcript correction are auditable.

### Phase 5 — Training and independent learning

- Training program versions, cohorts, skill outcomes and completion evidence.
- Personal learning pathways and progress with no mandatory tenant membership.
- Explicit sharing/consent rules for any institutional visibility into personal learning.

**Exit criteria:** an independent learner can use personal learning without joining an institution; training providers can run cohorts without school grade structures.

## 8. Required verification matrix

| Test ID | Scenario | Required assertion |
| --- | --- | --- |
| AC-T01 | Cross-tenant relation injection | Request and DB reject foreign organization IDs for every academic FK |
| AC-T02 | School compatibility | Existing year/term/grade/classroom/course/enrollment journeys remain valid |
| AC-T03 | Historical transfer | Old placement and results remain readable; former teacher loses active access |
| AC-T04 | Academic year deletion | Referenced official records cannot be silently cascaded away |
| AC-T05 | Period hierarchy | Child periods remain inside parent bounds; invalid overlaps follow explicit policy |
| AC-T06 | University offering | Offering can exist without school classroom or grade level |
| AC-T07 | Concurrent capacity | Last seat can be claimed once; other registration follows waitlist policy |
| AC-T08 | Teacher assignment | Assignment scope, active membership, effective dates and offering match are enforced |
| AC-T09 | Independent learner | Personal pathway works with no organization membership |
| AC-T10 | Adapter parity | Memory and PostgreSQL adapters return equivalent domain outcomes |
| AC-T11 | Version immutability | Published program/curriculum/grading versions cannot be mutated in place |
| AC-T12 | Local time | Academic date and schedule behavior are correct across timezone/DST boundaries |

## 9. Immediate next engineering task

The next task is **Academic Relationship & Tenant Integrity Audit**, not schema migration.

Deliverables:
1. A complete inventory of academic tables and their foreign keys / delete actions.
2. A route-to-persistence authorization matrix.
3. A tenant-ownership matrix for every academic relation.
4. A historical-data deletion/retention risk list.
5. Existing test coverage mapped to AC-T01–AC-T12, with missing tests identified.
6. A proposed reversible migration sequence, only after the above evidence is complete.

No application code or production data should be changed until this audit identifies the exact safe change set.

## 10. Relationship to existing design documents

- `docs/design/02-institution-academics.md` remains the target functional design for school, university, training and schedules.
- `docs/design/09-data-model.md` remains the target data dictionary; it explicitly states that it is not the current SQL schema.
- This document is the source-reality baseline and transition guardrail. Where current source differs from target design, the difference is a gap to plan and test, not permission to force an immediate migration.

---
**Review status:** Created from source inspection. Code execution, test execution, database migration, and production verification are not claimed.
