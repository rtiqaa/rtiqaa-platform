# Platform navigation repair

Goal: make existing learning screens reachable with durable course context.

Base: `6f0d8b11a6e35b37a907e468d1db4a369ddc8ab8`.
Branch: `fix/platform-navigation-links`.

Scope: router parsing, App entry routing, course-card navigation, AppPlatform screen dispatch and their regression tests. Preserve authorization checks and existing API contracts. No database, authentication, production settings, deployment or migration changes. Open PR #112 touches backend persistence and does not overlap these paths.

- [x] Inspect current main, active work, open PR paths and main CI (build-and-test success).
- [x] Reproduce broken intended URLs, encoded identifiers, hash queries, course-detail dispatch and lost course filters with failing tests.
- [x] Use one URL parser for hash and pathname navigation, preserving query values and decoded identifiers.
- [x] Pass course IDs in card destinations and read them in lessons/assignments, resetting the page on course changes.
- [x] Route existing course-detail URLs to the existing lesson screen.
- [x] Verify relevant navigation and page tests, TypeScript and build; record limitations and open a review PR.

Acceptance: refreshing a course-filtered destination and browser history preserve that destination; course-detail does not open an unrelated admin dashboard; permissions remain unchanged. Test unaffiliated hashes and malformed escapes as well.

Verification record:
- Navigation regression suite: 72 passed, 0 failed, including outer/hash query precedence and malformed escapes.
- `npm run lint`: passed.
- `npm run build`: passed; generated `api/index.js` restored and excluded from the change.
- Full-history GitHub CI run #665 passed on `68acc0a031e3db0b8961d1f7fc7a2bfcb4bc7fa9`, including lint/type check, build, patch whitespace, full tests, isolated PostgreSQL identity/security checks and quiz/gradebook guards.
- Independent review found dropped outer search parameters for legacy hash links; regression added, observed failing, then fixed with hash values taking precedence.
- Gradebook deep-link support was reduced to a minimal patch against the verified baseline: valid teacher-visible `courseId` is selected, an invalid requested ID does not silently select another course, and navigation without `courseId` preserves the original first-course behavior.
- No database, production settings, deployment or migration changes. Live signed-in browser acceptance is not claimed.
