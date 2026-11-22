import React, { useEffect, useRef, useState } from 'react';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { platformApi, type PersonalLearningProgress } from '../services/api';
import type { UserRole } from '../types';
import { PersonalLearningCatalog } from '../components/PersonalLearningCatalog';
import { LanguageProvider } from '../../context/LanguageContext';
import { usePlatformRouter } from '../router/usePlatformRouter';

interface PersonalSpacePageProps {
  onCreateOrganization: () => void;
  onJoinOrganization: () => void;
  onOrganizationSelected: () => void;
  onExit: () => void;
}

interface PendingInvitation {
  code: string;
  organizationId: string;
  organizationName?: string;
  role: UserRole;
  expiresAt: string;
}

const roleLabel = (role: UserRole) => ({
  ORG_ADMIN: 'مدير مؤسسة',
  TEACHER: 'معلم',
  STUDENT: 'طالب',
  PARENT: 'ولي أمر',
  SUPER_ADMIN: 'مدير عام',
  PENDING: 'قيد الانتظار',
  GUEST: 'ضيف',
}[role] || role);

export const PersonalSpacePage: React.FC<PersonalSpacePageProps> = ({ onCreateOrganization, onJoinOrganization, onOrganizationSelected, onExit }) => {
  const { user, switchMembership, joinSchool, logout, error } = usePlatformAuth();
  const { navigate } = usePlatformRouter();
  const [pendingInvitations, setPendingInvitations] = useState<PendingInvitation[]>([]);
  const [invitationsLoading, setInvitationsLoading] = useState(true);
  const [invitationError, setInvitationError] = useState<string | null>(null);
  const [joiningCode, setJoiningCode] = useState<string | null>(null);
  const [invitationRefresh, setInvitationRefresh] = useState(0);
  const [learningHistory, setLearningHistory] = useState<PersonalLearningProgress[] | null>(null);
  const [learningError, setLearningError] = useState<string | null>(null);
  const [learningRefresh, setLearningRefresh] = useState(0);
  const [removingProgressId, setRemovingProgressId] = useState<string | null>(null);
  const currentLearnerRef = useRef(user?.id);
  currentLearnerRef.current = user?.id;
  const removalPendingRef = useRef(false);
  const historyRevisionRef = useRef(0);

  useEffect(() => {
    setRemovingProgressId(null);
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    setPendingInvitations([]);
    setInvitationError(null);

    if (!user?.id || user.emailVerified !== true) {
      // Until ownership is verified, never request invitation bearer codes.
      setInvitationsLoading(false);
      return () => { active = false; };
    }

    setInvitationsLoading(true);
    platformApi.getMyPendingInvitations()
      .then((res) => { if (active) setPendingInvitations(res.data); })
      .catch(() => { if (active) setInvitationError('تعذر تحميل الدعوات المعلقة. يمكنك المحاولة لاحقًا أو استخدام رمز الدعوة يدويًا.'); })
      .finally(() => { if (active) setInvitationsLoading(false); });
    return () => { active = false; };
  }, [user?.id, user?.emailVerified, invitationRefresh]);

  useEffect(() => {
    let active = true;
    const revision = ++historyRevisionRef.current;
    setLearningHistory(null);
    setLearningError(null);
    if (!user?.id) return () => { active = false; };
    platformApi.getMyLearningProgress()
      .then(response => { if (active && revision === historyRevisionRef.current) setLearningHistory(response.data); })
      .catch(() => { if (active && revision === historyRevisionRef.current) setLearningError('تعذر تحميل ملخص التقدم التعليمي.'); });
    return () => { active = false; };
  }, [user?.id, learningRefresh]);

  const removeSavedLesson = async (versionId: string) => {
    if (removalPendingRef.current || !user?.id) return;
    if (!window.confirm('هل تريد حذف هذا الدرس من سجل تقدمك؟ لن يُحذف المحتوى التعليمي نفسه.')) return;
    const learnerId = user.id;
    removalPendingRef.current = true;
    ++historyRevisionRef.current;
    setRemovingProgressId(versionId);
    setLearningError(null);
    try {
      await platformApi.deleteMyLearningProgress(versionId);
      if (currentLearnerRef.current === learnerId) {
        // A pending history request was invalidated above; always reload to avoid
        // leaving a null history in a permanent loading state.
        setLearningHistory(current => current?.filter(progress => progress.contentVersionId !== versionId) ?? null);
        setLearningRefresh(value => value + 1);
      }
    } catch {
      if (currentLearnerRef.current === learnerId) {
        setLearningError('تعذر حذف الدرس من سجل تقدمك. أعد المحاولة.');
        setLearningRefresh(value => value + 1);
      }
    } finally {
      removalPendingRef.current = false;
      if (currentLearnerRef.current === learnerId) setRemovingProgressId(null);
    }
  };

  if (!user) return null;
  const memberships = user.memberships || [];

  const enter = async (membershipId: string) => {
    try { await switchMembership(membershipId); onOrganizationSelected(); }
    catch { /* The auth context exposes the request error below. */ }
  };

  const acceptPendingInvitation = async (invitation: PendingInvitation) => {
    setJoiningCode(invitation.code);
    setInvitationError(null);
    try {
      await joinSchool(invitation.code);
      setPendingInvitations(current => current.filter(item => item.code !== invitation.code));
      onOrganizationSelected();
    } catch {
      setInvitationError('تعذر قبول الدعوة. تحقق من صلاحيتها أو استخدم رمز الدعوة يدويًا.');
    } finally {
      setJoiningCode(null);
    }
  };

  return (
    <main dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-6 flex justify-center items-center">
      <div className="w-full max-w-4xl space-y-6">
        <h1 className="text-2xl font-bold">مساحتي الشخصية في رتقاء</h1>
        <p>مرحبًا بك. حسابك جاهز للتعلم المستقل واستكشاف المحتوى العام، دون الحاجة إلى الانضمام إلى مدرسة. يمكنك أيضًا الانضمام إلى مؤسسة تعليمية متى احتجت إلى خدماتها.</p>
        <LanguageProvider><PersonalLearningCatalog key={user?.id} /></LanguageProvider>
        <section className="rounded-2xl border border-slate-700 p-4 space-y-2">
          <h2 className="font-bold">بيانات الحساب</h2>
          <p>{user.fullName}</p><p dir="ltr">{user.email}</p>
        </section>
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        {memberships.length > 0 && <section className="space-y-3">
          <h2 className="font-bold">مؤسساتك التعليمية</h2>
          {memberships.map(m => <div key={m.id} className="flex justify-between gap-3 rounded-xl border border-slate-700 p-3">
            <span>{m.organizationName || m.organizationSlug || m.organizationId}</span>
            {m.status === 'ACTIVE' ? <button onClick={() => enter(m.id)}>فتح المؤسسة</button> : <span>عضوية غير نشطة</span>}
          </div>)}
        </section>}

        <section className="space-y-2">
          <h2 className="font-bold">ابدأ التعلم</h2>
          <p className="text-sm text-slate-300">تصفح الدروس والدورات المنشورة في الفهرس العام. لا يشترط وجود عضوية مؤسسية للوصول إلى هذا القسم.</p>
          <button className="min-h-11 w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 p-3 text-white transition font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400" onClick={() => navigate('catalog')}>
            استكشاف المحتوى التعليمي العام
          </button>
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4 space-y-2">
            <h3 className="font-semibold">ملخص تقدمي التعليمي</h3>
            {learningHistory ? (
              <>
                <p className="text-sm text-slate-200" role="status">
                  بدأت {learningHistory.length} مادة تعليمية، وأكملت {learningHistory.filter(progress => progress.status === 'COMPLETED').length} منها.
                </p>
                {learningHistory.length === 0 ? (
                  <p className="text-sm text-slate-400">لم تحفظ أي دروس بعد. افتح الفهرس وابدأ رحلتك التعليمية.</p>
                ) : (
                  <ul className="divide-y divide-slate-700/60" aria-label="دروسي المحفوظة">
                    {learningHistory.map(progress => (
                      <li key={progress.contentVersionId} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-100 break-words">{progress.title || 'مادة تعليمية'}</p>
                          <p className="text-xs text-slate-400">
                            {progress.status === 'COMPLETED' ? 'مكتمل' : 'قيد التعلم'}
                            {' · '}
                            {new Date(progress.updatedAt).toLocaleDateString('ar')}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <button type="button" onClick={() => navigate('catalog-item', { id: progress.contentVersionId })} className="min-h-11 rounded-lg border border-indigo-400/50 px-3 py-2 text-sm text-indigo-100 hover:bg-indigo-500/10">
                            {progress.status === 'COMPLETED' ? 'مراجعة' : 'متابعة'}
                          </button>
                          <button type="button" disabled={removingProgressId !== null} onClick={() => void removeSavedLesson(progress.contentVersionId)} className="min-h-11 rounded-lg border border-rose-400/30 px-3 py-2 text-sm text-rose-200 disabled:opacity-50">
                            {removingProgressId === progress.contentVersionId ? 'جاري الحذف...' : 'إزالة'}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : !learningError ? <p className="text-sm text-slate-400">جاري تحميل تقدمك...</p> : null}
            {learningError && (
              <div className="space-y-2">
                <p role="alert" className="text-sm text-rose-300">{learningError}</p>
                <button type="button" className="min-h-11 rounded-lg border border-slate-600 px-4 py-2 text-sm" onClick={() => setLearningRefresh(value => value + 1)}>إعادة المحاولة</button>
              </div>
            )}
          </div>
          <h2 className="pt-3 font-bold">المؤسسات التعليمية (اختياري)</h2>
          {memberships.length === 0 && (
            <p className="text-sm text-slate-300">إذا رغبت في الانضمام إلى مدرسة، اطلب رمز دعوة من إدارتها. ويمكن لمسؤول المؤسسة إعداد مؤسسته بشكل مستقل.</p>
          )}
          <div className="flex flex-wrap gap-3">
            <button className="min-h-11 rounded-xl bg-emerald-600 p-3" onClick={onJoinOrganization}>
              {memberships.length > 0 ? 'الانضمام إلى مؤسسة أخرى' : 'الانضمام إلى مؤسسة'}
            </button>
            <button className="rounded-xl border border-slate-600 p-3" onClick={onCreateOrganization}>
              أنا مدير مدرسة — إنشاء مؤسسة
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-700 p-4 space-y-3">
          <h2 className="font-bold">الدعوات المعلقة</h2>
          {user.emailVerified !== true && (
            <p role="status" className="text-sm text-amber-200">
              وثّق بريد حسابك لعرض الدعوات المعلقة المرتبطة به. يمكنك أيضًا الانضمام برمز دعوة استلمته مباشرة.
            </p>
          )}
          {invitationsLoading && <p className="text-sm text-slate-400">جاري تحميل الدعوات...</p>}
          {invitationError && (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-rose-300">{invitationError}</p>
              <button type="button" className="min-h-11 rounded-lg border border-slate-500 px-4 py-2 text-sm hover:bg-slate-800" onClick={() => setInvitationRefresh(value => value + 1)}>
                إعادة تحميل الدعوات
              </button>
            </div>
          )}
          {!invitationsLoading && user.emailVerified === true && pendingInvitations.length === 0 && !invitationError && (
            <p className="text-sm text-slate-400">لا توجد دعوات معلقة مرتبطة ببريد حسابك.</p>
          )}
          {pendingInvitations.map(invitation => (
            <div key={invitation.code} className="rounded-xl border border-slate-700 p-3 space-y-2">
              <div className="flex justify-between gap-3">
                <strong>{invitation.organizationName || 'مؤسسة تعليمية'}</strong>
                <span className="text-sm text-slate-300">{roleLabel(invitation.role)}</span>
              </div>
              <p className="text-xs text-slate-400">تنتهي الدعوة: {new Date(invitation.expiresAt).toLocaleDateString('ar')}</p>
              <button
                className="rounded-lg border border-emerald-500/50 px-3 py-2 text-sm disabled:opacity-50"
                disabled={joiningCode !== null}
                onClick={() => acceptPendingInvitation(invitation)}
              >
                {joiningCode === invitation.code ? 'جاري الانضمام...' : 'قبول الدعوة والانضمام'}
              </button>
            </div>
          ))}
        </section>


        <div className="flex gap-4 text-slate-300">
          <button onClick={onExit}>الصفحة العامة</button>
          <button onClick={() => logout()}>تسجيل الخروج</button>
        </div>
      </div>
    </main>
  );
};
