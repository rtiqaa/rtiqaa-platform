# Provisioned Account Credential Setup Design

**Status:** Approved

**Date:** 2026-10-16

**Scope:** Accounts provisioned by a school administrator through manual user creation, CSV import, or SIS student registration.

## Problem

Rtiqa currently permits a school administrator to provision a new user identity and active school membership without creating a password. Password login correctly rejects such identities because `passwordHash` is absent, while the school UI can still present the membership as active. The school membership state and the global identity's ability to authenticate are therefore being conflated.

The existing invitation flow is not a replacement for this case: invitations are appropriate when an identity does not yet exist or when an existing global identity must consent to join another school. A tenant administrator must never receive a secret that can take ownership of an already-created global identity.

## Decision

Keep SIS records, school membership, and global identity linked through the existing `users.id`. Do not split SIS identity from authentication in this change.

Separate these two concepts:

- `isActive` / membership status: whether the school account or membership is enabled.
- `credentialStatus`: whether the global identity currently has a usable verified sign-in credential.

`credentialStatus` is derived, not persisted:

- `READY` when at least one trusted sign-in credential is present:
  - `passwordHash` exists; or
  - Google is linked (`googleId` and the `google` provider are present); or
  - a verified phone provider is linked (`phone`, `phoneVerified`, and the `phone` provider are present).
- `SETUP_REQUIRED` otherwise.

Do not infer readiness from `authProviders: ['email']` alone because provisioned accounts currently receive that default even when no password exists.

## Account provisioning flow

For a brand-new email provisioned through manual creation, CSV import, or SIS registration:

1. Create the user, membership, and any SIS records using the existing transaction boundaries.
2. Commit the domain transaction first.
3. If the resulting global identity is `SETUP_REQUIRED`, issue a one-time account-setup token using the existing durable password-reset-token infrastructure.
4. Send a dedicated account-setup email to the user's email address. The email links to `/platform/setup-account?token=...` and states that the user is creating their first password, not resetting a forgotten one.
5. The raw setup token is never exposed to the tenant administrator in production.
6. If email delivery fails, the provisioned account remains valid and `SETUP_REQUIRED`; an authorized school administrator can request a resend.

For an email that already belongs to a global Rtiqa identity, retain the existing invitation/consent flow. Do not create a second user and do not issue a global password-setup secret to the school administrator.

## Setup token semantics

Reuse `password_reset_tokens` and `identity.consumePasswordReset()` rather than create a second credential-token system.

- Account-setup token validity: 7 days (10,080 minutes).
- One-time use.
- Setting the password invalidates the user's other active password-reset/setup tokens according to the current consume/reset behavior.
- Password strength uses the existing `validatePasswordStrength()` policy.
- The existing `/api/v1/auth/reset-password` endpoint remains the only token-consumption endpoint; the new public page calls it.

This avoids a database migration.

## Email

Add a dedicated `sendAccountSetupEmail()` template. It must identify the school when available, explain that an account was created by the school and the recipient must set their password, link only to the public Rtiqa setup page, state the 7-day expiry, and never include the token in logging output.

The ordinary forgot-password email remains a 60-minute password-reset flow.

## Resend endpoint

Add `POST /api/v1/users/:id/account-setup` for `ORG_ADMIN` or `SUPER_ADMIN`.

Rules:

- The target must have a membership in the caller's current organization.
- If `credentialStatus === READY`, return `CREDENTIAL_ALREADY_READY` and do not issue another setup token.
- If `SETUP_REQUIRED`, issue a new 7-day setup token and send the setup email.
- Never return the raw token in production responses.
- Log the administrative action without token material.

## API/UI contract

Add `credentialStatus: 'READY' | 'SETUP_REQUIRED'` to school-facing user/student DTOs where sign-in readiness is operationally relevant.

In user management, display school status and sign-in readiness separately. `نشط` continues to mean enabled membership/account. A separate badge shows either `جاهز لتسجيل الدخول` or `يتطلب إعداد الدخول`. For `SETUP_REQUIRED`, an authorized admin may trigger `إعادة إرسال رابط إعداد الدخول`.

CSV results distinguish newly provisioned identity, pre-existing global identity that receives an invitation, and invalid rows.

## Public password page

Add public routes reachable before authentication:

- `/platform/setup-account?token=...` for first-password setup.
- `/platform/reset-password?token=...` for ordinary password reset.

Both use the same reset API with different Arabic copy. Missing token, invalid/expired token, weak password, success, and retry/login navigation must be explicit. These public paths must not be stored as intended post-login destinations and must not be blocked by the authenticated platform route guard.

## Security constraints

- Tenant admins never set user passwords.
- Tenant admins never receive a production setup token.
- Existing identities use invitation/consent rather than tenant-triggered credential takeover.
- Password setup does not mark email ownership as verified merely because the school provisioned the account.
- No new database column or migration.
- Existing password reset, Google, phone OTP, invitation, membership, and tenant-isolation behavior must remain intact.

## Failure behavior

Provisioning success is not rolled back merely because asynchronous email delivery fails. The account remains `SETUP_REQUIRED`, and resend is available. Token issuance failure must not corrupt already-committed school/SIS data.

## Acceptance criteria

1. A newly manually provisioned user has an active membership and `credentialStatus=SETUP_REQUIRED`, receives an account-setup email, can set a password through the public setup page, and can then password-login.
2. CSV provisioning behaves identically for each newly created identity while preserving the existing-identity invitation path.
3. SIS student registration preserves its atomic identity/membership/SIS/enrollment transaction and triggers setup only after successful commit.
4. Existing global identities are not duplicated and do not expose a global credential secret to a school administrator.
5. `READY` is derived correctly for password, linked Google, and verified phone credentials.
6. Admin resend is tenant-scoped and refuses already-ready identities.
7. Existing forgot-password links open a working public reset page.
8. No database migration is required.
