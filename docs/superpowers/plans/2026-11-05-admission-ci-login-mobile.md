# Admission CI and Mobile Login Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task.

**Goal:** Restore the failing post-merge admission journey and improve the existing login page for global mobile visitors.

**Architecture:** Preserve the existing React/Express modular monolith. Diagnose the exact main failure before choosing a fix; retain all database, parent-link and tenant-denial assertions. Login changes are presentation and copy only.

**Tech Stack:** React 19, TypeScript, Tailwind, Node test/tsx, embedded PGlite.

**Spec:** User-approved scope in this task: fix the failed student-parent journey first, then improve mobile login layout and remove the country-specific login example.

## Baseline and boundaries

- Base main: `be68f2a275dfebcdaaf60bc404c1145de3b88787`.
- Branch: `fix/student-list-race-and-login-mobile`.
- Main CI run 982 failed at `assert.ok(row)` in `student_parent_admission_journey.test.ts`; reproduced on the exact source locally.
- PR 167 is independent; do not edit its CI, RLS tests or shared journey helper.
- No authentication semantics, tenant policies, production data, migrations, providers, dependencies or deployment changes.
- Do not begin the separate large-page decomposition initiative.

## Task 1 — Admission regression

- [x] Observe UI state at the failing assertion and trace outstanding refreshes.
- [x] Prove the failure before changing the smallest responsible boundary.
- [x] Preserve persisted identity/membership/enrollment checks and parent/cross-tenant denials.
- [x] Remove temporary diagnostics and rerun admission three times successfully.

Ruling: fix test synchronization, not StudentsPage behavior. Diagnostic runs failed with the table's loading row visible and passed when the refreshed student row was visible; the database assertions had already passed. Use the existing bounded condition wait immediately before selecting the link control. Keep the original assertion and all permission checks.

## Task 2 — Login presentation

- [x] Add regression evidence for country-neutral phone guidance and accessible navigation semantics; the new test failed before the fix.
- [x] Use two columns on narrow phones, four on larger screens; retain all existing sign-in/register/invitation routes.
- [x] Provide a neutral international-number instruction and retain Google/password recovery guidance.
- [x] Password login tests: 12 passed. Broader admission, registration, parent linkage, login, session and OTP suite: 38 passed, 0 failed, 0 skipped.

## Delivery

- [x] TypeScript and build passed; whitespace clean. Full suite and neighboring tests started; final results must be recorded separately.
- [x] Review the final diff for accidental auth/data/tenant changes; independent review found no important issues.
- [x] Push one coherent change and open PR 169 for exact-SHA CI; no merge or production action.
- [ ] Rollback: revert this task's commit(s).

## Review follow-up

CI run 984 passed for `e35c588200afcd05be51d8b1731977f2d745920c`; DeepSource flagged five-level JSX nesting. Ruling: extract four stateless presentation pieces into `src/platform/components/LoginPresentation.tsx`, preserving state and authentication handlers in the page. This is bounded login maintenance, not the separate large-page decomposition initiative.

Both files now have at most four direct JSX nesting levels. TypeScript/build and the 38 focused tests pass. Rendered HTML is byte-identical before/after extraction for production/development, each with initial/error state. Independent review found no handler/state ownership issues. The updated SHA needs its own CI/DeepSource result before readiness is claimed.

Ruling after DeepSource's follow-up: the initial local checker skipped ancestors across JSX conditionals. Extract the destination notice, Google sign-in heading and development section as well. Full JSX ancestry, including conditional expressions, is now at most four in both modules. Preserve the production demo guards and provider component; adjust the test resolver to recognize the provider's new relative import path. Eight rendered-HTML comparisons (environment, error and loading combinations), 38 focused tests, TypeScript/build and independent review pass. Final remote checks remain the release gate.

The analyzer still reported the page after that step. Reduce the page itself to a controller with stateless method options, password panel and footer action. Its JSX ancestry is now at most three; helper trees remain at most four. Keep remote analyzer results authoritative rather than claiming parity with the local approximation. All eight rendered-output comparisons remain identical and focused verification passes.

The next analyzer result introduced a separate page complexity finding (7). Consolidate the three method-view branches in `LoginMethodContent`; keep invitation handling and all account/credential state in the page. The page branch-count estimate is now 4. The mode switch preserves child mount/unmount behavior, and independent review found no callback or authorization changes. Latest local login/focused checks pass; remote checks remain required.
