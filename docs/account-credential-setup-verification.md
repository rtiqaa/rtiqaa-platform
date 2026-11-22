# Provisioned account credential setup — verification

Date: 2026-10-16. Branch: `feature/mvp-school-workflow`. PR: #62.
Base main: `1a2416ca55ea25ea8134af8ada98331e51acb60a`.
Resumed from remote head: `180ff7a248725f763fc4459f4094bbe3951292d4`.

## Implemented

- Derived `READY` / `SETUP_REQUIRED` is separate from active school membership.
- Manual, CSV and SIS creation issue a seven-day owner-only setup link. Existing global identities remain on the invitation/consent path.
- SIS setup happens after the identity/membership/record/enrollment transaction returns successfully. Token-store and email failures report `FAILED` without undoing committed provisioning.
- Tenant-scoped resend refuses identities that already have a usable credential. No raw setup token is returned in school-facing responses.
- Public `/platform/setup-account` and `/platform/reset-password` forms call the existing reset API before session loading and authentication guards. Password links are excluded from intended-destination storage, including legacy stored links.
- Admins see separate membership/readiness labels, a resend action, and delivery failures. SIS and CSV creation also disclose delivery failures.
- Production without SMTP reports failure. Tenant-controlled display text is HTML-escaped in the new setup email.

## Evidence

Focused command (pinned Node 22.23.3):

```sh
node --import tsx --test test/account_credential_setup.test.ts test/account_credential_provisioning_flow.test.ts test/account_credential_completion.test.ts test/public_password_setup.test.ts test/credential_readiness_ui.test.ts
```

22 passed, 0 failed, 0 skipped. New regression tests were observed failing before their corresponding fixes: CSV/SIS readiness, committed provisioning after token issuance failure, CSV delivery failure, unconfigured production SMTP, public routing/destination handling, missing public UI, and setup-email HTML injection.

`npm run lint`, `npm run build`, and `git diff --check` passed. `npm audit --omit=dev` reported 0 vulnerabilities.

Supplementary PostgreSQL tests in `student_enrollment_postgres.test.ts` verify that a separate connection sees committed SIS entities and the setup token before email, that failed delivery preserves all entities, and that rejected registration never sends setup mail. They run in the existing disposable PostgreSQL CI job; Docker is unavailable in the local runner.

The complete local test attempt before the final email-escaping fix ran 473 tests: 446 passed, 22 failed, 5 skipped. Failures were confined to `attendance_preflight_tls.test.ts` (14 blocked tsx IPC subprocesses), `attendance_preflight_workflow_security.test.ts` (3 Git fixture failures), and `database_workflow_security.test.ts` (5 Git fixture failures). The local source snapshot lacks remote Git history, and the runner blocks tsx CLI Unix sockets. These checks were not removed or weakened. Full GitHub CI on the pushed commit is the final gate; see PR #62 checks for its actual result and final SHA.

## Review decisions

- Important review finding fixed: HTML injection in the new setup email; regression observed RED then GREEN.
- Minor deferred: add an explicit plain-text setup URL for text-only email clients; the current fallback strips anchor URLs.
- Minor deferred: split CSV's successful-result count into newly created accounts and existing-account invitations; the API discriminates both, but the modal still groups the total.
- Local verification used a byte-verified source snapshot because authenticated Git cloning was unavailable. Only selected source/test/document changes are committed onto the real remote parent with a branch-head lease; synthetic local snapshot history is never pushed.

No Production/Preview database access, migration execution, secret changes, manual deployment, main merge or branch deletion was performed. Automatic PR CI/Preview may run through the existing integrations. Real SMTP delivery and real-device browser behavior remain unverified.
