# MVP School Workflow Verification — Design

Date: 2026-10-16
Issue: #54
Base: `main` after PR #61 consolidation
Active branch: `feature/mvp-school-workflow`

## Intent

Prove that Rtiqa can support one complete pilot-school journey from account entry through school administration, teacher work, and student work using durable PostgreSQL-backed state and correct tenant/role isolation. The goal is evidence-based MVP readiness, not adding broad new feature areas.

## Success criteria

A reviewer can reproduce and verify the core school journey and see, for every step, the exact frontend entry point, API route, persistence path, authorization boundary, and automated test evidence. Any confirmed gap is classified by impact and reproducibility. This branch fixes only the single highest-impact confirmed gap found by the inventory, with focused regression coverage and no unrelated refactor.

## Scope for this branch

1. Refresh repository state from the merged `main` baseline and verify no competing active branch or PR owns the same files.
2. Build an evidence matrix for the eight workflow stages defined in Issue #54:
   - universal login / personal space / school creation or join / membership context;
   - academic year, term, grade level, classroom/section, subject, course;
   - teacher creation/invitation and teaching assignment;
   - student registration, enrollment, roster, placement and lifecycle;
   - lesson and assignment creation plus student access/submission;
   - grade/assessment and attendance plus permitted student views;
   - restart durability;
   - cross-school tenant isolation and Arabic/mobile/error-state verification where applicable.
3. Classify each stage as `verified-by-tests`, `implemented-but-untested`, `missing`, or `blocked`, with exact file/test references.
4. Select the highest-impact confirmed gap using this priority order:
   - tenant or authorization breach;
   - data loss / non-durable production path;
   - broken happy-path operation;
   - missing negative/error handling;
   - missing UI-only coverage.
5. Add a failing focused test that reproduces the selected gap before changing implementation.
6. Implement the smallest safe correction, preserving existing public API contracts unless the evidence proves a contract change is required.
7. Run focused tests, relevant PostgreSQL-isolated tests, full CI-required checks, and document residual risks.
8. Open a draft PR for review. Do not merge, deploy, run migrations, or touch Production without explicit approval.

## Explicit non-goals

- No new AI features or AI provider integration.
- No offline-first sync subsystem in this branch.
- No payment/billing implementation.
- No Android work.
- No broad UI redesign.
- No speculative schema migration.
- Do not run Migration 005 or 006.
- Do not change Production/Preview secrets or databases.
- Do not fix a second independent gap in the same PR; record it for the next cycle instead.

## Architecture and boundaries

The existing platform remains the architecture of record: React/TypeScript frontend, Express platform routes, tenant-scoped server services/repositories, and PostgreSQL for durable production state. The work should follow existing repository patterns rather than introduce a parallel framework.

The evidence matrix is the control surface for this task. Each workflow step must map UI -> API -> authorization -> persistence -> test. A step is not considered verified merely because a page or route exists.

Tenant-sensitive operations must derive organization and user scope from authenticated server context, never arbitrary request-body ownership fields. PostgreSQL-backed paths must fail closed when durable state is unavailable; in-memory behavior is acceptable only where the current environment intentionally uses it for development/test and cannot silently become a production fallback.

## Data-flow verification

For each user journey step, trace the request from the UI action through the client API call to the server route, authorization check, persistence method, and returned state. Verify that identifiers crossing boundaries belong to the authenticated organization and that role checks do not expand privileges.

Restart durability must be proven with disposable PostgreSQL where applicable: write state, recreate/restart the relevant server/repository context, and read the same state back. Cross-tenant tests must prove that a second organization cannot read or mutate the first organization's records.

## Error handling

The selected fix must preserve predictable HTTP/status semantics. Storage/database failures on authorization-critical paths must not fall back to permissive or stale in-memory data. Invalid tenant, membership, role, ownership, lifecycle, or state-transition inputs should return an explicit failure rather than partial success.

## Testing strategy

Testing proceeds in this order:

1. Read-only inventory against current `main`/branch state.
2. Focused failing regression test for the selected confirmed gap.
3. Minimal implementation until the focused test passes.
4. Adjacent authorization/tenant negative tests.
5. Relevant isolated PostgreSQL tests.
6. Lint/type check, build, whitespace/bundle checks, and the repository's full CI suite.

Test output must record exact pass/fail/skip counts and distinguish environment limitations from product failures.

## Deliverables

- Updated evidence matrix committed under `docs/` with exact file/test references.
- One focused implementation fix for the highest-impact confirmed gap.
- Regression tests that fail before and pass after the fix.
- Draft PR referencing Issue #54 with base/head SHAs, changed files, tests, skipped checks, security/tenant impact, rollback notes, and explicit Production/migration/deployment statement.
- A short backlog of remaining confirmed gaps, ordered for later branches.

## Branch and coordination policy

Keep `main` plus this single active branch. Do not create parallel branches for the same workflow-verification task. If another contributor needs to work concurrently, assign a non-overlapping subsystem and verify file ownership first.

After this branch's single confirmed-gap PR is reviewed, approved, merged, and deleted, start the next highest-impact gap from refreshed `main`. This keeps the repository clean while still producing small reviewable changes.

## Stop conditions

Stop and report before implementation if any of the following is required:

- a new database migration;
- a shared API contract change with broad consumers;
- Production or unverified Preview database access;
- secret/environment changes;
- overlap with newly opened work on the same files;
- evidence shows the selected gap is not reproducible on current `main`.
