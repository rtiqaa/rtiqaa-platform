# Rtiqa AI Product Completion Design

## Goal
Complete Rtiqa AI as a production-grade education product, not merely a model integration. Build on the merged Phase 1 provider foundation and deliver secure, tenant-scoped, pedagogically useful AI for students, teachers, parents and administrators.

## Current state verified on main

### Implemented foundation
- Vendor-neutral gateway with Gemini/Vertex and OpenAI adapters, model profiles, explicit generation fallback and embedding semantic-space protection.
- Central `AIService` with feature authorization, tenant/user context, conversation persistence, safety preprocessing, usage recording and optional RAG.
- Academic context builder for authorized courses/lessons and student grade-level context.
- RAG service with pgvector/in-memory stores, tenant/course/user filters, authorization post-filtering and semantic-space pinning.
- HTTP routes for chat, teacher assistant, summaries, question generation, lesson planning, assignment feedback, recommendations, parent advisor, conversations, usage and document indexing.
- Platform AI UI with chat, input/message components and usage indicator.

### Partial / incomplete product areas
1. RAG returns raw chunks to prompts but no first-class citations/source contract to clients; retrieval quality/ranking and indexing lifecycle are still basic.
2. Student Tutor is primarily prompt-driven. It lacks explicit tutoring state, mastery/hint progression, answer-attempt evaluation and pedagogical session policy.
3. Teacher Copilot endpoints exist, but structured output validation and direct workflows into lessons/questions/quizzes/rubrics are incomplete.
4. Parent Advisor has a useful endpoint and authorized performance context, but no durable report/insight contract and limited parent-facing AI workflow.
5. Recommendations are generated from aggregate performance text rather than a durable diagnostic/mastery model.
6. Safety is regex/redaction based. It needs a layered input/output safety pipeline, stronger untrusted-RAG handling, policy result metadata and output validation.
7. Rate limiting is process-memory based and cost estimation is hard-coded to one price model. It is not suitable for horizontally scaled production quota/budget enforcement.
8. Observability is mostly usage records; request correlation, failure categories, fallback telemetry, retrieval telemetry and admin AI health are incomplete.
9. AI UI is centered on generic chat. Role-specific tools and source/citation UX are not yet a complete product experience.
10. Production readiness needs end-to-end tests across tenant isolation, provider failure, RAG citations, role capabilities and structured outputs.

## Architecture decision
Use a sequence of small, independently mergeable AI branches from current `main`. Each branch must preserve the existing gateway and authorization boundaries, add tests first, and finish with CI before merge. Do not build one giant AI branch.

Product flow:

`Role-specific AI feature -> authorization/context -> AI orchestrator -> safety -> retrieval/tools -> model profile/router -> provider -> structured validation -> persistence/usage/telemetry -> role-specific UI`

Provider/model choice remains infrastructure policy. Normal users do not select vendors.

## Program sequence

### Phase 2A — RAG evidence and retrieval hardening
- First-class citation/source DTO returned by AI execution.
- Treat retrieved content as untrusted evidence, never instructions.
- Deterministic tenant/course/document/source scoping.
- Retrieval metadata and score provenance.
- Safe indexing lifecycle and replacement/deletion behavior.
- Tests proving no cross-tenant/cross-course/cross-user leakage and no mismatched semantic-space retrieval.

### Phase 2B — Student Tutor engine
- Stateful Socratic tutoring sessions.
- Attempt -> diagnosis -> hint ladder -> explanation -> self-check progression.
- Mastery/session state independent from raw chat transcript.
- Course/lesson evidence citations where available.
- Academic-integrity behavior based on task/session state rather than phrase matching alone.
- Student-safe structured response contract for UI rendering.

### Phase 2C — Teacher Copilot
- Typed/validated outputs for lesson plans, question banks, quiz drafts, rubrics, summaries and feedback.
- Preview-before-save; AI never silently publishes or grades.
- Integrate generated drafts with existing lesson/quiz/assignment domain services through authorized server-side workflows.
- Preserve teacher academic scope and tenant boundaries.

### Phase 2D — Diagnostics and personalized learning
- Deterministic performance/mastery evidence builder from gradebook, attendance and learning activity.
- AI explains evidence and proposes interventions; it does not invent source metrics.
- Structured recommendations with evidence, priority, rationale and next action.
- Student/teacher/admin authorization for target student data.

### Phase 2E — Parent Assistant
- Linked-student-only evidence resolver.
- Parent-friendly progress summaries, attendance/grade explanations and suggested home actions.
- Explicit source/evidence fields and freshness timestamps.
- No access to unrelated students or educator-only private data.

### Phase 2F — Safety and structured-output platform
- Layered input policy, PII/secret handling, untrusted-context boundaries and output policy.
- Central schema validation for structured AI features.
- Fail closed when required structured output is invalid; bounded repair may be used only where safe.
- Safety/validation decisions recorded without storing secrets.

### Phase 2G — Quotas, cost and observability
- Durable/distributed rate/quota strategy appropriate for multiple server instances.
- Provider/model-aware cost catalog rather than one hard-coded Gemini price.
- Per-tenant/user/feature usage and budget policy.
- Correlation IDs, provider attempts/fallbacks, latency, retrieval and validation telemetry.
- Admin-facing AI health/usage contract without exposing credentials.

### Phase 2H — Role-specific AI UX
- Student Tutor experience with hints, sources and session progress.
- Teacher Copilot actions and preview/save flows.
- Parent Advisor summaries/actions.
- Admin usage/health controls.
- Accessible RTL-first UX and clear degraded/error states.

### Phase 2I — Final production-readiness gate
- Full role/tenant matrix tests.
- Provider unavailable/fallback tests.
- RAG evidence/citation and isolation tests.
- Structured output and safety tests.
- CI, preview, PR review and latest-main synchronization.
- Production deployment/migrations remain separate explicit approvals.

## Global constraints
- No Production deployment or Production workflow execution without explicit approval.
- No Production migration, including migrations 005/006, without explicit approval.
- No secrets committed to GitHub.
- All AI credentials remain server-side.
- Production AI fails closed when required dependencies or authorization are unavailable.
- Tenant, membership, user, parent-child, teacher-course and course/lesson authorization boundaries are mandatory.
- AI must never silently publish, grade, modify academic records or take irreversible academic actions.
- Preserve embedding semantic-space isolation.
- Do not modify unrelated branches or other programmers' work.
- Every implementation branch starts from current `main`, uses TDD, and is merged by the user only after CI/review is green.

## Completion definition
Rtiqa AI is considered complete for this program when all role-specific AI workflows above are implemented, connected to real authorized platform data, produce validated/evidence-aware outputs, have production-suitable safety/quota/telemetry behavior, have usable role-specific UI, and pass the final isolation/failure/readiness test matrix.