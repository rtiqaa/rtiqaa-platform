# Administrator recent activity reads the existing durable audit

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Administrator dashboard recent activity shows the current organization's five newest SQL audit records after restart, rather than process memory.
**Architecture:** Reuse listAuditLogs, already used by the audit page, in the existing admin stats branch. Preserve the response shape, role checks, other statistics and nonproduction memory behavior. Extend the existing real-JWT/PostgreSQL dashboard fixture; no new reader or audit engine.
**Tech Stack:** Existing Express/TypeScript/node:test/pg/disposable PostgreSQL17.
**Spec:** Fresh current-source evidence below, not historical roadmap labels.

## Source evidence, baseline and scope

Baseline task1a2f85317413b1709f2c58e3073ac10a2d322a51, main b410f10293c8233efdc99deaffedcf449cd4e823, same release/r1-launch-readiness-20261113 branch and open PR183. Exact-head CI1130/all analyzers passed. A fresh PR184 file check found no overlap with the dashboard API or SQL fixture owned by this task.

Current AdminDashboardPage renders stats.recentLogs. dashboardRoutes /stats reads SQL-backed user/academic counts but calls db.getAuditLogs(orgId,5) for this field. The dedicated audit route already uses listAuditLogs and existing producers persist SQL. Therefore administrator recent activity can omit durable events or show memory-only events and disappear after restart. Complete this one read path; do not rebuild completed writes or invent missing functionality from old documents.

## Contract and review focus

- Keep recentLogs camel-case AuditLog shape and five-newest contract, current server-derived tenant/actor, ORG_ADMIN/SUPER_ADMIN branch and all nonadmin stats unchanged.
- Reuse listAuditLogs(orgId,5,user.id); its SQL failures must reach existing generic500 rather than an empty or memory-only feed. This matches other required-data failures in /stats.
- SQL-only fixture events and a conflicting Map sentinel prove which source is authoritative. A newer foreign-tenant record must not leak, including for one account with two organization memberships.
- Verify after application/runtime-pool restart with cleared memory. Reuse existing real JWT/session-context middleware and SQL models, not mock responses.
- Existing memory behavior remains through listAuditLogs' development adapter. No UI/type/schema/migration/auth/RLS/provider change, deployment, merge or Production operation.

### Task1: Correct the current dashboard read source

**Files:** server/platform/routes/dashboardRoutes.ts; test/student_dashboard_persistence_postgres.test.ts. Existing fixture and default SQL registration are reused.
**Interface:** GET /api/v1/dashboard/stats data.recentLogs remains an AuditLog[] limited to5. Unreadable required audit source returns existing SERVER_ERROR500.

- [x] Extend existing SQL fixture with one admin account/two memberships and four regressions: five newest SQL-only records despite Map sentinel; other organization context isolation; restart/cleared memory; SQL audit read failure/recovery. Observe expected failures before changing production code.
- [x] Replace only Map recentLogs with awaited existing listAuditLogs and extend its existing import. Preserve other stats/guards/response.
- [x] Focused dashboard/context/audit tests, TypeScript, complete ordinary suite/build and default disposable SQL runner; restore generated api/index.js.
- [ ] Independent scoped review, address material findings with regression evidence, commit/push to same branch and inspect exact-head checks. No owner-controlled Production action.

## Execution evidence

- RED: four real-JWT/SQL cases failed before production change: Map sentinel replaced five durable events, other-org activity was empty, restart lost activity, and missing audit table still returned200. Seven existing student dashboard cases passed.
- GREEN:11 real JWT/PostgreSQL dashboard tests and31 focused API/infrastructure/context/audit tests passed; TypeScript passed. Current UI trace confirms platformApi.getDashboardStats requests /dashboard/stats and AdminDashboardPage sets stats from data and renders recentLogs directly; no UI change was needed.
- Complete disposable SQL runner:552 passed,0 failed/skipped across34 files. Build passed; generated api/index.js restored. Full ordinary suite:1,510 passed,0 failed/cancelled,10 skipped across221 suites; independent review is recorded below. No Production data/provider/schema/deployment/merge operation.

- Independent scoped source review found no Critical/Important findings; reviewer ran git diff --check only, no application tests or database access.
- Deferred bounded maintenance improvement: later admin regressions depend on records seeded by the first admin case, matching this file’s existing sequential fixture; future per-case setup would improve filtered-test independence.
