# Assignment Journey Implementation Plan

> Execution: native implementation in the current session, as authorized by the owner; continue branch 111 and PR #127.

**Goal:** Verify dashboard assignment selection, text/file submission, saved state after reload, teacher grading and student grade display.

**Architecture:** Keep existing API and database contracts. Reuse FileUploadZone deferred selection so AssignmentsPage uploads before saving and reuses a completed upload on save retry. Surface attachment read errors with a safe retry in AttachmentViewer.

**Tech Stack:** React, TypeScript, esbuild and node:test.

**Spec:** Owner-approved scope in PR #127: requested assignment → text and file → save → submitted state → grade after teacher correction.

## Constraints

- Continue branch 111 and update PR #127.
- No backend, schema, auth, migrations, Production settings or deployment changes.
- No overlapping files with open backend persistence PRs #112/#118.
- Use focused local verification, then one CI run after the batch.

## Review focus

- Upload must finish before saving; rapid confirm clicks must not duplicate submission.
- Upload failure must retain the answer/file and prevent partial submission.
- Save retry must reuse an uploaded object.
- Changing assignment during upload must prevent saving obsolete content.
- Attachment read failure must be visible and retryable; stale reads must not replace the current assignment.

## Tasks

- [x] Trace existing dashboard, assignment, storage and grading contracts.
- [x] Write failing submission/upload and attachment-error UI regressions.
- [x] Implement in src/platform/pages/AssignmentsPage.tsx and src/platform/components/AttachmentViewer.tsx.
- [x] Verify real page handlers and the real deferred file selector across fresh student/teacher page loads with controlled API boundaries.
- [x] Run focused assignment, navigation and gradebook UI tests.
- [ ] Push the completed batch to 111 and verify full repository CI.
- [ ] Record acceptance limits and update PR #127; owner decides merge.
