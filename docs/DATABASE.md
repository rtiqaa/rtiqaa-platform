# Rtiqa — Database & Migration Reference

> Canonical operational rule: the implemented schema is defined by `src/db/migrations/`, persistence code, and PostgreSQL verification. Conceptual SQL in older design documents is not schema truth.

## Database

Rtiqa uses PostgreSQL for durable platform data. Runtime database access is tenant-aware and must preserve authentication, membership, RBAC, relationship integrity, and cross-tenant isolation.

## Migration inventory

The repository currently contains the ordered migration series:

- `001_initial_schema.sql`
- `002_universal_identity_and_sis.sql`
- `003_durable_identity.sql`
- `004_attendance_session_notes.sql`
- `005_attendance_session_integrity.sql`
- `006_ai_usage_membership_context.sql`
- `007_online_assessments.sql`
- `008_question_bank.sql`

A migration existing in git does **not** prove it has run in Production.

## Migration policy

1. Application development and migration deployment are separate gates.
2. CI may test migrations against isolated/disposable PostgreSQL.
3. Production migrations require explicit owner approval and the dedicated preflight/migration workflow appropriate to that migration.
4. Never run a migration merely to make CI green.
5. Never change Production schema from an ordinary feature PR.
6. Record Production migration state separately from implementation state.

For the current project process, migrations `005`, `007`, and `008` must not be run in Production without explicit approval.

## Connection policy

- `DATABASE_URL` is the application runtime connection.
- `DIRECT_DATABASE_URL` is reserved for migration/direct database operations where required.
- In Production, `src/db/postgres.ts` owns the PostgreSQL TLS policy and uses certificate verification with `rejectUnauthorized: true`.
- Production uses Node's default trust store by default. `POSTGRES_CA_CERT` is optional and is only for a required custom CA certificate.
- Before creating the Production pool, runtime code strips TLS-related connection-URI parameters (`ssl*` and `uselibpqcompat`) so URL parameters cannot replace or weaken the verified client TLS configuration.
- A missing Production database configuration fails closed; it must not silently become an in-memory source of truth.
- Local/disposable PostgreSQL may use non-TLS settings only in explicitly non-Production test/development contexts.
- Do not solve a Production TLS failure by setting `rejectUnauthorized: false`, trusting arbitrary certificates, or silently downgrading transport security.

## Persistence acceptance

For any durable feature, verify the applicable create/read/update behavior, restart durability, same-tenant authorization, wrong-role and cross-tenant denial, revoked relationship denial, transaction/integrity behavior, destructive-operation constraints, and migration compatibility.

## Source-of-truth precedence

When documents disagree, use this order:

1. migration and application source code;
2. automated tests and current CI evidence;
3. current-state docs (`REPOSITORY_INVENTORY.md`, `CURRENT_ARCHITECTURE.md`, this file);
4. roadmap/workflow docs;
5. conceptual/target-state architecture documents.

`docs/DATA_ARCHITECTURE.md` is retained as a design reference. Names or entities shown there must not be assumed to exist unless confirmed by migrations/code.
