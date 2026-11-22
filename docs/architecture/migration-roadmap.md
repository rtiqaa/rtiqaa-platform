# Migration Roadmap V1.1

> **Sequencing update — 2026-11-06:** This earlier design remains useful for invariants and migration safety. The proposed global scope and current sequence are now in [`../MVP_ROADMAP.md`](../MVP_ROADMAP.md) and [`../global/TARGET_ARCHITECTURE.md`](../global/TARGET_ARCHITECTURE.md). Localization, timezone policy and personal/institutional context enter design from the first phase; they are not postponed global foundations. An institutional pilot is internal verification. Older P0/P1 labels below are local to this historical analysis; use the global roadmap for current scheduling. No implementation or migration is implied.

The roadmap is evolutionary. A phase is a sequencing boundary, not permission for a large batch rewrite. Work is delivered as small vertical slices with regression protection.

## Execution rule

```text
Gap → prove with test/evidence → minimal safe change → compatibility → verification → next gap
```

Domain modularization is continuous and opportunistic. Extract the smallest useful boundary when a P0/P1 change cannot be made safely in the current structure. Do not split files solely because they are large.

## Phase 0 — Baseline and protection

- Establish Architecture Baseline.
- Build a Migration Ledger for every existing migration: applied environments, safety, supersession, required preflight, recovery/backfill strategy.
- Record critical tenant, authorization, history, and data-integrity invariants.
- Verify Production/Preview/CI/Development database isolation.
- Add/confirm minimal observability: correlation IDs, structured safe logging, error classification, health/readiness.
- Establish regression and architecture-test baseline.
- Perform referential/destructive-action inventory before structural SIS changes.

No schema change is implied by this phase.

## Phase 1 — Security, authorization, and tenant hardening

- Confirm suspected authorization bypasses before labeling them P0.
- Introduce explicit action/scope/domain-policy contracts while retaining compatibility with existing role middleware.
- Harden tenant-safe repositories and RLS assumptions.
- Test pooled-connection tenant context isolation.
- Harden storage/resource authorization.
- Separate platform-operator access from organization administration.

## Phase 2 — Referential integrity and destructive-action hardening

Audit `CASCADE`, `RESTRICT`, `SET NULL`, application guards, and historical retention for students, enrollments, guardian links, teaching assignments, grades, attendance, submissions, attempts, and academic structures. Protect official/history-bearing records before changing ownership models.

## Phase 3 — Identity, membership, and SIS canonicalization

- Keep the existing durable identity anchor.
- Establish canonical Institutional Student Record semantics.
- Establish Account ↔ Student Record mapping without requiring every student record to be an account.
- Make Enrollment/Placement authoritative for academic placement/history.
- Migrate one consumer at a time through compatibility layers.
- Separate sensitive student information policy from ordinary profile access.
- Do not drop legacy fields/tables during initial migration.

## Phase 4 — Academic core stabilization

Stabilize Academic Year/Period, Level, Section, Subject, Course Offering, Enrollment, Course Enrollment, and Teaching Assignment boundaries. Remove competing sources of truth gradually. Avoid Course Offering/Teaching Assignment creation cycles through explicit operations and authorization policies.

## Phase 5 — Institutional pilot integration hardening

Prove the complete institutional journey with isolated PostgreSQL data:

```text
School Admin → Teacher → Student → Parent
```

The pilot-ready gate requires correct authorization, tenant isolation, durable reload behavior, historical preservation, regression coverage, and operational visibility across the critical SIS/LMS/assessment/gradebook/attendance flows.

## Pilot-ready gate

Do not generalize the platform into Personal Learning until the institutional core passes this gate. Pilot-ready does not mean feature-complete globally.

## Phase 6 — Shared Learning Engine boundaries

- Introduce explicit Learning Context when needed.
- Separate reusable Content identity/version from Course Offering delivery.
- Formalize Assessment Result.
- Make Gradebook integration an explicit institutional policy/contract.
- Separate Learning Progress from Gradebook.
- Preserve the current assessment engine rather than replacing it.

## Phase 7 — Global organization and academic evolution

Add only when required by actual rollout:

- Organization group / School / Campus hierarchy.
- Programs.
- Curriculum Versions.
- generalized Academic Periods.
- localization and terminology policies.
- timezone/regional policy configuration.

These concepts are part of the target architecture but intentionally follow pilot stabilization because introducing hierarchy earlier multiplies scope across authorization, SIS, enrollment, attendance, and gradebook.

## Phase 8 — Personal Learning

Build on Universal Identity + Learning Context + reusable Content + Assessment:

- Personal Learning Profile.
- Goals and Learning Paths.
- Progress.
- Outcomes and Skills.
- Learning Evidence.
- Mastery.
- AI Tutor through authorized context contracts.

Personal Learning does not depend on organization hierarchy.

## Phase 9 — Commercial and entitlements

The minimal Entitlement contract must be introduced before any paid institutional, personal, or AI capability depends on plan state. Full payment-provider/invoice integration can follow later.

Authorization and Entitlement remain separate decisions.

## Phase 10 — Trust and Safety

Before open Community: age/eligibility policy, reporting, blocking, moderation, abuse prevention, communication controls, safety audit, and privacy boundaries between institutional, personal, and community profiles.

## Phase 11 — Community, competitions, and ecosystem

Add Community, Challenges, Competitions, creator/content ecosystem, and broader integrations only after their prerequisites exist. Competitions reuse Assessment capabilities but keep competition results separate from official Gradebook unless an explicit institutional policy says otherwise.

## Dependency summary

```text
Migration Safety + Observability + Test Baseline
                     ↓
          Tenant / Authorization
                     ↓
       Referential Integrity
                     ↓
       Identity / Membership
                     ↓
          Canonical SIS
                     ↓
     Enrollment / Academic Core
                     ↓
        Institutional Pilot
          ┌──────────┴──────────┐
          ↓                     ↓
 Shared Learning Engine   Global Org/Academic
          ↓
   Personal Learning
      ┌───┴────┐
      ↓        ↓
 Skills     AI Context
 Mastery    Broker
```

Commercial/Entitlements is introduced before the first paid capability that requires it; it is not dependent on Community.

## Done criteria for every phase/slice

A change is not complete because files look cleaner. Completion requires the relevant combination of:

- correctness;
- authorization and tenant isolation;
- historical/data integrity;
- regression tests;
- compatibility during transition;
- observability;
- recovery strategy for schema/data changes;
- no unintended Production impact.

## Explicit non-goals

- No big-bang `users`/SIS rewrite.
- No big-bang `db.ts` split.
- No microservices migration.
- No physical PostgreSQL schema reorganization in the near-term roadmap.
- No UUID rewrite.
- No global feature implementation merely because the target architecture allows it.
- No legacy contract/delete step before the new path is switched and verified.
