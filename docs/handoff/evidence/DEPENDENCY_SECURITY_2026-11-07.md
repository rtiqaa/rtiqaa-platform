# Dependency security remediation — 2026-11-07

Base main: 66e8525a9834fe99827c06460fe1df62c8222c89.
Branch: fix/dependency-security; PR #174. PK05-A remains in PR #173.

## Implemented

Only four package entries change in the lockfile. package.json remains unchanged:
| Package | Before | After |
| --- | --- | --- |
| body-parser | 1.20.8 | 1.20.9 |
| nodemailer | 10.0.15 | 10.3.1 |
| qs | 6.16.0 | 6.16.2 |
| vite | 6.4.3 | 6.4.5 |

Generated using npm 11.9.0 and npm audit fix --package-lock-only --ignore-scripts --no-fund.
No --force, overrides, major-version migration, or manual integrity editing.
All other lockfile entries and package.json are unchanged.

CI audit now fails on high/critical advisories rather than swallowing failures.
The temporary dependency remediation workflow is removed in the same commit;
the existing PR CI is the single verification workflow for this change.

## Local evidence

The executor has Node 24.22.1, npm 11.9.0; it is not the declared Node 22.23.3 runtime.
npm ci --ignore-scripts --no-fund --no-audit: exit 0.
npm audit --json after clean installation: exit 0; zero vulnerabilities in all severities.
Dependency compatibility smoke checks: compressed JSON and nested form parsing via
Express, prototype pollution isolation, Nodemailer stream transport envelope/MIME
construction without email delivery, and a Vite production library build all passed.

These checks were executed against the actual updated lockfile. They are not a
full repository checkout, application test suite, or acceptance of external providers.
Exact Node 22.23.3 lint/build/full tests and isolated PostgreSQL/RLS are delegated
to the existing CI on this commit; report its outcome separately.

## Limits and rollback

No Production settings, data, migrations, providers, manual deployments, or merge.
No security claim that zero published advisories proves absence of vulnerabilities.
Rollback: revert this remediation commit. Do not merge before final-head CI and review.

## Reviewed runtime manifest integration

The first full CI found three failures: attendance workflows pinned the old lockfile SHA256.
Only package-lock.json entries in their strict manifests are updated to the new reviewed
lockfile hash e2f6f34f883b1aa9ca45e36158b8f25f07617ecbfcaa3c0a0f3fe1635337947e.
No SQL, runtime source, secrets, permissions, trigger, confirmation, main-only or TLS guard changes.
Existing tests remain unchanged. Six focused manifest/authorization/TLS tests passed on Node 22.23.3.
The original run had 1271 passed, 3 failed (stale manifests), 5 skipped; a new-head CI is required.
Additional local evidence: ordinary npm ci with lifecycle scripts passed on Node 22.23.3;
audit again returned zero vulnerabilities, and existing email regressions passed 10/10.
