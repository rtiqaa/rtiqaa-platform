# Rtiqa Architecture Baseline V1

Status: **Baseline candidate — documentation only**

Base commit: `473cc9d81acc460da83bcd9d29f0aaefaaf55a22`

This directory defines the target architecture and migration constraints for Rtiqa. It is not a database schema and does not authorize production migrations by itself.

## Product direction

Rtiqa targets a global first public launch for institutional and independent learning. Yemen is one potential market, not the mandatory initial launch. Institutional trial gates remain useful internal validation. The proposed global design and release sequence are in [`../global/PRODUCT_VISION.md`](../global/PRODUCT_VISION.md), [`../global/TARGET_ARCHITECTURE.md`](../global/TARGET_ARCHITECTURE.md) and [`../MVP_ROADMAP.md`](../MVP_ROADMAP.md); they supersede older launch sequencing in this directory without changing current implementation status or security invariants.

## Architecture style

- Modular Monolith first.
- Domain-oriented ownership with explicit boundaries.
- PostgreSQL remains the transactional source of truth.
- Multi-tenant isolation is a backend invariant.
- API/domain contracts separate domains.
- Automated regression, tenant-isolation, and integrity tests protect changes.
- Microservices are introduced only when operational evidence justifies extraction.
- Global-ready, not global-overengineered.

## Core domain map

1. Identity & Access
2. Organization & Tenancy
3. Academic Structure
4. People & SIS
5. Enrollment & Placement
6. Teaching & Course Offering
7. Learning / LMS
8. Content & Assets
9. Assessment
10. Gradebook
11. Attendance
12. Guardian Relationships
13. Personal Learning
14. Skills / Evidence / Mastery
15. Community
16. Challenges & Competitions
17. Rtiqa Intelligence / AI
18. Communication & Notifications
19. Trust, Safety & Moderation
20. Platform Core / Audit / Observability
21. Commercial / Entitlements
22. Integrations

## Architecture constitution

1. Person is not Account and Account is not Role.
2. Organization is not necessarily one School.
3. Membership is not Role.
4. Permission must have an explicit scope where applicable.
5. The UI never establishes authorization.
6. Tenant isolation is enforced in multiple layers.
7. Current state never replaces historical truth when history matters.
8. Student is not Enrollment.
9. Teacher is not Teaching Assignment.
10. Subject, Course Offering, and Content are different concepts.
11. Assessment Result is not automatically an Official Grade.
12. Progress is not Mastery.
13. Institutional, Personal Learning, and Community data remain separable.
14. AI never bypasses the caller's effective authorization.
15. Each authoritative datum has one logical owner.
16. Domains communicate through explicit contracts rather than arbitrary access to another domain's internals.
17. External providers are adapters, not core business models.
18. Capabilities are extensible; organization types do not hard-code all behavior.
19. Important records preserve provenance and history where required.
20. Prefer extension by addition over modification of stable core concepts.

## Canonical conceptual spine

```text
Person / Identity
├── Personal Profile
├── Personal Learning Profile
├── Membership → Organization → Organizational Unit
├── Student Record → Enrollment → Academic Context → Course Enrollment
├── Staff Record → Teaching Assignment → Course Offering
└── Guardian Relationship → Student/Person

Course Offering → Learning Context → Content / Assignment / Assessment
Assessment Attempt → Assessment Result → optional institutional grading policy → Gradebook
Learning Activity → Learning Evidence → Outcome / Skill → Mastery
```

## Authorization model

Default deny:

```text
Authentication
→ Account status
→ Tenant context
→ Membership
→ Permission
→ Scope
→ Resource relationship
→ Domain policy
→ tenant-safe data access / RLS
→ Audit
```

RBAC remains a compatibility mechanism while the system evolves toward scoped, relationship-aware domain authorization.

## Data architecture rules

- Keep one PostgreSQL deployment initially; domain ownership is logical before physical schema separation.
- Stable UUID identifiers remain; no mass ID rewrite.
- Global, Personal, Tenant-owned, Tenant-scoped, and Cross-context data have different tenancy rules.
- Critical cross-tenant relationships should be structurally difficult or impossible.
- Referential integrity belongs in PostgreSQL where practical, not TypeScript alone.
- `ON DELETE CASCADE` is exceptional for historical/official educational records.
- Lifecycle state is domain-specific; avoid a universal `is_active` model.
- JSONB is an extension tool, not an escape from relational modeling.
- Official publication/correction history must not be silently overwritten.
- Search, analytics, and caches are derived projections, never authoritative stores.
- Production, Preview, CI, and Development databases must remain isolated.

## Learning architecture

Rtiqa should evolve toward one shared Learning Engine, not separate school and personal LMS implementations.

```text
Reusable Content + Assessment + AI + Assets
                 ↓
           Learning Context
        ┌────────┼─────────┐
 Institutional  Personal  Competition
```

Assignments and Assessments remain separate. Assessment Results become Official Grades only through explicit institutional policy. Gradebook remains the official institutional record; Personal Learning progress and Mastery do not belong in Gradebook.

## Global academic model

Target concepts include Academic Calendar, Academic Year, Academic Period, Program, Curriculum Version, Academic Level, Subject, Section/Cohort, Course Offering, Enrollment, Course Enrollment, and Teaching Assignment. Existing tables evolve incrementally; naming differences alone do not justify migrations.

## Operational constraints

- No big-bang rewrite.
- No automatic Production changes.
- No schema migration merely to make names match this document.
- No microservices program at this stage.
- No unrestricted Community before Trust & Safety foundations.
- Preserve institutional core safety while adding a separately authorized personal-learning slice. Both journeys need release evidence before the proposed global R1; a limited institutional trial is not the complete public product.
- Opportunistic modularization is allowed when required to make a P0/P1 change safe; large files are not split solely because they are large.

See `current-target-gap.md`, `migration-roadmap.md`, and `migration-safety.md` for execution sequencing.
