# Product Decision: Account Entry, School Workspaces, and Billing

> **Global scope update — 2026-11-06:** Keep this document as historical product/persistence reasoning. Its Yemen pilot, school-only initial customer, old persistence findings and release sequence are not current facts or the new launch boundary. Use [`global/PRODUCT_VISION.md`](global/PRODUCT_VISION.md), [`global/CAPABILITY_LEDGER.md`](global/CAPABILITY_LEDGER.md) and [`MVP_ROADMAP.md`](MVP_ROADMAP.md) for the proposed global direction and newer scoped evidence. The universal identity, private/public context separation and server-authorized entitlement principles remain design inputs. Payment-market and policy references below require fresh validation before use.

**Status:** Proposed pre-launch product decision
**Date:** 2026-10-10
**Scope:** Website platform and the Android client consuming the same account and organization entitlements

## Decision summary

Rtiqa uses one universal personal account. A user's school role belongs to an organization membership, not to the global account. A new account gets a useful personal learning home; joining or creating a school is an intentional next step. A user who already belongs to one school should normally open that school's role-based workspace after sign-in, with a visible switch to personal space and other memberships.

Schools are the initial paying customer. Personal account creation, invitations, and school membership do not charge an individual. Do not publish fixed prices or add checkout until durable school data, billing entitlements, local settlement, and Android payment-policy requirements have been verified.

## Account and workspace flow

| Account state after sign-in | Destination and available action |
| --- | --- |
| New account with no school membership | Personal learning home with public/open learning material, account settings, pending invitations, and clear options to join a school or create one as its responsible administrator. |
| No membership and no open-content feature available yet | Honest account setup page that explains the next steps. Do not present a fictional course feed or claim school lessons are available. |
| One active school membership | Open that organization's dashboard for the membership role. Keep personal space and workspace switching available. |
| Pending school invitation | Show the invitation, school, and assigned role; allow acceptance or deferral. An invitation determines the school role. |
| Multiple active memberships | Open the last-used/default workspace when one exists; otherwise show a workspace selector. Allow switching later. |
| School creation | The creator explicitly chooses “I manage a school,” creates the organization, and receives an administrator membership for that organization. The school setup and billing belong to that organization. |

### Authorization rules

- A login provider (Google, email, or phone) proves account identity; it does not grant school membership.
- School roles are assigned through an authorized school administrator or invitation. Users cannot self-assign teacher, student, or administrator permissions.
- Membership and all academic data remain organization-scoped and are authorized by the server.
- A personal account may hold different roles in different organizations.
- Public learning content and personal AI must use personal/public data scopes. They must not query private school courses, student records, or school RAG documents.

### Personal learning home requirements

The current personal-space page is an account/membership hub. It is not yet a standalone learning product. Before relabeling it as a learning home, provide real public or personal features, such as a curated open lesson catalog and saved learning progress. Clearly label which content is public and which requires a school membership. The school join/create actions remain available without dominating the learning experience.

The organization AI endpoints currently require organization context. Do not remove that guard to make a personal AI button work. A personal assistant requires a separate server-authorized scope, usage limits, and conversation ownership model.

## School subscription model

### Initial commercial model

1. **Free personal account:** signup, profile, public content, and invitation acceptance.
2. **School subscription:** purchased and managed by the school owner/authorized administrator; covers the institution and its eligible members.
3. **Pilot:** time-limited pilot for selected schools, with clear start/end dates and no card requirement during early validation where practical.
4. **Packaging:** start with school tiers defined by enrollment/active-student bands and included core functionality. Include a bounded AI allowance or separately priced school AI allowance to control variable model cost.
5. **Pricing:** do not set final prices until infrastructure, storage, support, and AI cost per school/student are measured with pilot usage.

Teachers, students, and parents invited into a school should not be asked to buy a separate subscription just to use the school's licensed workspace. Any future individual premium product is a separate decision and entitlement.

### Billing and access requirements

- Store plans, subscription status, billing period, invoice/payment records, provider reference, and organization entitlements durably on the server.
- Model states at minimum: `TRIAL`, `ACTIVE`, `GRACE_PERIOD`, `PAST_DUE`, `SUSPENDED`, and `CANCELED`.
- Verify payment status server-to-server; make webhook processing idempotent and record an audit trail.
- A failed renewal may limit paid features after a grace period. It must not delete school records, accounts, grades, or learning history.
- Begin the Yemen pilot with a verified local payment/settlement arrangement or manually reconciled invoice process. Verify merchant onboarding, fees, settlement, refunds, and support before selecting a gateway.
- Keep payment-provider logic behind a provider adapter and keep subscription entitlements provider-neutral.

### Android and web checkout

If the Android app sells access to digital features or subscriptions inside the Play-distributed app, follow the current Google Play payments policy and confirm any applicable program or exception before adding an external checkout link. The server remains the source of truth for entitlements shared between Android and web.

## Internet and offline behavior

Online access is required for sign-in, invitation/membership changes, cross-device synchronization, cloud storage, billing, and AI requests. Offline mode can support content deliberately downloaded to a device and queue eligible learning progress for synchronization after reconnection. The UI must show sync state and handle conflicts. Do not promise fully offline AI or live school administration.

## Current repository observations

- `src/platform/AppPlatform.tsx` already routes an authenticated user with one/default active membership to the school dashboard.
- `src/platform/pages/PersonalSpacePage.tsx` shows account details, memberships, invitations, join, and create-school actions; it does not currently provide a personal course catalog.
- `server/platform/routes/aiRoutes.ts` requires authentication and organization context; `AIService` builds organization-scoped context.
- Production identity and membership operations use the PostgreSQL identity repository. Other feature data paths also exist in `server/platform/db.ts`; audit each production write/read path and ensure school records do not depend on process memory before launch. Identity persistence alone does not prove that courses, lessons, library assets, AI history, or other school data are durable.
- Existing Google OAuth, invitation, context-switch, academic, AI, and library tests are useful coverage, but the release gates below must exercise real PostgreSQL-backed persistence and serverless-style restarts.

### Focused persistence audit (main branch)

Reviewed the current `main` implementation in `server/platform/db.ts` and the academic, student, course, lesson, assignment, attendance, gradebook, library, storage, notification, and AI routes. This source review is not a live database test; confirm against a dedicated non-production PostgreSQL instance before release.

| Feature path | Current implementation evidence | Launch status |
| --- | --- | --- |
| User identity, organizations, and memberships | Auth and organization routes call the PostgreSQL-backed `identity` repository for accounts, organizations, invitations, and memberships. | Durable identity is a useful foundation; it does not make the academic feature data durable. |
| Academic structure | Academic years, terms, grade levels, classrooms, and subjects are created/updated/deleted in `db.ts` Maps. The inspected PostgreSQL sync method does not reload these entities. | Blocker: schools cannot rely on saved academic setup across serverless instances/restarts. |
| Courses and lessons | Course and lesson CRUD methods mutate in-process Maps; route handlers call those methods directly. No PostgreSQL writes are present in those operations. | Blocker: course and lesson records are not proven durable. |
| Teacher assignments, student enrollments, parent links, student records, behavior records, and lifecycle events | The corresponding domain methods in `db.ts` mutate Maps. Student identity itself may be durable through `identity`, but related school records and links are not shown as durable here. | Blocker: important school roster and safeguarding data are not proven durable. |
| Assignments and student submissions | Assignment creation, submission, and grading read/write in-process Maps; assignment routes call these methods directly. | Blocker: assignments, student work, scores, and feedback are not proven durable. |
| Curriculum units, library resources, and resource activity | The inspected create/update/activity methods mutate in-process Maps. Resource file metadata has a separate PostgreSQL persistence path, but that does not persist the library catalog or its activity. | Blocker: catalog and learning-resource records need durable storage; check file access and metadata separately. |
| AI conversations, messages, and usage totals | Conversation/message/usage methods use in-process Maps. AI routes require organization context, which should remain enforced; persistence and quota accounting are not shown as PostgreSQL-backed. | Blocker for reliable history and enforceable AI limits/billing. |
| Attendance | Attendance session and attendance-record mutation methods call explicit PostgreSQL persistence helpers before updating their Maps. | Better foundation; verify all read paths reload after a cold start and test tenant isolation. |
| Assessments and assessment grades | Assessment and grade mutations call PostgreSQL persistence helpers; the sync routine reloads assessment and grade rows into Maps. | Better foundation; verify end-to-end restart behavior, tenant isolation, and related course setup reads. |
| Notifications and audit log | The inspected notification methods and `db.logAction` use in-process storage. | Blocker for durable user notifications and a reliable audit trail. |

The production constructor does not seed its Maps, so a new server instance starts without the development fixtures. For each domain above that only mutates those Maps, a **Ready** deployment does not prove that data survives restarts or is shared by Vercel instances. Do not enter real school, student, or grade records until Gate 1 passes. No production database was changed as part of this review.
## Pre-launch implementation order and release gates

### Gate 1 — Durable school data and tenant safety

Inventory every production entity and route. For every create/update/delete path, prove records survive a new server process/cold start and are isolated by organization. Use migrations and repository-level Postgres operations, not process-local maps as production authority. Run integration tests against a dedicated non-production database.

### Gate 2 — Account, invitation, and workspace journeys

Test: new personal account; invitation acceptance; one school membership; multiple memberships; suspended/revoked membership; return to personal space; and role enforcement on server routes. Preserve intended destinations after login without bypassing membership checks.

### Gate 3 — Personal learning scope

Ship only content that is actually public or owned by the personal user. Add explicit authorization tests proving that unaffiliated users cannot read private school resources or invoke tenant AI with guessed organization/course identifiers.

### Gate 4 — Subscription and payment

Add server-side subscription/entitlement records, admin billing screens, invoice/payment reconciliation, grace-period handling, and audit logs. Test renewals, duplicate provider notifications, delayed payment, cancellation, and data preservation before selling subscriptions.

### Gate 5 — Pilot launch

Separate Preview data from Production. Use fake/test identities and a dedicated Preview database. Pilot with a small set of schools, measure AI and support costs, then decide pricing and broader payment automation.

## Payment-policy references

- Google Play payments policy: https://support.google.com/googleplay/android-developer/answer/9858738
- Google Play supported developer and merchant locations: https://support.google.com/googleplay/android-developer/answer/9306917
- Stripe supported countries: https://stripe.com/global
- YemenPay API documentation (provider diligence required): https://yemenpay.app/api-doc
