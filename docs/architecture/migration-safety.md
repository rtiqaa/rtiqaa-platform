# Migration Safety Contract

This contract applies to structural/data migrations. Architecture documentation alone never authorizes a Production migration.

## Current migration-runner constraints

The repository migration runner is explicit and sequential: migrations run only when `RUN_MIGRATIONS=true`, require `DIRECT_DATABASE_URL`, use a PostgreSQL advisory lock and transaction, and execute unapplied SQL migration files in sorted order. Existing special preflight behavior does not make every future migration safe automatically.

Therefore no new structural migration should be added until the existing migration chain has a reviewed Migration Ledger. Existing migrations that are unsafe, obsolete, superseded, or intentionally prohibited must be handled deliberately rather than assumed safe because of filename order.

## Required migration sequence

```text
1. Inventory
2. Preflight
3. Expand
4. Backfill
5. Compatibility
6. Switch writes
7. Switch reads
8. Verify
9. Observe
10. Contract legacy
```

A migration may stop at a compatibility stage for an extended period. Contract/delete is not mandatory immediately.

## Migration Ledger fields

For each migration record:

- version/file;
- purpose/owner;
- affected domains/tables;
- known applied environments;
- data volume/locking impact;
- tenant impact;
- backward compatibility;
- preflight requirements;
- backfill requirements;
- recovery/rollback strategy;
- verification query/tests;
- status: proposed / safe / blocked / obsolete / superseded / applied;
- Production approval state.

## Safety rules

1. Never infer Production migration state from repository files alone.
2. Never run a migration merely to align table names with target architecture terminology.
3. Prefer additive/expand changes before destructive changes.
4. Backfills must be idempotent or safely restartable where practical.
5. During deployment windows, old and new application versions must coexist when rollout topology requires it.
6. Cross-tenant integrity must be tested explicitly.
7. Critical FK/unique/check constraints require preflight for existing violating rows.
8. Destructive changes require proof that all reads/writes have switched and that recovery is possible.
9. Migration history is immutable after application in important environments; fix forward with a new migration.
10. Production, Preview, CI, and Development migration paths remain isolated.
11. Do not blindly enable `FORCE RLS`; runtime roles, ownership, policies, administrative paths, and tests must be verified first.
12. Tenant context on pooled connections is a P0 invariant and must remain transaction/request-local and regression-tested.

## Referential/destructive-action review

Before SIS canonicalization, classify every important relationship as one of:

- `RESTRICT` because dependent official/history data must block deletion;
- `SET NULL` because the relationship may disappear while the record survives;
- controlled application transition/archive;
- `CASCADE` only where dependent data truly has no independent historical/legal/business meaning.

Priority records include Student Records, Enrollments, Guardian Relationships, Teaching Assignments, Course Enrollments, Submissions, Assessment Attempts/Responses, Gradebook entries, Attendance, and Audit records.

## Environment gate

Before any Production schema/data change, verify:

- exact target environment/database;
- exact current schema/migration version;
- backup/PITR readiness appropriate to the change;
- preflight result;
- deployment compatibility;
- expected lock/runtime impact;
- post-change verification;
- recovery procedure.

No architecture baseline or PR approval substitutes for this gate.