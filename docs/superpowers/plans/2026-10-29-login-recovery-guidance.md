# Password login recovery guidance

Base: `67793f378e0e164846e222c98c72599aba13c4f0`.
Branch: `fix/login-recovery-guidance`.

## Goal and scope

Help users distinguish Google sign-in from a platform password without revealing
whether a submitted account exists or which authentication methods it has.
The password form must expose usable labels/autofill, require a password, explain
the existing Google/recovery paths, and announce failures accessibly.

Exclusive implementation paths:
- `src/platform/pages/PlatformLoginPage.tsx`
- `test/password_login_ui.test.ts`

No API, authentication policy, provider selection, database, dependency, deployment,
or production-data changes. Open PR #112 owns separate persistence paths.

## Execution

- [x] Inspect main, coordination documents, open PR paths and the existing form.
- [x] Run the existing password-login suite: 8 passed.
- [x] Add regression coverage for labels/autofill/required input, generic recovery
  guidance before/after failure, and accessible error associations.
- [x] Observe the three new tests fail against the original form.
- [x] Add the minimal frontend change; password-login suite: 11 passed.
- [ ] Run full tests, type checking and build; record any environment limitations.
- [ ] Review the diff and open a PR; leave merge and deployment to the owner.

## Acceptance and review focus

- A blank password cannot pass native form validation.
- Labels target their input IDs and password managers receive standard hints.
- Guidance is the same for every account, regardless of authentication state.
- Failures retain the server message, announce it as an alert, and associate it
  with the password field; no dangling error reference exists before failure.
- No account provider lookup or credential change is introduced.
