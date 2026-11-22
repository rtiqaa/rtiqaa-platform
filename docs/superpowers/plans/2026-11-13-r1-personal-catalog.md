# R1 Personal Catalog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Connect the existing public-content backend to a usable personal text-reading journey.

**Architecture:** Reuse published list/detail APIs; isolate the public read client and catalog component. Preserve all institution APIs and publication policy. Capture the remaining R1 gates in one current release ledger.

**Tech Stack:** Existing React 19, TypeScript, fetch/AbortController, node:test/esbuild; Node 22.23.3, npm 11.9.0.

**Spec:** `docs/superpowers/specs/2026-11-13-r1-personal-catalog-design.md`.

## Global constraints

- No Production actions, paid capabilities, schema changes or automatic content publishing.
- Public catalog requests carry no authentication or tenant context. Escaped text only.
- Preserve invitations/membership controls; keep work-branch automatic Vercel deployment disabled.
- Do not repeat completed academic/storage extraction or claim the full R1 is ready.

## Review focus

- Revoked content after a previous successful read: explicit refresh re-fetches and clears stale body on error.
- Reordered network responses: only active selection/filter may update the view.
- Failure disguised as empty data: success:false and malformed responses become safe errors.
- Untrusted text: body/title/attribution remain escaped, with language-aware text direction.
- Language change: UI changes ar/en, old loading responses cannot overwrite current locale.

## Task 1 — public catalog client and reader

Files: create `src/platform/services/publicLearningCatalog.ts`, `src/platform/components/PersonalLearningCatalog.tsx`; modify `src/platform/pages/PersonalSpacePage.tsx`; tests `test/personal_learning_catalog_client.test.ts`, `test/personal_learning_catalog_ui.test.ts`.

- [x] Write/run red tests for public list/detail query and safe client failure behavior, plus actual reader list/detail/loading/error/retry/stale-selection/rendering behavior.
- [x] Implement `publicLearningCatalog.list({search, locale, offset, limit}, signal?)` and `.get(id, signal?)` with typed catalog summary/detail responses and existing response-envelope handling.
- [x] Implement localized reader with list/search/content-locale/pagination and detail/back/refresh; use cancellation and active guards.
- [x] Integrate into the personal space; retain existing account/institution controls and adapt the page introduction to include independent reading.
- [x] Run focused client/UI/publication/invitation/navigation tests, TypeScript and build, then full tests and database checks appropriate to changed contracts (no changed SQL/server contract).
- [x] Independent read-only review and local Chromium acceptance with synthetic data; evidence in `docs/release/R1_READINESS.md`.

## Task 2 — evidence and handoff

Files: `docs/release/R1_READINESS.md`, `docs/release/content/learning-plan-draft.md`, `docs/ACTIVE_WORK.md`, `vercel.json`.

- [x] Record current source evidence for R1-P01..P12, finite blockers and completed work that must not be reopened without a regression.
- [x] Prepare original ar/en content as unreviewed draft; do not publish it.
- [x] Disable automatic previews for this new branch, preserving main behavior.
- [x] Push one coherent branch and create a reviewable PR with exact validation and remaining release gates. PR #183; merge/deployment stay owner-controlled.

Ruling: the platform path is outside the marketing LanguageProvider; supply the reader's provider in PersonalSpacePage, with explicit `lang=ar` on the unchanged Arabic shell and the interface language on the reader section. This avoids a root/provider rewrite; wider shell localization remains P10 work. Browser and existing root-render regressions verify the integration.

## Remote quality follow-up

CI #1117 passed every step for `8a62dd9`, including isolated PostgreSQL and dependency audit. DeepSource JavaScript failed on component/client complexity, JSX depth and test-harness typing/style; the other analyzers and Snyk passed. Preserve the delivered behavior while fixing those specific findings: same-file presentation helpers, independent query/validation helpers, shallower equivalent page JSX, typed test controls/state, Promise-based doubles and explicit assertions. No analyzer suppression or authorization/test weakening.

Final local focused group: 115 passed, 0 failed/skipped. TypeScript, build and whitespace checks passed. Independent read-only review found no actionable findings and confirmed equivalent DOM/handlers, language, text escaping, async effects, stale-response masking and public request isolation. The prior 1,474-test local result and CI #1117 apply to the preceding implementation; fresh remote checks must verify the quality follow-up commit. Avoid repeating an unchanged full local suite before that single remote verification.
