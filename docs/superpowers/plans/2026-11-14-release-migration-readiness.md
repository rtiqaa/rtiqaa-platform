# Release migration readiness implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Production platform health must reject an incomplete migration ledger for the exact bundled release.
**Architecture:** Keep the existing health route and connection/TLS policy. Bundle an explicit required-migration manifest (001–012), compare every marker rather than trusting the latest row, and return safe missing-version diagnostics. The manifest is checked against source SQL filenames in tests; runtime does not depend on filesystem SQL assets.
**Tech Stack:** Existing TypeScript, Express, node:test, pg and disposable PostgreSQL17. No dependencies.
**Spec:** Design and scope below; derives from R1_READINESS P11/L05 and owner delegation to continue on this branch.

## Design and scope

Root cause: getMigrationStatus queries only the latest marker and sets migrated=Boolean(version). Production /api/v1/health treats that as schema readiness. A ledger containing only001 or only012 therefore passes the migration gate.

Choice (CTO implementation decision under existing delegation): compare the complete bundled manifest. Checking only012 misses historical holes; a full live structural/backup/provider audit is a separate release gate. Preserve version/tablesCount compatibility; add requiredVersion and missingMigrations when the ledger is readable. Query public._schema_migrations explicitly. Driver exceptions become a fixed safe diagnostic. No SQL application, runtime auto-migration, startup abort, auth/tenant/storage policy change or claim of structural/restore readiness.

Baseline: main b410f10293c8233efdc99deaffedcf449cd4e823; task starts at6312112ccbd7d6e42ee68667ceba297fb60d5433 on release/r1-launch-readiness-20261113, PR183 unmerged and all checks successful. Owner explicitly requested same-branch continuation. New PR184 changes personal/catalog UI (including overlap with prior183 UI); this task owns only readiness files and does not resolve or merge that PR.

## Global constraints

Node22.23.3. Keep verified TLS and Production migration approval. Readiness failure must remain503 in Production and existing development/memory health behavior remains unchanged. Migration files/data/ledger are never modified by the production status function.

## Review focus

- Latest012 alone or a newer unknown marker must not hide older gaps.
- Full markers inserted in reverse order still satisfy requirements.
- Missing/unreadable ledger and disconnected SQL must fail closed without raw database messages.
- No SQL-file filesystem dependency in a bundled serverless handler.
- Ledger readiness does not prove table structure, RLS, storage requests or restore evidence.

### Task1: Complete-release ledger gate

**Files:** src/db/migrate.ts; new src/db/migrationRequirements.ts; test/migration_readiness.test.ts; test/migration_readiness_postgres.test.ts; scripts/test-identity-postgres.mjs; docs/ACTIVE_WORK.md; docs/release/R1_READINESS.md; docs/release/PERSONAL_LEARNING_012_ROLLOUT.md.
**Interfaces:** getMigrationStatus() remains callable without arguments and returns migrated/version/tablesCount plus safe requiredVersion/missingMigrations diagnostics. Export REQUIRED_MIGRATIONS readonly manifest for release inspection.

- [x] Write real-PG regression for one marker and observe migrated=true assertion failure before implementation. Use a separate disposable loopback test database and existing TLS fixture; never mutate runner's shared fixture database.
- [x] Add manifest/source parity and complete/partial/empty/gapped/future-marker tests; production HTTP health must be503 with a gap and200 with complete markers and fixture storage config. Confirm safe error on missing ledger and disconnected failure. Check ledger unchanged.
- [x] Implement bundled required set and complete comparison; preserve latest-version and table-count fields, safe diagnostics and connection policy.
- [x] Run focused tests, existing infrastructure/health regressions, TypeScript, full npm test, build and default disposable PostgreSQL runner. Restore generated api/index.js.
- [x] One fresh independent review, address material findings with regression evidence. Record outcome and rollout consequence: absent012 now causes503 until separately approved activation; do not merge/deploy blindly.
- [ ] Commit/push to same branch, update183 scope/evidence and inspect new exact-head checks. No merge/deployment/Production migration.

## Execution evidence

- RED: real PostgreSQL fixture reproduced three false-readiness cases (001 only,012 only, historical gap plus999) and raw missing-ledger error. Four subtests failed as expected before production code changed.
- GREEN:8 real PostgreSQL/HTTP tests passed;55 focused health/TLS/manifest tests passed; TypeScript passed. SQL fixture uses a separate loopback database and existing verified TLS fixture; no live database involved.
- Independent source review found no Critical/Important blockers and independently ran manifest test with exit0. Reviewer did not independently run PostgreSQL integration.
- Deferred minor: extra shadow-schema ledger regression; implementation already hard-qualifies public ledger, so no current fallback defect. This is future regression coverage, not a waived safety failure.
- Complete disposable SQL runner:526 passed,0 failed/skipped across32 test files. Build passed and dist/server.js includes the required012 manifest and comparison helper. Generated api/index.js restored. Full ordinary suite:1,499 passed,0 failed/cancelled,8 skipped across221 suites; PostgreSQL-specific skips were exercised by the separate SQL runner; no Production migration/deployment/merge.
