import React, { useState, useEffect, useRef } from 'react';
import { platformApi } from '../services/api';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { User, Classroom, UserRole, Invitation } from '../types';
import { InstitutionInvitationsDirectory } from '../components/users/InstitutionInvitationsDirectory';
import { InstitutionUsersDirectory } from '../components/users/InstitutionUsersDirectory';
import { MembershipEditModal } from '../components/users/MembershipEditModal';
import { UserCreationModal } from '../components/users/UserCreationModal';
import { CsvImportModal } from '../components/CsvImportModal';
import { InviteUserModal } from '../components/InviteUserModal';
import { usePlatformLocale } from '../components/usePlatformLocale.ts';
import { useUsersManagementActions } from './useUsersManagementActions.ts';
import { useInstitutionActionConfirmation } from './useInstitutionActionConfirmation.tsx';
import {
  Users,
  UserPlus,
  Upload,
  Search,
  Send,
} from 'lucide-react';

type InstitutionUsersTab = 'ALL' | 'STUDENT' | 'TEACHER' | 'PARENT' | 'ORG_ADMIN' | 'INVITATIONS';
type InstitutionUsersFilters = { search?: string; classroomId?: string; page?: number };
const institutionRoleByTab: Record<InstitutionUsersTab, UserRole | undefined> = {
  ALL: undefined,
  STUDENT: 'STUDENT',
  TEACHER: 'TEACHER',
  PARENT: 'PARENT',
  ORG_ADMIN: 'ORG_ADMIN',
  INVITATIONS: undefined,
};
const buildInstitutionUsersQuery = (
  activeTab: InstitutionUsersTab,
  filters: InstitutionUsersFilters | undefined,
  selectedClassroom: string,
  search: string,
  usersPage: number,
) => ({
  role: institutionRoleByTab[activeTab],
  classroomId: activeTab === 'STUDENT' ? (filters?.classroomId ?? selectedClassroom) : undefined,
  search: filters?.search ?? search,
  page: filters?.page ?? usersPage,
  pageSize: 25,
});
const fetchInstitutionUsers = (
  activeTab: InstitutionUsersTab,
  filters: InstitutionUsersFilters | undefined,
  selectedClassroom: string,
  search: string,
  usersPage: number,
) => Promise.all([
  platformApi.getUsers(buildInstitutionUsersQuery(activeTab, filters, selectedClassroom, search, usersPage)),
  platformApi.getClassrooms().catch(() => null),
]);


type UsersManagementDirectoryContentProps = {
  displayScope: string;
  activeScope: string;
  isLoading: boolean;
  loadError: string | null;
  onRetry: () => void;
  activeTab: InstitutionUsersTab;
  invitations: Invitation[];
  users: User[];
  locale: 'ar' | 'en';
  timeZone?: string;
  classrooms: Classroom[];
  currentUserId?: string;
  resendingId: string | null;
  removingId: string | null;
  copiedInviteId: string | null;
  onOpenInvite: () => void;
  onCopy: (invitation: Invitation) => void;
  onRevoke: (invitation: Invitation) => void;
  onEdit: (user: User) => void;
  onRemove: (user: User) => void;
  onResendSetup: (id: string) => void;
};

type DirectorySectionProps = UsersManagementDirectoryContentProps & {
  translate: (ar: string, en: string) => string;
};

const InstitutionInvitationsSection: React.FC<DirectorySectionProps> = (props) => {
  if (props.invitations.length === 0) {
    return (
      <div className="p-12 rounded-2xl bg-slate-900/40 border border-slate-800 text-center space-y-3">
        <Send className="w-10 h-10 text-slate-600 mx-auto" />
        <h4 className="text-base font-bold text-slate-300">{props.translate('لا توجد دعوات مرسلة حالياً', 'No invitations yet')}</h4>
        <p className="text-xs text-slate-500 max-w-sm mx-auto">
          {props.translate('يمكنك دعوة الطلاب والمعلمين وأولياء الأمور ومسؤولي المؤسسة برابط انضمام آمن، مع تحديد مدة الصلاحية.', 'Invite students, teachers, guardians and staff using secure expiring links.')}
        </p>
        <button
          onClick={props.onOpenInvite}
          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition"
        >
          {props.translate('إرسال أول دعوة الآن', 'Send first invitation')}
        </button>
      </div>
    );
  }
  return (
    <InstitutionInvitationsDirectory
      invitations={props.invitations}
      locale={props.locale}
      timeZone={props.timeZone}
      copiedInviteId={props.copiedInviteId}
      onCopy={props.onCopy}
      onRevoke={props.onRevoke}
    />
  );
};

const InstitutionMembersSection: React.FC<DirectorySectionProps> = (props) => {
  if (props.users.length === 0) {
    return (
      <div className="p-12 rounded-2xl bg-slate-900/40 border border-slate-800 text-center space-y-3">
        <Users className="w-10 h-10 text-slate-600 mx-auto" />
        <h4 className="text-base font-bold text-slate-300">{props.translate('لم يتم العثور على مستخدمين', 'No matching members')}</h4>
        <p className="text-xs text-slate-500 max-w-sm mx-auto">
          {props.translate('قم بإضافة مستخدمين يدويًا أو استخدم ميزة الاستيراد الجماعي بواسطة ملف CSV.', 'Add members manually or import them from a CSV file.')}
        </p>
      </div>
    );
  }
  return (
    <InstitutionUsersDirectory
      users={props.users}
      locale={props.locale}
      classrooms={props.classrooms}
      currentUserId={props.currentUserId}
      resendingId={props.resendingId}
      removingId={props.removingId}
      onEdit={props.onEdit}
      onRemove={props.onRemove}
      onResendSetup={props.onResendSetup}
    />
  );
};

const UsersManagementDirectoryContent: React.FC<UsersManagementDirectoryContentProps> = (props) => {
  const translate = (ar: string, en: string) => props.locale === 'en' ? en : ar;
  if (props.displayScope !== props.activeScope || props.isLoading) {
    return <div className="p-12 text-center text-slate-400 font-medium text-xs">{translate('جاري تحميل البيانات...', 'Loading members...')}</div>;
  }
  if (props.loadError) {
    return (
      <div className="p-8 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-center space-y-4">
        <p role="alert" className="text-sm text-rose-300">{props.loadError}</p>
        <button
          type="button"
          onClick={props.onRetry}
          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
        >
          {translate('إعادة المحاولة', 'Retry')}
        </button>
      </div>
    );
  }
  return props.activeTab === 'INVITATIONS'
    ? <InstitutionInvitationsSection {...props} translate={translate} />
    : <InstitutionMembersSection {...props} translate={translate} />;
};

type UsersManagementPaginationProps = {
  activeTab: InstitutionUsersTab;
  isLoading: boolean;
  loadError: string | null;
  userCount: number;
  totalUsers: number;
  usersPage: number;
  totalUserPages: number;
  onPageChange: React.Dispatch<React.SetStateAction<number>>;
  locale: 'ar' | 'en';
};

const UsersManagementPagination: React.FC<UsersManagementPaginationProps> = (props) => {
  const visible = props.activeTab !== 'INVITATIONS'
    && !props.isLoading
    && !props.loadError
    && props.userCount > 0;
  if (!visible) return null;
  const translate = (ar: string, en: string) => props.locale === 'en' ? en : ar;
  return (
    <nav aria-label={translate('صفحات المستخدمين', 'User pages')} className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-slate-400" aria-live="polite">
        {translate(`عدد المستخدمين: ${props.totalUsers}`, `Members: ${props.totalUsers}`)}
      </p>
      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <button
          type="button"
          onClick={() => props.onPageChange(current => Math.max(1, current - 1))}
          disabled={props.usersPage <= 1}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {translate('السابق', 'Previous')}
        </button>
        <span className="text-xs text-slate-300" aria-current="page">
          {translate(`صفحة ${props.usersPage} من ${props.totalUserPages}`, `Page ${props.usersPage} of ${props.totalUserPages}`)}
        </span>
        <button
          type="button"
          onClick={() => props.onPageChange(current => Math.min(props.totalUserPages, current + 1))}
          disabled={props.usersPage >= props.totalUserPages}
          className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {translate('التالي', 'Next')}
        </button>
      </div>
    </nav>
  );
};

const updateDirectoryPagination = (
  pagination: { page?: number; total?: number; totalPages?: number } | undefined,
  filters: InstitutionUsersFilters | undefined,
  fallbackPage: number,
  setPage: React.Dispatch<React.SetStateAction<number>>,
  setTotal: React.Dispatch<React.SetStateAction<number>>,
  setPageCount: React.Dispatch<React.SetStateAction<number>>,
  resultCount: number,
) => {
  setPage(pagination?.page ?? filters?.page ?? fallbackPage);
  setTotal(pagination?.total ?? resultCount);
  setPageCount(pagination?.totalPages ?? 1);
};

type InstitutionUsersResponse = Awaited<ReturnType<typeof platformApi.getUsers>>;
type ClassroomResponse = Awaited<ReturnType<typeof platformApi.getClassrooms>> | null;

const applyLoadedInstitutionUsers = (input: {
  organizationId: string;
  usersRes: InstitutionUsersResponse;
  classRes: ClassroomResponse;
  filters: InstitutionUsersFilters | undefined;
  fallbackPage: number;
  setUsers: React.Dispatch<React.SetStateAction<User[]>>;
  setUsersPage: React.Dispatch<React.SetStateAction<number>>;
  setTotalUsers: React.Dispatch<React.SetStateAction<number>>;
  setTotalUserPages: React.Dispatch<React.SetStateAction<number>>;
  applyClassrooms: (classRes: ClassroomResponse, warning: string) => void;
  classroomWarning: string;
}) => {
  input.setUsers(input.usersRes.data.filter(member => member.organizationId === input.organizationId));
  updateDirectoryPagination(
    input.usersRes.pagination,
    input.filters,
    input.fallbackPage,
    input.setUsersPage,
    input.setTotalUsers,
    input.setTotalUserPages,
    input.usersRes.data.length,
  );
  input.applyClassrooms(input.classRes, input.classroomWarning);
};


type ManagementTranslator = (ar: string, en: string) => string;

const ManagementNotices: React.FC<{
  copyError: string | null;
  classroomWarning: string | null;
  setupNotice: string;
}> = ({ copyError, classroomWarning, setupNotice }) => (
  <>
    {copyError && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">{copyError}</p>}
          {classroomWarning && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">{classroomWarning}</p>}
          {setupNotice && <p role="status" className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm text-slate-200">{setupNotice}</p>}
  </>
);

const ManagementHeader: React.FC<{
  t: ManagementTranslator;
  onCsv: () => void;
  onInvite: () => void;
  onAdd: () => void;
}> = ({ t, onCsv, onInvite, onAdd }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-white">{t('إدارة مستخدمي المؤسسة وعضوياتهم', 'Manage organization members')}</h2>
            <p className="text-xs sm:text-sm text-slate-400">
              {t('إدارة حسابات المؤسسة وعضويات الطلاب والمعلمين وأولياء الأمور والدعوات، مع الحفاظ على الهوية العالمية.', 'Manage student, teacher, guardian and staff memberships without altering universal identities.')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={onCsv}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-emerald-500/40 text-slate-200 font-bold text-xs transition flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5 text-emerald-400" />
              {t('استيراد جماعي (CSV)', 'Bulk import (CSV)')}
            </button>
            <button
              onClick={onInvite}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 text-emerald-300 font-bold text-xs transition flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5 text-emerald-400" />
              {t('إرسال دعوة انضمام', 'Send invitation')}
            </button>
            <button
              onClick={onAdd}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {t('إضافة مستخدم يدوي', 'Add member')}
            </button>
          </div>
        </div>
);

const InstitutionRoleTabs: React.FC<{
  activeTab: InstitutionUsersTab;
  locale: 'ar' | 'en';
  setUsersPage: React.Dispatch<React.SetStateAction<number>>;
  setActiveTab: React.Dispatch<React.SetStateAction<InstitutionUsersTab>>;
}> = ({ activeTab, locale, setUsersPage, setActiveTab }) => (
  <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-1 w-full md:w-auto">
            {[
              { id: 'ALL', label: 'الجميع', labelEn: 'All' },
              { id: 'STUDENT', label: 'الطلاب', labelEn: 'Students' },
              { id: 'TEACHER', label: 'المعلمون', labelEn: 'Teachers' },
              { id: 'PARENT', label: 'أولياء الأمور', labelEn: 'Guardians' },
              { id: 'ORG_ADMIN', label: 'الإدارة', labelEn: 'Administration' },
              { id: 'INVITATIONS', label: 'الدعوات المرسلة', labelEn: 'Invitations' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={activeTab === tab.id}
                onClick={() => { setUsersPage(1); setActiveTab(tab.id as typeof activeTab); }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {locale === 'en' ? tab.labelEn : tab.label}
              </button>
            ))}
          </div>
);

const InstitutionDirectoryFilters: React.FC<{
  activeTab: InstitutionUsersTab;
  classrooms: Classroom[];
  selectedClassroom: string;
  setSelectedClassroom: React.Dispatch<React.SetStateAction<string>>;
  setUsersPage: React.Dispatch<React.SetStateAction<number>>;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  handleSearchSubmit: (event: React.FormEvent) => void;
  t: ManagementTranslator;
}> = ({
  activeTab, classrooms, selectedClassroom, setSelectedClassroom,
  setUsersPage, search, setSearch, handleSearchSubmit, t,
}) => {
  if (activeTab === 'INVITATIONS') return null;
  return (
            <div className="flex min-w-0 flex-col gap-2.5 w-full sm:flex-row md:w-auto">
              {activeTab === 'STUDENT' && classrooms.length > 0 && (
                <select
                  value={selectedClassroom}
                  onChange={(e) => { setUsersPage(1); setSelectedClassroom(e.target.value); }}
                  className="w-full sm:w-auto px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
                >
                  <option value="">{t('جميع الشعب', 'All sections')}</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              <form onSubmit={handleSearchSubmit} className="relative min-w-0 flex-1 md:w-64">
                <input
                  type="text"
                  placeholder={t('بحث بالاسم أو البريد...', 'Search by name or email...')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
              </form>
            </div>
  );
};



const ManagementEditingModal: React.FC<{
  editingUser: User | null;
  activeOrgId?: string;
  activeScope: string;
  locale: 'ar' | 'en';
  currentUserId?: string;
  isSavingMembership: boolean;
  onClose: () => void;
  onSave: (updates: Partial<User>) => void | Promise<void>;
}> = ({
  editingUser, activeOrgId, activeScope, locale, currentUserId,
  isSavingMembership, onClose, onSave,
}) => {
  if (!editingUser || editingUser.organizationId !== activeOrgId) return null;
  return (
    <MembershipEditModal
      key={`${activeScope}:${editingUser.id}`}
      user={editingUser}
      locale={locale}
      currentUserId={currentUserId}
      isBusy={isSavingMembership}
      onClose={onClose}
      onSave={onSave}
    />
  );
};

export const UsersManagementPage: React.FC = () => {
  const { activeContext, user } = usePlatformAuth();
  const { locale } = usePlatformLocale();
  const t = (ar: string, en: string) => locale === 'en' ? en : ar;
  const activeOrgId = activeContext?.type === 'ORGANIZATION' ? activeContext.organizationId : undefined;
  const activeOrgIdRef = useRef(activeOrgId);
  activeOrgIdRef.current = activeOrgId;
  // A second account can access the same institution. Its pending requests
  // must never repopulate the first account's administrative view.
  const activeScope = `${user?.id || ''}:${activeOrgId || ''}`;
  const { confirmAction, confirmationModal } = useInstitutionActionConfirmation(activeScope, locale);
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;
  const loadSequence = useRef(0);
  const [displayScope, setDisplayScope] = useState(activeScope);
  const [users, setUsers] = useState<User[]>([]);
  const [usersPage, setUsersPage] = useState(1);
  const [totalUsers, setTotalUsers] = useState(0);
  const [totalUserPages, setTotalUserPages] = useState(1);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [classroomWarning, setClassroomWarning] = useState<string | null>(null);
  const [setupNotice, setSetupNotice] = useState('');
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'ALL' | 'STUDENT' | 'TEACHER' | 'PARENT' | 'ORG_ADMIN' | 'INVITATIONS'>('ALL');
  const [selectedClassroom, setSelectedClassroom] = useState<string>('');

  // Modals
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const creatingScopeRef = useRef<string | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [isSavingMembership, setIsSavingMembership] = useState(false);
  const savingMembershipScopeRef = useRef<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removingScopeRef = useRef<string | null>(null);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  // New User Form State
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('STUDENT');
  const [newStudentIdNumber, setNewStudentIdNumber] = useState('');
  const [newSpecialization, setNewSpecialization] = useState('');
  const [newClassroomId, setNewClassroomId] = useState('');

  const applyClassrooms = (
    classRes: Awaited<ReturnType<typeof platformApi.getClassrooms>> | null,
    warning: string,
  ) => {
    setClassrooms(classRes?.data || []);
    if (!classRes) setClassroomWarning(warning);
  };

  const loadInstitutionInvitations = async (organizationId: string, isCurrent: () => boolean) => {
    const [invRes, classRes] = await Promise.all([
      platformApi.getInvitations(),
      platformApi.getClassrooms().catch(() => null),
    ]);
    if (!isCurrent()) return;
    setInvitations(invRes.data.filter(invitation => invitation.organizationId === organizationId));
    applyClassrooms(classRes, t('تعذر تحميل الشعب الدراسية؛ الدعوات متاحة ويمكنك إعادة المحاولة لاحقًا.', 'Classroom data is unavailable; invitations can still be viewed.'));
  };

  const loadInstitutionUsers = async (
    organizationId: string,
    isCurrent: () => boolean,
    filters?: InstitutionUsersFilters,
  ) => {
    const [usersRes, classRes] = await fetchInstitutionUsers(activeTab, filters, selectedClassroom, search, usersPage);
    if (!isCurrent()) return;
    applyLoadedInstitutionUsers({
      organizationId,
      usersRes,
      classRes,
      filters,
      fallbackPage: usersPage,
      setUsers,
      setUsersPage,
      setTotalUsers,
      setTotalUserPages,
      applyClassrooms,
      classroomWarning: t('تعذر تحميل الشعب الدراسية؛ قائمة المستخدمين متاحة ويمكنك إعادة المحاولة لاحقًا.', 'Classroom data is unavailable; members can still be viewed.'),
    });
  };

  const loadData = async (filters?: { search?: string; classroomId?: string; page?: number }) => {
    const requestedOrgId = activeOrgId;
    const requestedScope = activeScope;
    if (activeScopeRef.current !== requestedScope) return;
    const requestId = ++loadSequence.current;
    const isCurrent = () => requestId === loadSequence.current
      && activeScopeRef.current === requestedScope;
    setIsLoading(true);
    setLoadError(null);
    setClassroomWarning(null);
    if (!requestedOrgId) {
      setUsers([]);
      setUsersPage(1);
      setTotalUsers(0);
      setTotalUserPages(1);
      setInvitations([]);
      setClassrooms([]);
      setLoadError(t('اختر مؤسسة نشطة لعرض مستخدميها ودعواتها.', 'Select an active organization to view members and invitations.'));
      setIsLoading(false);
      return;
    }
    try {
      if (activeTab === 'INVITATIONS') {
        await loadInstitutionInvitations(requestedOrgId, isCurrent);
      } else {
        await loadInstitutionUsers(requestedOrgId, isCurrent, filters);
      }
    } catch {
      if (isCurrent()) setLoadError(t('تعذر تحميل بيانات المستخدمين والدعوات. تحقق من الاتصال ثم أعد المحاولة.', 'Could not load members and invitations. Check your connection and retry.'));
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (displayScope !== activeScope) {
      setDisplayScope(activeScope);
      setUsers([]);
      setUsersPage(1);
      setTotalUsers(0);
      setTotalUserPages(1);
      setInvitations([]);
      setClassrooms([]);
      setSelectedClassroom('');
      setSearch('');
      setSetupNotice('');
      setClassroomWarning(null);
      setResendingId(null);
      setCopiedInviteId(null);
      setCopyError(null);
      setIsAddUserOpen(false);
      setIsCreatingUser(false);
      setEditingUser(null);
      setIsSavingMembership(false);
      setRemovingId(null);
      setIsInviteModalOpen(false);
      setIsCsvModalOpen(false);
      setNewFullName('');
      setNewEmail('');
      setNewStudentIdNumber('');
      setNewSpecialization('');
      setNewClassroomId('');
      setNewRole('STUDENT');
    }
    // A tenant/account switch clears the filters synchronously for this request,
    // rather than accidentally querying the new tenant with the old search.
    loadData(displayScope !== activeScope ? { search: '', classroomId: '', page: 1 } : undefined);
    return () => { loadSequence.current += 1; };
  }, [activeTab, selectedClassroom, usersPage, activeOrgId, user?.id]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setUsersPage(1);
    if (usersPage === 1) loadData({ page: 1 });
  };

  const {
    handleCreateUser,
    handleSaveMembership,
    handleDeleteUser,
    handleResendSetup,
    handleRevokeInvitation,
    handleCopyInviteLink,
  } = useUsersManagementActions({
    activeOrgId, activeOrgIdRef, activeScope, activeScopeRef, creatingScopeRef,
    savingMembershipScopeRef, removingScopeRef, user, newFullName, newEmail, newRole,
    newStudentIdNumber, newSpecialization, newClassroomId, editingUser, resendingId, t,
    loadData, confirmAction, setIsCreatingUser, setSetupNotice, setIsAddUserOpen, setNewFullName,
    setNewEmail, setNewStudentIdNumber, setNewSpecialization, setNewClassroomId,
    setNewRole, setIsSavingMembership, setEditingUser, setRemovingId, setResendingId,
    setCopiedInviteId, setCopyError,
  });

  return (
    <div className="space-y-6">
      <ManagementNotices copyError={copyError} classroomWarning={classroomWarning} setupNotice={setupNotice} />
      <ManagementHeader t={t} onCsv={() => setIsCsvModalOpen(true)} onInvite={() => setIsInviteModalOpen(true)} onAdd={() => setIsAddUserOpen(true)} />

      <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
        <InstitutionRoleTabs activeTab={activeTab} locale={locale} setUsersPage={setUsersPage} setActiveTab={setActiveTab} />
        <InstitutionDirectoryFilters
          activeTab={activeTab} classrooms={classrooms} selectedClassroom={selectedClassroom}
          setSelectedClassroom={setSelectedClassroom} setUsersPage={setUsersPage}
          search={search} setSearch={setSearch} handleSearchSubmit={handleSearchSubmit} t={t}
        />
      </div>

      <UsersManagementDirectoryContent
        displayScope={displayScope}
        activeScope={activeScope}
        isLoading={isLoading}
        loadError={loadError}
        onRetry={() => loadData()}
        activeTab={activeTab}
        invitations={invitations}
        users={users}
        locale={locale}
        timeZone={activeContext?.organization?.timezone}
        classrooms={classrooms}
        currentUserId={user?.id}
        resendingId={resendingId}
        removingId={removingId}
        copiedInviteId={copiedInviteId}
        onOpenInvite={() => setIsInviteModalOpen(true)}
        onCopy={handleCopyInviteLink}
        onRevoke={handleRevokeInvitation}
        onEdit={setEditingUser}
        onRemove={handleDeleteUser}
        onResendSetup={handleResendSetup}
      />
      <UsersManagementPagination
        activeTab={activeTab}
        isLoading={isLoading}
        loadError={loadError}
        userCount={users.length}
        totalUsers={totalUsers}
        usersPage={usersPage}
        totalUserPages={totalUserPages}
        onPageChange={setUsersPage}
        locale={locale}
      />
      {confirmationModal}
      {/* Manual Add User Modal */}
      <UserCreationModal
        key={activeScope}
        isOpen={isAddUserOpen}
        isBusy={isCreatingUser}
        onClose={() => setIsAddUserOpen(false)}
        onSubmit={handleCreateUser}
        classrooms={classrooms}
        locale={locale}
        newRole={newRole}
        setNewRole={setNewRole}
        newFullName={newFullName}
        setNewFullName={setNewFullName}
        newEmail={newEmail}
        setNewEmail={setNewEmail}
        newClassroomId={newClassroomId}
        setNewClassroomId={setNewClassroomId}
        newStudentIdNumber={newStudentIdNumber}
        setNewStudentIdNumber={setNewStudentIdNumber}
        newSpecialization={newSpecialization}
        setNewSpecialization={setNewSpecialization}
      />
      <ManagementEditingModal
        editingUser={editingUser} activeOrgId={activeOrgId} activeScope={activeScope}
        locale={locale} currentUserId={user?.id} isSavingMembership={isSavingMembership}
        onClose={() => setEditingUser(null)} onSave={handleSaveMembership}
      />
      {/* Invite Modal */}
      <InviteUserModal
        key={activeScope}
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        onSuccess={loadData}
        locale={locale}
        classrooms={classrooms}
      />

      {/* CSV Import Modal with Preview */}
      <CsvImportModal
        key={activeScope}
        isOpen={isCsvModalOpen}
        onClose={() => setIsCsvModalOpen(false)}
        onSuccess={loadData}
        locale={locale}
        classrooms={classrooms}
      />
    </div>
  );
};
