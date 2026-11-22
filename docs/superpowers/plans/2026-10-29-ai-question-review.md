# AI question review implementation plan

Spec: `docs/superpowers/specs/2026-10-29-ai-question-review-design.md`.
Upstream base: `67793f378e0e164846e222c98c72599aba13c4f0`.
Branch: `feature/ai-question-review`. Separate implementation paths from PRs #112/#118/#120.

- [x] Task 1: write failing parser tests for generated JSON -> bank inputs,
  ambiguous/invalid answers, limits and edited question validation; implement
  `aiQuestionSuggestions.ts` and run the parser tests.
- [x] Task 2: write failing interaction tests for generation/review/explicit save,
  duplicate clicks, failure/retry, edits, session changes and late responses;
  implement `AIQuestionReview.tsx` using existing QuestionEditor/API clients.
- [x] Task 3: connect review into QuestionBankPanel with course context from
  QuizAuthorPage and merge explicitly saved items into the visible bank. Verify
  existing author/bank regressions and add a rendered integration check.
- [ ] Run focused tests, TypeScript and build, attempt the full suite and record
  local snapshot/tsx limitations. Review the complete branch and open a PR.

No authentication, API contract, migration, production settings/data or provider
changes. No generated build files, credentials or personal data in the PR.

Ledger: upstream CI for #120 passed all gates; #120 is ready for review, unmerged.
Baseline bank/author UI tests are run before modifying their consumers. Shell Git
auth remains unavailable; the isolated worktree is based on the verified upstream
source snapshot and final publishing uses the connected GitHub tools.

Execution evidence: 12 existing author/bank UI tests passed before edits. New
parser, review, rendered integration, stale-action/duplicate-save, and delayed
bank-read regressions were observed failing before their respective fixes.
The resulting focused set is 28/28 passing; TypeScript and build passed.
The standard `npm test` launcher hits sandbox tsx IPC EPERM; the full suite is
also attempted through Node's tsx import hook. Upstream-history-dependent guards
and child tsx CLI checks require authoritative CI rather than this local snapshot.
