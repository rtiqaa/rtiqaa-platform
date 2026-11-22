# Modular architecture batch 2

**Goal:** Continue on `refactor/modular-architecture-v1` from `d492e2d` with three independently verified behavior-neutral extractions, then ordinary push for CTO review. No PR, merge, deployment, environment setup, backend/auth or migration edits.

**Architecture:** Keep state, requests, session/tenant handling, role checks and mutation handlers in their existing owners. Extract one pure response validator, one controlled library-filter component and one controlled student-registration-fields component. No added dependencies or public API contract changes.

**Spec:** The CTO's continuation request in this conversation, covering API, digital library and students in that order. The original architecture inventory remains the baseline; do not repeat the repository audit.

## Review focus

- API: malformed behavior records still reject; accepted records and session behavior remain unchanged.
- Library: course changes reset the selected unit, only matching units appear, search/filter changes retain the existing request and stale-response behavior.
- Students: required fields, field values, classroom/year linkage, submission lock, errors and retry remain unchanged; state and handlers stay in the page.
- Preserve markup, labels, CSS classes, API paths and permission checks. Existing test hosts must traverse the real extracted stateless children without mocking their behavior.

## Sequential tasks

- [x] API: baseline/post 40 passed; validator moved verbatim; TypeScript/build passed. Separate commit `8458155`.
- [x] Library: baseline/post 5 passed including combined filters/search/unit reset; controlled filter JSX extracted; TypeScript/build passed. Separate commit `b03182b`.
- [x] Students: baseline 18 passed; post 26 passed including admission/parent/transfer/suspension journeys; controlled fields extracted; TypeScript/build passed. The new baseline test initially expected 7 required inputs instead of the existing 6; corrected test expectation before extraction. Save in its own commit.
- [x] Independent whole-batch review found no issues; exact extraction comparisons and protected-path checks passed. Full suite ran once at batch end: 1230 passed, 5 skipped, zero failed (1235 tests in runner summary). Conditional PostgreSQL suites were unrun. Results and line counts are in `docs/architecture/MODULAR_ARCHITECTURE_V1_BATCH_2.md`.

Delivery: after the student extraction commit, ordinary `git push -u origin refactor/modular-architecture-v1`, then verify the remote SHA. Never force push. Report the actual push outcome in the final response; do not create a PR or merge/deploy.

Build verification preserves/restores tracked generated `api/index.js`. No dependency refresh while tests run. Scope is these three extractions; no repository-wide cleanup.
