# AI question review into the reusable bank

The approved user flow is generation -> teacher review/edit -> explicit bank save
-> existing import into an assessment draft. This implements that missing link
without adding another authoring system.

Approaches: direct AI publication would bypass teacher review; a separate AI bank
would duplicate existing storage/editor workflows. Reuse the generation API,
QuestionEditor and tenant-authorized bank create/import endpoints instead.

Scope: a bounded parser for the current prompt output, a review component inside
QuestionBankPanel, and propagation of the assessment course ID. All writes require
an explicit teacher action. No backend/schema/provider/dependency changes.

Generated data is untrusted: reject malformed, oversized, unsupported or ambiguous
questions. Preserve MCQ answer identity through edits. Save one reviewed question
at a time; retain it on failure and prevent duplicate clicks. Ignore responses
after unmount, assessment/course change or session change. No automatic save,
import, grading or publishing. Server validation/RBAC remain authoritative.

Ruling: the existing generator produces a mixed MCQ/short-answer JSON object;
support that format plus strict boolean true/false and an anchored JSON code
fence. Do not guess answer indices or scrape JSON from arbitrary prose.

Acceptance: valid generation opens editable previews without writes; reviewed
content is saved through the existing bank API only on explicit selection; the
saved bank item is available to the existing draft import flow. Provider/parse/
save failures remain visible and retryable. Invalid/late results never save.

Live provider/production acceptance is separate; automated tests use controlled
API boundaries and do not spend AI credits or change production data.

Ruling: no difficulty selector is exposed because the current generator prompt
does not apply that input. Keep the existing default instead of promising an
effect that the backend does not implement.

Existing bank creation has no idempotency key. Duplicate clicks and replayed UI
handlers are blocked locally, but a lost successful HTTP response remains
ambiguous; the save error advises refreshing the bank before another attempt.
