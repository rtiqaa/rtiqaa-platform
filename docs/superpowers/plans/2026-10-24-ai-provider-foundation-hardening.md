# AI Provider Foundation Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden Rtiqa's AI foundation into a production-grade, vendor-neutral multi-provider gateway where product features depend on capabilities/profiles rather than vendor names, Vertex AI can operate without API keys, and failures/fallbacks are explicit and safe.

**Architecture:** Keep the existing provider registry and model-profile router, but formalize provider capabilities, configuration/health semantics, and execution fallback policy. Gemini remains the primary provider and supports Vertex AI or API-key authentication; OpenAI remains a separate provider. Generation routes may fail over only to explicitly configured compatible targets, while embeddings remain pinned to one semantic space and never cross-provider/model fallback implicitly.

**Tech Stack:** TypeScript, Node.js, @google/genai, existing OpenAI provider, Node test runner, existing Rtiqa AI gateway/RAG services.

**Spec:** Existing `docs/AI_ENGINE_ARCHITECTURE.md` plus this plan's architecture and constraints.

## Global Constraints

- No Production deployment or Production workflow execution.
- No Production migration, including migrations 005/006, without explicit approval.
- Preserve tenant, membership, user and course authorization boundaries.
- Provider credentials remain server-side only.
- Production AI fails closed; deterministic fake/fallback output is development/test only.
- Product features consume model profiles/capabilities, not vendor-specific model identifiers.
- Embedding routes never fail over across semantic spaces.
- Do not modify unrelated quiz, gradebook, library, student-dashboard, or other programmers' work.
- Work only on `feature/ai-complete-phase1` for this plan.

## Review Focus

1. Vertex AI configured without any Gemini API key.
2. API-key Gemini configured without Vertex AI.
3. Missing/partial credentials and unavailable providers fail closed in Production.
4. Generation fallback occurs only for retryable provider failures and only to explicitly configured targets.
5. Embedding failures never silently switch semantic space.

## File Structure

- `server/platform/ai/types.ts`: provider contract/capability metadata if needed.
- `server/platform/ai/gateway/registry.ts`: provider registration, discovery and capability-aware lookup.
- `server/platform/ai/gateway/geminiProvider.ts`: Gemini auth/configuration health semantics for Vertex and API-key modes.
- `server/platform/ai/gateway/openaiProvider.ts`: align provider contract and health semantics without changing credentials behavior.
- `server/platform/ai/gateway/modelRouter.ts`: vendor-neutral profile routes and explicit fallback configuration.
- `server/platform/ai/gateway/executionRouter.ts`: safe generation fallback execution and retry classification.
- `server/platform/ai/gateway/embeddingRouter.ts`: single-semantic-space fail-closed embedding execution.
- `test/ai_model_router.test.ts`: focused routing/provider/fallback tests.
- `test/ai_engine.test.ts`: integration-level provider health/configuration expectations.
- `.env.example`: document server-side routing/auth options without secrets.

## Task 1: Formalize provider configuration and health semantics

- [ ] Add failing tests proving Gemini is available with complete Vertex configuration and no API key.
- [ ] Add failing tests proving partial Vertex configuration does not enable Gemini.
- [ ] Add/retain tests proving API-key Gemini remains supported as an alternate path.
- [ ] Add tests that provider registry exposes registered providers without product code depending on vendor internals.
- [ ] Implement the smallest provider-contract/registry changes required.
- [ ] Run focused AI tests and typecheck.
- [ ] Commit.

## Task 2: Harden generation fallback policy

- [ ] Add failing tests for an explicitly configured primary and fallback target.
- [ ] Prove non-retryable/auth/configuration errors do not jump providers.
- [ ] Prove retryable provider failures can use only the explicitly configured fallback.
- [ ] Prove missing fallback configuration fails closed.
- [ ] Implement minimal execution-router changes.
- [ ] Run focused AI tests and typecheck.
- [ ] Commit.

## Task 3: Lock embedding semantic-space safety

- [ ] Retain/add tests that EMBEDDING uses only its primary target.
- [ ] Prove an embedding provider/model failure never invokes a configured generation fallback.
- [ ] Prove vector dimension and `embeddingSpaceId` validation happen before storage/search.
- [ ] Verify in-memory and PostgreSQL vector filters both fail closed for missing/mismatched embedding-space tags.
- [ ] Make only the minimal fixes required.
- [ ] Run focused RAG/AI tests and typecheck.
- [ ] Commit.

## Task 4: Align integration tests and configuration documentation

- [ ] Update `ai_engine.test.ts` so health expectations reflect Vertex AI and API-key modes rather than API-key-only assumptions.
- [ ] Add configuration matrix coverage for no credentials, Vertex, and API-key modes where test isolation permits.
- [ ] Update `.env.example` with provider/routing options and explicit server-only notes; add no secrets.
- [ ] Run full CI-equivalent test/typecheck/build commands available in the repository.
- [ ] Commit.

## Task 5: Final PR gate

- [ ] Compare branch with latest `main` and confirm unrelated parallel work is not overwritten.
- [ ] Sync latest `main` safely if needed; no force push/rebase that discards work.
- [ ] Run/observe GitHub CI on the final head.
- [ ] Review PR changed files and unresolved review threads.
- [ ] Keep PR #95 unmerged until all required checks are green and the branch is merge-ready.
- [ ] Hand merge decision to the repository owner.
