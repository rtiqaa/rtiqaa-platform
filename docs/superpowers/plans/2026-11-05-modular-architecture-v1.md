# Modular architecture v1 implementation plan

> **For agentic workers:** Execute inline with superpowers:executing-plans. The user authorized routine execution without additional approval, and prohibited push/merge before review.

**Goal:** Establish a measured decomposition backlog and perform one behavior-neutral extraction.

**Architecture:** Retain the public `platformApi` singleton, endpoint methods, session generation, storage and tenant/header handling. Move only response-envelope decoding from `src/platform/services/api.ts` into a dependency-free sibling `apiResponse.ts`. It consumes a `Response`, returns the same parsed object, or throws the same error.

**Tech Stack:** Existing TypeScript, Node 22.23.3, npm 11.9.0, node:test/tsx, Vite/esbuild; no dependencies added.

**Spec:** User's eight-step modular architecture request; analysis and priorities recorded in `docs/architecture/MODULAR_ARCHITECTURE_V1.md`.

## Global constraints

- Branch `refactor/modular-architecture-v1` from fetched `origin/main`; preserve previous branches and local work.
- Inspect responsibilities of only the largest ten tracked code files; exclude generated artifacts, lockfiles and build/dependency output from the top twenty.
- No business-rule, authorization, tenant isolation, public contract, Production or migration changes.
- No push or merge; no environment setup or publication.

## Review focus

- Invalid JSON and non-object envelopes must reject with `INVALID_RESPONSE`.
- Truthy non-boolean success must remain unsuccessful.
- HTTP failure must reject even if JSON reports success.
- Failure message precedence and the existing fallback must remain identical.
- Existing current/stale/anonymous 401 handling must remain in the client and retain its existing tests.

## One extraction task

- [x] Inspect Git, fetch `main`, create requested branch without modifying the previous branch. Remote PR/CI reads were attempted but denied; report that limitation.
- [x] Count tracked code files and inspect responsibility boundaries of the largest ten; prepare ranked backlog.
- [x] Add `test/platform_api_response.test.ts` using the existing public `getAcademicYears()` method and controlled HTTP responses; preserve all production code for the baseline run.
- [x] Run new characterization tests plus session/behavior/quiz client regressions against the original code. Do not split until they pass. Result: 40 passed, zero failed/skipped.
- [x] Move `isResponseObject`, `responseFailureMessage`, and `readApiResponse<T>(response: Response): Promise<T>` unchanged into `src/platform/services/apiResponse.ts`; export only `readApiResponse` for the internal import. Leave request headers, fetch, session invalidation, and endpoint methods untouched. Exact-body comparison passed; focused tests after extraction: 40 passed.
- [x] Rerun focused tests, `npm run lint`, `npm test`, and `npm run build`. Preserve/restore pre-build `api/index.js` since it is tracked generated output. Focused 40/40; full runner reports 1228 passed, 5 skipped, zero failed; lint/build passed. Conditional PostgreSQL suites remain unrun.
- [x] Review the complete diff, import direction, business/permission/tenant invariance and clean generated output; record results in the architecture report. Independent read-only review found no correctness issues; exact extraction comparison and whitespace checks passed.
- [x] Leave changes locally reviewable without push/merge. Preserve in a local commit and report its SHA to the user; no remote write or environment publication.
