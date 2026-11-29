# Rtiqa Platform — Agent Working Agreement

Applies to all AI coding agents and contributors working in this repository.

Before changing code, read `README.md`, `docs/README.md`, `docs/REPOSITORY_INVENTORY.md`, `docs/MVP_ROADMAP.md`, `docs/ACTIVE_WORK.md`, and `docs/ENGINEERING_WORKFLOW.md`.

## Non-negotiable rules

1. Inspect current branch/worktree state, latest remote `main`, open PRs, and relevant CI before starting. Never discard or overwrite unknown work.
2. Never commit or push feature work directly to `main`. For genuinely new work, use one focused branch from verified current `main`. If the task already has a branch, continue it after verifying its remote head; do not create a duplicate branch merely because a session changed.
3. Declare the task outcome, scope/non-goals, intended paths/contracts, dependencies, acceptance evidence, and security/data/migration/provider impact before editing.
4. Check `docs/ACTIVE_WORK.md` and live open PR changed files for conflicts. Documentation is not a substitute for current GitHub evidence.
5. Avoid simultaneous edits to the same persistence, auth, router, schema, or shared API contracts without explicit coordination.
6. Keep changes focused. Do not mix unrelated fixes or perform broad architecture rewrites to satisfy a small task.
7. For behavior changes, add or identify regression evidence before the fix when practical. Run relevant focused tests, then required broader checks. Never claim a test ran when it did not.
8. Do not weaken authorization, TLS/security, tenant isolation, validation, or meaningful tests merely to obtain green CI.
9. Open a PR for review. The repository owner authorizes merges. Never merge, deploy, change Production settings/secrets/data, execute Production migrations, or enable paid capabilities without explicit approval.
10. Authentication/security, student/parent data, grades, attendance, tenant isolation, migrations, secrets, storage, billing, and destructive operations require explicit scope and extra review.
11. Never expose credentials, secrets, private keys, or personal student data in source, logs, fixtures, issues, screenshots, or PRs. Use synthetic test data.
12. Distinguish **Implemented**, **Tested**, **CI verified**, **Merged**, **Deployed**, and **Production verified**. Architecture/design documents are intent, not implementation proof.
13. If blocked by permissions, tooling, conflicts, environment, or missing information, report the blocker instead of bypassing safeguards.

## Sources of truth

Use these in order:

1. actual source and tests on the exact commit;
2. live GitHub PR/CI/branch state;
3. `docs/REPOSITORY_INVENTORY.md` — current architecture/capability inventory and gaps;
4. `docs/MVP_ROADMAP.md` — priority and release sequence;
5. `docs/ACTIVE_WORK.md` — short-lived coordination snapshot;
6. architecture/design documents — intent/future direction.

`docs/README.md` explains the documentation map.

## Standard delivery path

Follow:

**Issue/Task → Baseline → Branch → Red test/evidence → Implementation → Focused verification → Full gates → PR → Review → Owner merge → Deployment gate → Runtime verification**

Detailed policy lives in `docs/ENGINEERING_WORKFLOW.md`.

## Verification expectations

Use the cheapest relevant checks first, then broaden. Standard repository gates include:

```bash
npm run lint
npm test
npm run build
```

Database-sensitive work may require additional isolated PostgreSQL/preflight checks. Record every skipped or blocked check.

## Completion report

State:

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

## Branch continuity and cleanup

- Default steady state is `main` plus one active task branch.
- A second branch is acceptable only for clearly independent, coordinated work.
- Resume existing work on its existing branch when possible.
- After an owner-approved ordinary merge, refresh from `main` before starting the next task.
- Delete merged task branches only when authorized and after confirming their work is reachable from the intended history.
- Branch names are not backups; commits and PRs hold provenance.
