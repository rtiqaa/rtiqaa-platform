# Rtiqa AI Platform Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve the proven AI-provider work from PR #85 on top of the current `main` without regressing the merged library, student-dashboard, or online-assessment work.

**Architecture:** Start from the current `main`, then port only the AI/RAG changes from `feature/rtiqa-ai-platform`. Keep provider routing server-side and vendor-neutral, preserve production fail-closed behavior, and retain current authorization/tenant boundaries. Do not merge the stale branch wholesale.

**Tech Stack:** TypeScript, Node.js, Gemini/OpenAI server adapters, PostgreSQL/pgvector RAG, GitHub Actions.

**Spec:** Existing PR #85 behavior and tests are the source specification for this refresh.

## Global Constraints
- Do not change production settings or secrets.
- Do not run production migrations or production workflows.
- Do not regress current `main` library, student dashboard, gradebook, or online assessment behavior.
- Provider credentials remain server-only.
- Production AI failures fail closed; deterministic fallbacks remain development/test-only.
- Preserve tenant, user, and course authorization boundaries.
- Keep embedding dimensions and semantic-space integrity compatible with the existing pgvector contract.

## Review Focus
- Missing provider credentials must return the production-safe unavailable error rather than canned content.
- Provider failover must occur only for explicit provider-unavailable failures.
- Embedding provider/model changes must never compare incompatible vector spaces.
- OpenAI/Gemini provider selection must not leak provider-specific model defaults across vendors.
- Existing non-AI functionality merged after PR #85 must remain unchanged and pass the full suite.

---

### Task 1: Inventory the AI delta
- [ ] Verify this branch starts from current `main`.
- [ ] Compare the 20 AI/RAG/test paths from PR #85 against current `main`.
- [ ] Exclude unrelated stale-branch changes.

### Task 2: Port production-safe generation routing
**Files:** `server/platform/ai/aiService.ts`, `server/platform/ai/gateway/{executionRouter,modelPolicy,modelRouter,geminiProvider,openaiProvider,registry}.ts`, `server/platform/ai/types.ts`, focused AI tests.
- [ ] Port focused tests first.
- [ ] Port the minimum generation-router/provider implementation.
- [ ] Require focused generation tests to pass.
- [ ] Commit this slice.

### Task 3: Port routed embeddings and RAG semantic-space integrity
**Files:** `server/platform/ai/gateway/embeddingRouter.ts`, `server/platform/ai/rag/{inMemoryVectorStore,pgVectorStore,ragService,vectorStore}.ts`, embedding/RAG tests.
- [ ] Port focused tests first.
- [ ] Port embedding routing and semantic-space filtering.
- [ ] Verify dimension/provider failures are safe.
- [ ] Require focused tests to pass.
- [ ] Commit this slice.

### Task 4: Full regression verification
- [ ] Run lint/typecheck.
- [ ] Run build.
- [ ] Run full tests.
- [ ] Run isolated PostgreSQL identity/security tests.
- [ ] Run `git diff --check`.
- [ ] Confirm no production migration/deployment occurred.
- [ ] Require GitHub Actions CI to pass.

### Task 5: Retire stale branches only after proof
- [ ] Confirm all required PR #85 behavior exists on the refreshed branch.
- [ ] Close stale PR #85 only after confirmation.
- [ ] Remove its old branch only after replacement is preserved.
- [ ] Remove obsolete assessment design branch only after confirming no unique required work.
