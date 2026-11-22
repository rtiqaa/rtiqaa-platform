# Durable production identity

## Website integration (pending review)

The corporate homepage and standalone `api/contact.ts` / `api/demo.ts` handlers are
preserved. The Express application delegates to those same Resend handlers and mounts
the platform API under `/api/v1`. `/platform` retains the platform UI. Application
startup uses one asynchronous factory; production identity initialization still fails
closed before serving platform traffic, and Vercel caches that initialization safely.

Builds generate ESM `dist/server.js` and tracked `api/index.js`. Builds have no automatic
migration hook. Database migration commands are separate explicit operations.
Use Node 22.23.3 and npm 11.9.0 for lockfile installation and reproducible bundles.
Vercel source configuration routes platform/health/subscription requests to the
generated handler while contact/demo retain their standalone functions.

Typechecking follows the active website entry point and all its imports (including the
platform UI), plus database, server, script, API and test sources. Unreachable old
marketing pages are not entry points. Strict checking is retained without suppressions.
Students use the authenticated API client and the real academic endpoints. Analytics
uses the shared server response contract; absent grades remain null rather than an
invented score, and enrolled students without grades are not classified as evaluated.
Contract regressions exercise the local HTTP API, token-bound tenant selection,
missing-session rejection, and analytics rendering. No production validation is run
as part of this local integration.

Production startup requires PostgreSQL and recorded migration 003, including the
Vercel handler; initialization failure returns a generic 503 without caching a failed app.

Production account operations use `server/platform/identity/postgresRepository.ts`
through the asynchronous `identity` facade. The legacy `PlatformDatabase` Maps
remain a development/test adapter and support other existing feature stores;
production identity/authentication callers do not use them as their authority.
Organizations, users, provider links, memberships, role/status changes, invitations,
and password/email/phone recovery records use the existing PostgreSQL tables.

Pre-tenant identity lookup is server-only and uses the existing trusted backend
connection (the Supabase backend database role). Never give this connection to a
browser or tenant client. Existing RLS policies/grants remain unchanged. Tenant
mutations use explicit tenant predicates and transaction-local tenant/user settings;
request authorization reloads current users and memberships rather than trusting
stale token roles. Tenant deletion removes a membership, preserving the universal
identity and memberships in other schools.

The Supabase backend connection is expected to be an owner/privileged role, so
ordinary `ENABLE ROW LEVEL SECURITY` does not protect the application from its own
owner queries. Explicit repository predicates and route authorization are the
enforced application boundary. `FORCE ROW LEVEL SECURITY` and runtime role/grant
changes are intentionally out of scope. A tested non-owner runtime role is a
separate deployment-hardening task.

School registration commits its organization, admin identity/password, membership,
and initial academic structure in one transaction. A failed operation rolls back
before a successful response can be sent. Authenticated onboarding can set a
policy-validated backup password and retain existing providers/memberships.
Unauthenticated school creation requires a password; no shared default is assigned.
Public production registration creates a personal PENDING identity; client-supplied
institutional roles do not create memberships. Super-admin whitelist promotion requires
a verified email, and school creation does not falsely mark an email verified.
The API client accepts organization-less personal identities without changing the UI.
PBKDF2 hashes keep the existing format. Password login rejects absent/empty passwords,
missing/malformed hashes, and incorrect passwords. Hashes are removed at the API
response boundary. Recovery tokens are consumed transactionally and cannot be replayed.
New high-entropy recovery tokens have an indexed SHA-256 lookup fingerprint in
addition to their salted verifier. Pre-003 tokens retain a NULL-only compatibility
scan until outstanding links expire.

Google credential verification calls Google's tokeninfo endpoint and checks the
configured audience, issuer, expiry, and verified email. OAuth code exchange uses
Google's token/userinfo endpoints and requires a verified email. Decoding a JWT alone
cannot authenticate anyone. Test shortcuts require test mode and a test input prefix.
Verified Google identities resolve existing normalized email/Google IDs transactionally;
unique indexes and a bounded concurrency retry prevent duplicate identities.
When Google claims an existing unverified email/password identity, the unverified
password is cleared and prior sessions are revoked to prevent account pre-hijacking.
Verified existing identities retain their passwords. Users can verify their email
before linking, or set a new backup password after Google authentication. A durable
`auth_version` revokes stale tokens after password/identity-verification changes.
OAuth authorization-code state is opaque, stored only as a database hash, expires
after ten minutes, and is atomically consumed once. A per-flow host-only HttpOnly
SameSite=Lax cookie binds the callback to the initiating browser. Popup messages
target one validated origin, and the opener verifies origin, popup source, and flow id.

## Production database safety pipeline

Production database operations use two separate manually dispatched GitHub Actions
workflows. Neither workflow runs on a push, pull request, deployment, completion of
another workflow, or Vercel build.

The repository must have a GitHub Environment named `production`. Store the direct or
session PostgreSQL connection only as the Environment secret `DIRECT_DATABASE_URL`.
Do not create a repository secret with that name, do not store `DATABASE_URL` as a
substitute, and do not persist `RUN_MIGRATIONS` as a secret or environment variable.
Configure the `production` Environment with required reviewers and prevent
self-review. Restrict deployment branches/tags to the protected `main` branch.

### Read-only preflight

Run **Production identity preflight** from the Actions tab and select `main`. The
default-branch guard finishes before the job enters the protected Environment. After
reviewer approval, the workflow checks out the dispatch SHA, verifies that it contains
the reviewed identity baseline, installs the locked dependencies without lifecycle
scripts, and runs:

```bash
env -u NODE_OPTIONS -u RUN_MIGRATIONS -u DATABASE_URL PGSSLMODE=require \
  node node_modules/tsx/dist/cli.mjs scripts/preflight-identity.ts
```

The command opens `BEGIN READ ONLY`, performs SELECT/catalog validation, rolls back,
and closes the connection. It checks that migration markers 001 and 002 exist, marker
003 does not, and the database is an exact compatible migration-002 baseline. Output
redacts duplicate email values. Failure stops the workflow; it never triggers the
migration workflow.

### Approved migration 003

Only after a separately reviewed passing preflight, run **Production identity
migration 003** manually from `main`. Type `MIGRATE_PRODUCTION_003` exactly. The typed
confirmation and default-branch guard run before any production Environment approval
or database connection. A required Environment reviewer must then approve the job.

The approved job verifies the checkout SHA, every local script/module/configuration
input in the database-operation runtime, dependency lockfile integrity, and the exact
expected migration-file set. Secret-bearing steps invoke the checksum-pinned `tsx`
entry point directly rather than mutable npm scripts. It reruns the read-only preflight
using the current production state. Only when every guard passes does the migration step provide
`RUN_MIGRATIONS=true` to the checksum-pinned migration runner. The flag is scoped to that command and
is never stored. The existing runner holds its advisory lock and wraps preflight,
migration 003 DDL, and the `_schema_migrations` marker in one PostgreSQL transaction.
Any error rolls the transaction back. Never execute migration 003 statement-by-statement.

After commit, the workflow invokes the checksum-pinned verification entry point in a new read-only
transaction. Verification requires the 003 marker, all expected columns/indexes,
constraints, the `ON DELETE SET NULL` organization FK, and an RLS-enabled
`oauth_states` table. Verification failure fails the workflow and performs no repair.

Both production workflows share the non-cancelling
`production-database-operations` concurrency group, use read-only GitHub token
permissions, and have bounded timeouts. Never upload database output as an artifact
or paste secret-bearing logs into an issue.

Ordinary pushes and pull requests use `.github/workflows/ci.yml` without a GitHub
Environment or production secrets. CI typechecks, builds with migrations disabled,
checks patch whitespace, runs the default suite, and runs the focused identity
suite against a disposable loopback PostgreSQL container. The dependency audit remains
visible but non-blocking while its documented upstream advisories have no fixes. Enable
GitHub Secret Protection/secret scanning in repository settings when the repository
plan supports it; PR CI itself never receives `DIRECT_DATABASE_URL`.

Production cleanup is intentionally not automated. Duplicate identities, invalid
roles/statuses, orphaned records, and membership conflicts must stop preflight. Any
remediation requires its own reviewed plan, tested SQL, backup, and explicit approval;
these workflows never delete, merge, rewrite, or guess how to repair production data.

Normal Vercel deployments and application builds must keep `RUN_MIGRATIONS` unset or
false. They must never run production migrations. After an authorized migration and
verification, separately confirm `APP_URL`, exact `APP_ALLOWED_ORIGINS`, and the sized
`PGMAX_POOL`, then perform application smoke tests without displaying hashes or secrets.

Migration 003 permits organization-less identities, changes the legacy organization
FK from `ON DELETE CASCADE` to `ON DELETE SET NULL`, adds personal roles, timezone and
session versioning, enforces normalized-email/non-empty Google-ID uniqueness, and adds
the membership statuses used by the application. Token lookup columns and the
short-lived `oauth_states` protocol table are not a parallel user/identity store.
Existing RLS policies and grants are unchanged.

For Vercel with Supabase's transaction pooler, `PGMAX_POOL` is per isolate. The code
default is 5; size it so peak isolate count multiplied by this value remains within
the project connection budget. `APP_URL` must be the canonical HTTPS origin. Any
deliberate exact alias must be listed in comma-separated `APP_ALLOWED_ORIGINS` and its
callback URI registered with Google. Wildcard origins are not accepted.

Old memory-only accounts cannot be reconstructed from a vanished process. They need
controlled recreation or recovery from independently retained data. This change does
not complete persistence for every academic/SIS/AI feature; that is separate scope.

## Reproducible checks

Install existing locked dependencies, then:

```bash
node scripts/test-identity-postgres.mjs
npm test
npm run lint
npm run build
npm audit --audit-level=high
```

The first command creates and removes its own PostgreSQL 17 + pgvector container,
uses generated local credentials, binds only loopback, and ignores deployment database
URLs. It requires Docker and runs the durable identity suite with actual PostgreSQL.
Alternatively the suite accepts `RTIQA_IDENTITY_TEST_DATABASE_URL` only for loopback
and a database named `rtiqa_identity_test` (or its explicitly allowed test suffix).
It drops that isolated database's public schema to install the real schema/migrations.

Without that binding, `npm test` does not run the durable PostgreSQL suite. The legacy
`test/pg_integration.test.ts` also remains unrun without `TEST_DATABASE_URL`; its
placeholder must not be counted as real PostgreSQL coverage. A separate broader run
against an isolated database exposed existing vector-suite defects: stale `users.name`
fixtures, invalid parameterized `SET LOCAL` statements, and RLS tests using a privileged
connection. Those unrelated source/test files are unchanged.

## Executed validation

- Isolated PostgreSQL 17 + pgvector durable identity suite: 34 passed, zero
  failed/skipped. This includes a clean migration-002 upgrade, preflight failures
  and transactional rollback, a second idempotent migration run, cross-process
  authentication, atomic registration rollback, OAuth state replay/tampering/origin
  checks, invitation races, token lock isolation, tenant identity boundaries, and
  a restricted-role RLS check.
- Default `npm test`: 268 passed, zero failed (does not exercise unbound PostgreSQL
  suites).
- `npm run lint` (`tsc --noEmit`): passed.
- `RUN_MIGRATIONS=false npm run build`: passed; the existing CJS `import.meta`
  warning remains.
- `npm audit --audit-level=high`: failed on upstream advisories with no published
  fix: `proxy-addr` (through Express) and `source-map-js` (through the build stack).
  Express retains its default `trust proxy = false`, so this application does not
  configure the affected trusted-subnet path. The build-stack finding remains a
  dependency/tooling risk to monitor.
- Real migration runner on a fresh isolated database: 001/002/003 applied; a second
  run applied nothing.
- Generated `api/index.js` production handler against isolated PostgreSQL:
  registration, logout/password login, wrong-password and missing-password rejection
  passed.
- `git diff --check`: passed.
- Separate broader legacy PostgreSQL/vector run: 302 tests, 286 passed, 16 failed.
  The failures are the existing stale user fixture, invalid parameterized `SET LOCAL`,
  mismatched vector-index expectation, privileged-connection RLS expectations, and
  the dependent missing-user conversation fixture. Its lingering vector worker was
  terminated.

## Exact changed-file manifest

- `api/index.js`
- `.env.example`
- `docs/durable-identity.md`
- `package.json`
- `scripts/preflight-identity.ts`
- `scripts/test-identity-postgres.mjs`
- `server.ts`
- `server/platform/ai/aiService.ts`
- `server/platform/auth.ts`
- `server/platform/db.ts`
- `server/platform/googleAuth.ts`
- `server/platform/identity/index.ts`
- `server/platform/identity/postgresRepository.ts`
- `server/platform/index.ts`
- `server/platform/notificationService.ts`
- `server/platform/routes/academicRoutes.ts`
- `server/platform/routes/aiRoutes.ts`
- `server/platform/routes/attendanceRoutes.ts`
- `server/platform/routes/authRoutes.ts`
- `server/platform/routes/courseRoutes.ts`
- `server/platform/routes/dashboardRoutes.ts`
- `server/platform/routes/gradebookRoutes.ts`
- `server/platform/routes/studentRoutes.ts`
- `server/platform/routes/userRoutes.ts`
- `server/platform/security.ts`
- `server/platform/types.ts`
- `server/vercelHandler.ts`
- `src/db/identityPreflight.ts`
- `src/db/migrate.ts`
- `src/db/migrations/003_durable_identity.sql`
- `src/db/postgres.ts`
- `src/platform/AppPlatform.tsx`
- `src/platform/context/PlatformAuthContext.tsx`
- `src/platform/services/api.ts`
- `test/durable_identity.test.ts`
- `test/e2e_integration.test.ts`
- `test/google_oauth_security.test.ts`
- `test/helpers/googleProvider.ts`
- `test/helpers/identityProcess.ts`
- `test/identity_auth_foundation.test.ts`
- `test/phase4_intelligent_platform.test.ts`
- `test/platform_security.test.ts`
