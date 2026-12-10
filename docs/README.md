# Rtiqa Documentation Guide

This directory contains current-state operational references, engineering governance, architecture/design material, and historical task records. Documents do not all carry the same authority.

## GitHub repository security and intellectual property

See [`GITHUB_REPOSITORY_SECURITY_BASELINE.md`](GITHUB_REPOSITORY_SECURITY_BASELINE.md) for the repository Settings baseline, branch protection requirements, secret/dependency scanning controls, Actions permissions, and the current source-availability/IP posture.

## Engineering handoff — current entry point

[`ENGINEERING_HANDOFF.md`](ENGINEERING_HANDOFF.md) gives the reading order, source map, setup boundaries and HD01 preparation task. [`product/PRD_R1.md`](product/PRD_R1.md) consolidates what/why and proposed R1 acceptance; [`adr/README.md`](adr/README.md) records technical decisions with authority/status; [`handoff/decision-register.json`](handoff/decision-register.json) keeps influential open decisions explicit. [`handoff/REVIEW_2026-11-07.md`](handoff/REVIEW_2026-11-07.md) states the scoped handoff verdict and its limits. These complement the existing documents, not duplicate code or claim release approval.

## Start here — current state

| Document | Purpose |
| --- | --- |
| [`REPOSITORY_INVENTORY.md`](REPOSITORY_INVENTORY.md) | Evidence-based repository inventory, implemented capabilities, gaps, and structural debt. |
| [`CURRENT_ARCHITECTURE.md`](CURRENT_ARCHITECTURE.md) | What the application architecture actually is today. |
| [`DATABASE.md`](DATABASE.md) | PostgreSQL source of truth, migration inventory, TLS/persistence rules, and migration safety. |
| [`TESTING.md`](TESTING.md) | Test hierarchy, CI gates, PostgreSQL/security expectations, and Preview acceptance. |
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Deployment separation, Production guardrails, migration gates, and release evidence. |
| [`MVP_ROADMAP.md`](MVP_ROADMAP.md) | Ordered engineering roadmap and release priorities. |
| [`ENGINEERING_WORKFLOW.md`](ENGINEERING_WORKFLOW.md) | Task/branch/test/PR/review workflow and quality gates. |
| [`ACTIVE_WORK.md`](ACTIVE_WORK.md) | Short-lived work ledger; validate status against GitHub. |

## Detailed engineering design — draft for review

Start with [`design/README.md`](design/README.md). It links domain specifications 01–14, the data dictionary, target OpenAPI contract and requirement traceability for V01–V25. These are target designs, not implemented or approved production capabilities.

## Global product and engineering plan — draft for review

- [`global/PRODUCT_VISION.md`](global/PRODUCT_VISION.md) — full global ambition, proposed capabilities and product-boundary decision.
- [`global/TARGET_ARCHITECTURE.md`](global/TARGET_ARCHITECTURE.md) — domain ownership, shared engines and data/security contracts.
- [`global/CAPABILITY_LEDGER.md`](global/CAPABILITY_LEDGER.md) — scoped source evidence, confirmed gaps, unverified capabilities and next work.
- [`global/RELEASE_GATES.md`](global/RELEASE_GATES.md) — institutional/personal journeys and global release evidence.
- [`global/COST_AND_RISK_MODEL.md`](global/COST_AND_RISK_MODEL.md) — cost inputs, resource model, risks and unresolved business decisions.
- [`superpowers/plans/2026-11-06-global-foundation.md`](superpowers/plans/2026-11-06-global-foundation.md) — scoped execution record and next study/design package.

For product direction and sequencing, the proposed global plan supersedes older references to a Yemen-first public launch or a single-school-only release. It does not supersede source/tests as implementation evidence, or the approval/security rules in `AGENTS.md`.

## Source-of-truth order

When documents disagree, use this order:

1. source/migrations and tests on the exact commit;
2. live GitHub PR/CI/branch evidence;
3. current-state operational references above;
4. roadmap/workflow documents;
5. architecture/design blueprints for intent and future direction.

For Production state, repository evidence is not enough: require deployment/runtime evidence.

## Architecture and design references

These remain useful, but may describe target-state architecture or conceptual entities that are not implemented yet:

- [`PLATFORM_ARCHITECTURE.md`](PLATFORM_ARCHITECTURE.md) — platform/system blueprint.
- [`DATA_ARCHITECTURE.md`](DATA_ARCHITECTURE.md) — conceptual data architecture; **not** canonical schema truth.
- [`AI_ENGINE_ARCHITECTURE.md`](AI_ENGINE_ARCHITECTURE.md) — AI architecture/design reference.
- [`PRODUCT_ENTRY_AND_SCHOOL_BILLING_DECISIONS.md`](PRODUCT_ENTRY_AND_SCHOOL_BILLING_DECISIONS.md) — product-entry/billing decisions.
- [`OPEN_SOURCE_EVALUATION.md`](OPEN_SOURCE_EVALUATION.md) — evaluated external/open-source approaches.

A design document is never proof that a feature is implemented, deployed, or Production-verified.

## Evidence model

`Implemented → Locally tested → CI verified → Preview accepted → Production deployed → Production verified`

Report a feature at the highest stage for which evidence actually exists. A migration file does not prove Production schema state; green CI does not prove Preview/Production acceptance; provider integration code does not prove real delivery.

## Documentation maintenance

- Keep `ACTIVE_WORK.md` short and current.
- Update `REPOSITORY_INVENTORY.md` when architecture/capability boundaries or material gaps change.
- Update `CURRENT_ARCHITECTURE.md`, `DATABASE.md`, `TESTING.md`, or `DEPLOYMENT.md` when their operational truth changes.
- Update `MVP_ROADMAP.md` when priority, phase, exit criteria, or verified status changes.
- Update `ENGINEERING_WORKFLOW.md` only when engineering governance changes.
- Put durable task history in GitHub issues/PRs/commits or dated records instead of appending indefinitely to current-state files.

## For a new engineer

Before coding, establish the current P0, owning branch/PR, affected contracts, proving test, tenant/security/data risks, migration/provider dependencies, required checks, and who authorizes merge/deployment/Production actions. If those are unclear, establish the baseline before editing.
