# Contributing to Rtiqa

This repository uses a gated engineering workflow because it contains multi-tenant education, identity, student, parent, grading, attendance, storage, and AI functionality.

## Before you change anything

Read, in order:

1. `AGENTS.md`
2. `docs/README.md`
3. `docs/REPOSITORY_INVENTORY.md`
4. `docs/MVP_ROADMAP.md`
5. `docs/ACTIVE_WORK.md`
6. `docs/ENGINEERING_WORKFLOW.md`

Then inspect the current remote `main`, open PRs, relevant CI, and files/contracts already owned by active work. Documentation is a guide; live GitHub state and source/tests are the technical evidence.

## Development environment

Use the versions declared by the repository:

- Node.js `22.23.3`
- npm `11.9.0`

Typical setup:

```bash
npm ci
cp .env.example .env
npm run doctor
npm run dev
```

Never use Production credentials or Production databases for ordinary development/testing.

## Task and branch rules

- Define one independently reviewable outcome.
- Record scope, non-goals, affected paths/contracts, acceptance criteria, security/data risk, migration/provider impact, and tests.
- For genuinely new work, branch from verified current `main` using `fix/`, `feat/`, `audit/`, or `docs/` plus a descriptive name.
- If the task already has a branch, continue that branch after verifying its head; do not create a replacement branch merely because a session changed.
- Avoid parallel changes to the same persistence/auth/router contracts.

## Implementation and testing

For behavior changes, add or identify regression evidence before the fix when practical. Implement the minimum coherent change, run focused tests, then broaden verification.

Standard gates:

```bash
npm run lint
npm test
npm run build
```

Database-sensitive work may require additional isolated PostgreSQL/preflight checks. Security-sensitive work must cover applicable same-tenant success, wrong-role denial, cross-tenant denial, revoked/stale relationship denial, and transaction/integrity behavior.

Never remove meaningful tests or weaken security controls merely to make CI pass.

## Intellectual property and third-party material

- This repository is publicly viewable but currently has no outbound open-source license; read `COPYRIGHT.md` before copying or reusing material.
- Submit only code, documentation, designs, and assets that you created or are authorized to contribute.
- Record third-party licenses, notices, and attribution. Do not paste code, images, fonts, datasets, or other assets from sources with incompatible or unknown terms.
- Do not assume that opening or merging a PR transfers copyright or grants a commercial license. No CLA/DCO contribution agreement is currently established; ownership and contribution terms must be resolved before accepting external contributions that require special rights.
- Do not use Rtiqa names, logos, domains, or product identity in a way that implies endorsement or affiliation.

## Pull requests

A PR should contain one coherent task. Include:

- objective and user-visible outcome;
- base and head SHAs;
- files changed and why;
- focused red/green evidence where applicable;
- full verification commands/results and any skips/blockers;
- tenant/security impact;
- migration/schema/provider impact;
- rollback notes;
- explicit Production/deployment/migration status.

Do not recommend merge while required CI is red or unknown. Resolve correctness, authorization, integrity, and migration concerns before style-only issues.

## Merge, deployment, and Production

The repository owner authorizes merges. A green PR is not authorization to merge or deploy.

Explicit owner approval is required for:

- Production deployment, promotion, or rollback;
- Production settings/secrets changes;
- Production database migrations;
- destructive/live-data operations;
- enabling paid/external capabilities with cost impact.

After an approved merge, refresh from `main` before the next task. After an approved deployment, verify the affected runtime/user journey separately.

## Documentation responsibilities

Update documentation when your change alters architecture boundaries, roadmap status, operational procedure, migration requirements, or active coordination state.

- `docs/REPOSITORY_INVENTORY.md`: current repository/capability map and material gaps.
- `docs/MVP_ROADMAP.md`: priorities, phases, exit criteria, and verified status.
- `docs/ACTIVE_WORK.md`: concise current coordination only.
- `docs/ENGINEERING_WORKFLOW.md`: engineering governance and delivery gates.
- `docs/README.md`: documentation index and authority map.

Historical task detail belongs primarily in issues, PRs, commits, and dated runbooks—not an ever-growing live status file.

## Completion report

Every completed task should report:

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
