# PR #182 — DeepSource cleanup after storage hardening

Baseline: bf0b551cfd86cda63820dd571031f402a2694927, same engineering/foundation-hardening-20261112 branch.
Source: DeepSource run fff02f3a-d6a6-41e9-9921-7f7af83277f6, JavaScript report exported from the authenticated UI. 45 findings; no changes to analyzer configuration or issue suppressions.

## Findings addressed in source

- 13 JS-0116: persistence facades explicitly await tenant transactions, preserving Promise rejection behavior even for synchronous memory failures; test doubles return Promise.resolve without unnecessary async.
- 5 JS-R1005: isolate row coercion, submission reference validation and rejection classification, storage SQL patch building/status matching, and finalization actor/size/cleanup/retry responsibilities. Preserve SQL text, tenant predicates, transaction scope and PENDING compare-and-set behavior.
- 16 JS-W1042: retain strict undefined assertions using assert.ok(value === undefined), never dropping the expected-value check. Normalize the same assertion pattern in the touched PostgreSQL test.
- 2 JS-0321: explicit Promise-returning pool mocks and an explicit no-op release callback.
- 4 JS-0333: boolean barrier signals, retaining deterministic ordering without sleeps.
- 2 JS-0320: Reflect.deleteProperty for dynamic environment cleanup.
- 2 JS-0067: module-local arrow helpers.
- 1 JS-0339: capture the initialized PGlite database in the query adapter; remove non-null assertion.

## Verification

139 focused tests passed, zero failures/skips. Covers storage concurrency and authorization, assignment writes/attachments/UI, universal identity, evaluation read models and parent/student gradebook. TypeScript and production build passed. Independent read-only review found no blocking findings. Generated api/index.js restored after build.

New DeepSource and full CI results are not yet available: fixes remain local pending owner approval for a single push/CI cycle. Earlier CI success applies to bf0b551 only. Real isolated PostgreSQL execution is deferred to that CI cycle. No main write, merge, deployment or Production migration.
