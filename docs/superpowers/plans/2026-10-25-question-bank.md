# Question Bank Implementation Plan

**Goal:** Add a reusable, durable, tenant-safe question bank to the existing quiz engine while preserving published quiz immutability and existing grading/gradebook contracts.

**Architecture:** Extend the quiz platform with PostgreSQL persistence for reusable bank items. Bank items are mutable authoring records guarded by optimistic revision; importing creates a validated snapshot in a DRAFT quiz. Existing quiz authorization and serializers remain the source of truth for student secrecy and draft/publish rules.

**Constraints:** Same work branch. No AI/SIS/LMS scope. No Production deployment. No Production migration execution. Small atomic commits. TDD for every behavior change.

## Task 1: Inventory exact integration points

- Inspect current quiz migrations/schema, authoring routes/domain/contracts, serializers, and focused PostgreSQL test harness on the work branch.
- Confirm current question row shape and staff/teacher authorization helpers.
- Confirm migration numbering and do not collide with existing work.

## Task 2: RED — persistence and tenant contract

- Add focused tests for creating/listing bank items in one organization.
- Add cross-tenant read/write denial tests.
- Add invalid question/answer-key validation tests.
- Add optimistic-revision conflict test.
- Run focused tests and verify they fail for the missing bank implementation.

## Task 3: GREEN — bank persistence and routes

- Add the next non-conflicting migration file/schema support, without executing it in Production.
- Implement bank repository/service using organization-scoped SQL.
- Add staff/teacher-authorized API routes using existing quiz error conventions.
- Keep answer keys out of all student/parent DTOs.
- Run focused tests until green.

## Task 4: RED/GREEN — snapshot import into DRAFT quiz

- Add tests proving import is rejected for cross-tenant/inaccessible/non-DRAFT quizzes.
- Add test proving imported question is a snapshot: later bank edits do not alter quiz question content.
- Add test proving existing published revision remains immutable.
- Implement import by passing a copied bank item through existing quiz question validation/authoring path.

## Task 5: authoring UI integration

- Add a minimal bank selector/management surface only in quiz authoring UI.
- Preserve existing loading/error/empty/retry patterns.
- Do not modify LMS content screens.
- Add focused UI regression coverage.

## Task 6: verification and review

- Run focused question-bank tests.
- Run TypeScript/lint, build, and full test suite.
- Run isolated PostgreSQL identity/security tests and quiz-gradebook guard suite used by CI.
- Review PR diff for accidental cross-scope edits, answer-key leakage, tenant leaks, and migration conflicts.
- Do not merge; report exact HEAD and CI evidence.