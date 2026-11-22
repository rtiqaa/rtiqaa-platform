# MVP School Workflow Evidence Matrix

Date: 2026-10-16
Issue: #54
Branch: `feature/mvp-school-workflow`

This is a source-and-test inventory, not a production-readiness declaration. Production, Preview databases, migrations, secrets, and deployment are out of scope.

## Status legend

- `verified-by-tests`: the current repository has focused automated evidence for the stage.
- `implemented-but-untested`: the product path exists, but the complete pilot journey is not proven through the public API/UI path.
- `missing`: required product behavior is absent.
- `blocked`: verification cannot be completed safely in the current task/environment.

## Evidence matrix

| Stage | Frontend entry | Server/API path | Persistence / authorization evidence | Automated evidence | Status |
| --- | --- | --- | --- | --- | --- |
| 1. Universal account -> personal space -> school create/join -> membership context | `PlatformLoginPage.tsx`, `PersonalSpacePage.tsx`, `OnboardingWizardPage.tsx`, `PlatformAuthContext.tsx` | `authRoutes.ts`: register/login/register-school/join-school/switch-context | PostgreSQL identity repository; server resolves active membership and organization context | `durable_identity.test.ts`, `universal_identity_memberships.test.ts`, `membership_lifecycle.test.ts`, onboarding UI/state tests | `verified-by-tests` |
| 2. Academic year/term/grade/classroom/subject/course foundation | `AcademicStructurePage.tsx`, `CoursesListPage.tsx` | `academicRoutes.ts`, `courseRoutes.ts` | tenant-scoped academic persistence and course authorization | `academic_core.test.ts`, `academic_persistence.test.ts`, `academic_structure_persistence.test.ts`, course teacher tests | `verified-by-tests` |
| 3. Teacher/student provisioning -> usable credentials -> organization role | `UsersManagementPage.tsx`, `InviteUserModal.tsx`, `AcceptInvitePage.tsx`, `StudentsPage.tsx` | `userRoutes.ts`, `studentRoutes.ts`, `authRoutes.ts` invitations/login | Invitation acceptance and membership are durable; direct admin provisioning still creates a user/membership without a password for a brand-new email | `mvp_school_invitation_flow.test.ts` proves admin invitation -> teacher/student acceptance -> invitee-chosen password -> normal login -> organization role/context through public APIs. Existing invitation durability coverage remains in `durable_identity.test.ts`. | `verified-by-tests` for the supported invitation onboarding path; direct-provisioning activation remains a separate product decision |
| 4. Student registration/enrollment/roster/placement/lifecycle | `StudentsPage.tsx` | `studentRoutes.ts` | identity transaction + SIS persistence + membership/classroom checks | `student_enrollment_postgres.test.ts`, `student_lifecycle_postgres.test.ts`, `sis_student_management.test.ts` | `verified-by-tests` |
| 5. Teacher lesson/assignment -> student access/submission | `LessonsManagerPage.tsx`, `AssignmentsPage.tsx`, student/teacher dashboards | `lessonRoutes.ts`, `assignmentRoutes.ts`, storage routes | lesson/assignment/storage authorization and durable paths have focused coverage | `lesson_content_postgres.test.ts`, `lesson_content_workflow.test.ts`, `assignment_submission_storage_postgres.test.ts`, E2E stage after fixture credentials | `verified-by-tests`; the legacy long E2E still uses private credential fixture setup before these stages |
| 6. Assessment/grade + attendance -> permitted student view | `GradebookPage.tsx`, `AttendancePage.tsx`, dashboards | `gradebookRoutes.ts`, `attendanceRoutes.ts` | organization/classroom/role checks and PostgreSQL-focused persistence | `gradebook_integrity_postgres.test.ts`, `attendance_integrity_postgres.test.ts`, `attendance_session_vertical_slice.test.ts`, E2E stage after fixture credentials | `verified-by-tests`; the legacy long E2E still uses private credential fixture setup before these stages |
| 7. Restart durability | no single UI entry | repositories across identity/SIS/lesson/gradebook/attendance | focused PostgreSQL suites recreate repository/app state and verify durable reads | durable identity + student/lesson/gradebook/attendance PostgreSQL suites | `verified-by-tests` per subsystem; no single full cold-start pilot journey yet |
| 8. Cross-school isolation + Arabic RTL/mobile/error states | platform pages use Arabic/RTL patterns; responsive classes are present | tenant-scoped middleware/routes | many negative tenant/role tests exist | security/RBAC/domain suites; no real-device mobile pilot run is recorded | tenant isolation `verified-by-tests`; mobile UX `implemented-but-untested` |

## Newly verified public onboarding path

`test/mvp_school_invitation_flow.test.ts` now proves the supported teacher/student credential path without direct credential mutation:

1. An administrator registers a school and receives the organization context.
2. The administrator creates the academic grade/classroom needed for the student placement.
3. The administrator creates a teacher invitation through `POST /api/v1/auth/invitations`.
4. The teacher accepts the invitation through `POST /api/v1/auth/invitations/accept` and chooses a password.
5. The teacher signs in normally through `POST /api/v1/auth/login`; the test verifies the `TEACHER` role and organization context.
6. The administrator creates a student invitation with `studentIdNumber` and `classroomId`.
7. The student accepts the invitation and chooses a password.
8. The student signs in normally; the test verifies the `STUDENT` role, organization context, and classroom context.

No production authentication implementation, schema, or migration was changed to obtain this evidence.

## CI evidence

At commit `0d87ded1f034d133694b381dfc10ae958dff7561`, GitHub Actions CI run `38936078718` (run number 246) completed successfully on Draft PR #62. This is evidence for the focused invitation-onboarding test and the repository checks included by that CI workflow; it is not a production-readiness declaration.

## Remaining verification debt

The legacy `test/e2e_integration.test.ts` still creates teacher/student identities through `/users` and then injects password hashes through `db.updateUser` before later teacher/student login-dependent stages. That means the long all-in-one E2E is still not clean product-level evidence for onboarding, even though the supported invitation path is now independently proven by the focused public-API test.

Removing that private credential fixture from the large legacy E2E should be treated as test-harness cleanup, not as evidence that production authentication is broken. The focused public path is already green.

## Provisioned-account follow-up implemented in this branch

The later approved credential-setup design has now been implemented for manual user creation, CSV imports, and SIS registration. Public setup/reset pages, delivery failure handling and admin resend/readiness UI are present. See [account-credential-setup-verification.md](account-credential-setup-verification.md) for actual verification, remaining limitations, and the GitHub CI gate. The earlier decision context below is retained to explain the chosen model.

`UsersManagementPage.tsx` exposes "manual add", CSV import can create new identities, and `StudentsPage.tsx` can register a brand-new student identity. For brand-new emails these server paths create active identities/memberships without a password. That may be an intentional school provisioning model, but its activation UX is not yet explicit. Create a separate product/identity decision for one supported model rather than mixing it into this verification PR:

- invitation-first account activation;
- email-owned one-time password-setup flow for pre-provisioned accounts; or
- explicitly non-login SIS records separated from universal identities.

Do not add administrator-chosen default passwords.

## Current decision

For Issue #54, invitation onboarding and the later approved manual/CSV/SIS account-setup implementation are now present in PR #62. Keep the PR as Draft until its latest commit receives green full-suite and isolated PostgreSQL CI. After explicit user approval, merge through the normal review process. Cleaning the legacy E2E credential fixture remains separate test-harness debt and must not be confused with a production defect.
