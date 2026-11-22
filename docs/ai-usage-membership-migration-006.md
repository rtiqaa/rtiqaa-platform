# AI usage membership context: migration 006

This is additive schema infrastructure only. The usage repository and production
writers/readers are not wired to `membership_id` by this change.

`ai_usage.membership_id` is nullable `VARCHAR(64)`, with no default or backfill.
The existing records remain NULL. A composite FK to
`organization_memberships(id, organization_id, user_id)` proves that a supplied
membership belongs to the record's user and tenant. `MATCH SIMPLE` permits NULL;
it does not authorize requests without an active membership.

The target unique constraint is `uq_memberships_id_org_user`. The FK is
`fk_ai_usage_membership_context`, `ON DELETE NO ACTION DEFERRABLE INITIALLY
IMMEDIATE`. Direct deletion of a referenced membership fails. Normal tenant
removal revokes the membership and retains its ID. Existing user/organization
cascades still delete their usage and membership rows within the same statement;
the deferred-capable NO ACTION check allows those completed cascades. This is not
RESTRICT, CASCADE, or SET NULL on the membership reference. An explicit deferral
can only postpone the check; it cannot commit an orphan.

The partial `idx_ai_usage_membership` index supports membership FK lifecycle
checks. Existing personal/organization usage indexes and RLS remain unchanged.
This does not add a membership reporting API or change the all-time summaries.

## Local verification only

```sh
node scripts/test-identity-postgres.mjs --ai-usage-membership-migration
node scripts/test-identity-postgres.mjs --identity
```

The harness creates a disposable PostgreSQL 17 container, supplies only its
loopback test URL, removes deployment DB bindings, and disables automatic
migrations. The 006 suite reconstructs pre-006 state from schema.sql by removing
only the new FK, index, column, and target unique constraint. It then explicitly
applies 002, 003, and 004 and records only the baseline migrations actually used.

Every case executes only the exact 006 SQL file inside a test transaction and
rolls it back, including all DDL and data. It does not record 006 as a deployed
migration. Checks assert the original history (001–004), attendance constraints,
historical usage, and pre-006 schema return after each test. Fresh schema and
upgrade definitions are compared through PostgreSQL catalogs. Conflicting column
or named constraint definitions fail instead of being silently accepted.

The focused `--identity` run deliberately skips the single durable identity test
that invokes the all-pending migration runner. That test and the analogous
attendance test have their expected migration list/count updated for 006, but
are not executed by these focused commands. No 005 SQL is executed by either
command above. The generic runner and migration 005 remain unchanged.

## Deployment remains blocked on an approved workflow

Do not use the all-pending runner to deploy 006 while 005 is unapproved. It would
run 005 too. The dedicated 005 workflow also expects an exact history at 004/005;
applying and marking 006 first is incompatible with that unchanged workflow.
Local transactional tests are not permission or a workflow for production rollout.

Before any separately approved rollout, inspect the actual migration history,
table definitions, NULL/default/type characteristics, constraint/index definitions,
orphan references, RLS/runtime roles, table sizes, and long-running transactions.
Confirm the REVOKED lifecycle code is deployed. No production data or schema has
been inspected here. Do not infer historical membership from today's user/org
pair. Resolve history ordering explicitly without fabricating a 005 marker.

006 expects a transaction and an appropriate search_path, as do existing SQL
migrations. Creating the unique constraint scans membership rows, ALTER TABLE
takes locks, adding the validated FK scans usage, and the normal partial index
build can block writes. Set bounded lock/statement timeouts and plan a maintenance
window from measured sizes. This is not an online/concurrent-index rollout.
If an identically named partial index already exists, verify its definition in
preflight; CREATE INDEX IF NOT EXISTS does not validate an existing index.

Postflight must verify the column, exact FK/unique/index definitions, validated
constraint state, no mismatched references, unchanged historical rows/accounting
totals, RLS, and the approved history. Test global user/org deletion and revocation
on representative staging data before production approval.

Failed transactional DDL rolls back completely. After a successful deployment,
prefer rolling back application code while retaining the additive schema. A
schema rollback must drop the FK and partial index before the column and target
unique constraint; dropping the column loses newly recorded membership metadata.
Export and verify that metadata first under a separately approved rollback plan.
Do not revert membership removal to hard deletion while its usage FK exists.
