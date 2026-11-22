import React from 'react';
import { platformApi } from '../services/api';
import { User, UserRole, Invitation } from '../types';
import { buildPlatformUrl } from '../router/platformRouter.ts';

type InstitutionUsersFilters = { search?: string; classroomId?: string; page?: number };

const optionalRoleField = (value: string) => value.trim() || undefined;

const studentRoleDetails = (newRole: UserRole, studentIdNumber: string, classroomId: string) => ({
  studentIdNumber: newRole === 'STUDENT' ? optionalRoleField(studentIdNumber) : undefined,
  classroomId: newRole === 'STUDENT' ? optionalRoleField(classroomId) : undefined,
});

const teacherRoleDetails = (newRole: UserRole, specialization: string) => ({
  teacherSpecialization: newRole === 'TEACHER' ? optionalRoleField(specialization) : undefined,
});

const buildInstitutionRoleDetails = (
  newRole: UserRole, studentIdNumber: string, specialization: string, classroomId: string,
) => ({
  ...studentRoleDetails(newRole, studentIdNumber, classroomId),
  ...teacherRoleDetails(newRole, specialization),
});

const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const cannotRemoveTarget = (
  target: User, requestedOrgId: string | undefined, user: { id?: string } | null | undefined,
  removingScope: string | null, requestedScope: string,
) => !requestedOrgId || target.organizationId !== requestedOrgId || target.id === user?.id
  || removingScope === requestedScope;

const setupDeliveryNotice = (delivery: string, t: (ar: string, en: string) => string) =>
  delivery === 'FAILED'
    ? t('تعذر إرسال الرابط. الحساب محفوظ ويمكنك إعادة المحاولة لاحقًا.', 'Link delivery failed. The account is saved; try again later.')
    : t('تم إرسال رابط إعداد الدخول إلى بريد صاحب الحساب.', 'Account setup link submitted for delivery.');

const provisioningNotice = (
  result: Awaited<ReturnType<typeof platformApi.createUser>>,
  t: (ar: string, en: string) => string,
) => {
  if ('status' in result.data && result.data.status === 'INVITED') {
    return t('أُنشئت دعوة للحساب الموجود. يمكنك مشاركة رابطها من قائمة الدعوات.', 'An invitation was created for the existing account. Share it from Invitations.');
  }
  if (result.setupDelivery === 'FAILED') {
    return t('تم إنشاء الحساب، لكن تعذر إرسال رابط إعداد الدخول. يمكنك إعادة إرساله من قائمة المستخدمين.', 'Account created but the setup link could not be sent. Resend it from Members.');
  }
  return t('تم إنشاء الحساب وإرسال رابط إعداد الدخول إلى صاحبه.', 'Account created; the setup link was submitted for delivery.');
};
type StringSetter = React.Dispatch<React.SetStateAction<string>>;
type NullableStringSetter = React.Dispatch<React.SetStateAction<string | null>>;

type UsersManagementActionsDependencies = {
  activeOrgId: string | undefined;
  activeOrgIdRef: React.MutableRefObject<string | undefined>;
  activeScope: string;
  activeScopeRef: React.MutableRefObject<string>;
  creatingScopeRef: React.MutableRefObject<string | null>;
  savingMembershipScopeRef: React.MutableRefObject<string | null>;
  removingScopeRef: React.MutableRefObject<string | null>;
  user: { id?: string } | null | undefined;
  newFullName: string;
  newEmail: string;
  newRole: UserRole;
  newStudentIdNumber: string;
  newSpecialization: string;
  newClassroomId: string;
  editingUser: User | null;
  resendingId: string | null;
  t: (ar: string, en: string) => string;
  loadData: (filters?: InstitutionUsersFilters) => Promise<void>;
  confirmAction: (message: string) => Promise<boolean>;
  setIsCreatingUser: React.Dispatch<React.SetStateAction<boolean>>;
  setSetupNotice: StringSetter;
  setIsAddUserOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNewFullName: StringSetter;
  setNewEmail: StringSetter;
  setNewStudentIdNumber: StringSetter;
  setNewSpecialization: StringSetter;
  setNewClassroomId: StringSetter;
  setNewRole: React.Dispatch<React.SetStateAction<UserRole>>;
  setIsSavingMembership: React.Dispatch<React.SetStateAction<boolean>>;
  setEditingUser: React.Dispatch<React.SetStateAction<User | null>>;
  setRemovingId: NullableStringSetter;
  setResendingId: NullableStringSetter;
  setCopiedInviteId: NullableStringSetter;
  setCopyError: NullableStringSetter;
};

export const useUsersManagementActions = (dependencies: UsersManagementActionsDependencies) => {
  const {
    activeOrgId, activeOrgIdRef, activeScope, activeScopeRef, creatingScopeRef,
    savingMembershipScopeRef, removingScopeRef, user, newFullName, newEmail, newRole,
    newStudentIdNumber, newSpecialization, newClassroomId, editingUser, resendingId, t,
    loadData, confirmAction, setIsCreatingUser, setSetupNotice, setIsAddUserOpen, setNewFullName,
    setNewEmail, setNewStudentIdNumber, setNewSpecialization, setNewClassroomId,
    setNewRole, setIsSavingMembership, setEditingUser, setRemovingId, setResendingId,
    setCopiedInviteId, setCopyError,
  } = dependencies;

const isCurrentOrganization = (requestedScope: string, requestedOrgId: string | undefined) =>
  requestedOrgId !== undefined && activeScopeRef.current === requestedScope && activeOrgIdRef.current === requestedOrgId;

const isConfirmedInstitution = (approved: boolean, requestedScope: string, requestedOrgId: string | undefined) =>
  approved && isCurrentOrganization(requestedScope, requestedOrgId);

const canExecuteRemoval = (approved: boolean, requestedScope: string, requestedOrgId: string | undefined) =>
  approved && isCurrentOrganization(requestedScope, requestedOrgId) && removingScopeRef.current !== requestedScope;

const invalidInvitation = (invitation: Invitation, requestedOrgId: string | undefined) =>
  !requestedOrgId || invitation.organizationId !== requestedOrgId;

const setNoticeForScope = (requestedScope: string, message: string) => {
  if (activeScopeRef.current === requestedScope) setSetupNotice(message);
};

const invalidSaveTarget = (target: User, requestedOrgId: string | undefined, requestedScope: string) =>
  !requestedOrgId || target.organizationId !== requestedOrgId || savingMembershipScopeRef.current === requestedScope;

const releaseSaving = (requestedScope: string) => {
  if (savingMembershipScopeRef.current === requestedScope) savingMembershipScopeRef.current = null;
  if (activeScopeRef.current === requestedScope) setIsSavingMembership(false);
};

const invalidCopyTarget = (invite: Invitation, activeOrgId: string | undefined) =>
  !activeOrgId || invite.organizationId !== activeOrgId;

const reportCopiedInvitation = (invite: Invitation, requestedScope: string) => {
  if (activeScopeRef.current !== requestedScope) return;
  setCopiedInviteId(invite.id);
  setTimeout(() => {
    if (activeScopeRef.current === requestedScope) {
      setCopiedInviteId(current => current === invite.id ? null : current);
    }
  }, 2500);
};

const reportCopyFailure = (requestedScope: string) => {
  if (activeScopeRef.current === requestedScope) {
    setCopyError(t('تعذر النسخ التلقائي. افتح «عرض رابط الدعوة والرمز السري» ثم انسخ الرابط يدويًا.', 'Automatic copy failed. Reveal the invitation link and copy it manually.'));
  }
};

const releaseCreation = (requestedScope: string) => {
  if (creatingScopeRef.current === requestedScope) creatingScopeRef.current = null;
  if (activeScopeRef.current === requestedScope) setIsCreatingUser(false);
};

const releaseRemoval = (requestedScope: string) => {
  if (removingScopeRef.current === requestedScope) removingScopeRef.current = null;
  if (activeScopeRef.current === requestedScope) setRemovingId(null);
};

const releaseResend = (requestedScope: string) => {
  if (activeScopeRef.current === requestedScope) setResendingId(null);
};

const handleCreateUser = async (e: React.FormEvent) => {
  e.preventDefault();
  const requestedOrgId = activeOrgIdRef.current;
  const requestedScope = activeScopeRef.current;
  if (!requestedOrgId || creatingScopeRef.current === requestedScope) return;
  creatingScopeRef.current = requestedScope;
  setIsCreatingUser(true);
  try {
    const details = buildInstitutionRoleDetails(newRole, newStudentIdNumber, newSpecialization, newClassroomId);
    const result = await platformApi.createUser({
      fullName: newFullName,
      email: newEmail,
      role: newRole,
      studentIdNumber: details.studentIdNumber,
      teacherSpecialization: details.teacherSpecialization,
      classroomId: details.classroomId,
    });
    if (activeScopeRef.current !== requestedScope) return;
    setSetupNotice(provisioningNotice(result, t));
    setIsAddUserOpen(false);
    setNewFullName('');
    setNewEmail('');
    setNewStudentIdNumber('');
    setNewSpecialization('');
    setNewClassroomId('');
    setNewRole('STUDENT');
    loadData();
  } catch (err: unknown) {
    setNoticeForScope(requestedScope, errorText(err, t('فشل إضافة المستخدم', 'Could not add member')));
  } finally {
    releaseCreation(requestedScope);
  }
};

const handleSaveMembership = async (updates: Partial<User>) => {
  const requestedScope = activeScopeRef.current;
  const requestedOrgId = activeOrgIdRef.current;
  const target = editingUser;
  if (!target || invalidSaveTarget(target, requestedOrgId, requestedScope)) return;
  savingMembershipScopeRef.current = requestedScope;
  setIsSavingMembership(true);
  try {
    await platformApi.updateUser(target.id, updates);
    if (activeScopeRef.current !== requestedScope) return;
    setEditingUser(null);
    setSetupNotice(t('تم تحديث بيانات العضوية في المؤسسة الحالية.', 'Membership details updated in this organization.'));
    loadData();
  } catch (error: unknown) {
    setNoticeForScope(requestedScope, errorText(error, t('تعذر تحديث العضوية', 'Could not update membership')));
  } finally {
    releaseSaving(requestedScope);
  }
};

const handleDeleteUser = async (target: User) => {
  const requestedOrgId = activeOrgIdRef.current;
  const requestedScope = activeScopeRef.current;
  if (cannotRemoveTarget(target, requestedOrgId, user, removingScopeRef.current, requestedScope)) return;

  const approved = await confirmAction(t(`إزالة عضوية (${target.fullName}) من المؤسسة الحالية؟ سيظل حسابه العالمي وعضوياته في المؤسسات الأخرى محفوظة.`, `Remove ${target.fullName} from this organization? Their global account remains intact.`));
  if (!canExecuteRemoval(approved, requestedScope, requestedOrgId)) return;

  removingScopeRef.current = requestedScope;
  setRemovingId(target.id);
  try {
    await platformApi.deleteUser(target.id);
    if (!isCurrentOrganization(requestedScope, requestedOrgId)) return;
    setSetupNotice(t('تمت إزالة العضوية من المؤسسة الحالية دون حذف الهوية العالمية.', 'Institution membership removed; the global account remains intact.'));
    loadData();
  } catch (error: unknown) {
    setNoticeForScope(requestedScope, errorText(error, t('تعذر إزالة العضوية', 'Could not remove membership')));
  } finally {
    releaseRemoval(requestedScope);
  }
};

const handleResendSetup = async (id: string) => {
  const requestedOrgId = activeOrgIdRef.current;
  const requestedScope = activeScopeRef.current;
  if (!requestedOrgId || resendingId) return;
  setResendingId(id);
  setSetupNotice('');
  try {
    const result = await platformApi.resendAccountSetup(id);
    if (activeScopeRef.current !== requestedScope) return;
    setSetupNotice(setupDeliveryNotice(result.data.delivery, t));
    await loadData();
  } catch (error: unknown) {
    setNoticeForScope(requestedScope, errorText(error, t('تعذر إرسال رابط إعداد الدخول', 'Could not send account setup link')));
  } finally {
    releaseResend(requestedScope);
  }
};

const handleRevokeInvitation = async (invitation: Invitation) => {
  const requestedOrgId = activeOrgIdRef.current;
  const requestedScope = activeScopeRef.current;
  if (invalidInvitation(invitation, requestedOrgId)) return;
  const approved = await confirmAction(t(`هل أنت متأكد من إلغاء دعوة (${invitation.email})؟`, `Revoke the invitation for ${invitation.email}?`));
  if (!isConfirmedInstitution(approved, requestedScope, requestedOrgId)) return;
  try {
    await platformApi.revokeInvitation(invitation.id);
    if (activeScopeRef.current === requestedScope) loadData();
  } catch (error: unknown) {
    setNoticeForScope(requestedScope, errorText(error, t('فشل إلغاء الدعوة', 'Could not revoke invitation')));
  }
};

const handleCopyInviteLink = async (invite: Invitation) => {
  if (invalidCopyTarget(invite, activeOrgId)) return;
  const requestedScope = activeScope;
  const fullUrl = `${window.location.origin}${buildPlatformUrl('accept-invite', { query: { code: invite.inviteCode } })}`;
  setCopyError(null);
  setCopiedInviteId(null);
  try {
    if (!navigator.clipboard?.writeText) throw new Error('CLIPBOARD_UNAVAILABLE');
    await navigator.clipboard.writeText(fullUrl);
    reportCopiedInvitation(invite, requestedScope);
  } catch {
    reportCopyFailure(requestedScope);
  }
};


  return {
    handleCreateUser,
    handleSaveMembership,
    handleDeleteUser,
    handleResendSetup,
    handleRevokeInvitation,
    handleCopyInviteLink,
  };
};
