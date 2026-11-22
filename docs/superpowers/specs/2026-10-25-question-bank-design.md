# Question Bank Design

## Scope

Add a durable, tenant-scoped reusable question bank to the existing online assessment engine without replacing the existing quiz authoring, attempt, grading, or gradebook flows.

## Goals

- Reuse MCQ, TRUE_FALSE, and SHORT_ANSWER questions across assessments.
- Keep authoring data and answer keys staff-only.
- Enforce organization isolation and existing staff/teacher authorization rules.
- Preserve immutable published quiz revisions: importing a bank question copies a snapshot into the draft quiz instead of linking a live mutable question.
- Persist in PostgreSQL; no production in-memory fallback.
- Support safe create, update, archive/list, and import-to-draft operations.
- Cover tenant isolation, authorization, answer-key secrecy, and snapshot semantics with tests.

## Non-goals

- AI-generated questions.
- LMS lesson/content changes.
- SIS changes.
- Production migration execution.
- Editing already-published quiz revisions through the bank.

## Data model

A `quiz_question_bank_items` table stores an organization-owned reusable authoring record: id, organization_id, creator membership/user identifiers as appropriate to existing quiz persistence conventions, type, prompt, points, options/answer key payload, explanation/metadata if supported by existing domain contracts, archived state, timestamps, and an optimistic revision/version field.

All database reads and writes are organization-scoped. Updates use optimistic concurrency so stale editors cannot silently overwrite newer content. Archived questions remain referentially/audit safe but are excluded from normal authoring selection.

## Import semantics

Importing a bank item into a DRAFT quiz validates authorization and tenant ownership, then copies the current bank item into a new quiz question row using existing quiz question validation. The quiz owns that snapshot from then on. Later edits/archives of the bank item do not mutate the draft/published quiz question. This avoids historical grade corruption and preserves published revision immutability.

## API / authorization

Routes live with the quiz platform rather than LMS. Staff roles follow existing quiz authoring policy. Teachers additionally remain constrained by the existing teaching-assignment authorization when importing into a quiz. Student/parent responses never receive answer keys or bank authoring payloads.

Expected operations:

- list/search bank items within organization
- create bank item
- update bank item with expected revision
- archive/unarchive if supported cleanly by existing route conventions
- import one or more bank items into an authorized DRAFT quiz

## Failure model

- Cross-tenant or inaccessible identifiers fail closed (404/403 following existing quiz conventions).
- Stale expected revision returns conflict rather than last-write-wins.
- Invalid question/answer-key shape uses existing quiz domain validation.
- Import into published/non-draft quiz is rejected.
- PostgreSQL/schema unavailable follows existing production fail-closed behavior.

## Verification

Use TDD. Add focused domain/route/PostgreSQL integration tests first and observe RED before implementation. Then run TypeScript/lint, build, full tests, isolated PostgreSQL identity/security tests, and quiz-gradebook guard tests. No Production migration is executed by this work.