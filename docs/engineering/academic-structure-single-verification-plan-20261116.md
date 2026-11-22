# Academic Structure — Single Verification Run Plan

Status: **PREPARED — NOT EXECUTED**. Branch: `refactor/academic-calendar-maintainability-20261116`.
Prepared against branch commit `19dc9917523854997245844088d72174c6694193` and `main` `1b0ff98cf93d042ae95e9e74b5cb270856b06b02`.
No TypeScript, tests, build, CI, Docker, PR, merge, deploy, or migrations have been launched in this preparation step.

## Objective and scope

Verify the refactored AcademicStructurePage, six extracted academic sections, scoped reads, mutation feedback, tenancy safeguards, and related regression coverage **once as one completed CI package**. Do not re-run broad inventory or refactor working code to satisfy the plan. The main branch is not to be changed except by a separate, user-approved merge decision.

## Preferred execution (only after explicit authorization)

The existing `.github/workflows/ci.yml` triggers on `pull_request` to `main`/`master` and `push` to `main`/`master`. It has **no** `workflow_dispatch` and **does not run on a normal push** to this feature branch. Consequently, the one cloud verification run requires explicit approval to open a PR targeting `main`, or a separately approved CI trigger change. **Do not create a PR merely to prepare this plan.** Pin the final feature-branch HEAD, compare it with the current `main`, confirm there is no new divergence, then open exactly one PR when authorized. Avoid follow-on commits or re-runs until the combined report has been inspected, unless a confirmed failure needs correction.

The committed CI workflow performs the following in the same `build-and-test` job:

1. Checkout (full history), Node.js `22.23.3`, then `npm ci` using the committed lockfile.
2. `npm run lint` → `tsc --noEmit` under `tsconfig.json` (`strict: true`).
3. `env -u DATABASE_URL -u DIRECT_DATABASE_URL RUN_MIGRATIONS=false npm run build` → Vite + server/API bundles; **not** a deployment.
4. `docker build --pull --tag rtiqa-ci-validation:${{ github.sha }} .` → verify container image without pushing it.
5. `git diff --check` via the workflow's base SHA logic.
6. `npm test` → `tsx --test --test-concurrency=1 test/*.test.ts`; this includes the 12 new/modified academic regression test files (36 declared `it(...)` cases at preparation time), and the existing broad regression suite.
7. `node scripts/test-identity-postgres.mjs` → default identity, academic, enrollment, teacher, parent-link, storage and other isolated PostgreSQL regressions.
8. `node scripts/test-identity-postgres.mjs --quiz-guards` → quiz/gradebook guard regression on separate disposable PostgreSQL.
9. `node scripts/test-identity-postgres.mjs --rls` → `test/isolated/postgres_tenant_rls_isolation.test.ts` on separate disposable PostgreSQL.
10. `npm audit --audit-level=high` → high/critical dependency audit gate.

Review job logs once when all steps have completed. Do not merge merely because a build artifact was uploaded. The artifact upload step is diagnostic and `continue-on-error` in the existing workflow.

## PostgreSQL safety boundary

`scripts/test-identity-postgres.mjs` creates a uniquely named Docker container using a loopback-only mapped port and a freshly generated password. It passes `RTIQA_IDENTITY_TEST_DATABASE_URL` to child tests, explicitly removes `DATABASE_URL`, `DIRECT_DATABASE_URL`, other DB host/secret variables, sets `NODE_ENV=test` and `RUN_MIGRATIONS=false`, and removes the container with `docker rm -f -v` in `finally`. Database or migration assertions during this test are restricted to the disposable container. Do **not** invoke `npm run db:migrate`, any production attendance/identity workflow, or production preflight. No production DB URL is required or permitted for this verification.

## Acceptance criteria

- The **entire** CI job succeeds: TypeScript, frontend/server bundles, Docker build, whitespace, complete test suite, all three PostgreSQL phases, and dependency audit.
- The new academic regression files execute and pass; no unexplained regressions, skipped security tests, unhandled rejections, or intermittent tenant-scope failures.
- Check the explicit PostgreSQL RLS / membership tests, calendar-year/term integrity, grade/classroom and subject behavior, teacher-course assignments, enrollment/guardian reference integrity, and session/tenant switching safeguards.
- Review the outside CI quality gates, such as DeepSource, separately where applicable; **do not** label them successful based only on `ci.yml`.
- If a step fails, collect the *first causal error* and fix the verified fault only, keeping changes in the same branch. Any subsequent CI run requires a new explicit decision: do not churn commits/re-runs. A green CI does not itself authorize merge or deploy.

## Environment and optional non-CI verification

`package.json` specifies Node `22.23.3`, npm `11.9.0`; `package-lock.json` exists. Docker is required for the PostgreSQL phases and container build. The `scripts/dev/check.mjs` wrapper is **not** a substitute for CI: it does not cover the separate `--quiz-guards` and `--rls` phases, the Docker image build, or `npm audit`. The existing workflow has a `timeout-minutes: 30` job cap; this is a cap, not a prediction of duration.

If the PR cannot be authorized and the user's workstation lacks Docker, **do not claim full verification** on the basis of a partial local typecheck/test run. Keep this plan prepared until one complete environment is available.

## Decision checkpoint

Plan prepared without executing commands. No branch merges, PR creation, production migrations, publication or external deployment are authorized by this document. A final recommendation to merge may be made only after the complete run, checks and review of any reported failures, and the user's approval.
