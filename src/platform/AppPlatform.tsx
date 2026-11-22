import React, { useEffect, useRef, useState } from 'react';
import { PlatformAuthProvider, usePlatformAuth } from './context/PlatformAuthContext';
import { PlatformPage } from './types';
import { PlatformLayout } from './components/PlatformLayout';
import { StudentBehaviorManager } from './components/StudentBehaviorManager';
import { ParentBehaviorStatusPanel } from './components/ParentBehaviorStatusPanel';
import { PersonalSpacePage } from './pages/PersonalSpacePage';
import { PlatformLoginPage } from './pages/PlatformLoginPage';
import { PasswordSetupPage } from './pages/PasswordSetupPage';
import { EmailVerificationPage } from './pages/EmailVerificationPage';
import { AcceptInvitePage } from './pages/AcceptInvitePage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { TeacherDashboardPage } from './pages/TeacherDashboardPage';
import { StudentDashboardPage } from './pages/StudentDashboardPage';
import { UsersManagementPage } from './pages/UsersManagementPage';
import { AcademicStructurePage } from './pages/AcademicStructurePage';
import { CoursesListPage } from './pages/CoursesListPage';
import { LessonsManagerPage } from './pages/LessonsManagerPage';
import { AssignmentsPage } from './pages/AssignmentsPage';
import { GradebookPage } from './pages/GradebookPage';
import { AttendancePage } from './pages/AttendancePage';
import { SchoolSettingsPage } from './pages/SchoolSettingsPage';
import { OnboardingWizardPage } from './pages/OnboardingWizardPage';
import { AIAssistantPage } from './pages/AIAssistantPage';
import { StudentsPage } from './pages/StudentsPage';
import { ParentDashboardPage } from './pages/ParentDashboardPage';
import { DigitalLibraryPage } from './pages/DigitalLibraryPage';
import { QuizAuthorPage } from './pages/QuizAuthorPage';
import { QuizReviewPage } from './pages/QuizReviewPage';
import { QuizzesListPage } from './pages/QuizzesListPage';
import { QuizAttemptPage } from './pages/QuizAttemptPage';
import { PublicCatalogPage } from './pages/PublicCatalogPage';
import { PublicCatalogItemPage } from './pages/PublicCatalogItemPage';
import { GlobalServiceView } from './components/GlobalServiceView';
import { GlobalServiceDirectory } from './components/GlobalServiceDirectory';
import { GlobalAppHome } from './components/GlobalAppHome';
import { MobileLearningTabs } from './components/MobileLearningTabs';
import { PersonalAccountPanel } from './components/PersonalAccountPanel';
import { AccountEmailVerificationPrompt } from './components/AccountEmailVerificationPrompt';
import { PlatformRoadmapView } from './components/PlatformRoadmapView';
import type { FeatureCategory } from './registry/FeatureRegistry';
import { FEATURE_REGISTRY, getMissingDetailParent } from './registry/FeatureRegistry';
import { usePlatformRouter } from './router/usePlatformRouter';
import { INSTITUTIONAL_PAGES, buildPlatformUrl, chooseMembershipForPage, parsePlatformRoute, PUBLIC_PAGES, shouldRememberIntendedDestination } from './router/platformRouter';
import { ShieldAlert, Home } from 'lucide-react';

interface AppPlatformProps {
  onExitPlatform: () => void;
}

const PlatformRoot: React.FC<AppPlatformProps> = ({ onExitPlatform }) => {
  const { user, isAuthenticated, isLoading, activeContext, switchToPersonal, switchMembership, logout, sendEmailVerification } = usePlatformAuth();
  const autoSelectedMembership = useRef<string | null>(null);
  const personalNavigationInFlight = useRef(false);
  const [personalNavigationError, setPersonalNavigationError] = useState<string | null>(null);
  const {
    currentPage,
    invalidPage,
    subPage,
    detailId,
    navigate,
    isAllowed,
    getIntendedDestination,
    clearIntendedDestination,
    setIntendedDestination,
    query,
  } = usePlatformRouter(user?.role, activeContext, user?.globalRole);

  // A completed membership switch (or a different session) must not suppress
  // a future legitimate switch to that same membership.
  useEffect(() => {
    if (!isAuthenticated || activeContext?.type === 'ORGANIZATION') {
      autoSelectedMembership.current = null;
    }
  }, [isAuthenticated, activeContext?.type]);

  const openPersonalSpace = async () => {
    if (personalNavigationInFlight.current) return;
    personalNavigationInFlight.current = true;
    setPersonalNavigationError(null);
    try {
      await switchToPersonal();
      navigate('personal');
    } catch {
      setPersonalNavigationError('تعذر فتح مساحتك الشخصية. تحقق من الاتصال ثم أعد المحاولة من مساحتي الشخصية.');
    } finally {
      personalNavigationInFlight.current = false;
    }
  };

  useEffect(() => {
    if (!isLoading && !isAuthenticated && typeof window !== 'undefined') {
      const currentPath = window.location.pathname + window.location.search + window.location.hash;
      const route = parsePlatformRoute({ pathname: window.location.pathname, search: window.location.search, hash: window.location.hash });
      const isProtectedDestination = shouldRememberIntendedDestination(route, window.location.pathname);
      if (currentPath && isProtectedDestination) setIntendedDestination(currentPath);
    }
  }, [isLoading, isAuthenticated, currentPage, setIntendedDestination]);

  useEffect(() => {
    if (!isAuthenticated || activeContext?.type !== 'ORGANIZATION' || typeof window === 'undefined') return;
    const isRootEntry = /^\/(?:platform|app)\/?$/.test(window.location.pathname);
    // Both #platform/... and #/platform/... (including /app) are real deep links.
    if (!isRootEntry || /^#\/?(?:platform|app)(?:\/|\?|$)/.test(window.location.hash)) return;
    void switchToPersonal().catch(() => {
      setPersonalNavigationError('تعذر فتح المساحة الشخصية. يمكنك إعادة المحاولة من قائمة الحساب.');
    });
  }, [isAuthenticated, activeContext?.type, switchToPersonal]);

  useEffect(() => {
    if (isAuthenticated && currentPage === 'personal' && activeContext?.type === 'ORGANIZATION') { switchToPersonal().catch(() => navigate('dashboard')); }
  }, [isAuthenticated, currentPage, activeContext?.type]);

  useEffect(() => {
    // The installed app entry belongs to the learner, even when a school membership exists.
    if (typeof window !== 'undefined' && /^\/(?:platform|app)\/?$/.test(window.location.pathname)) return;
    if (isLoading || invalidPage || !isAuthenticated || !user || currentPage !== 'dashboard' || activeContext?.type !== 'PERSONAL') return;
    // The intent-specific effect must own tenant selection while a deep link is pending.
    // Otherwise this generic dashboard effect can race it and switch to the wrong tenant.
    if (getIntendedDestination()) return;
    const activeMemberships = (user.memberships || []).filter(membership => membership.status === 'ACTIVE');
    const membershipToOpen = chooseMembershipForPage(user.memberships, 'dashboard');
    if (!membershipToOpen) {
      if (activeMemberships.length > 1) navigate('personal', undefined, { replace: true });
      return;
    }
    if (autoSelectedMembership.current === membershipToOpen.id) return;
    autoSelectedMembership.current = membershipToOpen.id;
    void switchMembership(membershipToOpen.id).catch(() => {
      autoSelectedMembership.current = null;
      clearIntendedDestination();
      navigate('personal', undefined, { replace: true });
    });
  }, [isLoading, invalidPage, isAuthenticated, user, currentPage, activeContext?.type, switchMembership, navigate, getIntendedDestination]);

  useEffect(() => {
    if (isLoading || !isAuthenticated || !user || !activeContext || typeof window === 'undefined') return;
    if (currentPage === 'setup-account' || currentPage === 'reset-password' || currentPage === 'verify-email') return;
    const intended = getIntendedDestination();
    if (!intended) return;
    const destination = new URL(intended, window.location.origin);
    const parsed = parsePlatformRoute({ pathname: destination.pathname, hash: destination.hash, search: destination.search });
    if (!parsed.isPlatform) { clearIntendedDestination(); return; }

    // A saved tenant link is not permission to enter an organization. Restore its
    // context first; the route must pass the same guard as ordinary navigation.
    if (!isAllowed(parsed.page)) {
      if (INSTITUTIONAL_PAGES.has(parsed.page) && activeContext.type === 'PERSONAL') {
        const preferred = chooseMembershipForPage(user.memberships, parsed.page);
        if (preferred) {
          if (autoSelectedMembership.current !== preferred.id) {
            autoSelectedMembership.current = preferred.id;
            void switchMembership(preferred.id).catch(() => {
              autoSelectedMembership.current = null;
              clearIntendedDestination();
              navigate('personal', undefined, { replace: true });
            });
          }
          return;
        }
      }
      clearIntendedDestination();
      navigate('personal', undefined, { replace: true });
      return;
    }
    clearIntendedDestination();
    navigate(parsed.page, { subPage: parsed.subPage, id: parsed.id, query: parsed.query }, { replace: true });
  }, [isLoading, isAuthenticated, user, activeContext, currentPage, isAllowed,
    clearIntendedDestination, navigate, getIntendedDestination, switchMembership]);

  if (currentPage === 'verify-email') {
    return <EmailVerificationPage token={query.token || ''} onLogin={() => {
      // A confirmed address increments authVersion. Never reuse a stale session.
      void (async () => {
        if (isAuthenticated) await logout();
        navigate('dashboard', undefined, { replace: true });
      })().catch(() => navigate('dashboard', undefined, { replace: true }));
    }} />;
  }

  if (currentPage === 'setup-account' || currentPage === 'reset-password') {
    return <PasswordSetupPage mode={currentPage === 'setup-account' ? 'setup' : 'reset'} token={query.token || ''} onLogin={() => navigate('dashboard', undefined, { replace: true })} />;
  }

  if (isLoading) {
    return <div className="min-h-screen bg-[#060b18] flex flex-col items-center justify-center space-y-4 text-slate-100 font-sans"><div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center animate-pulse"><span className="text-xl font-black text-emerald-400">R</span></div><p className="text-xs font-semibold text-slate-400">جاري تهيئة منصة ارتقاء التعليمية الذكية...</p></div>;
  }

  if (currentPage === 'accept-invite') {
    const invitationCode = query.code || detailId || '';
    if (isAuthenticated && user) {
      // An existing identity joins using its own verified account and the
      // membership consent flow, never through a second password account.
      return <OnboardingWizardPage key={invitationCode} initialTab="join" initialInviteCode={invitationCode}
        onBackToLogin={() => navigate('personal')}
        onSuccess={() => navigate('dashboard')} />;
    }
    return <AcceptInvitePage key={invitationCode} initialCode={invitationCode}
      onBackToLogin={(verifiedCode) => {
        // Preserve the invitation during sign-in, but do not treat its link
        // as authorization to enter an institution.
        if (verifiedCode) setIntendedDestination(buildPlatformUrl('accept-invite', { query: { code: verifiedCode } }));
        navigate('dashboard', { query: { mode: 'login' } });
      }}
      onSuccess={() => navigate('dashboard', undefined, { replace: true })} />;
  }

  // Opening the installed PWA or /platform is an entry point, not an implicit login request.
  // Preserve explicit registration/login, password recovery, and deep links.
  const isPlatformEntry = typeof window !== 'undefined'
    && /^\/(?:platform|app)\/?$/.test(window.location.pathname)
    && !/^#\/?(?:platform|app)(?:\/|\?|$)/.test(window.location.hash);
  const explicitAuthMode = query.mode === 'login' || query.mode === 'register';
  const explore = (category?: FeatureCategory, search?: string) => {
    // The learning category includes both available lessons and future tracks.
    // The live catalog already has its own dedicated link on the home page.
    navigate('service-directory', { query: {
      ...(category ? { category } : {}),
      ...(search ? { q: search } : {}),
    } });
  };
  const withMobileNavigation = (content: React.ReactNode) => (
    <div className="min-h-screen bg-slate-950 pb-[calc(5rem_+_env(safe-area-inset-bottom))] md:pb-0">
      {content}
      <MobileLearningTabs authenticated={Boolean(isAuthenticated && user)} currentPage={currentPage} section={query.section} category={query.category} isEntry={isPlatformEntry} />
    </div>
  );
  const missingDetailParent = getMissingDetailParent(currentPage, detailId);
  const renderMissingDetail = (parent: PlatformPage) => (
    <main role="status" className="mx-auto flex min-h-[50vh] max-w-xl flex-col items-center justify-center gap-4 p-6 text-center text-slate-200">
      <h1 className="text-xl font-bold">يلزم اختيار سجل محدد — Select a specific record</h1>
      <p className="text-sm text-slate-400">
        افتح الصفحة من المقرر أو الاختبار المرتبط بها. Open this detail from its corresponding course or assessment.
      </p>
      <button type="button" onClick={() => navigate(parent, undefined, { replace: true })}
        className="min-h-11 rounded-xl border border-emerald-500/40 bg-emerald-600 px-5 py-3 text-sm font-semibold text-slate-950">
        فتح القسم المرتبط — Open related module
      </button>
    </main>
  );
  const renderPersonalHome = () => withMobileNavigation(
    <div className="mx-auto min-h-screen max-w-5xl space-y-6 bg-slate-950 px-4 py-6 sm:px-8">
      <GlobalAppHome authenticated onExplore={explore} />
      {activeContext?.type === 'PERSONAL' ? (
        <PersonalAccountPanel expandFromLink={query.section === 'account' || currentPage === 'user-profile'}>
          <AccountEmailVerificationPrompt accountId={user?.id} emailVerified={user?.emailVerified} onRequest={sendEmailVerification} />
          <PersonalSpacePage onCreateOrganization={() => navigate('onboarding')} onJoinOrganization={() => navigate('onboarding', { query: { mode: 'join' } })} onOrganizationSelected={() => navigate('dashboard')} onExit={onExitPlatform} />
        </PersonalAccountPanel>
      ) : (
        <p role="status" className="rounded-xl border border-slate-700 p-4 text-sm text-slate-300">جاري فتح المساحة الشخصية...</p>
      )}
    </div>
  );
  if (isPlatformEntry && (!explicitAuthMode || isAuthenticated)) {
    if (!isAuthenticated || !user) {
      return withMobileNavigation(
        <main className="min-h-screen bg-slate-950 px-4 py-6 sm:px-8">
          <GlobalAppHome authenticated={false} onExplore={explore} />
        </main>
      );
    }
    // A returning authenticated learner enters their personal space, not an institutional dashboard.
    return renderPersonalHome();
  }

  if (invalidPage) {
    return withMobileNavigation(
      <main role="alert" className="mx-auto flex min-h-[55vh] max-w-xl flex-col items-center justify-center gap-4 px-6 py-12 text-center text-slate-100" dir="auto">
        <h1 className="text-xl font-bold">الصفحة غير موجودة — Page not found</h1>
        <p className="text-sm text-slate-300">هذا المسار ليس جزءًا من هيكل رتقاء الحالي. This route is not part of the current Rtiqa service structure.</p>
        <button type="button" onClick={() => navigate('service-directory', undefined, { replace: true })}
          className="min-h-11 rounded-xl border border-emerald-500/40 bg-emerald-600 px-5 py-3 text-sm font-semibold text-slate-950">
          دليل الخدمات — Service directory
        </button>
      </main>
    );
  }

  // Shared global directory and public service information never inherit the
  // institutional shell merely because the visitor is now authenticated.
  if (currentPage === 'service-directory') {
    return withMobileNavigation(<GlobalServiceDirectory
      key={`${query.category || ''}:${query.q || ''}`}
      initialCategory={query.category} initialQuery={query.q}
      onNavigate={(page) => navigate(page)}
      canOpen={isAuthenticated && user ? isAllowed : (page: PlatformPage) => PUBLIC_PAGES.has(page)}
    />);
  }

  // The public learning catalog is accessible without an account or organization.
  // Keep institutional and personal account pages behind the authentication gate.
  if (currentPage === 'roadmap') return withMobileNavigation(<PlatformRoadmapView />);
  if (currentPage === 'catalog') return withMobileNavigation(<PublicCatalogPage />);
  if (currentPage === 'catalog-item' && missingDetailParent) return withMobileNavigation(renderMissingDetail(missingDetailParent));
  if (currentPage === 'catalog-item') return withMobileNavigation(<PublicCatalogItemPage key={detailId || ''} id={detailId || ''} />);

  if (PUBLIC_PAGES.has(currentPage)) {
    return withMobileNavigation(<GlobalServiceView page={currentPage} onNavigate={(page) => navigate(page)} />);
  }
  if (!isAuthenticated || !user) {
    return <PlatformLoginPage onBackToMarketing={onExitPlatform} />;
  }

  if (currentPage === 'onboarding') {
    return <OnboardingWizardPage initialTab={query.mode === 'join' ? 'join' : 'create'} onBackToLogin={() => navigate(activeContext?.type === 'ORGANIZATION' ? 'dashboard' : 'personal')} onSuccess={() => navigate('dashboard')} />;
  }

  if (currentPage === 'personal'
    || (currentPage === 'user-profile' && activeContext?.type === 'PERSONAL')
    || (currentPage === 'dashboard' && activeContext?.type !== 'ORGANIZATION')) {
    return renderPersonalHome();
  }
  // Personal journeys and authorized platform-wide previews belong to the
  // global shell, never inside an institution's sidebar or nested mobile tabs.
  const informationalFeature = FEATURE_REGISTRY.find(
    (feature) => feature.id === currentPage && feature.status !== 'LIVE'
  );
  if (informationalFeature && informationalFeature.audience !== 'INSTITUTIONAL' && isAllowed(currentPage)) {
    return withMobileNavigation(<GlobalServiceView page={currentPage} onNavigate={(page) => navigate(page)} />);
  }

  const organizationRole = activeContext?.type === 'ORGANIZATION' && activeContext.role !== 'USER' ? activeContext.role : 'GUEST';

  if (!isAllowed(currentPage)) {
    const canReturnToInstitution = activeContext?.type === 'ORGANIZATION' && isAllowed('dashboard');
    const deniedContent = (
      <main role="alert" className="min-h-[60vh] flex flex-col items-center justify-center text-center p-6 space-y-4 font-sans">
        <div className="w-16 h-16 rounded-3xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400 shadow-xl shadow-rose-950/30"><ShieldAlert className="w-8 h-8" /></div>
        <div className="space-y-1.5 max-w-md">
          <h2 className="text-xl font-extrabold text-white">غير مصرح بالدخول لهذه الصفحة</h2>
          <p className="text-xs text-slate-400 leading-relaxed">السياق الحالي لا يملك صلاحية الوصول إلى هذه الوحدة.</p>
        </div>
        <button type="button"
          onClick={() => canReturnToInstitution ? navigate('dashboard') : activeContext?.type === 'PERSONAL' ? navigate('personal', undefined, { replace: true }) : openPersonalSpace()}
          className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition flex items-center gap-2">
          <Home className="w-4 h-4" />
          <span>{canReturnToInstitution ? 'العودة للوحة المؤسسة' : 'العودة لمساحتي الشخصية'}</span>
        </button>
      </main>
    );
    // An independent learner must never see institutional navigation chrome
    // merely because they followed a private tenant URL.
    if (activeContext?.type !== 'ORGANIZATION') return withMobileNavigation(deniedContent);
    return <PlatformLayout currentPage={currentPage} onNavigate={(page) => navigate(page)} onExitPlatform={onExitPlatform} onOpenPersonalSpace={openPersonalSpace} personalNavigationError={personalNavigationError}>
      {deniedContent}
    </PlatformLayout>;
  }

  if (missingDetailParent) {
    const parent = isAllowed(missingDetailParent) ? missingDetailParent : 'service-directory';
    return <PlatformLayout currentPage={currentPage} onNavigate={(page) => navigate(page)} onExitPlatform={onExitPlatform} onOpenPersonalSpace={openPersonalSpace} personalNavigationError={personalNavigationError}>
      {renderMissingDetail(parent)}
    </PlatformLayout>;
  }

  // Existing institutional modules keep their original components and layout.
  const renderDashboard = () => {
    if (organizationRole === 'ORG_ADMIN' || organizationRole === 'SUPER_ADMIN') {
      return <AdminDashboardPage onNavigate={(page) => navigate(page)} />;
    }
    if (organizationRole === 'TEACHER') return <TeacherDashboardPage onNavigate={(page) => navigate(page)} />;
    if (organizationRole === 'PARENT') {
      return <><ParentDashboardPage onNavigate={(page, detail) => navigate(page, detail)} /><ParentBehaviorStatusPanel /></>;
    }
    return <StudentDashboardPage onNavigate={(page) => navigate(page)} />;
  };

  const renderSchoolOperations = (): React.ReactNode => {
    switch (currentPage) {
      case 'dashboard': return renderDashboard();
      case 'users': return <UsersManagementPage />;
      case 'students': return <><StudentsPage /><StudentBehaviorManager /></>;
      case 'academic': return <AcademicStructurePage />;
      case 'attendance': return <AttendancePage key={query.studentId || ''} initialStudentId={query.studentId || undefined} onStudentChange={(studentId) => navigate('attendance', { query: { ...query, studentId } }, { replace: true, scroll: false })} />;
      case 'settings': return <SchoolSettingsPage />;
      default: return null;
    }
  };

  const renderLearningOperations = (): React.ReactNode => {
    switch (currentPage) {
      case 'ai-assistant': return <AIAssistantPage />;
      case 'courses': return <CoursesListPage onNavigate={(page, detail) => navigate(page, detail)} />;
      case 'course-detail': return <LessonsManagerPage key={detailId || ''} initialCourseId={detailId} />;
      case 'lessons': return <LessonsManagerPage key={query.courseId || ''} initialCourseId={query.courseId || undefined} />;
      case 'library': return <DigitalLibraryPage initialResourceId={subPage === 'resource' ? detailId : undefined} onNavigate={(page, detail) => navigate(page, detail)} />;
      case 'assignments': return <AssignmentsPage key={JSON.stringify([query.courseId || '', query.assignmentId || ''])} initialCourseId={query.courseId || undefined} initialAssignmentId={query.assignmentId || undefined} />;
      case 'gradebook': return <GradebookPage key={JSON.stringify([query.courseId || '', query.studentId || ''])} initialCourseId={query.courseId || undefined} initialStudentId={query.studentId || undefined} onStudentChange={(studentId) => navigate('gradebook', { query: { ...query, studentId } }, { replace: true, scroll: false })} onNavigate={(page, detail) => navigate(page, detail ? { id: detail } : undefined)} />;
      default: return null;
    }
  };

  const renderAssessments = (): React.ReactNode => {
    switch (currentPage) {
      case 'quiz-author': return <QuizAuthorPage assessmentId={detailId || ''} onNavigate={(page, detail) => navigate(page, detail ? { id: detail } : undefined)} />;
      case 'quiz-review': return <QuizReviewPage assessmentId={subPage === 'attempt' ? undefined : (detailId || '')} attemptId={subPage === 'attempt' ? detailId : undefined} onNavigate={(page, detail) => navigate(page, detail ? { id: detail } : undefined)} />;
      case 'quizzes': return <QuizzesListPage onNavigate={(page, detail) => navigate(page, detail ? { id: detail } : undefined)} />;
      case 'quiz-attempt': return <QuizAttemptPage attemptId={detailId || ''} onNavigate={(page, detail) => navigate(page, detail ? { id: detail } : undefined)} />;
      default: return null;
    }
  };

  const renderCurrentPage = () => {
    if (informationalFeature) return <GlobalServiceView page={currentPage} onNavigate={(page) => navigate(page)} />;
    if (currentPage === 'user-profile') {
      return <section className="p-6 text-slate-200" aria-label="الملف الشخصي"><h2 className="text-lg font-bold">إعدادات الملف الشخصي</h2><p className="mt-2 text-sm text-slate-400">يمكنك تحديث بيانات حسابك من نافذة الملف الشخصي.</p></section>;
    }
    return renderSchoolOperations() ?? renderLearningOperations() ?? renderAssessments()
      ?? <AdminDashboardPage onNavigate={(page) => navigate(page)} />;
  };

  return <PlatformLayout currentPage={currentPage} onNavigate={(page) => navigate(page)} onExitPlatform={onExitPlatform} onOpenPersonalSpace={openPersonalSpace} personalNavigationError={personalNavigationError}>{renderCurrentPage()}</PlatformLayout>;
};

export const AppPlatform: React.FC<AppPlatformProps> = (props) => <PlatformAuthProvider><PlatformRoot {...props} /></PlatformAuthProvider>;
export default AppPlatform;
