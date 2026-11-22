import React from 'react';
import { Pencil, UserMinus } from 'lucide-react';
import type { Classroom, User, UserRole } from '../../types';
import type { PlatformLocale } from '../usePlatformLocale.ts';
import { Badge } from '../Badge';
import { CredentialReadiness } from '../CredentialReadiness';

interface InstitutionUsersDirectoryProps {
  users: User[];
  locale: PlatformLocale;
  classrooms: Classroom[];
  currentUserId?: string;
  resendingId: string | null;
  removingId: string | null;
  onEdit: (user: User) => void;
  onRemove: (user: User) => void;
  onResendSetup: (id: string) => void;
}

export const institutionRoleLabel = (role: UserRole, locale: PlatformLocale = 'ar'): string => {
  const en = locale === 'en';
  switch (role) {
    case 'STUDENT': return en ? 'Student' : 'طالب';
    case 'TEACHER': return en ? 'Teacher' : 'معلم';
    case 'ORG_ADMIN': return en ? 'Organization administrator' : 'مسؤول المؤسسة';
    case 'PARENT': return en ? 'Guardian' : 'ولي أمر';
    case 'SUPER_ADMIN': return en ? 'Platform administrator' : 'مسؤول المنصة';
    case 'PENDING': return en ? 'Pending member' : 'عضوية معلقة';
    case 'GUEST': return en ? 'Guest' : 'ضيف';
    default: return en ? 'Organization member' : 'عضو المؤسسة';
  }
};

const roleBadgeVariant = (role: UserRole): 'amber' | 'emerald' | 'blue' => {
  if (role === 'ORG_ADMIN' || role === 'SUPER_ADMIN') return 'amber';
  if (role === 'TEACHER') return 'emerald';
  return 'blue';
};

const institutionMemberDetail = (user: User, classrooms: Classroom[], locale: PlatformLocale): string => {
  const en = locale === 'en';
  if (user.role === 'STUDENT') {
    if (!user.classroomId) return (en ? 'No section assigned' : 'لم تُعيَّن شعبة');
    return classrooms.find(classroom => classroom.id === user.classroomId)?.name || (en ? 'Section unavailable' : 'شعبة غير متاحة');
  }
  if (user.role === 'TEACHER') return user.teacherSpecialization || (en ? 'Specialization not set' : 'التخصص غير محدد');
  if (user.role === 'PARENT') return (en ? 'Guardian membership' : 'ولي أمر بالمؤسسة');
  return (en ? 'Institutional membership' : 'عضوية مؤسسية');
};

const memberActionLabels = {
  en: {
    editAria: 'Edit membership of ',
    edit: 'Edit membership',
    removeAriaPrefix: 'Remove membership of ',
    removeAriaSuffix: '',
    titles: ['Only this membership is removed; the universal account remains', 'Cannot remove your own membership'],
    removeLabels: ['Remove from organization', 'Removing…'],
  },
  ar: {
    editAria: 'تعديل عضوية ',
    edit: 'تعديل العضوية',
    removeAriaPrefix: 'إزالة عضوية ',
    removeAriaSuffix: ' من المؤسسة',
    titles: ['إزالة العضوية فقط؛ تبقى الهوية العالمية', 'لا يمكن إزالة عضويتك من هنا'],
    removeLabels: ['إزالة من المؤسسة', 'جاري الإزالة...'],
  },
};
const isEditableMembership = (user: User, currentUserId?: string) =>
  user.id !== currentUserId
  && user.globalAccountActive !== false
  && ['STUDENT', 'TEACHER', 'ORG_ADMIN', 'PARENT'].includes(user.role)
  && ['ACTIVE', 'SUSPENDED'].includes(user.membershipStatus || '');

const MemberActions = ({
  user, locale, currentUserId, removingId, onEdit, onRemove,
}: Pick<InstitutionUsersDirectoryProps, 'locale' | 'currentUserId' | 'removingId' | 'onEdit' | 'onRemove'> & { user: User }) => {
  const labels = memberActionLabels[locale === 'en' ? 'en' : 'ar'];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {isEditableMembership(user, currentUserId) && <button
        type="button"
        onClick={() => onEdit(user)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:border-emerald-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        aria-label={labels.editAria + user.fullName}
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
        {labels.edit}
      </button>}
      <button
        type="button"
        onClick={() => onRemove(user)}
        disabled={removingId !== null || user.id === currentUserId}
        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-800/50 px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400"
        aria-label={labels.removeAriaPrefix + user.fullName + labels.removeAriaSuffix}
        title={labels.titles[Number(user.id === currentUserId)]}
      >
        <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
        {labels.removeLabels[Number(removingId === user.id)]}
      </button>
    </div>
  );
};

const membershipStateLabel = (user: User, locale: PlatformLocale): string => {
  const en = locale === 'en';
  switch (user.membershipStatus) {
    case 'ACTIVE': return user.globalAccountActive === false ? (en ? 'Membership active; global account disabled' : 'العضوية نشطة، الحساب العالمي معطل') : (en ? 'Membership active' : 'عضوية نشطة');
    case 'SUSPENDED': return en ? 'Membership suspended' : 'العضوية موقوفة';
    case 'PENDING_APPROVAL': return en ? 'Awaiting organization approval' : 'بانتظار موافقة المؤسسة';
    case 'PENDING': return en ? 'Membership pending' : 'عضوية قيد الانتظار';
    case 'INVITED': return en ? 'Invitation pending' : 'دعوة عضوية معلقة';
    default: return user.isActive ? (en ? 'Access active' : 'الوصول مفعل') : (en ? 'Access inactive' : 'الوصول غير فعال');
  }
};

const AccessStatus = ({ user, locale }: { user: User; locale: PlatformLocale }) => (
  <span className={user.isActive ? 'text-emerald-300' : 'text-amber-300'} role="status">
    {membershipStateLabel(user, locale)}
  </span>
);

/** Separate mobile cards from the wide desktop directory; never expose internal identity IDs by default. */
export const InstitutionUsersDirectory: React.FC<InstitutionUsersDirectoryProps> = ({
  users, locale, classrooms, currentUserId, resendingId, removingId, onEdit, onRemove, onResendSetup,
}) => (
  <div className="space-y-3">
    <div className="grid grid-cols-1 gap-3 md:hidden" aria-label={locale === 'en' ? 'Organization members' : 'أعضاء المؤسسة'}>
      {users.map(user => (
        <article key={user.id} className="min-w-0 space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-words font-bold text-white">{user.fullName}</h3>
              <p dir="auto" className="mt-1 break-all text-xs text-slate-400">{user.email}</p>
            </div>
            <Badge variant={roleBadgeVariant(user.role)}>{institutionRoleLabel(user.role, locale)}</Badge>
          </div>
          <div className="grid grid-cols-1 gap-1 text-xs text-slate-300">
            <p>{institutionMemberDetail(user, classrooms, locale)}</p>
            {user.role === 'STUDENT' && user.studentIdNumber && <p>{locale === 'en' ? 'Student ID:' : 'الرقم الأكاديمي:'} <bdi>{user.studentIdNumber}</bdi></p>}
            <AccessStatus user={user} locale={locale} />
            <CredentialReadiness locale={locale}
              status={user.globalAccountActive === false ? undefined : user.credentialStatus}
              busy={resendingId === user.id}
              onResend={() => onResendSetup(user.id)}
            />
          </div>
          <div className="border-t border-slate-800 pt-3">
            <MemberActions user={user} locale={locale} currentUserId={currentUserId} removingId={removingId} onEdit={onEdit} onRemove={onRemove} />
          </div>
        </article>
      ))}
    </div>
    <div className="hidden overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60 md:block">
      <table className="w-full min-w-[920px] text-right text-xs">
        <thead>
          <tr className="border-b border-slate-800 bg-slate-950/40 text-slate-400">
            <th scope="col" className="p-4">{locale === 'en' ? 'Name and email' : 'الاسم والبريد'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Role' : 'الدور'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Section / specialization' : 'الشعبة / التخصص'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Student ID' : 'الرقم الأكاديمي'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Membership and sign-in' : 'حالة الوصول والدخول'}</th>
            <th scope="col" className="p-4">{locale === 'en' ? 'Actions' : 'الإجراءات'}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/60 text-slate-300">
          {users.map(user => (
            <tr key={user.id} className="align-top hover:bg-slate-800/20">
              <td className="max-w-56 p-4">
                <div className="break-words font-bold text-white">{user.fullName}</div>
                <div dir="auto" className="mt-1 break-all text-slate-400">{user.email}</div>
              </td>
              <td className="p-4"><Badge variant={roleBadgeVariant(user.role)}>{institutionRoleLabel(user.role, locale)}</Badge></td>
              <td className="p-4">{institutionMemberDetail(user, classrooms, locale)}</td>
              <td className="p-4"><bdi>{user.role === 'STUDENT' ? user.studentIdNumber || '—' : '—'}</bdi></td>
              <td className="p-4">
                <AccessStatus user={user} locale={locale} />
                <CredentialReadiness locale={locale}
                  status={user.globalAccountActive === false ? undefined : user.credentialStatus}
                  busy={resendingId === user.id}
                  onResend={() => onResendSetup(user.id)}
                />
              </td>
              <td className="p-4">
                <MemberActions user={user} locale={locale} currentUserId={currentUserId} removingId={removingId} onEdit={onEdit} onRemove={onRemove} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);
