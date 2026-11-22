# Global Product and Engineering Foundation — Execution Plan

> **For agentic workers:** Use `superpowers:executing-plans` for native task-by-task execution, or `superpowers:subagent-driven-development` when selected. Preserve repository review and approval gates. Steps use checkboxes.

**Goal:** Establish a coherent global product/design foundation and a source-grounded next task without changing application behavior.

**Architecture:** Preserve the modular-monolith direction and existing contracts. Separate personal, institutional, public and competition contexts. Plan full domains without duplicating products or rewriting the application.

**Tech Stack:** Markdown; existing React/TypeScript/Vite, Node/Express, PostgreSQL. No dependency/runtime changes.

**Spec:** [Product vision](../../global/PRODUCT_VISION.md), [target architecture](../../global/TARGET_ARCHITECTURE.md).

## Global Constraints

- Global first public launch; Yemen is one potential market, not the mandatory initial launch.
- No organization membership required for the planned independent-learning journey.
- No big-bang rewrite, duplicate LMS or arbitrary removal of `requireOrg`.
- Design is not implementation, CI, schema rollout, deployment or live acceptance evidence.
- GLOBAL-01 changes documentation only; no app, SQL, dependencies, CI policy or Production changes.
- Owner authorization is required for merge, manual deployment, migration and paid capabilities.

## Review Focus

1. No-membership users get genuine value without private institution access: A01/A05, specified by GLOBAL-02.
2. Revoked membership/stale context cannot retain access: A05/A06, in the next slice security specification.
3. Language/time policy enters initial contracts: A08/A09, owned by GLOBAL-03.
4. Existing audit/source work is not labeled absent from old docs: G06/G07, evidence review GLOBAL-01/04.
5. Unfunded rewards, unlicensed content and unsupported institution types cannot become launch claims: A11/A12 and extra release gates.

## Task 1: Baseline and bounded evidence (GLOBAL-01)

**Reads:** `AGENTS.md`, `README.md`, `docs/README.md`, `docs/REPOSITORY_INVENTORY.md`, `docs/MVP_ROADMAP.md`, `docs/ACTIVE_WORK.md`, `docs/ENGINEERING_WORKFLOW.md`; source paths in the capability ledger.

**Produces:** Exact base, open-work state, baseline CI and evidence-limited findings. No application interface changes.

- [x] Read main, branches and open PRs: base `5a4cb6b37f96762d8f68b90519669c41cc3ed511`; #171 merged; no open PR at start.
- [x] Read selected source/tests; distinguish existence from behavior and execution evidence.
- [x] Observe successful baseline push CI 42279772698; track new-head CI separately.
- [x] Create isolated GitHub branch `docs/global-product-and-engineering-plan`.

## Task 2: Write and reconcile the design package (GLOBAL-01)

**Creates:** `docs/global/PRODUCT_VISION.md`, `TARGET_ARCHITECTURE.md`, `CAPABILITY_LEDGER.md`, `RELEASE_GATES.md`, `COST_AND_RISK_MODEL.md`, and this plan.

**Updates:** `README.md`, `docs/README.md`, `docs/MVP_ROADMAP.md`, `docs/ACTIVE_WORK.md`, `docs/REPOSITORY_INVENTORY.md`, `docs/architecture/README.md`, `docs/architecture/current-target-gap.md`, `docs/architecture/migration-roadmap.md`, `docs/PRODUCT_ENTRY_AND_SCHOOL_BILLING_DECISIONS.md`.

**Interfaces:** Source facts and owner's global vision → domain boundaries, statuses, dependencies and next task. No executable APIs/types/schema.

- [x] Cover institutions, individuals, curricula, AI, assessments, credentials, community, games, competitions, rewards and operations.
- [x] Mark proposals, scope decisions, unverified capabilities and non-goals.
- [x] Reconcile obsolete launch direction without rewriting historical evidence/security rules.
- [x] Validate paths/links, fences/whitespace, changed-path allowlist and evidence references.
- [x] Independent design/documentation review; clarify personal account/ownership versus institutional membership in ActorContext and authorization rules. No other actionable findings reported.
- [x] Publish a focused documentation commit and draft PR #172; base planning head 3fc55b683296310d1076b1136fb1b7d87c26970f. Later full-design work continues on the same PR.

## Superseding instruction — 2026-11-07

The owner requested the detailed engineering design of the entire known Rtiqa vision before feature work. See [`../../design/README.md`](../../design/README.md). The former personal-learning-only next task below is retained as a candidate implementation slice, not the next approved step or the scope of GLOBAL-02. Review the complete design first.

## Historical candidate: bounded personal-learning study (not executed)

**Reads:** `src/platform/pages/PersonalSpacePage.tsx`, `src/platform/AppPlatform.tsx`, `src/platform/context/PlatformAuthContext.tsx`, `src/platform/services/api.ts`, `server/platform/index.ts`, `server/platform/routes/authRoutes.ts`, `server/platform/routes/libraryRoutes.ts`, `server/platform/routes/lessonRoutes.ts`, `server/platform/ai/conversationPersistence.ts`, `server/platform/ai/usagePersistence.ts`, and related tests.

**Next outputs:** A dated `docs/superpowers/specs/<date>-personal-learning-slice-design.md` and implementation plan after review; update capability ledger and active work.

**Interfaces:** Existing identity/context/content ownership and APIs → concrete slice contract with exact signatures, errors and tests derived from source. Do not invent endpoints before tracing consumers.

- [ ] Trace no-membership routing and content authorization; do not re-audit unrelated completed refactors.
- [ ] Identify real content, publishing owner, license, language and review/update responsibility. If absent, use synthetic design fixtures and record a release blocker.
- [ ] Specify eligible content → begin learning → save progress → resume after a new session/process.
- [ ] Specify personal ownership and publication rules; deny private institutional content with guessed IDs and stale memberships.
- [ ] Specify AI context/usage separately if included; never remove institutional guards.
- [ ] Fix persistence ownership, exact API/type/error contracts and named tests plus isolated PostgreSQL/browser evidence before writing implementation steps.
- [ ] Include A01/A05/A06 and failure/retry/idempotency, language/time requirements; extend existing tests where suitable.
- [ ] Review the concrete slice design, then implement it in a focused subsequent PR. No application work is claimed by this master plan.

## Verification and handoff

This docs-only PR receives local path/link/content consistency checks and independent review. No local lint/test/build success is claimed. PR CI performs repository-wide checks without weakening or skipping policy. Green baseline does not establish green head.

Each later subsystem receives its own source study, concrete design and testable implementation plan. This master plan does not replace detailed specifications for every future feature.
