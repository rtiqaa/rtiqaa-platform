import React, { useState } from 'react';
import type { User, UserRole } from '../../types';
import type { PlatformLocale } from '../usePlatformLocale.ts';
import { Modal } from '../Modal';
import { institutionRoleLabel } from './InstitutionUsersDirectory';

interface MembershipEditModalProps {
  user: User;
  locale: PlatformLocale;
  currentUserId?: string;
  isBusy: boolean;
  onClose: () => void;
  onSave: (updates: Partial<User>) => void | Promise<void>;
}

type MembershipDraft = {
  user: User;
  targetRole: UserRole;
  studentIdNumber: string;
  teacherSpecialization: string;
  isActive: boolean;
  canEditRole: boolean;
  canEditAccess: boolean;
  canEditMetadata: boolean;
};

/** Pure, isolated membership field selection. Never include global identity attributes. */
const roleDelta = ({ user, targetRole, canEditRole }: MembershipDraft): Partial<User> => {
  const updates: Partial<User> = {};
  if (canEditRole && targetRole !== user.role) updates.role = targetRole;
  return updates;
};

const studentDelta = ({ user, targetRole, studentIdNumber, canEditMetadata }: MembershipDraft): Partial<User> => {
  const updates: Partial<User> = {};
  if (canEditMetadata && targetRole === 'STUDENT' && studentIdNumber.trim() !== (user.studentIdNumber || '')) {
    updates.studentIdNumber = studentIdNumber.trim();
  }
  return updates;
};

const teacherDelta = ({ user, targetRole, teacherSpecialization, canEditMetadata }: MembershipDraft): Partial<User> => {
  const updates: Partial<User> = {};
  if (canEditMetadata && targetRole === 'TEACHER' && teacherSpecialization.trim() !== (user.teacherSpecialization || '')) {
    updates.teacherSpecialization = teacherSpecialization.trim();
  }
  return updates;
};

const accessDelta = ({ user, isActive, canEditAccess }: MembershipDraft): Partial<User> => {
  const updates: Partial<User> = {};
  if (canEditAccess && isActive !== (user.membershipStatus === 'ACTIVE')) updates.isActive = isActive;
  return updates;
};

export const buildMembershipUpdates = (draft: MembershipDraft): Partial<User> => ({
  ...roleDelta(draft),
  ...studentDelta(draft),
  ...teacherDelta(draft),
  ...accessDelta(draft),
});

const MembershipRoleSelector = ({
  targetRole, setTargetRole, locale,
}: { targetRole: UserRole; setTargetRole: (role: UserRole) => void; locale: PlatformLocale }) => (
  <div>
    <label htmlFor="membership-role" className="mb-1 block text-xs font-semibold text-slate-300">{locale === 'en' ? 'Organization role' : 'الدور في المؤسسة'}</label>
    <select id="membership-role" value={targetRole} onChange={event => setTargetRole(event.target.value as UserRole)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-slate-200">
      {(['STUDENT', 'TEACHER', 'PARENT', 'ORG_ADMIN'] as UserRole[]).map(role => (
        <option key={role} value={role}>{institutionRoleLabel(role, locale)}</option>
      ))}
    </select>
    <p className="mt-2 text-xs text-slate-400">{locale === 'en'
      ? 'Changes that conflict with student records, guardian links or teaching assignments are rejected. Complete those changes in their owning modules first.'
      : 'سيُرفض التغيير إذا تعارض مع سجل طالب أو روابط ولي الأمر أو تكليفات المعلم؛ أكمل التغيير من الوحدة المالكة للسجل أولًا.'}</p>
  </div>
);

const MembershipStudentField = ({
  locale, value, onChange,
}: { locale: PlatformLocale; value: string; onChange: (value: string) => void }) => (
  <div>
    <label htmlFor="membership-student-id" className="mb-1 block text-xs font-semibold text-slate-300">{locale === 'en' ? 'Membership student ID' : 'الرقم الأكاديمي في العضوية'}</label>
    <input id="membership-student-id" type="text" value={value} onChange={event => onChange(event.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-slate-200" />
    <p className="mt-2 text-xs text-slate-400">{locale === 'en' ? 'Registration, placement and academic year changes belong in Student Information (SIS).' : 'التسجيل وتغيير الشعبة والسنة الدراسية يتم من شؤون الطلاب (SIS) حفاظًا على اتساق السجل الأكاديمي.'}</p>
  </div>
);

const MembershipTeacherField = ({
  locale, value, onChange,
}: { locale: PlatformLocale; value: string; onChange: (value: string) => void }) => (
  <div>
    <label htmlFor="membership-teacher-specialization" className="mb-1 block text-xs font-semibold text-slate-300">{locale === 'en' ? 'Academic specialization' : 'التخصص الأكاديمي'}</label>
    <input id="membership-teacher-specialization" type="text" value={value} onChange={event => onChange(event.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-slate-200" />
    <p className="mt-2 text-xs text-slate-400">{locale === 'en' ? 'Teaching assignments are managed in the academic structure, not here.' : 'تكليف المقررات والشعب يتم من الهيكل الأكاديمي، وليس بتغيير هذا النص.'}</p>
  </div>
);

const MembershipAccessField = ({
  locale, isActive, onChange,
}: { locale: PlatformLocale; isActive: boolean; onChange: (value: boolean) => void }) => (
  <label className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200">
    <input type="checkbox" checked={isActive} onChange={event => onChange(event.target.checked)} />
    <span>{isActive ? (locale === 'en' ? 'Allow organization access' : 'السماح بالوصول المؤسسي') : (locale === 'en' ? 'Suspend organization access' : 'تعليق الوصول المؤسسي')}</span>
  </label>
);

const MEMBERSHIP_WARNINGS = {
  en: {
    approval: 'This membership awaits invitation acceptance or approval and cannot be activated here.',
    global: 'The global account is disabled; institution administrators cannot reactivate it.',
  },
  ar: {
    approval: 'هذه العضوية لم تُعتمد بعد؛ يجب إتمام مسار الدعوة أو الموافقة، وليس تفعيلها من هذه النافذة.',
    global: 'الحساب العالمي معطل، ولا تسمح صلاحيات المؤسسة بإعادة تنشيطه.',
  },
};

const PendingMembershipWarning = ({ user, locale, canEditAccess }: {
  user: User; locale: PlatformLocale; canEditAccess: boolean;
}) => {
  if (canEditAccess) return null;
  if (!['PENDING', 'PENDING_APPROVAL', 'INVITED'].includes(user.membershipStatus || '')) return null;
  return <p className="text-xs text-amber-300">{MEMBERSHIP_WARNINGS[locale].approval}</p>;
};

const GlobalAccountWarning = ({ user, locale }: { user: User; locale: PlatformLocale }) => {
  if (user.globalAccountActive !== false) return null;
  return <p className="text-xs text-amber-300">{MEMBERSHIP_WARNINGS[locale].global}</p>;
};

const MembershipStatusWarnings = (props: { user: User; locale: PlatformLocale; canEditAccess: boolean }) => (
  <>
    <PendingMembershipWarning {...props} />
    <GlobalAccountWarning user={props.user} locale={props.locale} />
  </>
);

const EDIT_COPY = {
  en: {
    title: 'Edit membership details',
    currentRole: 'Current role:',
    note: 'Global identity and verified email belong to the account owner. Role changes are checked against academic records and linked relationships; complete any required transfer in SIS or the academic structure first.',
    cancel: 'Cancel',
    save: 'Save changes',
    saving: 'Saving...',
  },
  ar: {
    title: 'تعديل بيانات العضوية',
    currentRole: 'الدور الحالي:',
    note: 'لا يمكن تعديل الهوية العالمية أو بريد صاحب الحساب هنا. يُراجع تغيير الدور مقابل السجلات الأكاديمية والروابط؛ أكمل أي نقل مطلوب من شؤون الطلاب أو الهيكل الأكاديمي أولًا. وقد تمنع حالة الحساب العالمي التعديل.',
    cancel: 'إلغاء',
    save: 'حفظ التغييرات',
    saving: 'جاري الحفظ...',
  },
};

const RoleFieldIf = (props: {
  enabled: boolean; role: UserRole; setRole: (role: UserRole) => void; locale: PlatformLocale;
}) => {
  if (!props.enabled) return null;
  return <MembershipRoleSelector targetRole={props.role} setTargetRole={props.setRole} locale={props.locale} />;
};

const StudentFieldIf = (props: {
  enabled: boolean; role: UserRole; locale: PlatformLocale; value: string; onChange: (value: string) => void;
}) => {
  if (!props.enabled || props.role !== 'STUDENT') return null;
  return <MembershipStudentField locale={props.locale} value={props.value} onChange={props.onChange} />;
};

const TeacherFieldIf = (props: {
  enabled: boolean; role: UserRole; locale: PlatformLocale; value: string; onChange: (value: string) => void;
}) => {
  if (!props.enabled || props.role !== 'TEACHER') return null;
  return <MembershipTeacherField locale={props.locale} value={props.value} onChange={props.onChange} />;
};

const AccessFieldIf = (props: {
  enabled: boolean; locale: PlatformLocale; value: boolean; onChange: (value: boolean) => void;
}) => {
  if (!props.enabled) return null;
  return <MembershipAccessField locale={props.locale} isActive={props.value} onChange={props.onChange} />;
};

type EditorFormProps = {
  user: User;
  locale: PlatformLocale;
  isBusy: boolean;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
  targetRole: UserRole;
  setTargetRole: (role: UserRole) => void;
  studentIdNumber: string;
  setStudentIdNumber: (value: string) => void;
  teacherSpecialization: string;
  setTeacherSpecialization: (value: string) => void;
  isActive: boolean;
  setIsActive: (value: boolean) => void;
  canEditRole: boolean;
  canEditAccess: boolean;
  canEditMetadata: boolean;
};

const MembershipEditorForm: React.FC<EditorFormProps> = ({
  user, locale, isBusy, onClose, onSubmit, targetRole, setTargetRole,
  studentIdNumber, setStudentIdNumber, teacherSpecialization, setTeacherSpecialization,
  isActive, setIsActive, canEditRole, canEditAccess, canEditMetadata,
}) => {
  const copy = EDIT_COPY[locale];
  return (
    <form onSubmit={onSubmit} className="space-y-4 text-sm">
      <div className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-slate-300">
        <p className="font-bold text-white">{user.fullName}</p>
        <p className="mt-1 break-all text-xs" dir="auto">{user.email}</p>
        <p className="mt-2 text-xs">{copy.currentRole} {institutionRoleLabel(user.role, locale)}</p>
      </div>
      <RoleFieldIf enabled={canEditRole} role={targetRole} setRole={setTargetRole} locale={locale} />
      <StudentFieldIf enabled={canEditMetadata} role={targetRole} locale={locale} value={studentIdNumber} onChange={setStudentIdNumber} />
      <TeacherFieldIf enabled={canEditMetadata} role={targetRole} locale={locale} value={teacherSpecialization} onChange={setTeacherSpecialization} />
      <AccessFieldIf enabled={canEditAccess} locale={locale} value={isActive} onChange={setIsActive} />
      <MembershipStatusWarnings user={user} locale={locale} canEditAccess={canEditAccess} />
      <p className="text-xs text-slate-400">{copy.note}</p>
      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-800 pt-4">
        <button type="button" disabled={isBusy} onClick={onClose} className="rounded-xl border border-slate-700 px-4 py-2 text-slate-200">{copy.cancel}</button>
        <button type="submit" disabled={isBusy || !canEditMetadata} className="rounded-xl bg-emerald-500 px-4 py-2 font-bold text-slate-950 disabled:opacity-50">{isBusy ? copy.saving : copy.save}</button>
      </div>
    </form>
  );
};

const membershipText = (value?: string) => value || '';

const isMembershipStateEditable = (user: User) =>
  (user.membershipStatus === 'ACTIVE' || user.membershipStatus === 'SUSPENDED')
  && user.globalAccountActive !== false;

const mayToggleMembershipAccess = (currentRole: UserRole, targetRole: UserRole) =>
  currentRole !== 'ORG_ADMIN' && currentRole !== 'SUPER_ADMIN' && targetRole !== 'ORG_ADMIN';

/** Institutional membership only. Academic records and global identity belong to their owning modules. */
export const MembershipEditModal: React.FC<MembershipEditModalProps> = ({
  user, locale, currentUserId, isBusy, onClose, onSave,
}) => {
  const [targetRole, setTargetRole] = useState<UserRole>(user.role);
  const [studentIdNumber, setStudentIdNumber] = useState(membershipText(user.studentIdNumber));
  const [teacherSpecialization, setTeacherSpecialization] = useState(membershipText(user.teacherSpecialization));
  const [isActive, setIsActive] = useState(user.membershipStatus === 'ACTIVE');
  const isOwnMembership = user.id === currentUserId;
  const canEditMetadata = !isOwnMembership && isMembershipStateEditable(user);
  const canEditRole = canEditMetadata && ['STUDENT', 'TEACHER', 'ORG_ADMIN', 'PARENT'].includes(user.role);
  const canEditAccess = canEditMetadata && mayToggleMembershipAccess(user.role, targetRole);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const updates = buildMembershipUpdates({ user, targetRole, studentIdNumber, teacherSpecialization, isActive, canEditRole, canEditAccess, canEditMetadata });
    if (Object.keys(updates).length === 0) {
      onClose();
      return;
    }
    onSave(updates);
  };

  return (
    <Modal isOpen isBusy={isBusy} onClose={onClose} title={EDIT_COPY[locale].title} maxWidth="lg">
      <MembershipEditorForm
        user={user} locale={locale} isBusy={isBusy} onClose={onClose} onSubmit={handleSubmit}
        targetRole={targetRole} setTargetRole={setTargetRole}
        studentIdNumber={studentIdNumber} setStudentIdNumber={setStudentIdNumber}
        teacherSpecialization={teacherSpecialization} setTeacherSpecialization={setTeacherSpecialization}
        isActive={isActive} setIsActive={setIsActive}
        canEditMetadata={canEditMetadata} canEditRole={canEditRole} canEditAccess={canEditAccess}
      />
    </Modal>
  );
};
