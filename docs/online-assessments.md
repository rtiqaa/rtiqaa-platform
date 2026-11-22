# Online Assessment Engine: Integration, Rollout, and Operational Runbook

## Overview

The Online Assessment Engine adds digital assessments (MCQ, True/False, Short Answer) with immutable revisions, resumable attempts, atomic submission, teacher review, and direct integration into the existing gradebook.

- Architecture: Module mounted on Express under `/api/v1/quizzes`, utilizing tenant-isolated PostgreSQL tables and existing gradebook transaction contexts.
- Capability Guard: Governed by the `ONLINE_ASSESSMENTS_ENABLED` environment variable (default: `false`).
- Safety Boundary: No production data, migrations, or live workflows are executed as part of this implementation. Validation is performed exclusively against isolated disposable loopback databases.

---

## 1. Schema Prerequisites & Migration 007

Migration `007_online_assessments.sql` provides additive, non-breaking schema definitions:

### Tables Added
1. `quizzes`: Tenant-scoped assessment attachment (`organization_id`, `assessment_id`, `draft_revision`, `published_revision`).
2. `quiz_questions`: Immutable revisioned questions (`organization_id`, `assessment_id`, `revision`, `question_id`, `position`, `kind`, `prompt`, `points`, `options`, `correct_option_id`, `correct_answer`).
3. `quiz_attempts`: One attempt per student per assessment (`id`, `organization_id`, `assessment_id`, `student_id`, `published_revision`, `status`, `answer_revision`, `review_revision`, `started_at`, `submitted_at`, `deadline`).
4. `quiz_answers`: Revisioned student answers pinned by composite foreign keys to specific attempt and question revisions.

### Columns Added to `assessment_grades`
- `grading_source`: `'MANUAL' | 'QUIZ_AUTO' | 'QUIZ_REVIEW'` (default `'MANUAL'`).
- `quiz_attempt_id`: UUID foreign key referencing `quiz_attempts(id)`.
- Integrity Check: Non-manual grades must reference a valid `quiz_attempt_id`; manual grades require `quiz_attempt_id IS NULL`.

### Dynamic Schema State Detection (`getQuizSchemaState`)
- `READY`: All four tables and both grade columns are present; online assessment operations are enabled.
- `ABSENT`: Online assessment tables are not installed; system falls back safely to legacy manual gradebook operation.
- `INCOMPLETE`: Partial schema detected; write operations fail closed to prevent data corruption.

---

## 2. Capability Semantics & Feature Flagging

The engine is guarded by runtime capabilities returned via `GET /api/v1/quizzes/capabilities`:

```typescript
export interface QuizCapabilitiesDto {
  schemaReady: boolean;
  canAuthor: boolean;
  canStart: boolean;
  canResume: boolean;
}
```

- `ONLINE_ASSESSMENTS_ENABLED="true"`: Enables teachers to publish quizzes and eligible students to start new attempts.
- `ONLINE_ASSESSMENTS_ENABLED="false"` (default):
  - `canStart` is `false`: New quiz attempt creation is blocked (returns `403 CANNOT_START`).
  - `canResume` is `true`: Students with already active/in-progress attempts can continue saving answers and submit.
  - Review & Finalization: Authorized teachers can continue reviewing submitted attempts and finalizing grades.
  - Legacy Gradebook: Standard manual assessments operate normally without disruption.

Capabilities are operational state indicators, not authorization grants. Every request undergoes strict authentication, tenant verification, and role/enrollment authorization checks.

---

## 3. Non-Production Acceptance Trace & Verification

Full end-to-end integration is verified in `test/quiz_journey_postgres.test.ts` covering:

1. **Teacher Authoring:**
   - Teacher creates a draft with mixed question types (MCQ, True/False, Short Answer).
   - Points are validated in integer hundredths; sum must exactly equal `assessment.max_score`.
   - Immutable publication freezes the revision and copies questions to the published set.

2. **Resumable Student Attempt:**
   - Student starts attempt and receives sanitized `StudentAttemptDto` (answer keys and rubric fields are stripped).
   - Student saves partial answers; `answer_revision` increments monotonically with atomic batch validation.
   - Resumption across restarts confirms durability of saved answers.
   - Stale answer submissions return `409 QUIZ_CHANGED` and prevent overwriting newer answers.

3. **Atomic Submission & Finalization:**
   - Objective-only quizzes finalize immediately with `grading_source = 'QUIZ_AUTO'` and `graded_by = NULL`.
   - Quizzes with short-answer questions transition to `NEEDS_REVIEW`.
   - Teacher reviews short answers and enters manual marks.
   - Finalizing review atomically updates the attempt to `GRADED`, records exactly one grade row in `assessment_grades` (`grading_source = 'QUIZ_REVIEW'`), and writes a `QUIZ_FINALIZED` audit log entry.
   - Lost response replay: Identical submissions or finalizations replay the existing outcome without duplicate writes or audits.

4. **Existing Gradebook Integration:**
   - Course matrix view, assessment grades roster, student transcript (`/my-grades`), and linked parent performance view report the exact released grade.
   - Ordinary manual assessments continue following their standard manual grading lifecycle.

5. **Multi-Tenant Isolation:**
   - All operations require matching `X-Tenant-Slug` and token claims; cross-tenant access is rejected with `403` or `404`.

---

## 4. Rollback Strategy & Pre-Quiz Reversion Prohibition

### Safe Rollback Procedure (Feature Flag Rollback)
If issues arise during rollout, set:
```env
ONLINE_ASSESSMENTS_ENABLED=false
```
**Outcome:**
- Prevents new student attempts and new quiz publications.
- Allows existing in-progress students to finish and submit their work.
- Allows staff to finish reviewing submitted assessments.
- Preserves all database integrity constraints and stored student evidence.

### STRICT PROHIBITION: Do NOT Revert Application Server to Pre-Quiz Code
Once live attempts have been recorded in the database, **the application server must NEVER be downgraded to a pre-quiz code version**.
- A pre-quiz application server lacks:
  - The integrity guards preventing deletion of courses and assessments with active quiz attempts.
  - Handlers for `grading_source` and `quiz_attempt_id` columns in `assessment_grades`.
  - Schema detection and migration 007 awareness.
- Downgrading the binary/image while database records exist risks orphaned grade rows, broken cascade deletions, and corrupted gradebook calculations.

---

## 5. Local Verification Commands

```sh
# Run TypeScript compilation and lint check
npm run lint

# Run all unit and component tests
npm test

# Run PostgreSQL-backed integration and journey tests in disposable loopback container
node scripts/test-identity-postgres.mjs --quizzes
```
