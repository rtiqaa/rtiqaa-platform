## Objective

<!-- One user/business outcome. -->

## Scope

<!-- What this PR changes and what it intentionally does not change. -->

## Baseline

- Base SHA:
- Head SHA:
- Related issue/task:
- Existing/overlapping PRs checked:

## Changes

<!-- List the important files/contracts changed and why. -->

## Verification

### Focused evidence

<!-- Regression/TDD evidence and exact commands/results. -->

### Full gates

- [ ] `npm run lint`
- [ ] `npm test`
- [ ] `npm run build`
- [ ] Required PostgreSQL/preflight checks passed or marked N/A with reason
- [ ] Preview/browser acceptance completed or marked N/A with reason

## Security / tenant / data review

- [ ] Same-tenant authorized path considered
- [ ] Wrong-role denial considered
- [ ] Cross-tenant denial considered
- [ ] Revoked/stale relationship considered where applicable
- [ ] No secrets or personal student data added to source/logs/fixtures/PR
- [ ] Transaction/integrity/destructive behavior reviewed where applicable

## Migration / provider impact

- Schema/migration impact:
- External provider impact:
- Rollback/compatibility notes:

## Release state

- Production touched: **No** / Yes (details)
- Deployment performed: **No** / Yes (details)
- Migration executed: **No** / Yes (details)

> A green PR does not authorize merge, deployment, Production changes, or migration execution. Owner approval remains required.

## Known limitations / follow-up

<!-- State anything not proven or intentionally deferred. -->
