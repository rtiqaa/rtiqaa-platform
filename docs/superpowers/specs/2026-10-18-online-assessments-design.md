# محرك الاختبارات الإلكترونية — تصميم النسخة الأولى

Date: 2026-10-18. Status: **proposed design for user review; not implemented**.
Verified base: `2ae5b34cf3d7f4d1bfcfb11e463f3a7820b5cf72`. Related to #54 and Phase-1 MVP.

## ملخص القرار المقترح

المعلم ينشئ اختبارًا مرتبطًا بتقييم موجود، ويضيف أسئلة اختيار واحد وصح/خطأ وإجابة قصيرة. الطالب يبدأ محاولة واحدة، يحفظ إجاباته على الخادم ويستأنفها عند انقطاع الاتصال. التصحيح الموضوعي يتم على الخادم. الإجابة القصيرة يراجعها المعلم، ولا تظهر درجة نهائية قبل اكتمال المراجعة. النتيجة النهائية تدخل سجل الدرجات الحالي مرة واحدة، مع سجل تدقيق.

هذه الإعدادات **افتراضات مقترحة للاعتماد** وليست سياسات مدرسية مقررة سابقًا: محاولة واحدة؛ دون مؤقت فردي؛ موعد إغلاق اختياري؛ لا إعادة تصحيح أو إعادة محاولة في الإصدار الأول؛ لا عرض لمفاتيح الإجابات للطالب. حفظ الخادم يحتاج اتصالًا، ولا تُوصف الإجابات بأنها محفوظة قبل تأكيده. لا يعد هذا تنفيذًا للعمل دون اتصال.

## Intent and acceptance

Deliver one complete teacher → student → teacher-review → existing-gradebook journey within the current multi-school application. Preserve current manual assessments, placement/lifecycle authorization, points-based results and historical grades. Do not rebuild IAM, courses, attendance, manual gradebook or storage.

Success means a published quiz can be answered and resumed by an eligible student; repeated starts/submissions do not create duplicate attempts/grades; a pending short-answer review is never presented as a zero/final grade; final grading, attempt state and audit commit together; no student or other school receives answer keys.

## Verified current implementation

| Concern | Current source/evidence | Design consequence |
| --- | --- | --- |
| Assessments and manual grade entry | `src/platform/pages/GradebookPage.tsx`, `src/platform/services/api.ts`, `server/platform/routes/gradebookRoutes.ts` | Attach a quiz to the existing assessment ID; keep its category, course and final gradebook row. |
| Durable grades, eligibility and course authority | `server/platform/gradebookPersistence.ts`; `test/gradebook_integrity_postgres.test.ts` | Reuse policy through client-accepting internal helpers, with unchanged manual-assessment behavior. |
| Stored schema | `src/db/schema.sql`: assessments and assessment_grades; no question/attempt tables | New additive schema is required; no Production migration is authorized here. |
| Transaction helper | `src/db/postgres.ts:withTenantClient` always obtains a connection and starts a transaction | Calling a public persistence method inside another transaction is not atomic reuse. Pass the same client to internal policy/grade/audit helpers instead. |
| Grade lifecycle | PUBLISHED accepts ordinary grades; CLOSED/ARCHIVED block them; admin-only reopening | New quiz review must be an explicit narrow operation; never bypass ordinary grade restrictions. |
| Regression and rollout | main CI 39155284711 passed; isolated runner `scripts/test-identity-postgres.mjs` | Add focused disposable-PostgreSQL coverage and retain all existing suites. |

No existing quiz authoring, student answer-attempt, or objective auto-grading implementation was found in the current tree. Roadmap entries are requirements, not implementation evidence.

## Alternatives and selected boundary

1. **Recommended: a quiz module in the existing server, attached to assessments.** Separate domain validation, persistence, routes and DTOs; one transaction can finalize an attempt and its existing grade.
2. An external quiz service would add another identity/authorization boundary and distributed grade synchronization; defer it.
3. Packing questions/answers into assessment description fields avoids a migration but loses proper constraints, access separation and attempt integrity; reject it.

The first subproject includes single-choice MCQ, true/false, short-text manual marking, resumable online answers, one attempt and final grade synchronization. Defer reusable question banks, question randomization, timed/proctored exams, multiple attempts, retakes/regrades, files in answers, AI generation, offline synchronization, certificates and weighted-GPA policy.

## Product rules

| Topic | First-version rule |
| --- | --- |
| Authoring | Only active administrators or the currently authorized course teacher; quiz attachment requires a DRAFT assessment with no existing grades or attempts. |
| Questions | 1–100 questions. Plain text only: prompt ≤2,000 characters; MCQ 2–6 options, each ≤500; stable IDs; exactly one correct choice. True/false uses fixed boolean choices. Short answer ≤10,000 characters. Unknown fields/IDs are rejected. |
| Points | Each question has positive points with at most two decimals; use integer hundredths for calculation; sum exactly equals assessment.maxScore and is at most 9999.99. Never clamp or silently round. |
| Publishing | Validate the whole quiz and snapshot its questions, scoring and assessment references. Freeze content, maximum and academic references from first publication, even if an administrator later reopens it. |
| Deadline | Optional absolute instant stored in UTC and pinned in the immutable published revision; author UI shows local timezone and final instant. A supplied publication deadline must be in the future. Ordinary assessment dueDate PATCH cannot change the published deadline. No per-student timer, extensions or grace window in this version. |
| Attempt | One per organization/assessment/student, enforced by UNIQUE. Repeated start returns the existing eligible attempt. No user-selected student ID. |
| Answer saving | Partial batches with the expected attempt revision. Unknown/duplicate question IDs, invalid choices and client-supplied scores/keys fail the complete batch. Unanswered is distinct from a malformed answer. |
| Submission | Submit the last acknowledged answer revision only. Missing objective answers score zero. Blank short answers score zero; nonblank short answers require explicit staff marks. |
| Result release | Objective-only work becomes GRADED on submission. Work requiring marking stays NEEDS_REVIEW with no final assessment_grades row until every required short-answer mark exists. |
| Student visibility | Own prompts/options/answers, save status, review status and released result; never answer keys, hidden correctness flags or another student's answers. No answer-key release after grading in v1. |
| Parents | Existing final-grade visibility remains under current durable parent-link rules. No parent answer-attempt or answer-key API in this subproject. |

Question/choice IDs, published revision and scores are server-validated. The client never decides correctness, totals, submission time, eligibility or finalization.

## Data model

Proposed new tables (names are contracts for the implementation plan):

- `assessment_quizzes`: organization_id, assessment_id, draft_revision, published_revision, published_at, immutable snapshot metadata, created/updated timestamps. One quiz per existing assessment. Optimistic draft revision prevents concurrent author overwrite.
- `quiz_questions`: tenant, quiz/published revision, question ID, position, kind, prompt, points, options and server-only answer key. Published rows are immutable. UNIQUE position and question ID within revision.
- `quiz_attempts`: tenant, quiz/assessment/student, pinned published_revision, status, answer_revision, review_revision (initially 0), started_at, submitted_at, graded_at, final score when GRADED. UNIQUE tenant/assessment/student.
- `quiz_attempt_answers`: tenant/attempt/question, answer value, awarded points and reviewer where applicable. One answer per question per attempt; marking fields cannot be written through student routes.

Every reference includes organization_id in a composite FK; add corresponding composite unique targets where needed. Index tenant/assessment/student and teacher review queues. Enable tenant RLS consistent with the existing schema; application eligibility/role checks remain mandatory. Include non-bypass-role tests, not only privileged test connections.

Extend `assessment_grades` additively with `quiz_attempt_id` and `grading_source` (MANUAL, QUIZ_AUTO, QUIZ_REVIEW). Legacy rows remain MANUAL with no attempt reference and unchanged scores. Composite references enforce matching tenant/assessment/student. Automatic grading uses graded_by=NULL and QUIZ_AUTO; it must not impersonate a teacher or label the student as the grader. Reviewed grading records the actual authorized reviewer.

A proposed migration name is `007_online_assessments.sql`; re-check numbering and current main before implementation. Historical migrations are immutable. Update the fresh-install schema and make the new migration safe for the supported migration runner. Do not execute the all-pending runner against Production or an unverified database.

## State and concurrency contracts

| State | Student operations | Staff operations | Gradebook |
| --- | --- | --- | --- |
| IN_PROGRESS | Read/resume; save or submit only while assessment PUBLISHED and deadline not passed | View authorized progress; close submissions | No final row |
| NEEDS_REVIEW | Read own submitted work/status; no answer changes | Mark required short answers and finalize | No final row |
| GRADED | Read own released outcome; no answer changes | Read audited outcome; regrading is deferred | Exactly one linked final row |

Use PostgreSQL time for deadline checks. Closing an assessment stops new starts/saves/submissions and preserves already stored work. Submitted work may be reviewed through the narrow quiz-review operation while assessment is PUBLISHED or CLOSED; ordinary CLOSED manual grade writes remain forbidden. Archiving is rejected while a submitted attempt still needs review. Unsubmitted work is retained and ungraded when closed; reopening is an explicit existing admin action and never grants a second attempt.

Start uses the uniqueness constraint and returns the existing attempt on a concurrent/repeated request. Save locks the attempt and compares answer_revision; a successful batch increments it once. A stale/replayed save returns 409 with the current revision and that student's canonical answers, never silently overwrites newer work. The UI reconciles this response; it does not blindly resend an old batch.

Submit compares the acknowledged revision, locks the attempt, scores from the pinned immutable questions, freezes answers and transitions once. A repeated submit of an already submitted/graded own attempt returns its canonical outcome without recalculating or duplicating a grade/audit; permission is rechecked even on replay. Staff review accepts only submitted, nonblank short-answer question IDs requiring review. Each awarded score is a finite JSON number exactly representable in integer hundredths, between zero and that question's published points inclusive. Reject unknown/duplicate/objective-question IDs, marks for automatically scored blank answers, answer edits, client objective subtotals/final totals, and unknown fields as one atomic invalid batch. Compute final totals only from server objective scores plus accepted manual marks.

Every staff mark batch supplies expectedReviewRevision. Lock the attempt, compare persisted review_revision, apply the entire valid batch and increment review_revision once. Concurrent conflicting or stale batches return 409 with the authorized review state and leave accepted marks unchanged. answer_revision does not change during review; student answer saves cannot mutate review_revision.

An explicit finalization supplies the complete map of required manual marks with its expected review revision; all required marks must exist and be valid. It increments review_revision once and atomically creates the final grade. After GRADED, a finalize=true replay with the same complete canonical map returns the immutable outcome without another revision increment, grade, audit or change of grading actor. A partial mark save, incomplete map or differing finalization after GRADED returns 409. This replay exception never permits a stale partial batch to overwrite marks.

No request may accept organization_id, student_id, grading_source, graded_by, final score or answer keys as authoritative client fields.

## Transaction and existing-gradebook integration

An accepted answer save, submission or review is one `withTenantClient` transaction and one connection. Validation, attempt transition, answer/mark changes, final grade linkage and mandatory audit either all commit or all roll back. No compensating deletes or asynchronous grade sync.

Extract narrowly scoped internal functions that accept the active client for authorization, assessment/reference checks and final grade/audit writes. Existing public manual-grade methods retain their transaction wrappers and behavior. Do not invoke public `recordGrades` with a fabricated teacher actor from a student submission, and do not change `withTenantClient` to support arbitrary nested transactions as part of this feature.

Preserve academic-parent locks before assessment/quiz/attempt changes. Lock/revalidate the student's user/membership → SIS → enrollment in the lifecycle order. A student actor must not be locked first and then wait for an assessment whose staff grader already holds it and waits for that same student: define client-aware lock acquisition consistent with current grade/lifecycle writers and prove the races in PostgreSQL. Revalidate the current actor and required eligibility under the acquired locks; sort student IDs for any staff batch. Current student placement/lifecycle eligibility is required for start, answer save and first submission. After an accepted submission, staff may review its pinned historical work even if the student subsequently withdraws or changes placement; this must not create a new attempt or accept new student answers. Staff must still hold current course authority, and tenant/attempt identity references must remain valid. Reading one's submitted/graded attempt requires an active global account and active STUDENT membership in that school, but not the old classroom placement; existing final-grade/parent-history policies remain unchanged. IN_PROGRESS reads/resume still require current eligibility. Deadlock/serialization failures roll back and return a safe retryable conflict.

Existing manual-grade, assessment-update/delete and course-delete paths must enforce quiz ownership too:
- An attached quiz cannot overwrite pre-existing manual grades; attachment rejects them.
- Ordinary manual grade batches reject quiz-managed assessments with 409; only validated attempt finalization can create their linked grade.
- Published quiz points/content/references/deadline cannot change through an ordinary assessment PATCH; submission gates use the pinned snapshot deadline, not a mutable parent field.
- Ordinary assessment/course deletion cannot cascade away a started attempt. Require an explicit future academic-record removal workflow; preserve all current non-quiz behavior.
- Status changes must respect pending review and immutable publication. Disabling quiz creation must not disable these integrity checks.

Final grade upsert is conditional on the same attempt reference; a conflicting unrelated grade fails the transaction. Existing points-based matrix/student results include that one final grade through their normal readers. Partial automatic subtotals are never treated as a final overall score.

Audit authoring/publication/start/submission/review/finalization with actor, resource IDs, state/revision and score provenance. Do not copy question text, answer keys, answer text, tokens or personal details into logs.

## Proposed API surface

Under the existing authenticated organization API, in a separate quiz router:

| Method/path | Actor and effect |
| --- | --- |
| GET /quizzes/capabilities | Safe availability flags; no private quiz data |
| GET/PUT /quizzes/assessments/:assessmentId/draft | Authorized staff; PUT requires expected draft revision |
| POST /quizzes/assessments/:assessmentId/publish | Authorized staff; validates and freezes draft atomically with assessment publication |
| GET /quizzes/available | Eligible student; own available quizzes and existing attempt summaries |
| POST /quizzes/assessments/:assessmentId/attempt | Current eligible student; start/resume own single attempt |
| GET /quizzes/attempts/:attemptId | Own student or authorized teacher; role-specific allowlisted DTO |
| PUT /quizzes/attempts/:attemptId/answers | Owner only, IN_PROGRESS, expected revision |
| POST /quizzes/attempts/:attemptId/submit | Owner only; acknowledged revision; atomic score/review transition |
| GET /quizzes/assessments/:assessmentId/review | Authorized teacher/admin; bounded/paginated submitted review queue |
| PUT /quizzes/attempts/:attemptId/review | Authorized teacher/admin; required short-answer marks and explicit finalize |

Separate staff and student serializers; never return a spread of a teacher/question DB object to students. Student schemas exclude correct choices, rubrics/keys, draft questions, other students and review-only fields. Responses are private/no-store. Existing identity middleware supplies tenant/user context; body/query IDs cannot replace it.

Return safe 400 validation, 401 unauthenticated, 403 authorization/eligibility, 404 scoped missing resources, 409 stale revision/frozen state/conflict, and 503 unavailable schema/capability errors. A server/database error never falls back to in-memory attempts.

## UI and interrupted connections

Add focused author/attempt/review components and small links in the current gradebook/student navigation. Do not grow GradebookPage into the entire quiz engine.

Arabic RTL/mobile first. Author sees points sum and publication/deadline preview; publication requires confirmation because content freezes. Student sees not-saved/saving/server-saved state and a submit confirmation. Submit is disabled until current edits are acknowledged. On reconnect, fetch canonical attempt/revision before resolving unsent edits; never silently replace the server with stale local state. Keep unsent edits only in the current editor memory, with an explicit warning that reload can lose unsent edits. No localStorage of answer keys or claim of offline durability.

Scope/user/organization changes and unmount invalidate pending callbacks and clear private editor memory. Synchronous operation ownership prevents duplicate UI starts/submissions; the server contracts remain authoritative. Final results appear in the existing gradebook, with manual-review pending clearly separate.

## Rollout and rollback

The future implementation defaults new quiz authoring/publication/start to disabled through a server capability flag. Schema availability is checked explicitly. Existing attempts must remain safely readable/resumable/submittable/reviewable under their own state/eligibility rules when new starts are disabled. Schema unavailability fails closed. Quiz integrity guards on existing gradebook routes remain active whenever quiz records exist.

Sequence: disposable migration tests → domain/API/security/concurrency tests → teacher/student UI tests → approved non-production journey → separately approved Production migration/deployment/enablement. Never automatically enable the feature merely because the code or design PR merges.

Rollback after live attempts means disable new authoring/starts while retaining the capable server, schema, attempts and grade links. Do not drop tables/columns or roll the backend back to a version unaware of quiz-managed grades. Production recovery needs a separately reviewed plan.

## Verification required for implementation

- Domain: strict question/answer schemas; stable IDs; all supported types; precision/bounds; no implicit zero for pending manual marks; exact totals.
- Privacy: raw response-body tests for every student success/error/list/replay path; no keys/rubrics/foreign answers. Teacher reassignment, inactive identity/membership, wrong year/placement and all tenant crossings fail.
- Persistence: restart read-back; composite references/RLS; atomic rollback when answer/grade/audit writes fail; no in-memory fallback.
- Concurrency: double start/submit/review, stale autosave/mark batches, both reviewer completion orders, identical-finalization replay versus differing/partial replay, lifecycle/teacher reassignment/course movement/closing races, historical review after withdrawal, no duplicate grade/audit, tested lock ordering and bounded rollback conflicts.
- Existing routes: direct publication/PATCH/manual batch/delete cannot bypass quiz invariants; ordinary manual assessments remain unchanged.
- UI: mobile RTL, same-tick clicks, partial network failure, successful submit with lost response, resume, unsent/conflicting edits, scope switch/unmount, student pending review and final grade display.
- Existing verification: lint, build with RUN_MIGRATIONS=false, whitespace, complete general suite and complete isolated PostgreSQL suite. Record actual counts/skips and exact head.
- Pilot acceptance: one teacher authors/publishes, eligible student resumes and submits, teacher reviews a short answer, exactly one final result appears; a second school fails all cross-access attempts.

## Delivery boundaries and review handoff

1. Domain/DTO and additive schema foundations with disposable migration tests, no exposed production capability.
2. Transactional persistence/API and existing-gradebook integrity integration behind disabled new-start capability.
3. Teacher/student/review UI and the complete non-production acceptance journey.

These are implementation boundaries, not a detailed execution plan or completion claims. The next artifact after the user approves this written spec is the implementation plan with exclusive paths, migration test commands, acceptance tests and execution method.

This design PR changes documentation only. It does not authorize Production access, migrations (including 005 or the proposed 007), deployment, merging, data repair or changes to live school policies.
