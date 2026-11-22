# Durable, private download URL issuance

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** An authorized download URL is returned only after its existing audit event is durably recorded, and neither cached URL responses nor raw internal errors expose the bearer link.
**Architecture:** Reuse the current storage authorization/service and recordAuditLog adapter. Replace only the download route's Map audit with an awaited durable write before HTTP success. Add no-store/private and fixed safe failure responses. Extend the existing real-JWT/PostgreSQL assignment storage fixture; mock only the external object provider.
**Tech Stack:** Existing Express/TypeScript/pg/node:test/disposable PostgreSQL17 and verified local TLS. No packages.
**Spec:** Current executable source evidence below; no roadmap-derived feature assumptions.

## Baseline and actual gap

Task starts at f484d319b6b19c2a930f4ad9887dacfb3b803d3a on release/r1-launch-readiness-20261113, PR183 unmerged; main b410f10293c8233efdc99deaffedcf449cd4e823. CI1128 and all analyzers passed. Other open PR184 touches UI only.

Current GET storage/download-url/:id already loads persisted metadata, checks current tenant/role/resource authorization, and uses StorageService.createDownloadUrl. Those protections and DTO stay. However it calls db.logAction only, returns no explicit private/no-store policy, and echoes arbitrary exception messages/prefixes (including provider/audit internals) in the public response. Existing recordAuditLog already supports durable SQL and fails closed in Production; no new engine is needed.

Scope: issuance audit only. Upload/finalize/deletion audit and irreversible provider operations are separate work, not silently changed. The event remains STORAGE_DOWNLOAD_URL_REQUESTED, not a claim that bytes were downloaded. A signed URL can be calculated before the audit, but must not appear in HTTP success/error or audit contents if recording fails. Do not store the URL, object key, disposition filename or arbitrary query in audit. Preserve missing/unavailable object404 and existing authorization403. Unknown provider/SQL errors become500 DOWNLOAD_ERROR with a fixed public message.

## Constraints and review focus

- Node22.23.3; no schema/migration/provider/auth/RLS policy changes, deployment, merge, Production operation or paid feature.
- Existing live JWT/SQL assignment/tenant guards are exercised, not replaced by trusted-header fixtures.
- External object provider is a fixture; this is not S3/R2 live runtime acceptance.
- Persist actor/tenant/resource only using the server context and metadata. No signed link in logs/errors.
- Failed audit returns no URL, no success response and no new audit row; metadata/provider object remains unchanged.
- Denied/foreign/missing requests do not create a granted-issuance event.
- Actual SQL audit state must survive pool and independent process recreation; application memory is not durability evidence.

### Task1: Complete existing download access audit

**Files:** server/platform/routes/storageRoutes.ts; test/assignment_submission_storage_postgres.test.ts; test/storage.test.ts. This plan records current source findings and evidence only.
**Interface:** Existing successful download DTO retained. Responses from the download handler carry Cache-Control:no-store, private. Unknown failures return generic DOWNLOAD_ERROR/500; OBJECT_NOT_FOUND remains404 with fixed safe message.

- [x] Add real-SQL regressions for durable audit, failing audit withholding URL, no-store, sanitized provider exception, denied-request non-events and process restart. Extend the existing provider fixture only at the external boundary. Observe relevant failures before production code.
- [x] Await recordAuditLog after existing authorization/signing and before success, add no-store, replace raw catch diagnostics with safe fixed responses. Do not change permission checks or storage service lifecycle.
- [x] Verify focused memory storage regressions and real JWT/SQL storage fixture, TypeScript, complete ordinary suite/build and default disposable SQL runner. Restore generated api/index.js.
- [ ] Independent scoped review; resolve material issues with regression evidence. Commit/push on same branch, update183 and inspect exact-head checks. No owner-controlled Production action.

## Execution evidence

- RED:5 new regressions failed against unchanged production code: no SQL issuance event,200 despite an audit rejection, missing no-store, raw provider error prefix, and no durable event to recover. Existing authorization/lifecycle cases and denied-request non-event case remained passing.
- GREEN:11 real JWT/PostgreSQL storage tests passed, including audit failure with no URL/body success, unchanged uploaded metadata/provider fixture object, sanitized provider failure, tenant/role denials and independent Node-process audit recovery.44 focused storage/authorization/lifecycle tests passed; TypeScript passed.
- Full ordinary suite:1,510 passed,0 failed/cancelled,10 skipped across221 suites. Complete disposable SQL runner:548 passed,0 failed/skipped across34 files. TypeScript/build/whitespace passed; generated api/index.js restored. No schema migration, Production provider request, deployment or merge. Independent review is recorded below.

- Independent scoped source review found no Critical/Important blockers; reviewer executed only read-only inspection and git diff --check, not tests/live database.
- Deferred minor coverage: explicit no-store assertions on early403/404 and safe service OBJECT_NOT_FOUND response. Header currently precedes all handler branches; existing role/tenant denials remain covered.
