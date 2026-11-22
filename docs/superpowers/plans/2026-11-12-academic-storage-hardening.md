# Academic storage hardening implementation plan

**Goal:** prevent silent record replacement and unsafe partial updates in the academic memory adapter, and isolate academic storage responsibilities behind the existing facades.
**Authority:** owner's 2026-11-12 engineering delegation; technical choices made by the implementer.
**Baseline:** `856e5f41b9e074bcfbbd29e7b6433020caba51ae`; no open PRs at inspection. Baseline GitHub build-and-test succeeded; Supabase Preview skipped.
**Branch:** `engineering/foundation-hardening-20261112`.
**Architecture:** retain `db` and `academicPersistence` contracts. Extract academic calendar persistence without changing SQL, transaction ownership, lock order, or production fallback policy. Isolate memory academic CRUD over the existing Maps so seed/reset/sync keep their ownership.
**Stack:** existing TypeScript, Node test runner, Express and pg; no new dependencies.

## Scope and acceptance

Years, terms, grades, classrooms and subjects must retain independent records when created in the same millisecond. Partial updates must ignore undefined values and non-writable identity fields while retaining explicit false, zero and empty text where permitted by existing contracts. Wrong-tenant reads, updates and deletes remain denied. Current-year/current-term selection remains organization-scoped.

Production SQL is preserved; no migrations, providers, product features, permissions, URLs or deployment changes. This bounded package does not certify global launch readiness or resolve every repository gap.

## Tasks

- [x] Add behavior regressions through the existing academic facade; demonstrate failures for timestamp collisions, undefined fields and mutable identity.
- [x] Fix those defects in memory CRUD with existing random ID generation and explicit writable fields.
- [x] Extract memory academic CRUD into `memoryAcademicRepository.ts`, preserving Map ownership and public facade signatures.
- [x] Extract calendar SQL into `academicCalendarPersistence.ts`, preserving facade methods and SQL. Share only runtime/date/ID utilities in `academicPersistenceSupport.ts`.
- [ ] Run focused academic/API/authorization tests, TypeScript, full suite and build; inspect required isolated PostgreSQL CI once on the coherent package.
- [ ] Review the final diff, update the engineering evidence/remaining-work record and open a PR for owner review.

## Review focus

Same-clock creates across tenants; patches containing undefined versus false/zero/empty text; attempted identity/tenant reassignment; current-record switches and missing IDs; seed/reset/import behavior after extraction. Existing PostgreSQL restart and tenant tests remain acceptance gates for SQL extraction.

## Verification notes

Git clone authentication is unavailable. All 699 blobs and the tree were reconstructed and verified against GitHub; the signed baseline commit was restored byte-for-byte. Existing local dependencies are reused without modifying lockfiles. The tsx CLI cannot open its Unix IPC socket here; use `node --import tsx --test` for equivalent test execution, and retain normal npm commands in CI.

## Implementation evidence

- Initial regressions: 15 failed / 7 passed before the fix; all 22 passed after the fix. Added selection-update and reset ownership coverage: 25/25 pass.
- Focused academic/API/role/tenant regression batch: 60/60 passed before the final three additional memory tests.
- TypeScript and build passed. Calendar method bodies were compared to baseline and are unchanged, including SQL and advisory locks.
- Independent source review found no blocking issues; its optional current-selection coverage suggestion was implemented.
- Full local suite started with `node --import tsx --test --test-concurrency=1 test/*.test.ts`. It exposes environment limitations in existing TLS child-process tests (tsx Unix IPC) and historical workflow tests (unavailable pinned Git history). Full result and remote CI are reported in the PR; do not interpret this as a green full suite.
- Runtime here is Node 24.22.1 with reused dependencies; CI installs the lockfile on declared Node 22.23.3.
- Build-generated `api/index.js` is not hand-edited or included; standard CI/deployment builds regenerate it from TypeScript.
- During verification PR #180 appeared. Its db.ts changes are AI/storage repositories; this branch owns academic CRUD and does not import its unmerged work. The final merge order still needs integration verification.

## Remaining engineering work

This is the first bounded implementation package under the broader delegation. Global learner access, global UX, notification/outbox durability and other large-file boundaries are separate workstreams; existing implementation and PR #180 must be rechecked before choosing the next slice. No claim of a full repository audit or global release readiness is made.
