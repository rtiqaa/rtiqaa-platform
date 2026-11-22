# SIS user directory authorization

Base: `4ad8c1db9febb44a739404ca1c368d6c25e08f63`.
Branch: `fix/sis-user-directory-authorization`.

## Design and acceptance

The administrative `GET /api/v1/users` endpoint currently requires membership
but no administrative role. It returns names, emails, phone numbers, student
numbers and credential readiness to students, parents and teachers. The existing
navigation and page access policy restrict user management to ORG_ADMIN and
SUPER_ADMIN; all current UI callers of this directory are administrative (the
teacher course view explicitly skips this call).

Apply the existing role guard before query parsing or directory access. Reject
other roles with 403/FORBIDDEN and no directory data. Preserve administrative
filters, response shape and tenant scoping. Existing scoped student/teacher/parent
workflows retain their own endpoints. A new public/minimal directory or a teacher
directory is a separate product capability, not needed for this fix.

Only production path: `server/platform/routes/userRoutes.ts`.
Tests: `test/sis_user_directory_authorization.test.ts` (real HTTP middleware and
real PostgresIdentityRepository over disposable embedded PostgreSQL/PGlite).
No schema changes, production access, AI/LMS/quiz edits, or merge.
Open PRs 99/100/101 have no overlapping paths at inspection time.

## Steps

- [x] RED: prove student/parent/teacher requests currently return 200, including
  filtered queries. Cover anonymous/personal, cross-tenant header spoofing,
  admin filters, global super-admin, role demotion and suspended/revoked membership.
- [x] GREEN: add the role guard to the directory GET route only.
- [x] Regression: focused test, relevant SIS/identity tests, complete npm test,
  lint/typecheck, build with RUN_MIGRATIONS=false, git diff --check.
- [ ] Review and commit; publish branch and PR through GitHub connection.

Execution evidence: RED 5 failures/6 controls passed; GREEN 11/11. Relevant
regression 76/76; lint/build/diff checks pass. Full local test invocation completed
with 839 pass, 24 environment/history failures, 5 skips; all 24 reproduced on
unchanged origin/main. See docs/sis-audit-2026-10-25.md. Publish as draft until
full-history CI and native PostgreSQL regression confirm readiness.

## Environment and evidence limits

Git transport cannot authenticate this private repository in the host. The exact
remote tree and commit were imported through the connected GitHub API, verified
by Git object hashes, and recorded as origin/main. Other local workspaces were
not changed. Publishing will use GitHub Git data APIs with this commit as parent.
Native PostgreSQL/Docker are unavailable; embedded PostgreSQL tests exercise real
SQL but cannot prove multi-process locking/concurrency. This change is an HTTP
authorization guard and does not change persistence or locking.
