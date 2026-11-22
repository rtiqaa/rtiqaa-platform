# Durable notification acceptance implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Prove existing IN_APP notification persistence survives application restart and remains isolated; Production must never report successful memory-only storage when PostgreSQL is unavailable.
**Architecture:** Reuse notificationPersistence, NotificationService, identity transactions and migration009. Add one shared pool-selection guard; preserve nonproduction memory mode and existing SQL error propagation. Replace the dormant superuser RLS check with a self-contained real adapter/service acceptance fixture using a nonowner NOBYPASSRLS role, verified local TLS, one-connection pool and a separate disposable database. Register it in the existing SQL runner.
**Tech Stack:** Existing TypeScript/pg/node:test/disposable PostgreSQL17. No packages.
**Spec:** Bounded design below, from R1_READINESS P09/L05 and owner instruction to continue on the same branch.

## Design and scope

Baseline main b410f10293c8233efdc99deaffedcf449cd4e823; task head1847a2acf8ac804ce5fe6d1889cf6dfbfc056c0f on release/r1-launch-readiness-20261113, PR183 unmerged. Exact-head CI1126 and all DeepSource/Snyk passed. PR184 touches UI only; this task owns notification persistence and tests, no UI overlap.

Evidence gap: current notification SQL adapter and migration009 exist. Old notification_persistence_postgres test is outside the default runner, assumes preapplied schema and uses a superuser connection that bypasses forced RLS. It does not execute the adapter or prove restart persistence. Source pool selection also returns the Map adapter whenever getPostgresPool() is null, including Production.

Chosen minimal approach: throw NOTIFICATIONS_DATABASE_UNAVAILABLE if Production has no pool, consistently for create/list/count/read/read-all. Preserve development/test memory behavior. Do not catch SQL errors into memory. No new notification engine, schema/policy change, migration, provider/email/SMS/WhatsApp delivery, broadcast semantics, audit rewrite or Production operation. Database RLS is tenant-scoped; per-recipient filtering belongs to the trusted adapter, not a newly claimed recipient RLS policy.

## Global constraints

Node22.23.3; synthetic local data only. All destructive fixture SQL must target explicitly named loopback test databases. Existing forced tenant RLS and identity transaction-local account/tenant context remain. No owner merge/deployment/Production migration or paid activation.

## Review focus

- All five operations must reject missing/invalid Production pool configuration, including reads that could falsely appear empty.
- Nonproduction memory adapter must stay usable.
- Application role must really be nonowner/non-superuser/non-bypass, not a superuser RLS illusion.
- One-connection alternating tenants/recipients must not leak scope; no-context SQL must see no rows.
- SQL permission errors must propagate and leave no memory-only side effect; application process recreation must recover read state from SQL.

### Task1: IN_APP durable acceptance and fail-closed guard

**Files:** server/platform/notificationPersistence.ts; test/notification_pool_policy.test.ts; test/notification_persistence_postgres.test.ts; optional test/helpers/notificationPostgres.ts for fixture lifecycle; scripts/test-identity-postgres.mjs; docs/ACTIVE_WORK.md and docs/release/R1_READINESS.md.
**Interfaces:** Existing notification adapter signatures unchanged. New fixed error NOTIFICATIONS_DATABASE_UNAVAILABLE on missing Production pool. No new public endpoint or delivery guarantee.

- [x] Write missing-pool operations/service regression; run and observe unexpected successful memory results before implementation.
- [x] Add minimal guard; confirm rejection plus nonproduction compatibility. Keep SQL exceptions propagated.
- [x] Replace old RLS-only test with real service→adapter→SQL round-trip; verify tenant+recipient isolation, unread/filter/limit, repeated read timestamp, read-all scope, one-connection context cleanup, role-enforced RLS, new pool+child-process resume, SQL failures with no memory write. Register default SQL runner.
- [x] Focused notification/RBAC tests, TypeScript, complete ordinary suite/build and disposable SQL runner. Restore generated api/index.js.
- [x] One independent scoped review; fix material findings with regression evidence. Record boundaries honestly (no email/production/runtime acceptance).
- [ ] Commit/push on same branch, update183 and inspect exact-head remote checks. Owner retains merge/deployment/Production control.

## Execution evidence

- RED:7 missing/invalid Production pool operations (five adapter methods, service send and invalid-config create) produced unexpected successful memory results before the guard. A development-fixture count assertion was polluted by those failed writes; isolated its organization instead of treating it as a production bug.
- GREEN:8 pool-policy tests passed after the guard; development memory create/list/read remains available.
- Real PostgreSQL acceptance:9 tests passed on disposable PostgreSQL17, with forced RLS under a verified nonowner/non-bypass role. The child process uses asynchronous execFile so the parent TLS fixture remains responsive; an initial synchronous-child fixture blocked TLS and timed out, corrected in test scheduling only.
- No Production SQL/schema/provider operation. Focused notification/context regressions:22 passed,0 failed/skipped. TypeScript and build passed; generated api/index.js restored. Complete disposable PostgreSQL runner:535 passed,0 failed/skipped across33 test files. Full ordinary suite:1,507 passed,0 failed/cancelled,9 skipped across221 suites. SQL-specific acceptance ran separately in the disposable runner above; no live environment acceptance is claimed.

- Independent scoped source review found no Critical/Important issues. Reviewer did not independently confirm Node22 assertion counts or execute PostgreSQL; parent logs provide those results.
- Deferred minor: fixture cleanup currently stops later cleanup attempts if an earlier shutdown/drop fails; improve independent cleanup attempts/error aggregation later. It is confined to disposable test resources; default runner destroys the entire container. Effective-role RLS evidence uses admin bootstrap credentials plus startup SET ROLE, not proof of deployed least-privilege credentials.
