# Current → Target Gap Analysis V1

> **Sequencing update — 2026-11-06:** This earlier design remains useful for invariants and migration safety. The proposed global scope and current sequence are now in [`../MVP_ROADMAP.md`](../MVP_ROADMAP.md) and [`../global/TARGET_ARCHITECTURE.md`](../global/TARGET_ARCHITECTURE.md). Localization, timezone policy and personal/institutional context enter design from the first phase; they are not postponed global foundations. An institutional pilot is internal verification. Older P0/P1 labels below are local to this historical analysis; use the global roadmap for current scheduling. No implementation or migration is implied.

This document records architectural gaps observed against the repository baseline. Priority is about engineering risk and sequencing, not product desirability.

## Priority definitions

- **P0** — security, tenant isolation, or data corruption/loss risk. Requires evidence and regression protection before broad refactoring.
- **P1** — architectural blocker that becomes materially more expensive if new work continues on top of it.
- **P2** — pilot readiness and end-to-end operational completeness.
- **P3** — global expansion capabilities.
- **P4** — future products/ecosystem.

## P0 invariants and verification

1. Tenant context must never leak across pooled PostgreSQL connections.
2. Authorization must not permit cross-tenant or out-of-scope resource access.
3. Critical academic history must survive destructive operations.
4. Official grades, attendance, submissions, and assessment attempts must not be silently corrupted or deleted.
5. Storage access must be resource-authorized; possession of an object URL/key is not authorization.
6. Preview, CI, and Development must not use the Production database.
7. RLS/runtime-role assumptions must be verified before changing `FORCE RLS` or database ownership behavior.

A suspected P0 is not treated as confirmed until the relevant runtime path and test demonstrate the invariant or the bypass.

## P1 architectural blockers

### Identity and authorization

Current implementation already has durable identity, personal vs organization context, memberships, and server-side membership revalidation. Legacy `User` fields still overlap with organization role, classroom, student, and teacher context. Keep the identity anchor; progressively remove legacy fields as authoritative institutional state.

Evolve `requireRoles` compatibility toward explicit actions, scopes, resource relationships, and domain policies. Platform operator privileges must remain distinct from organization administration.

### SIS canonical ownership

Current student state is distributed across `users`, `organization_memberships`, `student_profiles`, `student_records`, and `student_enrollments`. Establish one canonical institutional Student Record and make Enrollment/Placement historical relationships rather than duplicated current-state fields. Migrate consumers incrementally through compatibility layers; do not drop legacy structures first.

Sensitive health/support information requires a stronger authorization/data-classification boundary than ordinary student profile access.

### Academic model

Keep and evolve Academic Years, Terms, Grade Levels, Classrooms/Sections, Subjects, Courses, Enrollments, and Teacher Assignments. Generalize only when use cases require it:

- Term → Academic Period concept.
- Classroom academic semantics → Section/Cohort; physical rooms remain separate.
- Course is semantically close to Course Offering.
- `teacher_assignments` should become the authoritative teaching relationship; `courses.teacher_id` must not remain a competing long-term source of truth.
- Program and Curriculum Version are additions, not reasons to rewrite existing academic data.

Avoid a circular dependency where Course Offering requires an existing Teaching Assignment while Teaching Assignment requires an existing Course Offering. Authorization for `courseOffering.create`, `courseOffering.assignTeacher`, and `teachingAssignment.create` must be explicit and separate.

### Learning and content

Current LMS is primarily organization/course-centric. Preserve it and evolve toward reusable content plus explicit Learning Context. Do not create separate school, personal, and competition learning engines.

Add reusable Content Identity/Versioning when required. Keep Assignment and Assessment separate. Preserve the existing assessment revision/attempt integrity model. Formalize Assessment Result and make Gradebook integration explicit rather than treating every result as an official grade.

### Platform services

- Attendance: keep and harden transactional, tenant-aware integrity.
- Notifications: keep and evolve into a shared notification platform; do not build chat now.
- Storage: keep provider abstraction and authorization; add business Asset semantics above raw storage metadata when needed.
- AI: keep the existing routing/policy/safety direction; add authorized context contracts before broad sensitive-data use.
- Audit: keep and standardize action/resource vocabulary.
- Observability: add minimal correlation IDs, structured safe logs, error classification, and readiness signals before large migrations/refactors.
- Commercial: introduce Entitlement as separate from Authorization before the first paid capability depends on it.

## P2 pilot readiness

Pilot readiness is demonstrated by durable end-to-end journeys, not page existence:

```text
Admin → Teacher → Student → Parent
UI → API → Authorization → Domain → PostgreSQL → reload → correct visibility/history
```

Critical journeys include enrollment, transfer, activation/deactivation, guardian link/unlink, lessons, assignments/submissions, assessments, grade publication/correction, attendance, storage, notifications, imports, and auditability.

## P3 global expansion

After the institutional core is stable: organization groups/campuses, Programs, Curriculum Versions, generalized periods, localization/terminology, timezone policy, reusable global content, Personal Learning, Learning Goals/Paths, Outcomes, Skills, Evidence, Mastery, AI usage governance, Commercial/Entitlements, and integration foundations.

Organization hierarchy and Learning Context are P1 architectural concepts but are intentionally later execution priorities to avoid multiplying scope before the pilot core stabilizes.

## P4 future products

Community, Challenges, Competitions, creator/content ecosystem, marketplace, advanced tutoring networks, university-specific modules, government/district modules, and advanced credentials are future capabilities. Open Community requires Trust & Safety foundations first.

## Key KEEP / EVOLVE decisions

- PostgreSQL: **KEEP + HARDEN**.
- `withTenantClient` transaction-local tenant context: **KEEP + TEST/HARDEN**.
- `users`: **KEEP identity anchor + EVOLVE**, no immediate Person-table rewrite.
- memberships: **KEEP + HARDEN**.
- student profile/record overlap: **CONSOLIDATE/MIGRATE incrementally**.
- enrollment: **KEEP + EVOLVE**.
- teacher assignments: **KEEP + EVOLVE**.
- guardian links: **KEEP DATA + EVOLVE MODEL**.
- assessment engine/revisions/attempts: **KEEP + HARDEN/GENERALIZE**.
- gradebook: **KEEP + HARDEN**.
- attendance: **KEEP + HARDEN**.
- storage provider abstraction: **KEEP + HARDEN**.
- AI routing/policy foundation: **KEEP + EVOLVE**.
- audit: **KEEP + STANDARDIZE**.
- giant persistence facades: **REFACTOR opportunistically by domain ownership**, never as a big-bang cleanup.
