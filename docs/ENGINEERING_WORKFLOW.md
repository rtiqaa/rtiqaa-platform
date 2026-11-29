# Rtiqa Engineering Delivery Workflow

**Applies to:** all human and AI contributors to `rtiqaa/rtiqaa-platform`
**Goal:** ship a secure, testable, auditable education platform without uncontrolled Production changes or parallel-work collisions.

## 1. Sources of truth

Use these in order:

1. actual source and tests on the exact commit;
2. GitHub PR/CI state;
3. `docs/REPOSITORY_INVENTORY.md` — architecture/capability inventory and known gaps;
4. `docs/MVP_ROADMAP.md` — priority and release sequence;
5. `docs/ACTIVE_WORK.md` — short-lived coordination snapshot;
6. architecture/design documents — intent, not implementation proof.

`AGENTS.md` remains mandatory contributor policy.

## 2. Standard lifecycle

Every change follows:

**Issue/Task → Baseline → Branch → Red test/evidence → Implementation → Focused verification → Full gates → PR → Review → Owner merge → Deployment gate → Runtime verification**

No step may silently imply the next one happened.

### Stage A — Define the task

Create or record one user/business outcome. The task brief must contain:

- objective and user-visible outcome;
- exact scope and non-goals;
- base `main` SHA;
- intended branch;
- owned files/contracts;
- known overlapping PRs/branches;
- acceptance criteria;
- security/tenant/data risk;
- migration/provider impact;
- tests required;
- rollback expectation.

A task should be the smallest independently reviewable vertical slice, not an arbitrary one-file edit and not a multi-feature mega-branch.

### Stage B — Establish a clean baseline

Before editing:

1. read `AGENTS.md`, roadmap, inventory and active work;
2. fetch/inspect current `main` SHA;
3. inspect open PRs and current CI relevant to the task;
4. confirm no conflicting ownership of shared files/contracts;
5. if `main` is red for a relevant reason, fix/understand the baseline before layering unrelated work.

Never discard unknown uncommitted work.

### Stage C — Branch

For genuinely new work, create one descriptive branch from verified current `main`, for example:

- `fix/<outcome>`
- `feat/<outcome>`
- `audit/<scope>`
- `docs/<scope>`

Resume an existing task on its existing branch after verifying its remote head. Do not create a replacement branch merely because the chat/session changed.

Default steady state: `main` + one active task branch. A second active branch is allowed only for clearly independent, non-overlapping work.

### Stage D — Prove the gap before fixing it

For behavior changes, prefer TDD/regression evidence:

1. add or identify the smallest test that demonstrates the defect/requirement;
2. run it and record the expected failure;
3. implement the minimum coherent fix;
4. rerun and record the pass;
5. run neighboring regressions.

Documentation-only audits instead require traceable repository/PR/CI evidence; they must not invent runtime claims.

### Stage E — Security and data gates

Any change touching authentication, authorization, tenant isolation, student/parent data, grades, attendance, migrations, secrets, storage or billing receives additional review.

Minimum expectations:

- same-tenant allowed case;
- wrong-role denied case;
- cross-tenant denied case;
- revoked/stale relationship denied case where applicable;
- no sensitive data in logs/errors/tests;
- transaction/integrity behavior tested for multi-write operations;
- destructive academic-record behavior explicitly reviewed.

### Stage F — Verification ladder

Run the cheapest relevant checks first, then broaden:

1. focused regression(s);
2. related subsystem tests;
3. `npm run lint` (TypeScript no-emit check);
4. `npm test`;
5. `npm run build`;
6. required isolated PostgreSQL regression/preflight checks;
7. preview browser acceptance for affected roles when runtime behavior is claimed.

Never report a check as passed if it did not run. Record skips, environment blockers and controlled fixture boundaries.

## 3. Pull request gate

A PR must be focused and reviewable. Its description must include:

- objective;
- base SHA and head SHA;
- changed files and why;
- red/green regression evidence where applicable;
- exact commands/checks run and results;
- skipped/blocked checks;
- tenant/security impact;
- migration/schema/provider impact;
- rollback notes;
- explicit statement: Production touched? deployment performed? migration executed?

Draft PRs are appropriate when CI is needed for verification before the change is ready for review.

## 4. CI gate

Do not recommend merge while required CI is red or unknown.

A failing check is handled in this order:

1. reproduce/inspect the exact failure;
2. determine whether it is baseline, branch or infrastructure related;
3. make the smallest justified fix on the same task branch;
4. rerun focused evidence;
5. let CI verify the full repository.

Do not weaken security checks or delete meaningful tests merely to obtain green CI.

## 5. Review gate

Review focuses on correctness before style:

1. authorization and tenant isolation;
2. data integrity and destructive behavior;
3. user journey correctness and truthful states;
4. error/retry/idempotency behavior;
5. migration/backward compatibility;
6. tests proving both success and denial/failure paths;
7. maintainability and unnecessary complexity.

Large unrelated refactors are rejected from feature PRs unless they are necessary to safely deliver the scoped outcome.

## 6. Merge ownership

The repository owner performs/authorizes merges. Agents do **not** merge merely because CI is green.

Before recommending merge, report:

- final branch/head SHA;
- PR number;
- CI status;
- unresolved review comments/risks;
- migration/deployment requirements;
- whether the branch is safe to delete after merge.

After an approved ordinary merge, refresh from `main` before starting the next task.

## 7. Deployment and Production gate

Merge is not deployment. Deployment is not production verification.

The following require explicit owner approval:

- Production deployment/promotion/rollback;
- Production environment/settings/secrets changes;
- Production database migration;
- destructive/live-data operations;
- enabling paid/external capabilities with cost impact.

For migrations, require: preflight, backup/rollback strategy, compatibility analysis, explicit target, approval, execution evidence and post-migration verification.

## 8. Completion states

Every report uses one of these precise states:

- **Implemented:** code connected on branch/main.
- **Tested:** specified tests passed in stated environment.
- **CI verified:** required CI passed for exact SHA.
- **Merged:** owner merged to main.
- **Deployed:** exact commit/config/schema deployed.
- **Production verified:** post-deploy user/runtime checks passed.

Never use “complete” without saying which state is meant.

## 9. Documentation discipline

### `REPOSITORY_INVENTORY.md`
Update when architecture/capability boundaries or material gaps change.

### `MVP_ROADMAP.md`
Update when priority, phase, exit criteria or verified capability status changes.

### `ACTIVE_WORK.md`
Keep it concise: current baseline, active branch/PR, scope, owner, latest evidence, blockers and next action. Completed historical detail belongs in PRs/issues or dated archive notes rather than an ever-growing live snapshot.

## 10. Parallel work rules

Parallelize only independent tasks. Two contributors must not simultaneously modify the same persistence/auth/router contract without explicit coordination.

Before parallel work, define exclusive paths and shared contracts. If unexpected overlap appears, stop one stream and reconcile rather than racing commits.

## 11. Technical-debt policy

Technical debt is prioritized by risk, not aesthetics. Refactor when it reduces a demonstrated correctness/security/review bottleneck. Large modules such as core DB/persistence and large platform pages should be decomposed incrementally behind existing regression tests; avoid big-bang rewrites.

## 12. Pilot release checklist

The online pilot release candidate requires:

- green required CI on exact release commit;
- complete Admin → Teacher → Student → Parent signed-in acceptance;
- tenant/RBAC negative-path verification;
- required schema migrations intentionally applied and verified in target environment;
- storage/email/other required provider checks;
- no fabricated UI states or dead navigation;
- rollback procedure;
- owner release approval;
- post-deploy smoke verification and issue triage.

## 13. Cost and quota discipline

Use focused tests and repository queries before expensive full-suite or deep-agent runs. Batch independent read-only inspection when possible. Do not repeatedly poll long CI jobs; push a coherent change, inspect the resulting run when needed, and act on concrete failures. Cost reduction never justifies skipping required release/security evidence.

## Required completion report template

```text
Objective:
Base SHA:
Branch:
Final HEAD:
Files changed:
Focused tests:
Full checks / CI:
Security / tenant impact:
Migration / provider impact:
Known limitations:
PR:
Production touched: No/Yes (details)
Deployment performed: No/Yes (details)
Migration executed: No/Yes (details)
Recommended next action:
```
