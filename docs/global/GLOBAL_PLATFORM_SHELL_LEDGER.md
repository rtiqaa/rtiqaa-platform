# Rtiqa Education — Global Service Shell: Implementation and Evidence

**Branch:** `engineering/global-platform-shell`
**Baseline at start:** `main@3a9200c8b248eb77455ca2ca4fbacdcddfd0de1a`
**Scope:** Navigation and truthful information architecture only. No server API, schema, production or billing changes.

## Focused implementation matrix

This is a source-based check, not a certification of end-to-end behavior.

| Domain | Existing UI or service | Shell treatment | Next implementation |
| --- | --- | --- | --- |
| Personal learning | PersonalSpacePage; public catalog pages | Reused; directory and planned learning paths | Goals, structured courses, verified progress after product approval |
| Educational games | No functional game engine validated for this shell | Information-only pages | Age-aware gameplay and safe scoring |
| Competitions | No verified competitions backend | Information-only pages | Participants, rounds, rankings, moderation and prize policy |
| AI | Existing institutional AIAssistantPage | Existing route retained; smart tutor and creator tools are planned | Independent tutor with safe context and controls |
| Certificates and skills | No verified issuing/verifier | Planned informational pages | Verifiable credentials, evidence and issuer model |
| Community | No moderated community backend | Planned informational pages | Child safety, guardian controls and reporting before enablement |
| Creator studio | No verified public publishing workflow in this shell | Planned informational page | Licensing, content moderation, revisions and review |
| Institutional education | Existing dashboard, course, lesson, assignment, quiz, gradebook, attendance, SIS and organization pages | Existing routes reused; membership-scoped | Functional acceptance and verified tenant isolation |
| Global curricula | Existing public catalog, institutional digital library | Existing pages reused; curriculum explorer planned | Country/curriculum mapping and licensing |
| Parent experience | Existing ParentDashboardPage inside institutional dashboard | Existing functionality preserved, dedicated portal planned | Verified linked-child authorization and notifications |
| Plans and services | No approved prices/billing features validated | Planned information only, no invented prices | Product and financial approval before checkout |
| Account | Existing personal space and UserProfileModal | Existing modal reused on user-profile route | Granular privacy and settings as separate work |
| Support/operations | No verified public tickets or status API | Planned information only; faux submission removed | Real tickets and authoritative status integration |
| Global management | Existing institutional user management | Kept; platform-wide console planned and global-role gated | Dedicated verified platform-admin backend |

## Registry and routing contract

- The feature registry includes named service entries plus existing contextual detail routes (only usable with a real selected item ID). Each entry has a stable ID, canonical route base, audience scope, and dependency IDs.
- `PUBLIC` is governed by the public route allowlist; `INSTITUTIONAL` requires organization membership; `PERSONAL` uses an authenticated personal context; `PLATFORM_ADMIN` requires a global super-admin role.
- The service directory lists all known services by category but never offers an actionable link to a protected page without navigation permission.
- Existing functionality remains in existing page components. The info view is reserved for new or otherwise unimplemented paths.
- A planned page is NOT a working preview. `LIVE` in the registry only means an existing interface is wired; it is **not** evidence of production deployment or a completed feature.
- Some legacy badge copy remains in the data model; the directory derives state labels from `status` rather than from marketing badges.

## Delivery-state ledger

| Gate | Status / evidence |
| --- | --- |
| Scoped design | DONE — file-specific map above |
| Source implementation | DONE on task branch, subject to final commit review |
| Previous full tests | 1540 passed, 6 failed, 7 skipped on previous commit; identified regressions addressed in this proposed batch, not yet retested |
| Earlier TypeScript/build | PASSED on prior CI (not verification of this new commit) |
| Browser mobile/RTL/LTR | Requires manual device acceptance; basic new-page direction is implemented |
| Merged | NO |
| Deployed | NO |
| Production verified | NO |

## Non-goals and remaining gaps

- No server routes, mock APIs, fictitious curricula, imaginary rankings, sample prices, fake tickets, or migrations.
- This shell does **not** implement production billing, global status monitoring, child-safe messaging, public creator publishing, credential signing, AI tutoring, or platform-wide administration.
- The legacy institutional layout still has Arabic-only copy and requires separate end-to-end localization and accessibility acceptance.
- The role guard is a front-end navigation restriction, not a replacement for API RBAC and PostgreSQL RLS.
- Next safe slices: (1) verify full CI and repair only confirmed failures; (2) mobile and RTL/LTR browser acceptance and navigation polish; (3) connect one independently approved service slice with real server-side policy and persistence.
