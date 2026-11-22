# PR #182 — reconcile storage extraction with current main

## Baseline and scope

Owner requested continuing the existing branch and resolving its conflicts. Branch baseline: `f2dbb96e003ef67b5c67d1a9c641c4e45ab7ce3f`. Incoming main: `284d83717da1c6831957a43602536ce0c8cdbc34` (owner-merged PR #180). Live GitHub shows only PR #182 open. The checkout was clean before merging main into `engineering/foundation-hardening-20261112` with history preserved and no force push.

One textual conflict exists in `server/platform/db.ts`: PR #180 extracted storage into `MemoryStorageRepository`, while PR #182 added a conditional status argument and post-await reference check to the previous in-class update method. Taking main's delegation alone loses the existing protection against stale finalization.

## Resolution

- Keep main's repository extraction and every automatically merged main change.
- Preserve the optional expected-status contract on the database facade and forward it to `MemoryStorageRepository.updateStorageObject`.
- Move the unchanged status predicate and post-await object-reference guard into that repository. Its storage Map remains database-owned, retaining reset behavior and all consumers.
- Leave PostgreSQL storage SQL, assignment persistence, authorization and lock order unchanged. No newly authored migration, schema, provider or Production change. Incoming migration 011 is already on main; no migration was executed as part of conflict resolution.
- Preserve the branch-specific Vercel deployment disablement and repository-local `rtiqa` Git identity. No merge into main, deployment, promotion or account/billing change.

## Regression evidence and review

- Reproduced the naive resolution using main's delegation with existing tests: 9 memory concurrency failures, 8 PostgreSQL/PGlite cases passing. Failures include expected-status mismatch, two simultaneous winners, revival after deletion and stale verification damaging an uploaded object.
- After forwarding the optional argument and moving both guards, all 54 focused tests pass with no failures/skips. Coverage includes storage concurrency, lifecycle, uploader authorization, tenant isolation, size validation, the new repository's contract and assignment integrity.
- `npm run lint` and `npm run build` pass on Node `22.23.3` / npm `11.9.0`. Generated `api/index.js` was restored to the merged index version from main.
- Disposable PostgreSQL 17 `--assignment-storage`: 5 passed, 0 failed/skipped. The runner removed its test container afterwards.
- Independent read-only review against both parents found no blockers: assignment extraction and branch SQL/RBAC changes survive; main's storage extraction and both status guards are preserved. Existing service-level deterministic concurrency regressions exercise the moved repository through the facade.
- Prior CI #1112 passed on `f2dbb96`: https://github.com/rtiqa/rtiqa-website/actions/runs/43506264586 . This does not establish CI results for the merge resolution.
- Full local `npm test` on the resolved tree: 1,464 passed, 0 failed/cancelled, 5 skipped across 221 suites. Both staged and unstaged whitespace checks pass; no unmerged index entries or conflict markers remain in the resolved modules. Remote CI/DeepSource results for the eventual merge commit require a fresh run.

## Remaining package work

The assignment-storage plan's implementation and review items are complete. This continuation resolves integration with current main; it does not introduce unrelated features or declare the wider engineering hardening program complete. Preview/browser acceptance remains owner-controlled because this task branch's automatic Vercel previews are disabled by request. Owner review/merge and any release/runtime verification remain separate steps.
