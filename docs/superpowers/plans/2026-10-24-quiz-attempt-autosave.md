# Quiz Attempt Autosave Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make in-progress quiz answers automatically persist after a short idle period while preserving the existing optimistic answer revision and conflict semantics.

**Architecture:** Keep PostgreSQL attempt persistence and server concurrency rules unchanged. Add a small, testable client autosave scheduler and wire it into `useQuizAttempt`; only `UNSAVED` in-progress edits schedule a save, edits during an in-flight save schedule a later follow-up save, and unmount/reload cancels pending timers. The server remains canonical and conflicts still require explicit reload.

**Tech Stack:** React 19 hooks, TypeScript, Node test runner, existing quiz API.

**Spec:** `docs/superpowers/specs/2026-10-18-online-assessments-design.md`

## Global Constraints

- Scope is Assessments / Quizzes / Gradebook / Attendance only.
- Do not modify AI, Library, SIS, or LMS except an unavoidable dependency.
- No Production deployment, Production migration, or merge to `main`.
- Preserve server-side `answer_revision` optimistic concurrency and `QUIZ_CHANGED` behavior.
- Do not add localStorage/offline answer persistence; only server-confirmed saves may be called saved.

## Review Focus

- Rapid edits before the debounce expires must collapse to one save of the latest draft.
- Edits made while a save request is in flight must not be mislabeled `SAVED`; they must trigger a follow-up save.
- A 409 conflict must stop automatic overwrite attempts and keep the explicit reload path.
- Submitted/reviewed/graded attempts must never autosave.
- Unmount or attempt-id changes must cancel pending timers and prevent stale saves.

---

### Task 1: Add regression coverage for autosave scheduling

**Files:**
- Create: `test/quiz_attempt_autosave.test.ts`
- Create: `src/platform/components/quiz/quizAutosave.ts`

**Interfaces:**
- Produces: `createQuizAutosaveController(options)` with `markDirty()`, `saveSettled(outcome)`, and `dispose()`.
- Consumes callbacks `save(): void` and `setState(state)` plus a debounce delay.

- [ ] **Step 1: Write failing tests**

Cover debounce, latest-edit coalescing, edits-during-save follow-up, conflict suppression, and dispose cancellation.

- [ ] **Step 2: Run focused test and verify RED**

Run: `npx tsx --test test/quiz_attempt_autosave.test.ts`
Expected: FAIL because `quizAutosave.ts` does not yet exist.

- [ ] **Step 3: Implement the minimal controller**

Use one timer and explicit dirty/in-flight/conflict flags. Do not perform networking in the controller.

- [ ] **Step 4: Run focused test and verify GREEN**

Run: `npx tsx --test test/quiz_attempt_autosave.test.ts`
Expected: PASS.

### Task 2: Wire autosave into the quiz attempt hook

**Files:**
- Modify: `src/platform/components/quiz/useQuizAttempt.ts`
- Modify: `src/platform/pages/QuizAttemptPage.tsx`
- Test: `test/quiz_attempt_autosave.test.ts`

**Interfaces:**
- `setAnswer(questionId, value)` marks the controller dirty after updating the draft ref.
- Existing `save()` remains the only API write path and returns canonical `StudentAttemptDto | null`.
- A successful save only reports `SAVED` if no newer local edit appeared during that request.

- [ ] **Step 1: Add regression assertions for hook-facing state transitions**

Pin the controller contract needed by the hook, especially dirty-during-save and conflict behavior.

- [ ] **Step 2: Run focused test and verify RED for the new assertion**

Run: `npx tsx --test test/quiz_attempt_autosave.test.ts`
Expected: FAIL on the newly added behavior.

- [ ] **Step 3: Integrate the controller in `useQuizAttempt`**

Create/dispose it per attempt lifecycle; schedule after edits; call the existing `save`; cancel on reload/unmount; never autosave after `CONFLICT` or when the attempt is not `IN_PROGRESS`.

- [ ] **Step 4: Update UI copy**

Change the `UNSAVED` helper text to truthfully state that server autosave will occur shortly and keep the manual Save button as an immediate action.

- [ ] **Step 5: Run focused quiz UI/autosave tests**

Run: `npx tsx --test test/quiz_attempt_autosave.test.ts test/quiz_attempt_ui.test.ts`
Expected: PASS.

### Task 3: Verification and delivery

**Files:**
- No new production scope.

- [ ] **Step 1: Run TypeScript check**

Run: `npm run lint`
Expected: PASS.

- [ ] **Step 2: Run quiz regression suites**

Run the quiz-focused Node/PostgreSQL suites available in the repository; do not execute Production workflows or migrations.

- [ ] **Step 3: Run repository test suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 4: Run build and whitespace checks**

Run: `npm run build` and `git diff --check` in an execution environment capable of running the repository.

- [ ] **Step 5: Commit, push, and open PR**

Commit only the autosave slice and its tests/docs; push `fix/quiz-attempt-autosave`; open a PR to `main`; do not merge.
