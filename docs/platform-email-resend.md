# Platform email: reuse the existing Resend integration

Base main: `b86def696f699e3081ace9018ac468acefda0aa3`; branch `fix/platform-email-resend`.

## Root cause and decision

The marketing contact/demo endpoints already send through Resend HTTPS. Read-only Vercel metadata confirmed RESEND_API_KEY and CONTACT_FROM_EMAIL for Production, but no SMTP variables. The platform mailer only recognized SMTP, so first-password emails could not use the existing provider.

Keep the current mailer interface and SMTP behavior. When SMTP is fully configured, use it and never fall back after a failed send (avoids duplicate delivery). Without SMTP, use the existing Resend key and verified contact sender. RESEND_FROM_EMAIL is an optional platform sender override; no new setting is required for the existing deployment. The fixed endpoint is `https://api.resend.com/emails`, with a 10-second abort deadline and no automatic retries.

Provider rejection, malformed success responses, network failure and timeout return a stable `RESEND_SEND_FAILED`. A send is accepted only with an HTTP success response and nonempty provider message ID. Never log or return provider response bodies/errors because they can echo credential links, API keys or recipients. No-provider production retains the existing fail-closed error contract; no-provider development retains network-free simulation.

Setup/reset/invitation email templates now supply explicit plain-text URLs rather than relying on HTML stripping that removes anchor targets.

Reference: [Resend send-email API](https://resend.com/docs/api-reference/emails/send-email).

## Verification

Transport regression tests were run RED against the old mailer (5 expected failures; 3 compatibility tests already passed), then GREEN after the fix. The plain-text link regression was separately observed failing before its fix.

Focused tests use pinned Node 22.23.3 and mock only provider/network delivery boundaries. No real API key is used and no real email is sent. SMTP precedence, sender fallback/override, provider acceptance/rejection, invalid responses, deadline abort, no retries, safe errors and no-provider development/production behavior are covered. Existing account-setup/token-consumption/provisioning tests remain part of verification.

CI on the PR is the full-suite and disposable PostgreSQL gate. The local runner has known tsx Unix-socket and synthetic Git-history constraints; tests are not weakened to accommodate those restrictions. See the PR description for exact counts and final commit.

Local results: 26 focused tests passed (10 new transport/template checks plus 16 existing credential/provisioning checks), no failures/skips; lint, build and patch whitespace check passed. The full local attempt ran 484 tests: 457 passed, 22 failed, 5 skipped. The same existing runner-limited suites failed: `attendance_preflight_tls.test.ts`, `attendance_preflight_workflow_security.test.ts`, and `database_workflow_security.test.ts`. Independent read-only review found no actionable issues. The real GitHub full suite and isolated PostgreSQL run on the final commit remain the release gate.

## Operational limits

Presence of a key does not prove it is valid or that the domain is currently verified. API acceptance does not prove inbox delivery. A real provider/inbox test is still required after user-approved merge/deployment, using a specifically chosen recipient. No production environment, DNS, secrets or database was changed in this task, and no actual email was sent.
