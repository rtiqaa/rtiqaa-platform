# MVP School Workflow Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fixture-only teacher/student credential injection in the school E2E with the real invitation -> acceptance -> password-login journey, so Issue #54 has trustworthy admin -> teacher -> student evidence without changing product contracts speculatively.

**Architecture:** Keep the existing universal-account and organization-membership architecture. The E2E will use only public HTTP APIs for teacher/student onboarding; it must not write password hashes through `db` or call repository internals. Existing invitation and identity behavior remains the source of truth. If the public invitation flow fails, stop with the reproduced failure and plan the smallest product fix separately before changing authentication code.

**Tech Stack:** Node.js 22.23.3, TypeScript, Express, React 19, Node test runner via `tsx`, existing Rtiqa identity/invitation APIs, GitHub Actions CI.

**Spec:** `docs/superpowers/specs/2026-10-16-mvp-school-workflow-design.md`

## Global Constraints

- Work only on `feature/mvp-school-workflow`, based on merged `main` after PR #61.
- No Production or unverified Preview database access.
- Do not run Migration 005 or 006 and do not add a migration in this task.
- Do not change secrets, deployment configuration, billing, AI, offline sync, or Android.
- Preserve existing authentication and membership contracts unless the real HTTP test reproduces a contract defect.
- Keep one active task branch; do not create parallel branches for this work.
- This task closes one evidence gap only: the real teacher/student onboarding portion of Issue #54.

## Review Focus

- New invited teacher must receive only the invited school role and organization context; the E2E asserts role and organization immediately after acceptance.
- New invited student must receive only the invited school role/classroom context; the E2E asserts role/organization and continues through student-only APIs.
- Password chosen during invitation acceptance must support a subsequent normal `/auth/login`; the E2E logs in after acceptance instead of reusing a fixture token.
- Invitation acceptance must not depend on direct database/repository mutation; imports of `db` and `hashPassword` are removed from the E2E and the test contains no `db.updateUser` credential setup.
- Existing-identity, expired/used-invite, race, and cross-identity protections must remain green; run `durable_identity.test.ts` (when its isolated PostgreSQL harness is available) and rely on CI's focused PostgreSQL identity job before merge.

---

### Task 1: Prove teacher and student onboarding through public invitation APIs

**Files:**
- Modify: `test/e2e_integration.test.ts` — Step 3 only plus now-unused imports.
- Reference only: `server/platform/routes/authRoutes.ts`
- Reference only: `src/platform/pages/AcceptInvitePage.tsx`

**Interfaces:**
- Consumes: `POST /api/v1/auth/invitations` with administrator bearer token; `POST /api/v1/auth/invitations/accept`; `POST /api/v1/auth/login`.
- Produces: `onboardedTeacherId`, `onboardedTeacherToken`, `onboardedStudentId`, `onboardedStudentToken` from real invitation/account responses for the unchanged downstream E2E stages.

- [ ] **Step 1: Replace the fixture credential setup with the real teacher invitation flow**

In `Step 3`, create a teacher invitation through `/api/v1/auth/invitations` using `onboardedOrgToken` and assert HTTP 200, `success === true`, and a non-empty `inviteCode`. Accept it through `/api/v1/auth/invitations/accept` with `FixturePassword2026!`; assert HTTP 200, teacher role, organization id equals `onboardedOrgId`, and capture the accepted user id as `onboardedTeacherId`.

- [ ] **Step 2: Add the matching real student invitation flow**

Create a student invitation through the same administrator endpoint with the existing student name/email, `role: 'STUDENT'`, `studentIdNumber: 'ALN-2026-001'`, and `classroomId: onboardedClassroomId`. Accept it with `FixturePassword2026!`; assert HTTP 200, student role, organization id equals `onboardedOrgId`, and capture the accepted user id as `onboardedStudentId`.

- [ ] **Step 3: Keep normal password login as the credential proof**

Retain the existing teacher and student `/api/v1/auth/login` requests after acceptance. Assert both return 200 and `success === true`, and assign their returned tokens to `onboardedTeacherToken` and `onboardedStudentToken`. Do not use the token returned by invitation acceptance as the downstream proof.

- [ ] **Step 4: Remove private credential mutation from the test**

Delete the imports of `hashPassword` and `db` and delete both `db.updateUser(...passwordHash...)` calls. No direct identity/repository write may replace them.

- [ ] **Step 5: Run the focused E2E and treat a public-flow failure as evidence, not permission to patch blindly**

Run:

```bash
node --import tsx --test --test-concurrency=1 test/e2e_integration.test.ts
```

Expected: the complete E2E file passes. If invitation creation, acceptance, or login fails, stop and record the exact HTTP status/error and failing assertion; do not modify `authRoutes.ts`, identity persistence, schema, or UI until the failure has been reviewed as the next bounded fix.

- [ ] **Step 6: Commit the trustworthy E2E conversion**

```bash
git add test/e2e_integration.test.ts
git commit -m "test: prove school onboarding through invitations"
```

### Task 2: Verify regressions and update the evidence record

**Files:**
- Modify: `docs/mvp-school-workflow-evidence.md`
- Test: existing repository suites only; no new production code in this task unless Task 1 exposes a reviewed defect.

**Interfaces:**
- Consumes: Task 1's invitation-based E2E result and existing focused identity/security suites.
- Produces: reviewed evidence for Issue #54 and a precise next backlog item; no production deployment.

- [ ] **Step 1: Run static/build checks**

Run:

```bash
npm run lint
npm run build
git diff --check
```

Expected: all exit 0. Build may report only previously documented warnings; any new warning/error blocks the task.

- [ ] **Step 2: Run the repository test suite**

Run:

```bash
npm test
```

Expected: zero failed tests. Record exact passed/failed/skipped counts rather than saying only "green".

- [ ] **Step 3: Run or obtain isolated PostgreSQL identity evidence**

When Docker/isolated PostgreSQL is available, run the repository-supported focused identity harness:

```bash
node scripts/test-identity-postgres.mjs
```

Expected: zero failures. If the local environment cannot run Docker, do not substitute Production/Preview; record the skip and require the GitHub CI isolated PostgreSQL job to pass on the branch/PR.

- [ ] **Step 4: Update the evidence matrix from observed results**

In `docs/mvp-school-workflow-evidence.md`, change Stage 3 from `implemented-but-untested` to `verified-by-tests` only if the real invitation E2E and required checks pass. Record exact commands/counts and keep the manual/CSV/student pre-provisioning activation question in the follow-up section; do not claim it solved.

- [ ] **Step 5: Commit the verification record**

```bash
git add docs/mvp-school-workflow-evidence.md
git commit -m "docs: record verified school onboarding flow"
```

### Task 3: Open a review-only Draft PR

**Files:**
- No additional product files expected.

**Interfaces:**
- Consumes: Tasks 1-2 final branch SHA and verification evidence.
- Produces: one Draft PR to `main` for review; no merge/deploy/migration.

- [ ] **Step 1: Confirm branch scope before PR**

Run:

```bash
git status --short --branch
git diff --check
git diff --name-only main...HEAD
```

Expected: clean working tree; changed paths limited to the approved documentation plus `test/e2e_integration.test.ts`. If product code appears, stop and explain why.

- [ ] **Step 2: Push the branch and open a Draft PR referencing Issue #54**

The PR body must include base/head SHA, changed files, exact test counts, skipped checks, tenant/security impact, rollback note, and the statement: `Production: untouched. Preview database: untouched. Migrations 005/006: not run. Deployment: not performed.`

- [ ] **Step 3: Require CI before any merge recommendation**

Wait for the standard CI and isolated PostgreSQL checks. If any check fails, inspect the failing job and do not merge. If all pass, report the PR for human review; merging remains a separate explicit approval.
