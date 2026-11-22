# Rtiqa engineering execution state

Updated: 2026-11-10

## Current scope
- Pull request: #177 (`develop/rtiqa-global-core-20261108` into `main`).
- Objective: stabilize the AI execution route, durable notifications, SMS OTP, outbox, student behavior and attendance idempotency changes already in this PR.
- Status: **Implementation review in progress; not verified; not approved for merge.**
- Authority: code and regression-test edits within this PR only. No manual test/CI run until the owner changes that restriction; no merge, deploy, Production migration, or Production preflight.

## Confirmed work
- Added bounded AI provider failover and error-path coverage.
- Added durable notifications and notification route tests; notification HTML escapes user content.
- Added SMS fail-closed provider selection and international-number validation.
- Added PostgreSQL outbox with explicit email-only delivery and failure checking.
- Added attendance replay and behavior-record duplicate handling.
- Repaired the notifications RLS test fixture to supply the required `users.organization_id` foreign key.
- Bounded AI timeout values to safe integer milliseconds to prevent Node timer overflow.
- Quarantined stale outbox claims rather than automatically resending deliveries of unknown outcome.

## Verification evidence
- Static source inspection only in this phase. **No local TypeScript, unit, PostgreSQL, build, or manual CI runs were executed.**
- Earlier CI failure: TypeScript TS1308 in `test/ai_execution_router.test.ts`; source was changed subsequently, but a successful post-fix CI result is not established here.
- Review must not be represented as a passing test run.

## Risks and limitations
1. The new PostgreSQL notifications test requires an explicitly disposable test DB with migration 009 applied and a role that cannot bypass RLS. A privileged role can bypass RLS despite FORCE RLS; test isolation must be verified.
2. `outbox_jobs` is a system-level table without tenant RLS; payload access must be restricted to backend credentials. Worker retries can duplicate external delivery if the provider succeeds but the acknowledgement fails. Stale jobs are quarantined for manual reconciliation.
3. The notifications email path is synchronous after persistence, not an atomic transactional outbox. SMS/WhatsApp channels are not delivered by `NotificationService`.
4. Behavior-event deduplication uses a 30-second natural-key window, which can suppress legitimate repeated events. Replace with explicit idempotency keys in a separate, tested API/schema migration slice.
5. Timeout races do not cancel provider requests; adapters should support abort signals where available.
6. No claim of production readiness or global-launch completeness follows from this PR.

## Next verification gate (requires explicit authorization)
1. `npm run lint` (TypeScript).
2. Focused Node tests for AI routing, SMS OTP, notifications, attendance, behavior and outbox.
3. `npm run build` and repository CI, including disposable PostgreSQL migrations/integrity checks.
4. Review DeepSource and CI failures by exact file/line; repair in one coherent follow-up batch.
5. Present an evidence-based merge recommendation; owner alone authorizes merge.

## Next architectural slices after this PR
- Replace natural-key behavior deduplication with explicit request idempotency.
- Introduce tenant-aware, provider-idempotent delivery lifecycle and operational reconciliation.
- Extract large DB and route modules in bounded, behavior-preserving slices with regression coverage.
- Independently implement global-ready learner journeys and multi-market configuration.

## Continuation rule
`نفّذ التالي` means resume from the current verified repository HEAD and this scope. Inspect the actual GitHub branch before any write. Do not re-audit the entire repository without a concrete reason. Never claim tests passed unless they actually ran.

## CI #1057 failure and focused remediation
- GitHub Actions run 42814185055 completed with failure in `Check patch whitespace`: `server/platform/notificationPersistence.ts:151: new blank line at EOF`. TypeScript, build, and Docker image verification passed; downstream tests and PostgreSQL gates were skipped because the whitespace check failed.
- Removed trailing blank line, eliminated non-null assertion in notification limit handling, and guarded notification insert returning no row.
- Addressed DeepSource inline comments for unused catch bindings, outbox worker static dispatch, and simple complexity reductions in route validation and outbox retries. Remaining quality-gate status must be checked after analysis reruns.
- Corrected a regression assertion that wrongly expected valid Arabic-Indic digits in an explicit international phone number to be rejected; the normalizer deliberately supports these digits.
- No production changes. Post-fix CI and DeepSource remain unverified.

## Next slice: behavior incident identity (2026-11-10)
- Branch: `fix/behavior-dedup-payload-integrity-20261110`, based on merged main `4889d85e9adf526bf429febf39cd304a7749f664`.
- Defect: 30-second behavior replay heuristic matched only tenant/student/type/title/date/actor, silently discarding different descriptions, point values, action/status.
- Scoped repair: PostgreSQL replay lookup and in-memory fallback now compare the complete incident payload, preserving exact retry behavior while allowing distinct same-title/date incidents. Added HTTP regression cases for changed description and points.
- Architectural decision: retain the existing 30-second exact-replay heuristic for compatibility in this slice. True request idempotency keys and durable uniqueness require a separately reviewed API/schema migration; do not conflate that change with this safety fix.
- Verification: not yet established for this branch. Run targeted behavior/attendance tests, TypeScript, build, PostgreSQL CI and DeepSource before any merge recommendation.
- No production migrations, deployment or merge authorized.

### Student Behavior boundary validation (2026-11-10)
- Extracted incident input parsing to `server/platform/studentBehaviorInput.ts` to share validation across PostgreSQL and memory adapters.
- Reject non-finite/invalid points, malformed calendar dates, non-string action, and empty sanitized text before persistence; preserve trusted tenant/student/actor context.
- Added focused regression tests for malformed inputs and tenant spoofing. This is a staged change on PR #178; do not merge until the entire Student Behavior phase is complete.

### Student Behavior update guard continuation (2026-11-10)
- Fixed confirmed PUT authorization gap: teachers must pass `canAccessStudent` for the record's actual student inside the transaction, before mutation.
- Extracted strict patch validation and prohibited client changes to student, tenant, points or other fields.
- Corrected an accidentally double-escaped date regex in extracted incident parser; added patch regression tests.
- No merge or production operations. Full CI/DeepSource on the new HEAD remains to be verified.

### Batched Student Behavior concurrency and quality repair
- Workflow `ci.yml` triggers on `pull_request` targeting main; each update to PR #178 starts another CI. This batch was prepared in-memory and committed once.
- Serialized PostgreSQL behavior PUT and DELETE on the same row with `FOR UPDATE OF b` within existing identity transactions, preventing stale authorization/updates and update-after-delete races.
- Retained scoped tenant predicates and admin-only deletion; added HTTP PostgreSQL concurrency and cross-tenant delete regressions.
- Addressed DeepSource JavaScript feedback: avoid new non-null actor assertion, use arrow exports and split parser validation into helpers.
- Verify all gates on this commit before declaring the slice ready; no production migrations, deployment or merge.

### DeepSource JavaScript repair — 2026-11-11
- Reviewed run `6a3d433f-2c71-4787-aca4-dd1a3e95c9ed` at `a93738f2`: 118 introduced findings, including previously existing DB findings re-reported after the replay-key edit.
- Removed explicit `any` from DB query parameters, catch values and gradebook response aliases; kept the real gradebook row/course types. Error logging now narrows unknown failures.
- Simplified boolean selectors with explicit tenant predicates and whitelisted optional fields; regression proves unknown fields cannot replace the tenant scope or change legacy filter behavior.
- Converted stateless persistence methods to private static methods, sharing the existing Production pool requirement. The failure regression still waits for a deferred rejection and checks memory both before and after failure.
- Extracted repeated relation/default/search/seed/current-record cleanup operations without changing SQL statements, schema, tenant guards, replay matching or response fields. Reduced input-validator complexity and changed the reported behavior lookup declaration to an arrow export.
- Local verification: 69 focused tests passed; TypeScript and build passed. The full test command was also attempted: history-dependent workflow tests cannot resolve their pinned ancestors in the API-materialized source snapshot, and child tsx CLI processes hit the executor's Unix-socket restriction. These are not recorded as successful tests; the normal GitHub checkout/runtime must verify them.
- Known debt: legacy DB complexity advisories remain, including academic sync, library validation and gradebook calculations. Do not claim all 118 findings are closed before checking the new analysis. No quality-gate settings were changed.
- No merge, deployment or Production database operations performed. Raise one batched branch update, then inspect its exact CI/DeepSource results.
