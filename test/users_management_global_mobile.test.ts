import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Contract checks prepared for a later grouped test run. No runtime calls to live tenants.
const page = () => readFileSync('src/platform/pages/UsersManagementPage.tsx', 'utf8')
  + readFileSync('src/platform/pages/useUsersManagementActions.ts', 'utf8');
const directory = () => readFileSync('src/platform/components/users/InstitutionUsersDirectory.tsx', 'utf8');
const editor = () => readFileSync('src/platform/components/users/MembershipEditModal.tsx', 'utf8');

it('institution users have distinct student, teacher, admin and parent labels, without identity IDs in the directory', () => {
  const source = directory();
  for (const role of ["'STUDENT'", "'TEACHER'", "'ORG_ADMIN'", "'PARENT'"]) {
    assert.ok(source.includes(role));
  }
  assert.match(source, /case 'PARENT': return en \? 'Guardian' : 'ولي أمر'/);
  assert.doesNotMatch(source, />\s*\{user\.id\}\s*</);
  assert.doesNotMatch(source, /\{u\.id\}/);
});

it('narrow displays use cards, while the wider table remains available only on desktop', () => {
  const source = directory();
  assert.match(source, /md:hidden/);
  assert.match(source, /md:block/);
  assert.match(source, /<article key=\{user\.id\}/);
  assert.match(source, /overflow-x-auto/);
  assert.match(source, /<th scope="col"/);
});

it('removal is explicitly limited to the current organization membership', () => {
  const ui = page();
  assert.match(ui, /target\.organizationId !== requestedOrgId/);
  assert.match(ui, /target\.id === user\?\.id/);
  assert.match(ui, /await platformApi\.deleteUser\(target\.id\)/);
  assert.match(ui, /سيظل حسابه العالمي وعضوياته في المؤسسات الأخرى محفوظة/);
  assert.match(directory(), /إزالة من المؤسسة/);
});

it('classroom filters are only applied to the student directory tab', () => {
  const ui = page();
  assert.match(ui, /activeTab === 'STUDENT' \? \(filters\?\.classroomId \?\? selectedClassroom\) : undefined/);
  assert.match(ui, /activeTab === 'STUDENT' && classrooms\.length > 0/);
  assert.match(ui, /\{ id: 'PARENT', label: 'أولياء الأمور', labelEn: 'Guardians' \}/);
});

it('member edit uses the existing tenant API and avoids global identity or SIS enrollment changes', () => {
  const ui = page();
  const modal = editor();
  assert.match(ui, /await platformApi\.updateUser\(target\.id, updates\)/);
  assert.match(ui, /target\.organizationId !== requestedOrgId/);
  assert.match(modal, /updates\.teacherSpecialization/);
  assert.match(modal, /updates\.studentIdNumber/);
  assert.match(modal, /updates\.isActive/);
  assert.doesNotMatch(modal, /updates\.email/);
  assert.match(modal, /updates\.role = targetRole/);
  assert.match(modal, /id="membership-role"/);
  assert.match(modal, /شؤون الطلاب \(SIS\)/);
});

it('user provisioning supports globally neutral names and optional parent membership', () => {
  const form = readFileSync('src/platform/components/users/UserCreationModal.tsx', 'utf8');
  const invites = readFileSync('src/platform/components/InviteUserModal.tsx', 'utf8');
  assert.match(form, /الاسم الكامل \*/);
  assert.doesNotMatch(form, /الاسم الرباعي/);
  assert.match(form, /user@example\.org/);
  assert.match(invites, /user@example\.org/);
  assert.match(form, /\{ id: 'PARENT', label: 'ولي أمر', labelEn: 'Guardian' \}/);
  assert.match(invites, /\{ id: 'PARENT', label: 'ولي أمر', labelEn: 'Guardian' \}/);
});

it('new users and invitations send academic fields only for their corresponding membership roles', () => {
  const ui = page();
  const invite = readFileSync('src/platform/components/InviteUserModal.tsx', 'utf8');
  const usersApi = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const inviteApi = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  assert.match(ui, /studentIdNumber: newRole === 'STUDENT'/);
  assert.match(ui, /teacherSpecialization: newRole === 'TEACHER'/);
  assert.match(ui, /classroomId: newRole === 'STUDENT'/);
  assert.match(invite, /classroomId: role === 'STUDENT'/);
  assert.match(invite, /submittingRef.current/);
  assert.match(usersApi, /ROLE_FIELDS_MISMATCH/);
  assert.match(inviteApi, /ROLE_FIELDS_MISMATCH/);
});

it('membership activity distinguishes active, suspended, pending and globally disabled identities', () => {
  const directorySource = directory();
  const editSource = editor();
  const identity = readFileSync('server/platform/identity/postgresRepository.ts', 'utf8');
  const projection = readFileSync('server/platform/routes/institutionUserSummary.ts', 'utf8');
  assert.match(identity, /AS membership_status/);
  assert.match(identity, /AS global_account_active/);
  assert.match(projection, /membershipStatus: user.membershipStatus/);
  assert.match(projection, /globalAccountActive: user.globalAccountActive/);
  assert.match(directorySource, /case 'PENDING_APPROVAL'/);
  assert.match(directorySource, /case 'SUSPENDED'/);
  assert.match(editSource, /user.membershipStatus === 'SUSPENDED'/);
  assert.match(editSource, /user.globalAccountActive !== false/);
});

it('the active administrator guard serializes tenant mutations before the protected change', () => {
  const server = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(server, /withInstitutionMembershipMutation/);
  assert.match(server, /SELECT id FROM organizations WHERE id=\$1 FOR UPDATE/);
  assert.match(server, /wouldLoseLastActiveAdmin/);
  assert.match(server, /LAST_ACTIVE_ORG_ADMIN/);
  assert.match(server, /MEMBERSHIP_TRANSITION_REQUIRED/);
  assert.match(server, /GLOBAL_ACCOUNT_INACTIVE/);
});

it('institution invitation directory uses mobile cards and hides invitation codes until disclosure', () => {
  const ui = page();
  const inviteDir = readFileSync('src/platform/components/users/InstitutionInvitationsDirectory.tsx', 'utf8');
  assert.match(ui, /<InstitutionInvitationsDirectory/);
  assert.match(ui, /onCopy=\{handleCopyInviteLink\}/);
  assert.match(inviteDir, /md:hidden/);
  assert.match(inviteDir, /md:block/);
  assert.match(inviteDir, /<details/);
  assert.match(inviteDir, /<summary/);
  assert.match(inviteDir, /!invitation.isUsed && !expired/);
  assert.match(inviteDir, /Intl.DateTimeFormat\(locale/);
  assert.match(inviteDir, /timeZone: zone/);
  assert.match(inviteDir, /buildPlatformUrl\('accept-invite'/);
  assert.match(inviteDir, /typeof window === 'undefined'/);
});

it('organization member management uses the shared UI locale for Arabic and English', () => {
  const mainPage = page();
  const users = directory();
  const edit = editor();
  const invites = readFileSync('src/platform/components/InviteUserModal.tsx', 'utf8');
  const create = readFileSync('src/platform/components/users/UserCreationModal.tsx', 'utf8');
  const invitationDirectory = readFileSync('src/platform/components/users/InstitutionInvitationsDirectory.tsx', 'utf8');
  assert.match(mainPage, /usePlatformLocale/);
  assert.match(mainPage, /const \{ locale \} = usePlatformLocale\(\)/);
  assert.match(mainPage, /locale=\{locale\}/);
  assert.match(mainPage, /Manage organization members/);
  assert.match(users, /locale: PlatformLocale/);
  assert.match(users, /'Guardian'/);
  assert.match(users, /'Membership suspended'/);
  assert.match(edit, /'Edit membership details'/);
  assert.match(invites, /'Invite member to organization'/);
  assert.match(create, /'Add organization member'/);
  assert.match(invitationDirectory, /'Reveal invitation link and code'/);
  assert.match(readFileSync('src/platform/components/CredentialReadiness.tsx', 'utf8'), /'Sign-in setup required'/);
});

it('invite submission cannot be cancelled during a pending request', () => {
  const invitationForm = readFileSync('src/platform/components/InviteUserModal.tsx', 'utf8');
  assert.match(invitationForm, /if \(submittingRef.current\) return;/);
  assert.match(invitationForm, /disabled=\{isLoading\}/);
  assert.match(invitationForm, /min-w-0 flex-1/);
});

it('role transitions clean stale metadata and email setup is refused for disabled global accounts', () => {
  const server = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(server, /membershipUpdatesFromBody\(updatesBody, existingUser.role\)/);
  assert.match(server, /updates.teacherSpecialization = undefined/);
  assert.match(server, /updates.studentIdNumber = undefined/);
  assert.match(server, /target.globalAccountActive === false/);
  assert.match(server, /GLOBAL_ACCOUNT_INACTIVE/);
});

it('bulk import respects organization interface locale and cancel invalidates pending file reads', () => {
  const ui = page();
  const importModal = readFileSync('src/platform/components/CsvImportModal.tsx', 'utf8');
  assert.match(ui, /<CsvImportModal[\s\S]*?locale=\{locale\}/);
  assert.match(importModal, /const csvCopy = \(locale: PlatformLocale/);
  assert.match(importModal, /'Bulk CSV import'/);
  assert.match(importModal, /'Name,Email,Student ID/);
  assert.match(importModal, /const handleClose = \(\) => \{/);
  assert.match(importModal, /fileReadGeneration.current \+= 1;/);
  assert.match(importModal, /onClose=\{handleClose\}/);
  assert.match(importModal, /onClick=\{handleClose\}/);
});

it('invitation expiry and manual link follow selected institution timezone and canonical route', () => {
  const view = page();
  const directorySource = readFileSync('src/platform/components/users/InstitutionInvitationsDirectory.tsx', 'utf8');
  assert.match(view, /timeZone=\{activeContext\?\.organization\?\.timezone\}/);
  assert.match(view, /buildPlatformUrl\('accept-invite'/);
  assert.match(directorySource, /formatInvitationExpiry\(invitation.expiresAt, locale, timeZone\)/);
  assert.match(directorySource, /new URL\(path, window.location.origin\)\.href/);
  assert.match(directorySource, /onFocus=\{event => event.currentTarget.select\(\)\}/);
});

it('classroom membership updates enforce student role and preserve the known invitation workflow', () => {
  const usersRoute = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(usersRoute, /const effectiveRole = role \?\? currentRole/);
  assert.match(usersRoute, /classroomId !== undefined && effectiveRole !== 'STUDENT'/);
  assert.match(usersRoute, /body.classroomId.trim\(\) \|\| undefined/);
  assert.match(usersRoute, /ROLE_FIELDS_MISMATCH/);
});

it('SIS-linked students cannot change institutional role or be removed by the generic directory API', () => {
  const route = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(route, /membership.studentProfileId && updatesBody.role !== undefined/);
  assert.match(route, /membership\?\.studentProfileId/);
  assert.match(route, /SIS_LINK_REQUIRES_UNLINK/);
  assert.match(route, /status: 409/);
});

it('redeemed, expired and invalid-expiry invitations do not reveal reusable bearer links or codes', () => {
  const source = readFileSync('src/platform/components/users/InstitutionInvitationsDirectory.tsx', 'utf8');
  assert.match(source, /invitationIsExpired/);
  assert.match(source, /!Number.isFinite\(timestamp\)/);
  assert.match(source, /invitation.isUsed \|\| invitationIsExpired\(invitation.expiresAt\)/);
  assert.match(source, /return null/);
  assert.match(source, /!invitation.isUsed && !expired/);
  assert.match(source, /buildPlatformUrl\('accept-invite'/);
});

it('membership role changes and removals protect the tenant academic reference graph', () => {
  const route = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const dependencies = readFileSync('server/platform/routes/institutionMembershipDependencies.ts', 'utf8');
  assert.match(route, /institutionMembershipDependencyError\(organization.id, id, connection\)/);
  assert.match(route, /organization_memberships WHERE organization_id=\$1 AND user_id=\$2 FOR UPDATE/);
  assert.match(route, /updates.role !== undefined && updates.role !== target.role/);
  assert.match(dependencies, /student_profiles WHERE organization_id=\$1 AND claimed_by_user_id=\$2/);
  assert.match(dependencies, /student_enrollments WHERE organization_id=\$1 AND student_id=\$2/);
  assert.match(dependencies, /parent_student_links WHERE organization_id=\$1 AND parent_id=\$2/);
  assert.match(dependencies, /teacher_assignments WHERE organization_id=\$1 AND teacher_id=\$2/);
  assert.match(dependencies, /courses WHERE organization_id=\$1 AND teacher_id=\$2/);
  assert.match(dependencies, /SIS_LINK_REQUIRES_UNLINK/);
  assert.match(dependencies, /PARENT_LINKS_REQUIRE_UNLINK/);
  assert.match(dependencies, /TEACHER_ASSIGNMENTS_REQUIRE_REASSIGNMENT/);
});

it('membership mutation audit uses an atomic tenant transaction with data minimization', () => {
  const route = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const persistence = readFileSync('server/platform/auditLogPersistence.ts', 'utf8');
  const dashboard = readFileSync('server/platform/routes/dashboardRoutes.ts', 'utf8');
  assert.match(route, /await recordAuditLog\(\{/);
  assert.match(route, /details: \{\s*changedFields: Object.keys\(updates\)/);
  assert.match(route, /membershipOnly: true/);
  assert.match(route, /\}, connection\)/);
  assert.doesNotMatch(route, /db\.logAction\(organization\.id, actor\.id, actor\.email, 'UPDATE_USER'/);
  assert.doesNotMatch(route, /db\.logAction\(organization\.id, actor\.id, actor\.email, 'DELETE_USER'/);
  assert.match(persistence, /connection\?: IdentityConnection/);
  assert.match(persistence, /if \(connection\) return insert\(connection\)/);
  assert.match(dashboard, /const organization = req\.organization;\s*if \(!organization\) return res\.status\(403\)/);
  assert.match(dashboard, /await listAuditLogs\(organization\.id, 50/);
  assert.match(dashboard, /recentLogs: await listAuditLogs\(orgId, 5/);
});

it('account and invitation onboarding audit is committed with the identity and without bearer secrets', () => {
  const provisioning = readFileSync('server/platform/routes/institutionAccountProvisioning.ts', 'utf8');
  const users = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');

  assert.match(provisioning, /work: \(connection\?: IdentityConnection\) => Promise<T>/);
  assert.match(provisioning, /return work\(connection\)/);
  assert.match(provisioning, /await recordAuditLog\(\{/);
  assert.match(provisioning, /\}, connection\)/);
  assert.match(provisioning, /action: 'CREATE_USER'/);
  assert.match(provisioning, /action: 'CREATE_INVITATION'/);
  assert.match(provisioning, /source: input.auditSource \?\? 'MANUAL'/);
  assert.doesNotMatch(provisioning, /details: \{[^}]*inviteCode/);
  assert.doesNotMatch(provisioning, /details: \{[^}]*email/);

  assert.match(users, /auditSource: 'MANUAL'/);
  assert.doesNotMatch(users, /db\.logAction\([\s\S]*?'CREATE_USER'/);
  assert.match(auth, /actorEmail: actor.email/);
  assert.match(auth, /ipAddress: req.ip/);
  assert.match(csv, /auditSource: 'CSV'/);
  assert.match(csv, /action: 'BULK_IMPORT_REQUESTED'/);
  assert.match(csv, /requestedRows: rows.length/);
  assert.doesNotMatch(csv, /db\.logAction/);
  const bulkWrite = csv.slice(csv.lastIndexOf('const { rows } = parseCsvRows(csvContent);'));
  assert.ok(bulkWrite.indexOf('await recordAuditLog(') < bulkWrite.indexOf('await importCsvRows('));
});

it('account setup resend is audited before external delivery and invitation revoke is transactional', () => {
  const users = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const resend = users.slice(users.indexOf("// POST /api/v1/users/:id/account-setup"), users.indexOf('const ACCOUNT_OWNED_FIELDS'));
  assert.match(resend, /action: 'RESEND_ACCOUNT_SETUP'/);
  assert.match(resend, /event: 'REQUESTED'/);
  assert.ok(resend.indexOf('await recordAuditLog(') < resend.indexOf('await issueAccountCredentialSetup('));
  assert.doesNotMatch(resend, /db\.logAction/);
  assert.match(auth, /action: 'REVOKE_INVITATION'/);
  assert.match(auth, /identity\.transaction\(async \(connection\) => \{/);
  assert.match(auth, /await identity\.revokeInvitation\(id, organizationId\)/);
});

it('acceptance of both new and existing identities records durable tenant audit in the same transaction', () => {
  const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const accept = auth.slice(auth.indexOf("authRouter.post('/invitations/accept'"), auth.indexOf('// POST /api/v1/auth/join-school'));
  const join = auth.slice(auth.indexOf("authRouter.post('/join-school'"));
  const joinHelper = auth.slice(auth.indexOf('const acceptInvitationForExistingAccount = ('), auth.indexOf("// POST /api/v1/auth/join-school"));
  const createAccount = auth.slice(auth.indexOf('const createInvitedAccount = ('), auth.indexOf("// POST /api/v1/auth/invitations/accept"));
  assert.match(auth, /const recordInvitationAcceptance = async \(/);
  assert.match(createAccount, /identity.transaction\(async \(connection\) => \{/);
  assert.match(joinHelper, /identity.transaction\(async \(connection\) => \{/);
  assert.match(auth, /set_config\('app.current_tenant_id',\$1,true\)/);
  assert.match(auth, /details: \{ invitationId: invitation.id, role: invitation.role \}/);
  assert.match(auth, /\}, connection\)/);
  assert.match(accept, /createInvitedAccount\(\s*input.code, input.fullName, passwordHash, req.ip,/);
  assert.match(createAccount, /loadNewAccountInvitation\(code\)/);
  assert.match(auth, /const invitation = await identity.getInvitationByCodeForUpdate\(code\)/);
  assert.match(createAccount, /await identity.markInvitationUsed/);
  assert.match(createAccount, /await recordInvitationAcceptance\(invitation, newUser.id, 'ACCEPT_INVITATION', ipAddress, connection\)/);
  assert.match(joinHelper, /await identity.markInvitationUsed/);
  assert.match(joinHelper, /await recordInvitationAcceptance\(invitation, userId, 'JOIN_SCHOOL_INVITATION', ipAddress, connection\)/);
  assert.doesNotMatch(accept, /db\.logAction\(/);
  assert.doesNotMatch(join, /db\.logAction\(/);
});

it('audit adapter selects scoped repository for durable writes and reads, including injected PostgreSQL', () => {
  const audit = readFileSync('server/platform/auditLogPersistence.ts', 'utf8');
  assert.match(audit, /if \(connection\) return insert\(connection\)/);
  assert.match(audit, /identity.transaction\(client => client \? insert\(client\) : Promise.resolve\(memoryFallback\(\)\)/);
  assert.match(audit, /return identity.transaction\(connection => \{/);
  assert.match(audit, /return connection.query<AuditLogRow>\(/);
  assert.doesNotMatch(audit, /getPostgresPool\(\)/);
  assert.match(audit, /process.env.NODE_ENV === 'production'/);
});

it('invitation acceptance reuses its locked transaction and sets tenant RLS before auditing', () => {
  const auth = readFileSync('server/platform/routes/authRoutes.ts', 'utf8');
  const auditHelper = auth.slice(auth.indexOf('const recordInvitationAcceptance = async ('), auth.indexOf('const loadNewAccountInvitation = async ('));
  const lookupHelper = auth.slice(auth.indexOf('const loadNewAccountInvitation = async ('), auth.indexOf('const createInvitedAccount = ('));
  const acceptanceHelper = auth.slice(auth.indexOf('const createInvitedAccount = ('), auth.indexOf("// POST /api/v1/auth/invitations/accept"));
  assert.ok(auditHelper.length > 0);
  assert.match(auditHelper, /connection\?: IdentityConnection/);
  assert.match(auditHelper, /await connection\.query\(/);
  assert.match(auditHelper, /set_config\('app.current_tenant_id'/);
  assert.match(auditHelper, /set_config\('app.current_user_id'/);
  assert.match(auditHelper, /await recordAuditLog\(\{/);
  assert.match(auditHelper, /\}, connection\)/);
  assert.match(lookupHelper, /getInvitationByCodeForUpdate\(code\)/);
  assert.match(acceptanceHelper, /identity\.transaction\(async \(connection\) => \{/);
  assert.match(acceptanceHelper, /loadNewAccountInvitation\(code\)/);
  assert.match(acceptanceHelper, /await identity\.markInvitationUsed/);
  assert.match(acceptanceHelper, /await recordInvitationAcceptance\(invitation, newUser\.id, 'ACCEPT_INVITATION', ipAddress, connection\)/);
});

it('tenant membership updates validate student and teacher metadata against the effective role', () => {
  const routes = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(routes, /const effectiveRole = role \?\? currentRole/);
  assert.match(routes, /body\.studentIdNumber !== undefined && effectiveRole !== 'STUDENT'/);
  assert.match(routes, /body\.teacherSpecialization !== undefined && effectiveRole !== 'TEACHER'/);
  assert.match(routes, /ROLE_FIELDS_MISMATCH/);
  assert.match(routes, /updates\.studentIdNumber = undefined/);
  assert.match(routes, /updates\.teacherSpecialization = undefined/);
  assert.doesNotMatch(routes, /preserve\s+explicitly submitted legacy fields/);
});

it('PostgreSQL adapter clears explicitly supplied undefined tenant metadata with SQL NULL', () => {
  const identitySource = readFileSync('server/platform/identity/postgresRepository.ts', 'utf8');
  assert.match(identitySource, /Object\.hasOwn\(updates, field\)/);
  assert.match(identitySource, /updates\[field\] \?\? null/);
  assert.match(identitySource, /"studentIdNumber"/);
  assert.match(identitySource, /"teacherSpecialization"/);
  assert.match(identitySource, /"classroomId"/);
});

it('generic member management keeps an enrolled student placement in the SIS workflow', () => {
  const routes = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const guard = readFileSync('server/platform/routes/institutionMembershipDependencies.ts', 'utf8');
  assert.match(routes, /Object\.hasOwn\(updates, 'classroomId'\)/);
  assert.match(routes, /updates\.classroomId !== target\.classroomId/);
  assert.match(routes, /await hasStudentEnrollmentDependency\(organization\.id, id, connection\)/);
  assert.match(routes, /SIS_PLACEMENT_REQUIRES_ENROLLMENT_UPDATE/);
  assert.match(guard, /getStudentEnrollments\(organizationId, \{ studentId: userId \}\)/);
  assert.match(guard, /student_enrollments WHERE organization_id=\$1 AND student_id=\$2/);
});

it('admin dashboard forwards the shared locale to institutional CSV import', () => {
  const dashboard = readFileSync('src/platform/pages/AdminDashboardPage.tsx', 'utf8');
  assert.match(dashboard, /import \{ usePlatformLocale \} from '\.\.\/components\/usePlatformLocale\.ts'/);
  assert.match(dashboard, /const \{ locale \} = usePlatformLocale\(\)/);
  assert.match(dashboard, /<CsvImportModal\s+locale=\{locale\}/);
});

it('membership editor exposes guarded organization role changes without enabling platform roles', () => {
  const source = editor();
  const directorySource = directory();
  assert.match(source, /const \[targetRole, setTargetRole\] = useState<UserRole>\(user\.role\)/);
  assert.match(source, /const canEditRole = canEditMetadata/);
  assert.match(source, /const canEditMetadata = !isOwnMembership/);
  assert.match(source, /id="membership-role"/);
  assert.match(source, /updates\.role = targetRole/);
  assert.match(source, /targetRole === 'STUDENT'/);
  assert.match(source, /targetRole === 'TEACHER'/);
  assert.match(source, /'PARENT', 'ORG_ADMIN'/);
  assert.match(directorySource, /'STUDENT', 'TEACHER', 'ORG_ADMIN', 'PARENT'/);
  assert.match(directorySource, /user\.id !== currentUserId/);
  assert.doesNotMatch(source, /'SUPER_ADMIN' as UserRole/);
});

it('institution user pagination is bounded, filtered before slicing and tenant-scoped', () => {
  const route = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const api = readFileSync('src/platform/services/api.ts', 'utf8');
  const page = readFileSync('src/platform/pages/UsersManagementPage.tsx', 'utf8');
  const queryValidation = readFileSync('server/platform/routes/institutionUserDirectoryQuery.ts', 'utf8');
  assert.ok(route.includes('parseInstitutionUserDirectoryQuery(req.query)'));
  assert.ok(queryValidation.includes('INVALID_PAGINATION'));
  // The 1..100 page-size boundary is exercised directly in institution_user_directory_query.test.ts.
  assert.ok(route.includes('identity.getUsersByOrg(organization.id, role)'));
  const postgres = readFileSync('server/platform/identity/postgresRepository.ts', 'utf8');
  const memory = readFileSync('server/platform/db.ts', 'utf8');
  assert.ok(postgres.includes('COUNT(*) AS total'));
  assert.ok(postgres.includes('ORDER BY LOWER(u.full_name), u.id LIMIT'));
  assert.ok(postgres.includes('const searchParameterIndex = params.length;'));
  assert.ok(memory.includes('page.offset'));
  assert.ok(route.includes('pagination: { page: currentPage, pageSize, total, totalPages }'));
  assert.ok(api.includes('pageSize?: number'));
  assert.ok(page.includes('pageSize: 25'));
  assert.ok(page.includes('updateDirectoryPagination('));
  assert.ok(page.includes('setPageCount(pagination?.totalPages ?? 1)'));
  assert.ok(page.includes("aria-label={translate('صفحات المستخدمين', 'User pages')}"));
  assert.ok(page.includes('props.onPageChange(current => Math.min(props.totalUserPages, current + 1))'));
});

it('PostgreSQL directory search binds the same text parameter for each searchable field', () => {
  const identity = readFileSync('server/platform/identity/postgresRepository.ts', 'utf8');
  const start = identity.indexOf('const searchParameterIndex = params.length;');
  const end = identity.indexOf('const projection =', start);
  const search = identity.slice(start, end);
  assert.ok(start >= 0 && end > start, 'database-backed directory search must remain present');
  const searchMarker = ['POSITION(', String.fromCharCode(36), String.fromCharCode(36), '{searchParameterIndex} IN'].join('');
  assert.equal(search.split(searchMarker).length - 1, 3);
});
