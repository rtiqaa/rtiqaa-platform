# Personal Learning Progress Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for integration; independent adapters may be delegated with locked interfaces.

**Goal:** Complete one server-graded practice activity and resume account/version-scoped progress.

**Architecture:** Immutable reviewed version metadata holds private activity definition; a separate account repository stores idempotent attempts and monotonic progress. Public catalog stays credential-free; practice uses authenticated personal context. Keep the existing publication and institutional boundaries.

**Tech Stack:** Existing TypeScript/React/Express/pg, PostgreSQL migration012, node:test, existing disposable database runner. No added packages.

**Spec:** `docs/superpowers/specs/2026-11-13-personal-learning-progress-design.md`.

## Global constraints

No Production migration, publication, deployment or paid capability. No institutional grade/mastery claim. No correct-answer leak. No SQL-to-memory fallback on failure. No analyzer suppressions or weakened tests. Retain branch Vercel disablement.

## Review focus

- Delayed response/account switch cannot restore another account's progress.
- Lost save response retries one event exactly once; changed payload conflicts.
- Revocation/rights expiry blocks writes even after the question was loaded.
- Completion is monotonic per account/version; content version updates do not copy progress.
- Forced RLS and process-restart evidence use real disposable SQL.

- [x] Define shared DTOs/parser; prove invalid activity rejection and public answer-key stripping.
- [x] Integrate optional activity at version authoring/persistence boundary, preserving review binding and public metadata compatibility.
- [x] Implement/test repository, migration012 and personal router; wire real SQL regression into disposable runner.
- [x] Implement/test authenticated client and localized activity UI, preserving event ids on retry and clearing stale state.
- [x] Local focused tests/typecheck/build, real isolated PostgreSQL, browser journey and independent review. Fresh CI follows the coherent push.
- [ ] Update release ledger and rewrite #183 around the complete final personal-learning slice; distinguish source migration from applied deployment state.

## Verification and rulings

- 136 focused tests passed, zero failures/skips: publication policy/persistence/API, private activity projection, grade/replay/context isolation, client/UI, personal root/invitations/navigation.
- Ordinary full suite during integration passed 1,495 tests with zero failures/cancellations and 6 skips across221 suites. The additional skipped PostgreSQL test is separately executed in the disposable runner and added to its default list; no SQL success inferred from a skip.
- Final real PostgreSQL17 test passed after independent review's P2 regression: a rights predicate could be evaluated before a blocking FOR SHARE. Reproduced accepting an expired request while waiting; fresh post-lock statement now rechecks rights for both GET/POST, and regression rejects without an event. The same run covers concurrent replay, changed payload conflict, monotonic completion, account/version isolation, rollback, new pool/repository and child-process resume, nonowner forced RLS, and blocking concurrent revocation.
- TypeScript/build and whitespace pass. Generated `api/index.js` restored. Final UI/client11 tests pass after visual affordance improvements.
- Chromium local real API with synthetic memory content/account: wrong→correct, a successful save response deliberately lost, same-event retry producing two total attempts rather than three, fresh login and separate browser context resume,390px no overflow, no page errors. SQL restart proof is separate; this is not Production acceptance.
- Independent reviewer confirmed no remaining blockers after verifying the post-lock expiry fix and constant-component declaration. Runtime response shapes are validated, prior saved summary is hidden during uncertain saves, and mixed-language section semantics remain explicit.
- Ruling: legacy published text without an activity returns null activity/progress without reading migration012 tables. SQL errors never fall back to memory; production requires a configured pool.
- Rollback constraint: once private activity metadata exists, retain the public catalog redaction even if practice is disabled/rolled back. Blindly restoring pre-L02 raw metadata projection could expose answer keys. Preserve012 data until a separately approved retention/removal operation; no destructive rollback SQL is authorized.

## Quality gate follow-up

Head `ce83a9a` passed Snyk and DeepSource SQL/Shell/Docker/Secrets; JavaScript reported eight style findings. Converted the four instance-independent repository helpers to static with updated call sites, returned ActionLabel text without redundant fragments, and retained missing-value assertions without redundant undefined arguments. No policy/suppression or behavior change. Nineteen focused definition/repository/routes/client/UI tests pass, TypeScript/build/whitespace pass, and the full disposable PostgreSQL regression passes again after the static conversion. New-head remote checks remain separate from prior heads.

CI #1122 on `e3559f6`: ordinary tests, TypeScript/build/Docker and all DeepSource/Snyk checks passed. The isolated PostgreSQL gate stopped at the existing migration-runner test because its exact expected list ended at011. Logs show012 actually applied successfully; added012 to the explicit expected list, preserving the atomic application and no-op repeat assertions. The complete default disposable PostgreSQL runner then passed locally, including the new practice regression. Schema-change checklists must include this existing migration-ledger assertion; do not replace it with a self-derived list or skip it. Remaining CI steps skipped after that failure must be executed by the fresh final run before claiming the full gate passes.
