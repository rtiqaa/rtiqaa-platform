# Security Policy

Rtiqa handles multi-tenant education workflows and potentially sensitive student, parent, identity, grading, attendance, and behavioral data. Security and tenant isolation are release-critical requirements.

## Reporting a vulnerability

Do not publish exploit details, credentials, personal data, or tenant-specific information in a public issue, PR, discussion, screenshot, or log.

Use GitHub's **Report a vulnerability** private advisory flow when it is enabled for this repository. If private reporting is not enabled, contact the repository owner through a verified private channel; do not create a public issue. The repository owner must enable private vulnerability reporting in Settings → Security → Advisories. Report suspected vulnerabilities with:

- affected component/path;
- impact and prerequisites;
- minimal safe reproduction steps;
- affected role/tenant boundary;
- whether data integrity, confidentiality, or availability is involved;
- suggested mitigation if known.

Do not test against Production data or accounts without explicit authorization.

## Security-sensitive areas

Changes involving any of the following require additional review and negative-path tests where applicable:

- authentication, sessions, credentials, invitations, or account recovery;
- authorization, roles, memberships, tenant isolation, or parent/student relationships;
- grades, attendance, assessments, behavior records, or destructive academic operations;
- database/RLS/schema/migrations and multi-write transactions;
- secrets, environment configuration, TLS, CORS, external providers, or webhooks;
- object storage/upload/download authorization;
- AI context boundaries, student data exposure, or provider data transfer;
- billing, subscriptions, exports, audit logs, or administrative actions.

## Minimum engineering expectations

Security-sensitive changes should prove the applicable cases:

1. authorized same-tenant access succeeds;
2. wrong-role access is denied;
3. cross-tenant access is denied;
4. revoked/stale relationships are denied;
5. errors/logs do not expose secrets or sensitive records;
6. multi-write operations preserve transaction/integrity guarantees;
7. destructive operations have explicit authorization and lifecycle semantics.

Never weaken TLS, authorization, tenant checks, validation, or meaningful tests merely to make CI green.

## Secrets and test data

- Never commit real passwords, API keys, tokens, private keys, connection credentials, or Production environment values.
- Use `.env.example` only as a template and keep real values in approved secret stores.
- Use synthetic users/students/organizations in tests and documentation.
- Treat screenshots and CI logs as potential disclosure surfaces.

## Production safety

Production deployment, secrets/settings changes, migrations, destructive live-data operations, and paid capability enablement require explicit owner approval. A merged or green PR is not authorization for a Production action.

See `AGENTS.md`, `CONTRIBUTING.md`, and `docs/ENGINEERING_WORKFLOW.md` for the complete delivery policy.
