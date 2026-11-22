# Storage finalization versus deletion

Scope: same engineering/foundation-hardening-20261112 branch and PR #182, baseline 97cf05b. Prevent a delayed provider HEAD result from overwriting FAILED/DELETED metadata or deleting an object already finalized by another request. Preserve uploader/admin checks, tenant predicates, size validation and existing deletion claims. No schema, provider configuration, production data or deployment changes.

Implementation: conditional metadata updates with an expected PENDING status; atomic SQL predicate and memory recheck before commit. Cleanup after failed validation only when the request wins the transition. Concurrent successful finalization can reuse the UPLOADED record. Deleted/failed records never become uploaded through finalize.

Verification: deterministic provider barriers (no sleeps) for successful and failed deletion, stale invalid HEAD after successful finalize, parallel finalize and terminal-state preservation. Exercise both memory and PostgreSQL SQL via PGlite. Run related storage/assignment tests, typecheck and build; review then push once and stop without waiting for CI per owner instruction.

## Verification checkpoint

- Original 12 deterministic concurrency scenarios failed before the fix in both memory and PGlite-backed SQL.
- Initial related suite passed 52 tests, with TypeScript and build successful before the final additions.
- Final focused storage verification passed 46 tests (including 17 concurrency/conditional-update cases); TypeScript passed after the added real-PostgreSQL test and empty-update guard. Existing assignment regressions were not rerun because subsequent changes only added conditional empty-update handling and tests.
- Preserved prior successful build evidence; restored generated api/index.js rather than committing the generated bundle.
- The isolated PostgreSQL integration suite now asserts that two simultaneous conditional transitions produce exactly one winner, wrong-tenant updates fail, and deletion claims/terminal metadata cannot be overwritten. This new isolated PostgreSQL test has NOT run locally; CI remains required.
- Owner's latest instruction: stop before Push or CI and report first. Changes remain local on the same branch; no main changes, deployments, production migrations or provider operations.
- Independent read-only review completed with no blocking findings; reviewer ran no tests and edited no files.
