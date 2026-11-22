# Rtiqa — Testing & Verification

## Purpose

Testing is evidence for a specific stage of readiness. Passing unit or CI tests does not by itself mean a feature is deployed or accepted in Production.

## Required verification ladder

Use the smallest useful test first, then broaden:

1. focused test for changed behavior;
2. relevant subsystem/regression tests;
3. lint and TypeScript checks;
4. application build;
5. isolated PostgreSQL tests when persistence/security is affected;
6. full CI;
7. Preview browser acceptance for user journeys;
8. Production verification only after an explicitly approved deployment.

## Current CI gate

`.github/workflows/ci.yml` currently performs:

- `npm ci`;
- `npm run lint`;
- build with migration/database environment removed and `RUN_MIGRATIONS=false`;
- generated API bundle upload as a diagnostic artifact only;
- `git diff --check` whitespace validation;
- `npm test`;
- isolated PostgreSQL identity/security tests via `node scripts/test-identity-postgres.mjs`;
- isolated PostgreSQL library parity and tenant isolation tests via `node scripts/test-identity-postgres.mjs test/isolated/library_read_models_postgres.test.ts`;
- focused quiz/gradebook PostgreSQL guards via `node scripts/test-identity-postgres.mjs --quiz-guards`;
- `npm audit --omit=dev --audit-level=high` as a blocking production-dependency security gate. Snyk continues to scan the full dependency tree; the current high-severity `picomatch` advisory is in the Vite build-tool chain, has no upstream fixed release yet, and is tracked at https://github.com/micromatch/picomatch/pull/238.

The workflow uses Node `22.23.3`.

## Security regression contract

Changes involving identity, SIS, gradebook, attendance, assessments, parents, behavior, notifications, or audit should test authorized same-tenant success plus wrong-role, cross-tenant, and revoked-relation denial where applicable. Sensitive data must not leak through responses or logs, and destructive academic actions must preserve integrity rules.

## PostgreSQL and TLS tests

Persistence tests should use isolated/disposable PostgreSQL and must not point at Production. A failure caused by Production safety logic should be fixed at the test/runtime boundary or secure configuration—not by weakening Production TLS, RBAC, tenant isolation, or fail-closed behavior.

The current TLS regression contract verifies that Production PostgreSQL uses certificate validation, defaults to Node's trusted CA store, accepts an explicit `POSTGRES_CA_CERT` only as a custom CA, and prevents TLS-related `DATABASE_URL` query parameters from overriding the runtime TLS policy. Production-mode PostgreSQL regression fixtures use a verified loopback TLS fixture rather than disabling certificate validation.

Relevant focused coverage includes `test/postgres_runtime_tls_security.test.ts`, `test/postgres_tls_fixture.test.ts`, and the shared `test/helpers/postgresTls.ts` fixture used by isolated persistence suites.

## Browser acceptance

Before calling an end-to-end platform slice release-ready, verify the signed-in Preview journey:

`School/Admin → Teacher → Student → Parent`

Verify that the UI is reachable, actions call the intended API, persisted data is visible to the correct actor, and unauthorized actors cannot see or mutate it.

## Interpreting green CI

Green CI does **not** prove that a migration ran in Production, provider credentials are configured, real email/storage/AI delivery succeeded, or Preview/Production browser journeys passed. Those require separate evidence.
