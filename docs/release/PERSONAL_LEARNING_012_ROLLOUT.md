# Personal learning 012: preparation and activation gate

## 2026-11-19 — Owner-approved Production migration for PR #183

Target: **Rtiqa Platform** (Production). Owner authorized the database change after the read-only review.

The exact migration SQL files from `release/r1-launch-readiness-20261113@c06e1ef4bd029e5240e0dd53e8401a674a00002a` were applied in one transaction under PostgreSQL advisory transaction lock `8274619`: `006`–`012` and `090`–`092`. Each application-ledger marker was written only after its matching SQL completed in that same transaction. No `001`–`005` migration was replayed. The preflight confirmed the already-present `006`–`008` objects, zero duplicate composite keys for the affected academic/membership keys, and absence of the later migration tables.

Post-commit read-only checks confirmed:
- All 15 required application markers, `001`–`012` and `090`–`092`, are present.
- Tables required by `009`–`012` and `090`–`092` exist and were empty immediately after application.
- The `008` question-bank policy now uses `app.current_tenant_id`; RLS is enabled and forced on `question_bank_items`.
- RLS is enabled and forced on the new account-owned learning tables and the notification/global-interest tables, with the expected account/tenant policies.

This used the Supabase SQL connection to execute the source-controlled SQL in a locked transaction; the repository migration runner itself was not invoked. The separate Supabase management migration history was not edited and remains distinct from `public._schema_migrations`; do not replay these files through a later CLI workflow until the two histories are explicitly reconciled.

No backup restoration rehearsal was available to verify in this session. The owner authorized this additive, atomic transaction; this record does not claim a tested backup/restore or live application acceptance. No application deployment or PR merge was performed.


## 2026-11-19 — Live read-only Production/Preview reconciliation for PR #183

**Production / Rtiqa Platform** is not ready for PR #183 deployment. Direct read-only
queries of the application's `public._schema_migrations` found only
`001_initial_schema` through `005_attendance_session_integrity`.
**Ten required versions are missing:** `006`, `007`, `008`, `009`,
`010`, `011`, `012`, `090`, `091`, and `092`.

**Do not treat all ten as unapplied SQL.** The actual Production schema
already contains the AI-usage membership column and quiz/question-bank
structures from `006–008`, while the application ledger lacks their
markers. Production and Preview have matching column, constraint and index
catalog fingerprints for the eight reviewed AI/quiz-related tables; seven
of eight policy fingerprints match. The `question_bank_items` policy
**differs materially**: Production checks `app.current_organization_id`,
whereas this branch's `008_question_bank.sql`, Preview and the server
transaction context use `app.current_tenant_id`. The latter is authoritative.
This is a **confirmed policy/schema drift**, not approval to run `008`
or to mark it complete. Verify the complete 006–008 schema, role privileges,
application nonowner RLS and migration provenance; prepare an explicitly
reviewed additive policy correction and only then reconcile the ledger
in one separately approved, locked transaction.

Production has none of the inspected `009–012` and `090–092` application
tables (notifications, outbox, content publishing, personal reading,
practice attempts, global feature interest). These migrations require
**actual schema application and validation**, followed by their legitimate
ledger entries inside the approved transactional migration process.
**Preview** already has every required application marker and the expected
learning/notification/publication tables. Do not reapply them there.
The Supabase management migration history is separate from this app's
`public._schema_migrations`, and must not be copied into it blindly.

Read-only evidence can be repeated with
`scripts/sql/r1-migration-inventory-read-only.sql` against an explicitly
selected authorized database using verified TLS; it makes **no changes**
and fails on an absent/shadowed ledger. It checks all 15 required markers,
expected objects, constraints, per-object RLS and the known 008 policy drift.
It is a diagnostic, not a deployment action or an automated GO decision.

Supabase's security advisor additionally reports a pre-existing
`public.rls_auto_enable()` SECURITY DEFINER function executable by
`anon` and `authenticated` in both projects. Review its caller/owner and
remove public EXECUTE through an approved security change; do not casually
replace it or grant broader roles. This finding is independent of the PR's
personal-learning logic.

**Production activation remains blocked** until the owner approves the
specific Production target, verifies backup **and test restoration**, reviews
006–008 drift and app/management ledger reconciliation, confirms the exact
migration source hashes and 009–012/090–092 SQL order, and approves a
maintenance/rollback plan. This session ran **only metadata read queries**;
no Production or Preview SQL mutation, marker insert, migration, or merge.


## 2026-11-19 — Preview-only application record

The approved SQL sources `006_ai_usage_membership_context`, `007_online_assessments`, `008_question_bank`, `009_durable_notifications`, `010_background_jobs`, `011_content_publication`, `012_personal_learning_progress`, `090_personal_learning_progress`, `091_personal_learning_events`, and `092_global_feature_interest` were applied to **Rtiqa Preview only** in one SQL transaction. The application ledger `public._schema_migrations` was verified at `001–012` and `090–092`. The expected tables were present; newly created tables were empty at verification. No command was run against Rtiqa Platform/Production.

This was direct SQL execution, not the repository migration runner. The runner's advisory lock was not exercised. The separate Supabase management migration list still reports only its five earlier entries (`001–005`); it is not the application's `public._schema_migrations` readiness ledger. No synthetic provider-history entries were added. Before using a future Supabase CLI migration workflow, confirm how it relates to the repository's `src/db/migrations` runner to avoid replay or false history.

The Preview deployment was unavailable for end-to-end health or learner-flow acceptance. Backup/restore rehearsal and runtime application acceptance remain unverified. Do not rerun these SQL files on Preview; do not treat this record as authorization to modify Platform/Production or as release approval.

Status: preparation plus Preview-only application recorded below. No Platform/Production database was changed.

## 2026-11-18 reconciliation with main (PR #183)

The branch now includes both independent-learning implementations. They have **different responsibilities**:
- `090_personal_learning_progress.sql` is the existing main read/resume ledger (`personal_learning_progress`: account, content version, IN_PROGRESS/COMPLETED).
- `091_personal_learning_events.sql` is the existing main practice-event ledger (`personal_learning_events`).
- `012_personal_learning_progress.sql` is PR #183's additional reviewed-activity replay/attempt model. Following conflict resolution, it creates **`personal_learning_activity_progress`** (JSON activity state), alongside **`personal_learning_attempts`**. It must never create or redefine the main `personal_learning_progress` table.

These are not interchangeable APIs or payloads. Preserving two state models is an interim compatibility contract, not evidence of a unified learner dashboard. Activity completion and read-progress completion must not be silently conflated. No migration for legacy learner data is implied.

**Migration warning:** The 012 SQL file changed in the branch during the merge. The SHA256 previously recorded below is obsolete; compute the current source hash at the exact approved commit. If any environment has already recorded an older 012 marker or holds an earlier 012 schema, treat it as schema drift and STOP. Do not replay/overwrite 012 or edit the ledger to make readiness green. Inventory 012, 090 and 091 together, compare constraints/policies/data, and approve a separate additive reconciliation plan before touching that environment.

The bundled health manifest now expects `001–012` **and** `090–092`; it only checks complete migration markers, not table shape or real provider readiness. A complete marker set does not authorize publication or deployment. Production requires explicit owner approval and independent backup/restore evidence.

The source audit gate remains blocked by GHSA-fc5q-39xc-vjpf affecting dev-only `picomatch@4.0.7` through Vite; as of 2026-11-18 GitHub's reviewed advisory reports no patched upstream version. Do not use a fake lockfile bump or suppress the audit to claim remediation. Reassess on an official patch, test dependency resolution, then rerun the unchanged security gate.

The owner authorizes the named target, maintenance window, merge/deployment and migration separately. Repository-wide `db:migrate` applies every pending file; it is **not** a command to apply only012.

## Scope and immutable input

- Existing PR183 implements personal reading/practice. Historical pre-merge baseline: `b410f10293c8233efdc99deaffedcf449cd4e823`. Updated branch base: `4481e8f6e95f83b5671f3cf58f2e1d125c30e986`.
- Migration: `src/db/migrations/012_personal_learning_progress.sql`.
- SHA256: calculate from the exact approved branch commit; the earlier hash is invalid after the conflict-resolution edit.
- Prerequisite:011 publication schema and identity users table, correctly applied and recorded.012 creates two private account-scoped tables, four cascading foreign keys, primary/check constraints and forced account RLS; it changes no existing learner rows.
- Do not publish any activity until the approved target has012 and runtime acceptance passes. Text-only catalog remains usable without012. No content publication, paid integration or eligibility approval is implied.

## Read-only evidence collection

Use an approved direct database connection with verified TLS and a role authorized to inspect the intended schema. Do not paste URLs, passwords or full connection diagnostics into tickets/logs. Select the target schema explicitly through trusted connection configuration; do not rely on an inherited search path. The inventory reports `current_schema()` and database role, not target identity: independently match the provider project/environment to the approval.

With libpq `PGSERVICE` configured securely, including host/database/user, `sslmode=verify-full`, trusted CA and intended search path:

```bash
psql -X --set=ON_ERROR_STOP=1 --file=scripts/sql/personal-learning-012-preflight.sql
sha256sum src/db/migrations/012_personal_learning_progress.sql
```

The SQL uses a bounded, repeatable-read, read-only transaction and ends with ROLLBACK. It reads schema metadata and the two migration markers only; no learner records. On error, stop; a dedicated psql process closes and rolls back. Do not reuse an errored transaction or disable TLS/permissions to obtain output. The report is a diagnostic inventory, **not an automatic GO decision**. A missing or shadowed ledger fails closed, including fallback through another search-path schema. Foreign-key output includes referenced schema/table explicitly. Its snapshot is not a lock against later deployment/schema changes; repeat immediately before an authorized operation.

Review and record all result sets:

| Observation | Decision |
| --- | --- |
| Ledger missing,011 absent/unrecorded, missing dependencies, unexpected schema/role, or unreadable metadata | BLOCKED; investigate prerequisite/target without applying012 |
|011 recorded and structurally correct;012 unrecorded; both012 tables absent | Candidate for separately authorized012 application |
|012 recorded and both tables structurally correct | Already applied; do not rerun CREATE POLICY statements |
| Only one table exists, tables exist without012 marker, marker exists without tables, wrong constraints or RLS/policies | DRIFT; stop, prepare a separate reconciliation with data-preservation review |

Compare columns and constraints with011 and012 source, not table counts. Both new tables require `relkind=r`, enabled and forced RLS, nonnullable varchar64 account/version references to the intended schema's users/content versions with ON DELETE CASCADE. Progress PK is(account_id,version_id), attempt PK is(account_id,event_id); JSON payloads must be objects and event ID constrained. Verify both expected policies use account equality with transaction-local `app.current_account_id` in USING and WITH CHECK. Inspect **all** policies: an extra permissive policy may bypass the expected restriction. A superuser/BYPASSRLS application role defeats RLS even with FORCE; the catalog role output concerns the inspecting role only, so verify the actual application role independently and test nonowner behavior.

## Evidence required before asking for activation approval

Record a release ticket with: exact application SHA and migration hash; named provider project/environment/schema; complete prerequisite/ledger review; exact authorized SQL procedure and executor; backup identifier/time and a successful restore rehearsal into an isolated database; maintenance/concurrency plan; monitoring owner and rollback trigger. Never invent missing backup or restore evidence. No credentials or learner data in this ticket.

The selected executor must apply **only the approved012 file and its ledger entry atomically**, under the repository migration serialization lock, after rechecking prerequisites/current markers. Review the existing runner's locking/ledger conventions before preparing the target-specific transaction. Do not run this standalone SQL twice, hand-insert a marker to hide drift, or turn on RUN_MIGRATIONS to bypass review. This document deliberately supplies no Production mutation command; target and restore evidence are currently unknown.

## Post-application and runtime acceptance

Repeat the read-only inventory and verify full schema/policies and012 marker. On the approved application SHA, use a synthetic account and reviewed test activity in an approved nonpublic/test context: wrong answer, correct answer, uncertain-response same-event retry, new session resume, cross-account denial, revoked/expired content denial. Confirm no key leakage from public catalog metadata and no institution grade changes. Capture safe counts/statuses only. Health/connection success alone does not establish this acceptance.

The bundled release health check requires every001–012 and 090–092 ledger marker. An environment missing012 (or any historical prerequisite) will return503 under Production semantics after this application version is deployed. Do not bypass this with an unearned ledger entry: coordinate approved schema readiness before exposure. This ledger gate does not replace the structural/policy inventory above.

Merge can automatically deploy main. Therefore coordinate the migration/application sequence explicitly before owner merge; the source-only PR is not authorization to migrate or enable activity content. Keep automatic previews disabled for this work branch, as requested. Global release gates remain in R1_READINESS.md.

## Rollback and retention

Stop new activity publication and disable practice through an explicitly reviewed application change if runtime acceptance fails. There is no existing practice feature flag to assume. Keep public metadata redaction even when practice UI/routes are disabled: reverting to the old raw projection could reveal correct answers already stored in version metadata. Preserve012 tables, attempts, progress and ledger; no DROP/TRUNCATE/down migration is authorized. Restore/reconciliation needs separate target-specific approval and data-loss assessment. Existing rights revocation is available only through its authorized content workflow; do not silently revoke real learner content as a technical rollback.

## Local evidence

`test/personal_learning_preflight_postgres.test.ts` exercises missing ledger,011-only readiness inventory, tables without marker, applied012 and forced-RLS drift against disposable PostgreSQL. It verifies read-only transaction mode, rollback and unchanged ledger/attempt rows. Registered in the default isolated PostgreSQL CI runner. These fixtures do not prove provider schema, backup, restore or Production acceptance.

Reproduce the bounded inventory test without selecting a deployment database:

```bash
node scripts/test-identity-postgres.mjs test/personal_learning_preflight_postgres.test.ts
```

The runner creates/removes disposable PostgreSQL17. The final focused test passed, including cross-schema ledger fallback rejection and explicit foreign-key target verification. Independent source review closed that target-resolution finding with no remaining blockers. No deployed environment was inspected by these checks.

Complete local disposable SQL runner:518 tests passed, zero failures/skips across31 test files. TypeScript and build passed; generated `api/index.js` restored. These results describe this preparation change, not Production readiness.

Full ordinary suite:1,495 passed, zero failures/cancellations,7 skipped across221 suites. PostgreSQL-specific skips are covered by the separate disposable SQL runner above. Remote checks must be verified on the new commit; earlier PR checks do not cover this addition.
