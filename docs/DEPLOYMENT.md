# Rtiqa — Deployment & Production Safety

## Separation of responsibilities

Repository implementation, merge, deployment, database migration, and runtime verification are separate operations. Normal engineering work may prepare and verify a PR; it must not imply that Production changed.

## Release path

`Task → Branch → Tests → CI → PR review → Owner merge → Deployment gate → Runtime verification`

For user-facing platform changes, add Preview acceptance before Production deployment when available.

## Production guardrails

- Do not merge without owner approval.
- Do not deploy to Production without explicit approval.
- Do not run Production migrations as part of ordinary coding or CI.
- Do not run migrations `005`, `007`, or `008` in Production without explicit approval.
- Do not point isolated tests at Production data.
- Do not weaken TLS, authentication, RBAC, or tenant isolation to unblock a release.
- Do not treat a successful Vercel build as proof that database migrations or external-provider acceptance completed.

## CI versus deployment

The main CI workflow validates source/build/tests. Dedicated Production workflows under `.github/workflows/` exist for controlled preflight/migration operations. Their presence is not authorization to run them.

Current workflow families include general CI, identity Production preflight/migration, and attendance Production preflight/migration 005. Any Production workflow must be inspected at the exact commit before use.

## Environment configuration

Secrets belong in deployment-platform secret/environment configuration, never in git. `.env.example` is documentation only. Important categories include PostgreSQL, authentication/origins, storage, SMTP/Resend, Google AI/Vertex, super-admin authorization, and feature flags.

## Migration readiness

Before an approved Production migration: verify the exact migration/dependency order, recovery expectations, applicable preflight, TLS/authentication and target database identity, destructive/locking operations, and explicit owner approval. After execution, verify schema and application behavior.

## External-provider acceptance

Storage, email, and AI require separate provider-level acceptance. Code and CI can prove integration behavior in isolation, but Production readiness also requires correct credentials, permissions, quotas, network access, and a successful real-provider smoke test.

## Rollback principle

Application rollback and database rollback are different. Prefer backward-compatible/additive schema changes so application rollback remains possible. Never improvise a destructive database rollback in Production; use an explicitly reviewed recovery plan.

## Evidence to record

For every release retain source/base SHA and merged SHA, CI result, Preview acceptance where applicable, deployment result, migrations actually executed, Production runtime verification, and known residual risks.
