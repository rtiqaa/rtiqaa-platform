# Provisioned Account Credential Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make manually provisioned, CSV-imported, and SIS-created accounts explicitly report sign-in readiness and securely let the account owner set the first password without giving tenant administrators credential ownership.

**Architecture:** Keep the existing global `users` identity and school memberships. Derive credential readiness from existing trusted credential fields, reuse durable password-reset tokens for first-password setup, issue setup tokens after provisioning transactions commit, and add a public setup/reset page before the authenticated platform guard. No database migration is introduced.

**Tech Stack:** TypeScript, Node.js 22.23.3, Express, React 19, PostgreSQL/PGlite tests, Node test runner via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-10-16-account-credential-setup.md`

**Execution status (2026-10-16):** Tasks 1–5 are implemented on the existing branch. Focused verification: 22 passed, 0 failed/skipped; lint/build/patch check passed and runtime dependency audit is clean. Task 6's full-suite/PostgreSQL gate is delegated to the existing GitHub CI because the local runner blocks tsx CLI Unix sockets and only has a source snapshot. Detailed evidence, exact limitations and two deferred review minors are in `docs/account-credential-setup-verification.md`. The original checkboxes below are the planned sequence; this status and the verification record describe what actually ran.

## Global Constraints

- No direct changes to `main`; implementation stays on `feature/mvp-school-workflow` until review and user-directed merge.
- No additional work branch may be created while `feature/mvp-school-workflow` remains open.
- No database migration or new persisted credential-status column.
- Tenant administrators never set user passwords and never receive raw production setup tokens.
- Existing global identities continue through invitation/consent rather than being duplicated.
- Existing password reset, Google, phone OTP, membership, and tenant-isolation behavior must remain compatible.
- SIS student identity/membership/SIS/enrollment creation remains atomic; setup issuance happens only after its transaction succeeds.
- Follow strict red-green-refactor TDD: every production behavior change starts with a failing test.

## Review Focus

- An `authProviders: ['email']` account with no `passwordHash` must remain `SETUP_REQUIRED`.
- A tenant admin must not be able to resend setup for a user outside the active organization.
- Existing global identities must receive invitations, not account-setup takeover tokens.
- Failed or delayed email delivery must not roll back already-committed user/SIS provisioning.
- `/platform/setup-account` and `/platform/reset-password` must work unauthenticated and must not become intended post-login destinations.

---

### Task 1: Credential readiness as a derived contract

**Files:**
- Modify: `server/platform/types.ts`
- Create: `server/platform/credentialStatus.ts`
- Modify: `src/platform/types.ts`
- Test: `test/account_credential_setup.test.ts`

**Interfaces:**
- Produces: `type CredentialStatus = 'READY' | 'SETUP_REQUIRED'`.
- Produces: `credentialStatusOf(user: Pick<User, 'passwordHash' | 'googleId' | 'phone' | 'phoneVerified' | 'authProviders'>): CredentialStatus`.
- Rule: email provider membership by itself never implies readiness.

- [ ] Write failing tests for password-backed READY, linked-Google READY, verified linked-phone READY, and email-only/no-password SETUP_REQUIRED.
- [ ] Run RED and confirm failure is caused by the missing helper/contract.
- [ ] Implement the minimal shared server helper and matching client/server type declarations.
- [ ] Run focused GREEN, then the full test suite.
- [ ] Commit `feat: derive account credential readiness`.

### Task 2: First-password setup issuance and dedicated email

**Files:**
- Create: `server/platform/accountCredentialSetup.ts`
- Modify: `server/platform/emailService.ts`
- Test: `test/account_credential_setup.test.ts`
- Test: `test/durable_identity.test.ts` only if token-consumption coverage needs extension.

**Interfaces:**
- Consumes `credentialStatusOf()` from Task 1.
- Produces `issueAccountCredentialSetup(input)` using a 10,080-minute password-reset token for a SETUP_REQUIRED identity.
- Produces `sendAccountSetupEmail()` linking to `/platform/setup-account?token=...`.
- Never exposes raw setup token in production-facing responses.

- [ ] Write failing tests for 7-day setup token issuance, READY refusal, and one-time reset consumption.
- [ ] Run RED.
- [ ] Implement dedicated email template and setup issuance helper without schema changes or token logging.
- [ ] Run focused GREEN, then full tests.
- [ ] Commit `feat: issue secure first-password setup links`.

### Task 3: Manual user provisioning and tenant-scoped resend

**Files:**
- Modify: `server/platform/routes/userRoutes.ts`
- Test: `test/account_credential_setup.test.ts`
- Test: `test/account_credential_setup_postgres.test.ts`

**Interfaces:**
- School-facing user DTO includes `credentialStatus`.
- Endpoint: `POST /api/v1/users/:id/account-setup` for `ORG_ADMIN`/`SUPER_ADMIN`.

- [ ] Write failing API tests for manual create -> SETUP_REQUIRED -> password setup -> READY/login.
- [ ] Write failing tenant-isolation tests for resend and READY conflict.
- [ ] Run RED.
- [ ] Implement post-create setup issuance and tenant-scoped resend.
- [ ] Run focused GREEN, then full tests.
- [ ] Commit `feat: activate provisioned accounts with secure setup`.

### Task 4: CSV and SIS provisioning integration

**Files:**
- Modify: `server/platform/routes/userRoutes.ts`
- Modify: `server/platform/routes/studentRoutes.ts`
- Test: `test/account_credential_setup.test.ts`
- Test: `test/student_enrollment_postgres.test.ts`

**Interfaces:**
- CSV new identity reports `credentialStatus: 'SETUP_REQUIRED'` plus non-secret delivery state.
- Existing global identity stays on invitation/consent path.
- SIS setup issuance occurs only after the identity/membership/SIS/enrollment transaction commits.

- [ ] Write failing CSV tests for new identity, existing identity, and mixed import behavior.
- [ ] Run RED and implement minimal CSV integration.
- [ ] Write failing SIS/PostgreSQL post-commit tests.
- [ ] Run RED and implement post-commit SIS setup issuance.
- [ ] Run focused GREEN, then full tests.
- [ ] Commit `feat: provision CSV and SIS accounts for owner setup`.

### Task 5: Public setup/reset page and admin readiness UI

**Files:**
- Create: `src/platform/pages/PasswordSetupPage.tsx`
- Modify: `src/platform/AppPlatform.tsx`
- Modify: `src/platform/pages/UsersManagementPage.tsx`
- Modify: `src/platform/services/api.ts`
- Modify: `src/platform/types.ts`
- Test: `test/password_login_ui.test.ts`
- Test: `test/platform_navigation_routing.test.ts`

**Interfaces:**
- Public aliases: `/platform/setup-account?token=...` and `/platform/reset-password?token=...`.
- Both call the existing reset API; copy differs by mode.
- Users table displays account enabled state separately from credential readiness.
- SETUP_REQUIRED rows expose `إعادة إرسال رابط إعداد الدخول`; READY rows do not.

- [ ] Write failing routing/UI tests for unauthenticated setup/reset pages, query-token preservation, and intended-destination exclusion.
- [ ] Run RED and implement public password page + routing before auth guard.
- [ ] Write failing admin UI tests for readiness badges/resend action.
- [ ] Implement client API and readiness/resend UI.
- [ ] Run focused GREEN, then full tests.
- [ ] Commit `feat: add public credential setup experience`.

### Task 6: Full verification and review package

- [ ] Run `npm run lint`.
- [ ] Run `npm test` and report exact pass/skip/fail counts.
- [ ] Run `npm run build` and record warnings.
- [ ] Run `npm audit --omit=dev` and report exact vulnerability count.
- [ ] Inspect the full diff against `main` for migrations, token leakage, tenant bypass, or unrelated changes.
- [ ] Update the existing Draft PR #62 to reflect the completed branch scope. Do not merge or deploy.
- [ ] Tell the user only after all gates pass that the branch is ready for them to merge and delete.

## Self-review result

The plan covers derived readiness, secure first-password setup, manual/CSV/SIS provisioning, existing-identity invitation preservation, resend, public setup/reset routes, separate UI status, and final verification. It introduces no migration and keeps all work on the existing single branch `feature/mvp-school-workflow` until the user merges and deletes it.
