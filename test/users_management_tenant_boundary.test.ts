import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = () => readFileSync('src/platform/pages/UsersManagementPage.tsx', 'utf8')
  + readFileSync('src/platform/pages/useUsersManagementActions.ts', 'utf8');

it('institution member and invitation tables are bound to the active tenant', () => {
  const ui = source();
  assert.match(ui, /activeContext\?\.type === 'ORGANIZATION'/);
  assert.match(ui, /activeScopeRef\.current === requestedScope/);
  assert.match(ui, /requestId === loadSequence\.current/);
  assert.match(ui, /if \(!isCurrent\(\)\) return/);
  assert.match(ui, /invitation\.organizationId === organizationId/);
  assert.match(ui, /member\.organizationId === input\.organizationId/);
  assert.match(ui, /await loadInstitutionInvitations\(requestedOrgId, isCurrent\)/);
  assert.match(ui, /await loadInstitutionUsers\(requestedOrgId, isCurrent, filters\)/);
  assert.match(ui, /props\.displayScope !== props\.activeScope \|\| props\.isLoading/);
  assert.match(ui, /return \(\) => \{ loadSequence\.current \+= 1; \}/);
});

it('copy invitation is scoped to the selected organization and acknowledges only successful clipboard writes', () => {
  const ui = source();
  assert.match(ui, /invite\.organizationId !== activeOrgId/);
  assert.match(ui, /buildPlatformUrl\('accept-invite', \{ query: \{ code: invite\.inviteCode \} \}\)/);
  assert.match(ui, /await navigator\.clipboard\.writeText\(fullUrl\);/);
  assert.match(ui, /if \(activeScopeRef\.current !== requestedScope\) return;/);
  assert.match(ui, /setCopiedInviteId\(invite\.id\)/);
  assert.match(ui, /role="alert"/);
  assert.match(ui, /تعذر النسخ التلقائي/);
});

it('tenant mutations do not repaint the current institution after switching accounts or organizations', () => {
  const ui = source();
  for (const operation of ['createUser', 'deleteUser', 'resendAccountSetup', 'revokeInvitation']) {
    assert.match(ui, new RegExp('await platformApi\\.' + operation + '\\('),
      operation + ' must remain backed by the actual server API');
  }
  assert.match(ui, /const requestedOrgId = activeOrgIdRef\.current/);
  assert.match(ui, /if \(activeScopeRef\.current !== requestedScope\) return/);
  assert.match(ui, /if \(activeScopeRef\.current === requestedScope\) loadData\(\)/);
  assert.match(ui, /if \(activeScopeRef\.current === requestedScope\) setResendingId\(null\)/);
});

it('tenant member rows have an explicit organizationId from the authorized API response', () => {
  const usersRoute = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const start = usersRoute.indexOf("userRouter.get('/', requireRoles");
  const end = usersRoute.indexOf('// POST /api/v1/users', start);
  const handler = usersRoute.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(handler, /identity\.getUsersByOrg\(organization\.id, role\)/);
  assert.match(handler, /toInstitutionUserSummary\(u, organization\.id\)/);
  const management = source();
  assert.match(management, /member\.organizationId === input\.organizationId/);
  assert.match(management, /await loadInstitutionUsers\(requestedOrgId, isCurrent, filters\)/);
  assert.match(management, /setResendingId\(null\)/);
  assert.match(management, /setIsInviteModalOpen\(false\)/);
});

it('user and invitation lists remain available when supplemental classroom lookup fails', () => {
  const ui = source();
  assert.match(ui, /platformApi\.getInvitations\(\),\s*platformApi\.getClassrooms\(\)\.catch\(\(\) => null\)/);
  assert.match(ui, /const buildInstitutionUsersQuery = \(/);
  assert.match(ui, /platformApi\.getUsers\(buildInstitutionUsersQuery\(activeTab, filters, selectedClassroom, search, usersPage\)\)/);
  assert.match(ui, /platformApi\.getClassrooms\(\)\.catch\(\(\) => null\)/);
  assert.match(ui, /setClassrooms\(classRes\?\.data \|\| \[\]\)/);
  assert.match(ui, /if \(!classRes\) setClassroomWarning/);
  assert.match(ui, /\{classroomWarning && <p role="status"/);
});

it('user management invalidates prior-account loads even when the institution ID is unchanged', () => {
  const ui = source();
  assert.match(ui, /const activeScope = `\$\{user\?\.id \|\| ''\}:\$\{activeOrgId \|\| ''\}`/);
  assert.match(ui, /activeScopeRef\.current === requestedScope/);
  assert.match(ui, /if \(displayScope !== activeScope\)/);
  assert.match(ui, /\[activeTab, selectedClassroom, usersPage, activeOrgId, user\?\.id\]/);
  assert.match(ui, /props\.displayScope !== props\.activeScope \|\| props\.isLoading/);
});

it('institution users router rejects personal and global contexts before role handlers', () => {
  const routes = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.match(routes, /import \{ requireAuth, requireOrg, requireRoles \} from '\.\.\/auth\.ts'/);
  assert.match(routes, /userRouter\.use\(requireAuth, requireOrg\)/);
  assert.match(routes, /identity\.getUsersByOrg\(organization\.id, role\)/);
});

it('the large user-creation form is extracted without losing the existing handlers or tenant reset', () => {
  const sourceFile = source();
  const modal = readFileSync('src/platform/components/users/UserCreationModal.tsx', 'utf8');
  assert.match(sourceFile, /<UserCreationModal\s+key=\{activeScope\}/);
  assert.match(sourceFile, /onSubmit=\{handleCreateUser\}/);
  assert.match(sourceFile, /setNewStudentIdNumber=\{setNewStudentIdNumber\}/);
  assert.match(modal, /<Modal isOpen=\{isOpen\} isBusy=\{isBusy\} onClose=\{onClose\}/);
  assert.match(modal, /newRole === 'STUDENT'/);
  assert.match(modal, /newRole === 'TEACHER'/);
  assert.match(modal, /onSubmit=\{onSubmit\}/);
  assert.doesNotMatch(sourceFile, /<Modal isOpen=\{isAddUserOpen\}/);
});

it('all user-management mutations reject obsolete account responses and reset tenant filters', () => {
  const ui = source();
  assert.match(ui, /const requestedScope = activeScopeRef\.current/);
  assert.match(ui, /if \(activeScopeRef\.current !== requestedScope\) return/);
  assert.match(ui, /loadData\(displayScope !== activeScope \? \{ search: '', classroomId: '', page: 1 \} : undefined\)/);
  assert.match(ui, /<InviteUserModal\s+key=\{activeScope\}/);
  assert.match(ui, /<CsvImportModal\s+key=\{activeScope\}/);
});

it('other institutional user-creation paths reuse the pending-invite policy', () => {
  const users = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  const provisioning = readFileSync('server/platform/routes/institutionAccountProvisioning.ts', 'utf8');
  const csv = readFileSync('server/platform/routes/csvImportRoutes.ts', 'utf8');
  assert.match(users, /provisionInstitutionAccount\(/);
  assert.match(provisioning, /identity\.getPendingInvitationsByEmail\(email\)/);
  assert.match(provisioning, /INVITATION_ALREADY_PENDING/);
  assert.match(users, /INVITATION_ALREADY_PENDING/);
  assert.match(csv, /identity\.getPendingInvitationsByEmail\(email\)/);
  assert.match(csv, /pending\.some\(invitation => invitation\.organizationId === organizationId\)/);
});

it('obsolete tenant callbacks return before invalidating the active tenant load', () => {
  const ui = source();
  const loadStart = ui.indexOf('const loadData = async');
  const nextFunction = ui.indexOf('useEffect(() =>', loadStart);
  const loadData = ui.slice(loadStart, nextFunction);
  const scopeGuard = loadData.indexOf('if (activeScopeRef.current !== requestedScope) return;');
  assert.ok(scopeGuard >= 0);
  assert.ok(scopeGuard < loadData.indexOf('++loadSequence.current'));
  assert.ok(scopeGuard < loadData.indexOf('setIsLoading(true)'));
});

it('duplicate clicks do not issue a second manual account-creation request', () => {
  const ui = source();
  const form = readFileSync('src/platform/components/users/UserCreationModal.tsx', 'utf8');
  assert.match(ui, /creatingScopeRef\.current === requestedScope\) return/);
  assert.match(ui, /creatingScopeRef\.current = requestedScope/);
  assert.match(ui, /if \(creatingScopeRef\.current === requestedScope\) creatingScopeRef\.current = null/);
  assert.match(ui, /isBusy=\{isCreatingUser\}/);
  assert.match(form, /type="submit"\s+disabled=\{isBusy\}/);
  assert.match(form, /<Modal isOpen=\{isOpen\} isBusy=\{isBusy\}/);
});

it('institution registration does not falsely suggest unverified phone numbers were saved', () => {
  const sourceFile = source();
  const modal = readFileSync('src/platform/components/users/UserCreationModal.tsx', 'utf8');
  const usersRoute = readFileSync('server/platform/routes/userRoutes.ts', 'utf8');
  assert.doesNotMatch(sourceFile, /phone: newPhone/);
  assert.doesNotMatch(modal, /value=\{newPhone\}/);
  assert.match(modal, /يمكن لصاحب الحساب ربطه بعد التحقق منه/);
  assert.doesNotMatch(usersRoute, /const \{ email, fullName, role, phone,/);
});


it('destructive actions recheck tenant ownership after confirmation resolves', () => {
  const actions = readFileSync('src/platform/pages/useUsersManagementActions.ts', 'utf8');
  const modal = readFileSync('src/platform/pages/useInstitutionActionConfirmation.tsx', 'utf8');
  assert.match(actions, /const approved = await confirmAction/);
  assert.match(actions, /requestedOrgId !== undefined && activeScopeRef\.current === requestedScope && activeOrgIdRef\.current === requestedOrgId/);
  assert.match(actions, /canExecuteRemoval\(approved, requestedScope, requestedOrgId\)/);
  assert.match(actions, /invalidInvitation\(invitation, requestedOrgId\)/);
  assert.match(actions, /invitation\.organizationId !== requestedOrgId/);
  assert.match(actions, /await platformApi\.deleteUser\(target\.id\)/);
  assert.match(actions, /await platformApi\.revokeInvitation\(invitation\.id\)/);
  assert.match(modal, /pendingRef\.current\?\.\(false\)/);
  assert.match(modal, /\}, \[scope\]\)/);
});
