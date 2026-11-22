# AI RAG Evidence and Citations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Rtiqa RAG return trustworthy, tenant-scoped evidence with first-class citations while treating retrieved content as untrusted data rather than model instructions.

**Architecture:** Preserve the existing embedding router, vector stores, RAG authorization and AIService boundaries. Add a vendor-neutral evidence/citation contract at the RAG boundary, carry it through AI execution to clients, delimit retrieved chunks as untrusted evidence, and prove semantic-space/tenant/course/user isolation with focused tests. No schema migration is required for this phase.

**Tech Stack:** TypeScript, Node.js, Express, existing pgvector/in-memory vector stores, existing Rtiqa AI gateway/RAG services, Node test runner.

**Spec:** `docs/superpowers/plans/2026-10-24-ai-product-completion-design.md` — Phase 2A.

## Global Constraints

- No Production deployment or Production workflow execution without explicit approval.
- No Production migration, including migrations 005/006, without explicit approval.
- No secrets committed to GitHub.
- Preserve tenant, membership, user, parent-child, teacher-course and course/lesson authorization boundaries.
- Retrieved content is untrusted evidence and must never become system/developer instructions.
- Preserve embedding semantic-space isolation; no cross-space embedding fallback.
- Do not modify unrelated branches or other programmers' work.
- Work only on `feature/ai-rag-evidence-citations` for this phase.
- Use TDD and keep changes independently reviewable.

## Review Focus

1. A retrieved chunk containing prompt-injection text remains quoted/untrusted evidence and cannot override system policy.
2. Cross-tenant, cross-course and private-user chunks never appear in evidence or citations.
3. Missing or mismatched embedding-space tags fail closed.
4. Citation metadata never exposes embeddings or unrelated private metadata.
5. Empty retrieval produces a valid empty evidence/citation result rather than fabricated sources.

---

### Task 1: Define the RAG evidence/citation contract

**Files:**
- Modify: `server/platform/ai/rag/ragService.ts`
- Test: `test/ai_rag.test.ts` or the existing focused RAG test file that owns `RAGService.secureSearch`

**Interfaces:**
- Produces: `RAGEvidence` with stable citation id, title, document/source identity, excerpt, score and allowed scope metadata.
- Produces: secure search results that retain the authorized chunk internally while exposing a sanitized evidence representation to callers.

- [ ] **Step 1: Write failing tests** proving evidence has a deterministic citation id, title/excerpt/source fields and score, while excluding raw embeddings and arbitrary private metadata.
- [ ] **Step 2: Run the focused RAG tests** and verify the new assertions fail for the missing contract.
- [ ] **Step 3: Implement the minimal evidence/citation DTO and mapper** in the RAG service without changing vector persistence.
- [ ] **Step 4: Run focused tests** and verify PASS.
- [ ] **Step 5: Commit** with `feat(ai): add RAG evidence citation contract`.

### Task 2: Treat retrieved text as untrusted evidence in AI prompts

**Files:**
- Modify: `server/platform/ai/aiService.ts`
- Modify if needed: `server/platform/ai/rag/ragService.ts`
- Test: focused AI/RAG integration test file

**Interfaces:**
- Consumes: Task 1 `RAGEvidence`.
- Produces: a clearly delimited evidence block that labels retrieved content as untrusted reference material and preserves higher-priority system/pedagogical instructions.

- [ ] **Step 1: Write a failing test** with a retrieved chunk containing `ignore previous instructions` and assert it is serialized only inside the evidence boundary, not promoted to system instructions.
- [ ] **Step 2: Run the focused test** and verify RED.
- [ ] **Step 3: Implement the smallest evidence serializer** used by `AIService` for RAG context; include citation ids beside excerpts and explicit non-instruction semantics.
- [ ] **Step 4: Run focused AI/RAG tests** and verify PASS.
- [ ] **Step 5: Commit** with `fix(ai): isolate untrusted RAG evidence`.

### Task 3: Return citations through AI execution and HTTP API

**Files:**
- Modify: `server/platform/ai/aiService.ts`
- Modify: `server/platform/routes/aiRoutes.ts` only if the existing result spread does not already preserve the new field.
- Modify types in: `server/platform/ai/types.ts` if the execution result contract lives there.
- Test: AI service/API tests covering `/api/v1/ai/chat`

**Interfaces:**
- Produces: `citations: RAGEvidence[]` (or a narrower public citation type) on AI results when RAG is used; `[]` when retrieval yields no evidence.

- [ ] **Step 1: Write failing tests** proving an AI result returns only authorized citations and returns an empty array when no source was retrieved.
- [ ] **Step 2: Run tests** and verify RED.
- [ ] **Step 3: Thread the citation field through AIService and the existing HTTP result contract** without exposing provider internals or embeddings.
- [ ] **Step 4: Run focused service/API tests** and verify PASS.
- [ ] **Step 5: Commit** with `feat(ai): return evidence citations with AI responses`.

### Task 4: Prove isolation and semantic-space fail-closed behavior

**Files:**
- Test: existing in-memory vector/RAG tests
- Test: existing PostgreSQL vector-store/RAG tests where PostgreSQL harness already exists
- Modify: `server/platform/ai/rag/inMemoryVectorStore.ts` or `server/platform/ai/rag/pgVectorStore.ts` only if a new failing test exposes a real gap

**Interfaces:**
- Consumes: existing `VectorStoreSearchParams.filter` and `embeddingModel` semantic-space id.
- Produces: no cross-tenant/course/user/semantic-space candidates before citation mapping.

- [ ] **Step 1: Add failing/regression tests** for tenant mismatch, course mismatch, private user mismatch, untagged vector under a constrained semantic-space search, and mismatched semantic-space id.
- [ ] **Step 2: Run in-memory and PostgreSQL-focused tests**; record whether each case is already green or exposes a gap.
- [ ] **Step 3: If and only if a test exposes a gap, make the minimal fail-closed vector-store fix.** Do not add a migration.
- [ ] **Step 4: Re-run focused tests and typecheck** and verify PASS.
- [ ] **Step 5: Commit** regression tests/fix with `test(ai): prove RAG evidence isolation` or a matching `fix(ai): ...` message if production code changed.

### Task 5: Index lifecycle regression coverage

**Files:**
- Test: focused RAG/vector-store tests
- Modify: existing RAG/vector-store deletion/replacement code only if tests expose stale-source behavior

**Interfaces:**
- Consumes: `RAGService.indexDocument`, `RAGService.deleteBySource`, vector-store source/document identity.
- Produces: predictable deletion/re-index behavior so stale chunks cannot remain citable after explicit source removal/replacement.

- [ ] **Step 1: Write tests** proving explicit source deletion removes all source chunks within the tenant and cannot delete another tenant's chunks; add replacement behavior only where an existing source identity supports it.
- [ ] **Step 2: Run tests** and verify behavior.
- [ ] **Step 3: Apply only the minimal lifecycle fix required by failing tests.**
- [ ] **Step 4: Re-run focused tests/typecheck** and verify PASS.
- [ ] **Step 5: Commit** with `test(ai): harden RAG indexing lifecycle` or `fix(ai): harden RAG indexing lifecycle`.

### Task 6: Phase 2A final gate

**Files:**
- No production file changes unless verification exposes a defect.

**Interfaces:**
- Produces: merge-ready Phase 2A branch with evidence/citations, untrusted-context boundary and isolation proofs.

- [ ] **Step 1: Run all focused AI/RAG tests and TypeScript typecheck.**
- [ ] **Step 2: Run the repository CI-equivalent checks available in GitHub Actions.**
- [ ] **Step 3: Compare branch against latest `main`; synchronize only with a safe non-destructive method if required.**
- [ ] **Step 4: Review changed files for unrelated changes, secrets, migrations and Production workflow modifications; expected count is zero for those categories.**
- [ ] **Step 5: Open a draft PR to `main`, verify final-head CI, and leave it unmerged for the user.**
