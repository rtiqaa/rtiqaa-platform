# Organization settings and audit atomicity

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** An organization settings request must validate without side effects and commit its SQL update together with its existing durable audit event.
**Architecture:** Reuse identity.transaction/updateOrganization and recordAuditLog. Build the existing whitelisted updates first; remove premature request/Map mutations. Run update+audit inside one existing identity transaction, with the server's organization/actor context. No new audit engine, event schema, migration or provider.
**Tech Stack:** Existing Express/TypeScript/node:test/pg and disposable PostgreSQL17 with verified local TLS.
**Spec:** The current source evidence and acceptance cases below; no roadmap assumptions.

## Current source evidence and decision

Owner explicitly requested same-branch continuation and source-first decisions rather than relying on old repository plans. Baseline task cacb65089621ef97cbd69f89752809d3a8918874; branch release/r1-launch-readiness-20261113, PR183 open; main b410f10293c8233efdc99deaffedcf449cd4e823. CI1127 and all DeepSource/Snyk passed. PR184 concerns UI; this task owns dashboard settings/tests only.

Fresh inspection: gradebookPersistence already writes CREATE/UPDATE/DELETE_ASSESSMENT and RECORD_ASSESSMENT_GRADES audit events inside its SQL transaction. Do not duplicate or replace that completed work just because memory-route db.logAction calls remain. auditLogPersistence already exists and fails closed in Production. The actual bounded gap is PUT dashboard/organization: it mutates req.organization fields and the Map before finishing country validation, then commits identity.updateOrganization before awaiting recordAuditLog in another transaction. Audit failure can therefore return500 while leaving the setting changed.

Chosen approach: validate into a separate updates object and use the existing identity transaction's scoped repository for both update and recordAuditLog. Wrapping only the audit or merely awaiting it does not provide rollback. Rebuilding audit/auth/storage/gradebook is outside this task. This step does not claim all sensitive events are durable.

## Constraints and review focus

- Node22.23.3; no new dependencies, migration, auth/tenant/RLS policy, provider, paid operation or Production connection.
- Existing requireAuth/ORG_ADMIN/SUPER_ADMIN guards and server-derived organization/actor stay intact.
- Invalid country after otherwise-valid fields must leave the memory organization, timestamp and audit history unchanged.
- SQL audit failure must roll back the organization row; retry after recovery must create one corresponding event.
- Scope comes from server context, not organizationId/userId in the submitted body; other organization remains unchanged.
- Reuse the existing event metadata (no request body, credentials or signed URLs); errors stay generic.
- Fixture HTTP middleware supplies trusted session context only; it is not evidence of full login/session resolution. Actual guards, routes, identity transactions and audit SQL remain real.
- Memory success remains compatible; transactional durability/rollback is proven on SQL, not claimed for a simulated memory transaction.

### Task1: One settings update, one durable transaction

**Files:** server/platform/routes/dashboardRoutes.ts; new test/organization_settings_atomic.test.ts; test/organization_settings_audit_postgres.test.ts; test/helpers/organizationSettingsAudit.ts; scripts/test-identity-postgres.mjs. This document records fresh findings; old roadmaps do not determine implementation scope.
**Interface:** Existing PUT /api/v1/dashboard/organization response/whitelist and UPDATE_ORG_SETTINGS event retained. Failed SQL update/audit returns existing generic500, with no committed setting/event.

- [x] Write memory invalid-country side-effect regression and observe failure before code change.
- [x] Write real SQL audit-failure regression using an actual audit constraint failure; observe changed settings despite500 before code change.
- [x] Remove eager org/Map writes; wrap existing update+audit in identity.transaction(orgId,actorId), reject missing update result. Preserve success response and guards.
- [x] Verify memory validation/success/role cases; SQL rollback, success+actor metadata, cross-body scope, denied roles, audit listing and new-process durability. Register SQL fixture in default runner.
- [x] Focused neighboring tests, TypeScript, full ordinary suite/build and default disposable SQL runner; restore generated api/index.js.
- [ ] Independent scoped review, resolve material findings with regression evidence, then commit/push to same branch and inspect new exact-head checks. No merge/deployment/Production migration.

## Execution evidence

- RED memory: invalid country after otherwise valid fields changed the stored organization even though HTTP returned400;1 regression failed,2 compatibility cases passed.
- RED SQL: actual audit CHECK failure returned500 while the organization name/timezone remained changed;1 subtest failed before implementation. Other SQL attribution/privacy/recovery cases already worked and were retained.
- GREEN:7 PostgreSQL/HTTP tests passed, including unchanged row/timestamp and zero audit events after the CHECK failure, then one event on a successful retry.19 focused validation/audit/context/infrastructure tests and TypeScript passed. Fixtures use synthetic local data, trusted-session middleware and effective nonowner/non-bypass role; they do not establish Production or full-login acceptance.
- Independent scoped source review found no Critical/Important findings and verified scoped nested transactions. Reviewer did not execute tests or touch a database.
- Deferred optional minor: explicit SUPER_ADMIN success test; unchanged allowed-role guard already includes it, current behavioral route tests exercise ORG_ADMIN success and student/anonymous denial.
- Complete disposable SQL runner:542 passed,0 failed/skipped across34 files. Build passed and generated api/index.js restored. Full ordinary suite:1,510 passed,0 failed/cancelled,10 skipped across221 suites; SQL acceptance executed separately in the disposable runner above. No Production/provider/merge/deployment/migration action.

Fresh route trace also confirms gradebookRouter dispatches to durableRouter whenever the pool is configured and rejects missing PostgreSQL in Production; the db.logAction calls later in that file belong to its nonproduction memory path. That completed SQL auditing was not changed.
