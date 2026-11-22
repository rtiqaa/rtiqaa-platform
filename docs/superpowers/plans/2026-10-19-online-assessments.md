# Online Assessments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the approved teacher-authoring → resumable student attempt → objective/manual marking → existing-gradebook journey.

**Architecture:** Add a quiz module to the current Express application and attach it to existing assessments. Keep question/scoring logic, SQL integrity, persistence, serializers and React editors separate. Submission/finalization uses one tenant client/transaction; existing manual assessments keep their behavior.

**Tech Stack:** Existing Node 22.23.3, npm 11.9.0, TypeScript, Express, PostgreSQL/pg, React 19, Vite and node:test/tsx/esbuild. No new runtime dependency.

**Spec:** [2026-10-18-online-assessments-design.md](../specs/2026-10-18-online-assessments-design.md), approved through merged PR #83 and the user's continuation. Read both documents.

## Global Constraints

- "One per organization/assessment/student, enforced by UNIQUE."
- "No per-student timer, extensions or grace window in this version."
- "No answer-key release after grading in v1."
- "Each question has positive points with at most two decimals"; sum exactly equals assessment.maxScore, at most 9999.99.
- "1–100 questions"; prompt ≤2,000 characters; MCQ 2–6 options, each ≤500; short answer ≤10,000 characters.
- "Keep unsent edits only in the current editor memory"; never claim offline durability or saved-before-acknowledgment.
- "No compensating deletes or asynchronous grade sync"; no nested public persistence calls.
- Preserve ordinary CLOSED/ARCHIVED manual-grade restrictions; only the defined quiz review operation may finish submitted work while CLOSED.
- No Production access, migration execution, merge, deployment or capability enablement is authorized by this plan. Migration tests use only disposable loopback databases. Historical migrations 001–006 remain unchanged.
- New-start capability is disabled by default. Finishing existing attempts and quiz integrity guards remain available according to the spec.
- This plan is documentation only until plan review/execution handoff. No task below is complete.

## Review Focus

1. A successful submit whose response is lost must replay the same result without another grade/audit — Task 5.
2. A student withdraws between submission and teacher marking: preserve submitted work and allow currently authorized staff review — Tasks 3/6.
3. Two tabs or reviewers send stale revisions in either completion order: accepted answers/marks must survive — Tasks 5/6/9.
4. Creation/start is disabled, or schema is partly present: never bypass existing quiz-grade guards or lose resumable work — Tasks 2/3/7.
5. Teacher question objects contain secret-looking extra fields: student list/detail/conflict/replay bodies must omit them — Tasks 1/7.

## Baseline, ownership and execution order

Verified main: `f9d66dfb44766441d4885b82b135e8632d43d442`; CI 39157111344 passed. Design PR #83 is merged. This planning phase continues `plan/online-assessment-engine`, initially pointing to that main commit; only this plan and `docs/ACTIVE_WORK.md` change now.

At 2026-10-19 scope check, PR #85 owns AI provider/gateway/RAG files; PR #86 owns library/storage code and `src/platform/services/api.ts`. Do not edit their branches or source paths. Task 7's API-client edit is blocked until #86 merges and its resulting main is verified, or explicit path coordination is recorded. All shared-path owners must be rechecked before execution; a stale planning snapshot is not a reservation.

One dependent subsystem is split into three reviewable delivery boundaries: Tasks 1–2 foundations, Tasks 3–7 transactional/API integration, Tasks 8–11 UI/acceptance. A merged foundation is not a usable quiz engine. Keep one implementation owner; update the active task branch when a boundary is actually completed and user-merged. Do not begin overlapping implementation branches.

**File map:** paths below are the complete proposed implementation scope. Never edit StudentDashboardPage, DigitalLibraryPage, AI, login or identity internals for this feature. Existing shared files change only in the named task after ownership verification. Tests are new files unless explicitly stated.

## Shared interfaces

Create `shared/quizContracts.ts` for transport types, `server/platform/quiz/types.ts` for private server models, and `server/platform/quiz/domain.ts` for validation/scoring.

Transport types:
- `QuestionKind = 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER'`; `AttemptStatus = 'IN_PROGRESS' | 'NEEDS_REVIEW' | 'GRADED'`.
- `AnswerValue = string | boolean | null`; meaning is validated against question kind. Empty/whitespace-only short text is blank; objective missing/null is unanswered, never an invalid option.
- `DraftInput = { expectedDraftRevision: number; questions: AuthorQuestion[] }`. MCQ has stable question/option IDs and one correctOptionId; true/false has correctAnswer:boolean; short answer has no automatic key.
- `AnswerBatchInput = { expectedAnswerRevision: number; answers: { questionId: string; value: AnswerValue }[] }`.
- `ReviewInput = { expectedReviewRevision: number; finalize: boolean; marks: { questionId: string; score: number }[] }`.
- `StudentQuestionDto`: id, kind, position, prompt, points, MCQ options(id/text); no correctness/key/rubric fields.
- `StudentAttemptDto`: id, assessmentId, publishedRevision, status, answerRevision, questions, own answers, deadline, startedAt, submittedAt, and result only when GRADED.
- `QuizResultDto`: score, maxScore, gradingSource:'QUIZ_AUTO'|'QUIZ_REVIEW', gradedAt.
- `StaffDraftDto`: assessmentId, draftRevision, publishedRevision, editable, questions:AuthorQuestion[].
- `StaffReviewDto`: attemptId, studentId/name, status, reviewRevision, submitted answers, required short-question IDs, accepted marks and result.
- `QuizCapabilitiesDto`: schemaReady, canAuthor, canStart, canResume. These are capabilities, not authorization grants.

Private `PublishedQuiz` includes pinned points/questions/keys/deadline/academic references. `SubmissionScore` contains objectiveCents, automatic question cents and requiredManualIds; finalCents is absent while required manual marks remain. `QuizActor` uses the existing GradebookActor fields.

Use one safe `QuizError(code, httpStatus)` class. No API response returns raw exception text, SQL or private server models. Private types also declare audit actions QUIZ_DRAFT_SAVED, QUIZ_PUBLISHED, QUIZ_ATTEMPT_STARTED, QUIZ_ANSWERS_SAVED, QUIZ_SUBMITTED, QUIZ_REVIEW_SAVED and QUIZ_FINALIZED; attempt events use the attempt ID as resource_id.

---

### Task 1: Strict domain rules and allowlisted DTOs

**Files:** Create shared/quizContracts.ts; server/platform/quiz/{types,domain,serializers}.ts; test/quiz_domain.test.ts; test/quiz_serializers.test.ts.

**Interfaces:** Export:
`validateDraft(input:unknown,maxScore:number):DraftInput`;
`validateAnswers(input:unknown,quiz:PublishedQuiz):AnswerBatchInput`;
`scoreSubmission(quiz:PublishedQuiz,answers:ReadonlyMap<string,AnswerValue>):SubmissionScore`;
`validateReview(input:unknown,quiz:PublishedQuiz,requiredIds:readonly string[]):ReviewInput`;
`toStudentAttempt(quiz:PublishedQuiz,attempt:AttemptRecord,answers:readonly AnswerRecord[]):StudentAttemptDto`.
Private AttemptRecord/AnswerRecord mirror Task 2 columns with dates as ISO strings. Staff serializers return the declared staff DTOs.

- [x] **Step 1 — Write failing tests.** Pin assertions such as:
```ts
assert.equal(scoreSubmission(objectiveQuiz, correctAnswers).finalCents, 300);
assert.equal(scoreSubmission(mixedQuiz, nonblankShortAnswers).finalCents, undefined);
assert.throws(() => validateReview(markObjectiveQuestion, mixedQuiz, ['short-1']));
assert.doesNotMatch(JSON.stringify(toStudentAttempt(secretFixture, attempt, answers)),
  /correctOptionId|correctAnswer|answer_key|rubric|PRIVATE_KEY_SENTINEL/);
```
Use a mixed fixture with MCQ 2.50, true/false 0.50 and short answer 7.00 (maxScore 10.00). Verify all objective wrong/unanswered and blank-short scoring, 0.01/9999.99 boundaries, 101 questions, 1/7 MCQ options, duplicate IDs, invalid booleans/options, NaN/Infinity/string scores, unsupported precision, 2,001/501/10,001 code-point text, unknown fields and forbidden manual marks. Reject the whole invalid batch.
- [x] **Step 2 — Run RED:** `node --import tsx --test test/quiz_domain.test.ts test/quiz_serializers.test.ts`. Confirm failures name missing rules/exports; resolve unrelated fixture/compiler errors.
- [x] **Step 3 — Implement** the declared functions with explicit object allowlists and integer hundredths. Reject decimal precision before conversion; do not clamp/round. Count Unicode code points consistently; use opaque IDs matching 1–64 ASCII letters/digits/underscore/hyphen. Never serialize by spreading a DB/author object.
- [x] **Step 4 — Run GREEN:** same command plus `npm run lint`. Expected all selected tests pass and zero type errors.
- [x] **Step 5 — Commit:** `feat: validate quiz questions answers and safe transport views`.

### Task 2: Additive schema, availability and disposable migration tests

**Files:** Create src/db/migrations/007_online_assessments.sql; server/platform/quiz/schema.ts; test/helpers/quizFixtures.ts; test/quiz_schema_postgres.test.ts. Modify src/db/schema.sql and scripts/test-identity-postgres.mjs.

**Interfaces:** `getQuizSchemaState(client:PoolClient):Promise<'ABSENT'|'READY'|'INCOMPLETE'>`. Test helper `createQuizFixture(pool:pg.Pool):Promise<QuizFixture>` returns {orgA,orgB,admin,teacher,student,foreignStudent,parent,courseId,assessmentId,questions}; actor fixtures extend QuizActor with membershipId/token, and parent has a durable link to student. Types live in the helper. It seeds two schools, course, DRAFT assessment and base valid questions. Reuse existing gradebook test seeding patterns; reject non-loopback/unverified test URLs. Add `--quizzes` to the runner and include all quiz *_postgres.test.ts files in its full default list.

- [ ] **Step 1 — Write failing schema tests:** fresh/upgrade/repeat migration; legacy grade values unchanged; MANUAL/null-attempt defaults; wrong-tenant/question/student composite references rejected; one attempt per tenant/assessment/student; non-bypass-role RLS; started attempts prevent assessment/course cascade deletion. Assert 007 is the next free slot before creating it; if occupied, coordinate renumbering and update this plan's references.
- [ ] **Step 2 — Run RED:** `node scripts/test-identity-postgres.mjs --quizzes` with the new runner selector/test registration only. Expect missing new schema, not a connection to deployment data.
- [ ] **Step 3 — Implement** the four specified tables and grade columns. Quiz PK=(organization_id,assessment_id); question PK=(organization_id,assessment_id,revision,question_id), unique position per revision. Attempt has id plus unique tenant/assessment/student and composite unique targets for grade/answer FKs. Answers carry attempt, assessment, published revision and question IDs, with composite FKs pinning the same attempt/question revision. answer_revision/review_revision start at 0 and cannot be negative. Published question rows are immutable through application writes; attempted revision deletion is FK-protected.
  Add grading_source MANUAL/QUIZ_AUTO/QUIZ_REVIEW and quiz_attempt_id with a CHECK linking quiz sources to a non-null matching attempt; automatic rows have graded_by=NULL. Preserve legacy grade values. Add tenant policies/indexes and restrict normal academic deletion of started attempts. getQuizSchemaState checks all four tables and both grade columns, without permanent negative caching: ABSENT permits legacy operation, INCOMPLETE fails relevant writes closed, READY enables guarded operations. Do not apply unrelated pending migrations in fixtures.
- [ ] **Step 4 — Run GREEN:** focused runner; prove fresh schema plus migration and pre-007 upgrade plus migration both work. Run the existing full isolated runner to detect installation regressions.
- [ ] **Step 5 — Commit:** `feat: add tenant-scoped quiz schema and isolated migration coverage`.

### Task 3: Shared transaction context and guards on existing routes

**Files:** Modify server/platform/gradebookPersistence.ts, server/platform/academicPersistence.ts, server/platform/types.ts, server/platform/routes/gradebookRoutes.ts and server/platform/routes/courseRoutes.ts. Create server/platform/quiz/{integrity,httpErrors}.ts; test/quiz_gradebook_guards_postgres.test.ts. Extend server/platform/quiz/types.ts with the context/action types below.

**Interfaces:** Existing persistence file exports client-aware:
`lockQuizAssessmentContext(client,orgId,actor,assessmentId,access:'STAFF'|'STUDENT'):Promise<QuizContext>`;
`lockQuizStudentEvidence(client,orgId,studentId,course):Promise<{exists:boolean;globalActive:boolean;activeMembership:boolean;eligible:boolean}>`.
QuizContext={organizationId:string;assessment:Assessment;course:QuizCourseContext;actor:QuizActor}. QuizCourseContext has string id/organizationId/subjectId/classroomId/termId/academicYearId and optional teacherId. Context helpers take PoolClient and string IDs; lockQuizStudentEvidence takes QuizCourseContext. QuizAssessmentMutation is {kind:'MANUAL_GRADES'} | {kind:'PATCH';patch:unknown} | {kind:'DELETE'}. Integrity module exports `assertQuizAssessmentMutation(client:PoolClient,orgId:string,assessmentId:string,action:QuizAssessmentMutation):Promise<void>`, `assertQuizCourseDelete(client:PoolClient,orgId:string,courseId:string):Promise<void>` and `getQuizMetadata(client:PoolClient,orgId:string,assessmentIds:readonly string[]):Promise<Map<string,{publishedRevision:number|null}>>`. Safe error mapper `toQuizHttpError(error):{status:number;body:object}|undefined`.

- [ ] **Step 1 — Write failing tests** for manual batches on attached quizzes, direct initial publication, frozen PATCH/deadline changes, pending-review archive, started-attempt deletion, INCOMPLETE schema and flag-off bypass; assert ordinary manual assessments keep prior behavior. Include two-session course-delete/start and teacher reassignment races.
- [ ] **Step 2 — Run RED:** focused quiz runner and existing `--gradebook`; identify new guard failures without changing authentication.
- [ ] **Step 3 — Implement** client-aware wrappers around existing private policy/loading helpers, not duplicate permission SQL or nested public transactions. Staff retains current active-actor/course authority. Student initial identity check is nonlocking; acquire academic-parent/assessment locks before student user/membership → SIS → enrollment evidence locks, then quiz/attempt rows. Revalidate after locks. Evidence reports historical validity separately from current eligibility.
  Ordinary manual batches on an attached quiz return 409. Initial publication must use quiz publish; after first publication only permitted status transitions remain mutable. Reject archive with pending review and all ordinary assessment/course deletion with started attempts. Course deletion locks the course before checking/deleting its assessments, closing the start/delete race. Scope every query by tenant; guarded FK failures map to safe 409, not leaked SQL. Apply guards inside existing transactions, independent of new-start flag. Add optional onlineQuiz metadata to the server Assessment type and returned attached assessments only; legacy responses remain unchanged.
- [ ] **Step 4 — Run GREEN:** `node scripts/test-identity-postgres.mjs --quizzes`, `--gradebook`, `--identity`, plus type check. Verify old lifecycle/authority tests remain green and concurrency conflicts roll back safely.
- [ ] **Step 5 — Commit:** `feat: protect quiz-managed assessments through existing gradebook paths`.

### Task 4: Authoring, immutable publication and availability

**Files:** Create server/platform/quiz/authoring.ts; test/quiz_authoring_postgres.test.ts. Extend shared/quizContracts.ts with QuizPage<T> and AvailableQuizDto as defined here.

**Interfaces:** `quizAuthoring.getDraft(org,actor,assessmentId):Promise<StaffDraftDto>`;
`saveDraft(org,actor,assessmentId,input:unknown):Promise<StaffDraftDto>`;
`publish(org,actor,assessmentId,expectedDraftRevision:number):Promise<StaffDraftDto>`;
`listAvailable(org,actor,cursor?:string):Promise<QuizPage<AvailableQuizDto>>`.
QuizPage={items,nextCursor?}; AvailableQuizDto={assessmentId,title,deadline,attemptId?,status?,publishedRevision}; fixed page size 50 with an opaque nextCursor; no caller-supplied page-size parameter. Draft absence returns an editable revision-0 staff view only when attachment is permitted.

- [x] **Step 1 — Write failing tests:** attachment requires DRAFT/no grades/no attempts; current teacher/admin authority; stale draft revision; publication validates total/deadline; direct PATCH cannot bypass; future teacher reassignment; snapshot unchanged after admin reopen; paginated student list contains only eligible own-school items and historical own submitted attempts.
- [x] **Step 2 — Run RED:** focused quiz runner.
- [x] **Step 3 — Implement** one tenant transaction per mutation. Save draft validates then compares/increments revision and replaces only unpublished question rows. Publish locks context/quiz, validates using PostgreSQL clock after locks, stores immutable max/references/deadline/published revision, changes assessment status and writes audit in the same client. Invalid supplied deadline or sum aborts all writes. listAvailable returns allowlisted metadata only; capabilities never grant authority.
- [x] **Step 4 — Run GREEN:** focused runner and serializer tests; restart/pool read-back must retain draft/publication.
- [x] **Step 5 — Commit:** `feat: persist and publish immutable assessment quizzes`.

### Task 5: One resumable attempt, revisioned saves and atomic submission

**Files:** Create server/platform/quiz/{attempts,grades}.ts; test/quiz_attempts_postgres.test.ts; test/quiz_submission_postgres.test.ts.

**Interfaces:** `quizAttempts.start(org,actor,assessmentId):Promise<StudentAttemptDto>`;
`getStudentAttempt(org,actor,attemptId):Promise<StudentAttemptDto>`;
`saveAnswers(org,actor,attemptId,input:unknown):Promise<StudentAttemptDto>`;
`submit(org,actor,attemptId,expectedAnswerRevision:number):Promise<StudentAttemptDto>`.
Internal `writeQuizGrade(client,ctx,attempt,result,reviewer?:QuizActor):Promise<void>` writes only a validated final result linked to this attempt. Automatic grading has NULL grader; manual review supplies the real staff reviewer.

- [x] **Step 1 — Write failing tests:**
```ts
const first = await quizAttempts.submit(f.orgA, f.student, attemptId, acknowledgedRevision);
assert.equal(first.status, 'GRADED');
assert.deepEqual(await quizAttempts.submit(f.orgA, f.student, attemptId, acknowledgedRevision), first);
assert.equal((await pool.query('SELECT count(*) FROM assessment_grades WHERE quiz_attempt_id=$1', [attemptId])).rows[0].count, '1');
assert.equal((await pool.query("SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action='QUIZ_FINALIZED'", [attemptId])).rows[0].count, '1');
```
Use createQuizFixture and Task 4 saveDraft/publish for setup; start/save provides attemptId and acknowledgedRevision. Add a stale-save test asserting QuizError.httpStatus===409 and getStudentAttempt returns the previously accepted newer answer map. Cover double start, both save/submit completion orders, invalid-batch rollback, copied foreign attempt IDs, current membership/year/SIS eligibility, deadline/closing races, objective zero, NEEDS_REVIEW with no final grade, late grade/audit failure rollback, and restart/resume.
- [x] **Step 2 — Run RED:** focused quiz runner.
- [x] **Step 3 — Implement** context/evidence locking before quiz/attempt locks. Use a scoped nonlocking attempt-ID lookup only to find canonical assessment, then re-read/lock and revalidate the full tuple. Current eligibility is required for IN_PROGRESS operations; own submitted/graded history requires active global/student-school membership, not old placement. Check the new-start capability only before inserting a new attempt: a repeated start for an existing authorized attempt remains a resume operation when new starts are disabled. Save compares answer_revision and increments once for an accepted entire batch. A 409 returns only the owner's sanitized canonical answers/revision.
  Submit checks acknowledged revision and pinned deadline after locks, calculates from stored answers/keys and transitions once. Objective/blank-short work finalizes atomically through writeQuizGrade; nonblank-short work waits without a grade row. Replays recheck permission and return immutable outcome without another write/audit. Conditional grade insert/upsert accepts only the same attempt tuple; unrelated existing grades abort. Audit contains IDs/revisions/provenance, no keys or answer text.
- [x] **Step 4 — Run GREEN:** focused runner plus existing gradebook tests. Use synchronization barriers/two real connections, not timing sleeps, for races.
- [x] **Step 5 — Commit:** `feat: persist resumable quiz answers and atomic submissions`.

### Task 6: Revisioned short-answer review and finalization

**Files:** Create server/platform/quiz/review.ts; test/quiz_review_postgres.test.ts.

**Interfaces:** `quizReview.list(org,actor,assessmentId,cursor?):Promise<QuizPage<StaffReviewDto>>`;
`get(org,actor,attemptId):Promise<StaffReviewDto>`;
`save(org,actor,attemptId,input:unknown):Promise<StaffReviewDto>`. Consume Task 1 validateReview and Task 5 writeQuizGrade; no second grading algorithm.

- [x] **Step 1 — Write failing tests:** only required submitted nonblank short IDs; scores 0..question points in hundredths; reject objective/unknown/duplicate marks and client totals atomically. Two reviewers with the same revision produce one accepted batch and one 409. Assert:
```ts
assert.equal((await pool.query('SELECT count(*) FROM assessment_grades WHERE quiz_attempt_id=$1', [attemptId])).rows[0].count, '0');
const finalized = await quizReview.save(f.orgA, f.teacher, attemptId, completeFinalizeInput);
assert.equal(finalized.result?.gradingSource, 'QUIZ_REVIEW');
assert.deepEqual(await quizReview.save(f.orgA, f.teacher, attemptId, completeFinalizeInput), finalized);
await assert.rejects(quizReview.save(f.orgA, f.teacher, attemptId, conflictingMarksInput),
  (error: unknown) => error instanceof QuizError && error.httpStatus === 409);
```
Include accepted submission followed by withdrawal/placement change, current teacher reassignment, CLOSED review allowed, ARCHIVED blocked and archive-with-pending refused.
- [x] **Step 2 — Run RED:** focused quiz runner.
- [x] **Step 3 — Implement** current staff authority and historical student-reference checks under locks. Partial accepted mark batches increment review_revision once without changing answer_revision. Finalize requires the complete valid canonical mark map; one transaction writes marks, final grade, status and audit. Only identical complete finalize=true replay after GRADED returns existing result; partial/differing replay returns 409 without changing grader or revision.
- [x] **Step 4 — Run GREEN:** quiz runner and serialization tests; verify result survives restart and appears once in existing matrix/student performance.
- [x] **Step 5 — Commit:** `feat: finalize quiz short-answer review with conflict protection`.

### Task 7: HTTP routes, capabilities and authenticated client

**Files:** Create server/platform/routes/quizRoutes.ts; src/platform/services/quizApi.ts; test/quiz_routes_postgres.test.ts; test/quiz_api_client.test.ts. Modify server/platform/index.ts, src/platform/services/api.ts, .env.example. API-client edits wait for #86's merge/coordination and refreshed green main; preserve all library changes.

**Interfaces:** Mount `/quizzes` behind existing platformAuthMiddleware/requireOrg and requireAuth, implementing every path in the spec's API table. Export existing authenticated `platformApi.requestQuiz<T>(path:string,init?:RequestInit):Promise<T>` that delegates to its existing private request with current token/context/session-generation handling; quizApi wraps it with methods matching Tasks 4–6. Do not build a second token/tenant store.
Capability flag=`ONLINE_ASSESSMENTS_ENABLED`, enabled only for literal `true`; default false. capabilities returns schemaReady/canAuthor/canStart/canResume; resume capability still requires per-resource authorization.

- [x] **Step 1 — Write failing raw HTTP/client tests** for every spec route: unauthenticated, wrong role, wrong tenant, malformed/forbidden body, absence/partial schema, private/no-store headers and safe errors. Search actual student success/list/conflict/replay/error bodies for secret sentinels. Verify flag-off blocks new draft creation/mutation, publication and new attempt insertion but authorized existing-attempt start/resume/replay operations remain available, and unrelated legacy endpoints remain unchanged.
- [x] **Step 2 — Run RED:** focused runner and `node --import tsx --test test/quiz_api_client.test.ts`.
- [x] **Step 3 — Implement** route delegation with server-supplied org/actor and allowlisted serializers. Parent cannot use answer routes. Catch known domain/persistence conflicts safely; unknown errors return SERVER_ERROR without exception details; unavailable schema never falls back to memory. Use the current {success:true,data:T} envelope, and unwrap data in quizApi so its methods retain the declared return types. Preserve current authentication middleware and never accept body tenant/student/grader as authority.
- [x] **Step 4 — Run GREEN:** HTTP/client suites plus full `npm test`; compare current PR changed paths with active owners again.
- [x] **Step 5 — Commit:** `feat: expose authorized online assessment API behind safe capabilities`.

### Task 8: Teacher authoring and publication UI

**Files:** Create src/platform/pages/QuizAuthorPage.tsx; src/platform/components/quiz/QuestionEditor.tsx; test/quiz_authoring_ui.test.ts. Modify src/platform/pages/GradebookPage.tsx, src/platform/types.ts, src/platform/router/platformRouter.ts and src/platform/AppPlatform.tsx for minimal links/routes.

**Interfaces:** QuizAuthorPage receives assessmentId and uses quizApi draft/publish plus existing getAssessmentById. Add PlatformPage routes quiz-author/quiz-review (staff), quizzes/quiz-attempt (student); route IDs use existing subPage/id parser conventions. Existing Assessment gets optional onlineQuiz:{publishedRevision:number|null}; no manual row changes.

- [x] **Step 1 — Write failing real-component tests:** all three question editors, exact point sum, future optional deadline/local timezone preview, publication confirmation/freeze, draft conflict, safe error/input preservation, repeated clicks, school/user switch and unmount. Verify literal question text is escaped; no use of dangerous HTML.
- [x] **Step 2 — Run RED:** `node --import tsx --test test/quiz_authoring_ui.test.ts` using existing esbuild/hook-boundary patterns.
- [x] **Step 3 — Implement** small author/editor components, synchronous operation ownership, revision-aware saves and immutable published view. Links appear only with appropriate capabilities and quiz/assessment state; server remains authoritative. Keep GradebookPage changes to entry links/online-mode explanation; don't permit ordinary manual grading of quiz-managed rows.
- [x] **Step 4 — Run GREEN:** author UI tests, router tests, existing gradebook mutation/read tests and type check. Inspect RTL/mobile layout at narrow widths in a local or approved non-production runtime.
- [x] **Step 5 — Commit:** `feat: author and publish online assessment questions`.

### Task 9: Student available list, acknowledged saves and resume UI

**Files:** Create src/platform/pages/{QuizzesListPage,QuizAttemptPage}.tsx; src/platform/components/quiz/useQuizAttempt.ts; test/quiz_attempt_ui.test.ts. Modify src/platform/components/PlatformLayout.tsx for student navigation only; do not edit StudentDashboardPage.tsx.

**Interfaces:** `useQuizAttempt(attemptId:string)` returns attempt, draftAnswers, saveState:'UNSAVED'|'SAVING'|'SAVED'|'CONFLICT', pending, error and actions setAnswer/save/submit/reload. Uses StudentAttemptDto/quizApi only. No private question models or answer keys imported.

- [x] **Step 1 — Write failing tests:** one start, same-tick duplicate save/submit, lost successful-submit response/reload, unsaved edits prevent submit, conflicting tabs preserve both server state and unsent local memory until user reconciliation, deadline/closed state, scope switch and unmount. Pending review shows no final zero. Flag-off still offers existing resumable attempts, but no new start.
- [x] **Step 2 — Run RED:** `node --import tsx --test test/quiz_attempt_ui.test.ts`.
- [x] **Step 3 — Implement** explicit save status and submit confirmation. On failure/reconnect fetch canonical state before presenting conflict resolution; no blind replay of stale answer batches. Warn that reload may lose unacknowledged edits. Never persist quiz keys/answers in localStorage or promise offline saving; clear private editor memory on scope change. Use only acknowledged answerRevision for submit.
- [x] **Step 4 — Run GREEN:** UI and API-client tests; inspect keyboard navigation/labels/mobile RTL. Keep existing student dashboard behavior unchanged.
- [x] **Step 5 — Commit:** `feat: resume student quiz attempts with acknowledged answer saving`.

### Task 10: Teacher review UI and final-grade visibility

**Files:** Create src/platform/pages/QuizReviewPage.tsx; test/quiz_review_ui.test.ts. Use Task 8's staff route and quizApi review methods; no edits to parent dashboards.

**Interfaces:** QuizReviewPage receives assessmentId or attemptId through existing route details, pages through the queue and sends ReviewInput with expectedReviewRevision. It displays server result; never adds client objective subtotals to marks.

- [x] **Step 1 — Write failing tests:** required short-only marking, invalid/blank score is not zero, complete-map finalize confirmation, stale reviewer conflict without overwrite, successful finalize with lost response, double click, CLOSED submitted review, historical withdrawal, role/scope switch and unmount. Assert released score is the same as the existing gradebook API's single linked row.
- [x] **Step 2 — Run RED:** `node --import tsx --test test/quiz_review_ui.test.ts`.
- [x] **Step 3 — Implement** paginated queue, revisioned mark save and explicit finalization. Preserve unsaved marks on error; after conflict show canonical accepted marks separately and require reconciliation. GRADED results are read-only; no retake/regrade UI.
- [x] **Step 4 — Run GREEN:** review/student UI tests and existing gradebook tests; type check and mobile accessibility inspection.
- [x] **Step 5 — Commit:** `feat: review submitted short answers and release final quiz grades`.

### Task 11: Whole journey, regression evidence and rollout handoff

**Files:** Create test/quiz_journey_postgres.test.ts and docs/online-assessments.md; update scripts/test-identity-postgres.mjs registrations and docs/ACTIVE_WORK.md with actual evidence.

**Interfaces:** Consume the real HTTP API and current gradebook readers, not mock persistence. Run only through the disposable database fixture; the documented Production operation remains a separate unexecuted proposal.

- [x] **Step 1 — Write the journey test:** teacher drafts/publishes mixed quiz; eligible student starts, saves, resumes after a new app/pool, submits; teacher reviews/finalizes; matrix/student/linked-parent existing result readers report exactly one final grade. A second tenant fails question/attempt/review/grade access; a manual-only assessment still follows its original lifecycle. Test grade/audit failure rollback and disabled-new-start resumption.
- [x] **Step 2 — Run RED:** focused isolated runner; classify any failure by domain, storage, API, DTO or UI boundary and fix only the responsible task.
- [x] **Step 3 — Complete** integration and rollout documentation: schema prerequisites, capability semantics, non-production acceptance trace, disabled-new-start rollback retaining capable backend/data, and prohibition on reverting to a pre-quiz server after live attempts. No Production command is executed here.
- [x] **Step 4 — Verify** `npm ci`, `npm run lint`, `env -u DATABASE_URL -u DIRECT_DATABASE_URL RUN_MIGRATIONS=false npm run build`, `git diff --check`, `npm test`, `node scripts/test-identity-postgres.mjs`. Record exact head/counts/skips, known advisory/build warnings and live-browser limitations. Obtain a fresh whole-branch independent security/integrity review and fix important findings. Automatic CI and source review do not certify a pilot.
- [x] **Step 5 — Commit/handoff:** `test: verify complete online assessment journey and safe rollout`. Open/update the implementation PR; user merges. Stop before any live migration/deployment/enablement.

## Self-review record and execution handoff

Spec coverage: domain/privacy→1; schema/RLS/migration→2; existing-grade invariants/locks→3; authoring/freeze/deadline→4; attempt/save/submission/atomic grade→5; short marks/history/replay→6; HTTP/capability/no-memory/client→7; teacher/student/review UI→8–10; complete persistence journey/rollout/regressions→11. Review Focus cases each have a named owner/test. Signatures and transport property names are consistent; no undefined utility, placeholder or generated product implementation is included.

Recommended execution method: **Native** — one implementer follows these tightly dependent contracts, with a fresh independent whole-branch reviewer before handoff. The alternative is subagent-driven implementation/review per task, with higher context cost. Await user plan review and method choice before any implementation. Once chosen, execute task-by-task without requesting approval for routine individual edits; Production operations and overlapping ownership remain separate boundaries.

This plan's checkboxes are unexecuted. Passing CI for this documentation PR verifies only the unchanged baseline.
