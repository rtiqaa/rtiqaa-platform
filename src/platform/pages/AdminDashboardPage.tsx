import React, { useCallback, useEffect, useState } from 'react';
import { platformApi } from '../services/api';
import type { Classroom, PlatformPage } from '../types';
import { CsvImportModal } from '../components/CsvImportModal';
import { usePlatformLocale } from '../components/usePlatformLocale.ts';
import { AcademicAnalyticsPanel } from '../components/AcademicAnalyticsPanel';
import { AdminDashboardHeader } from '../components/AdminDashboardHeader';
import { AdminDashboardModuleDirectory } from '../components/AdminDashboardModuleDirectory';
import { AdminDashboardMetrics } from '../components/AdminDashboardMetrics';
import { AdminDashboardOperations } from '../components/AdminDashboardOperations';
import { adminDashboardMessages } from '../components/adminDashboardMessages';
import type { PlatformLocale } from '../components/usePlatformLocale.ts';
import type {
  AdminDashboardPageProps,
  AdminDashboardStats,
} from '../components/adminDashboardTypes';

export type { AdminDashboardPageProps } from '../components/adminDashboardTypes';

type DashboardCopy = (typeof adminDashboardMessages)[PlatformLocale];

const fetchAdminDashboardSnapshot = async () => {
  const [statsResponse, classroomResponse] = await Promise.all([
    platformApi.getDashboardStats(),
    platformApi.getClassrooms(),
  ]);
  if (
    !statsResponse.success
    || !statsResponse.data
    || !classroomResponse.success
    || !Array.isArray(classroomResponse.data)
  ) {
    throw new Error('Incomplete dashboard response');
  }
  return {
    stats: statsResponse.data as AdminDashboardStats,
    classrooms: classroomResponse.data as Classroom[],
  };
};

const useAdminDashboardData = (copy: DashboardCopy) => {
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadData = useCallback(async (preserveCurrentData = false) => {
    setIsLoading(!preserveCurrentData);
    setIsRefreshing(preserveCurrentData);
    setLoadError(null);
    try {
      const snapshot = await fetchAdminDashboardSnapshot();
      setStats(snapshot.stats);
      setClassrooms(snapshot.classrooms);
      setLastUpdated(new Date(snapshot.stats.generatedAt || Date.now()));
    } catch (error) {
      console.error(error);
      setLoadError(preserveCurrentData ? copy.refreshError : copy.loadError);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [copy]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return { stats, classrooms, isLoading, isRefreshing, loadError, lastUpdated, loadData };
};

const DashboardLoadingState: React.FC<{ copy: DashboardCopy }> = ({ copy }) => (
  <div className="flex min-h-[320px] flex-col items-center justify-center gap-3" role="status" aria-live="polite">
    <div className="w-8 h-8 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
    <p className="text-sm text-slate-400">{copy.loading}</p>
  </div>
);

const DashboardErrorState: React.FC<{ copy: DashboardCopy; message: string; onRetry: () => void }> = ({
  copy,
  message,
  onRetry,
}) => (
  <div className="flex min-h-[320px] flex-col items-center justify-center gap-4 text-center" role="alert">
    <p className="max-w-md text-sm text-rose-300">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="min-h-11 rounded-xl border border-slate-700 px-4 py-2 text-sm font-bold text-slate-200 hover:border-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
    >
      {copy.retry}
    </button>
  </div>
);

const AdminDashboardView: React.FC<{
  locale: PlatformLocale;
  copy: DashboardCopy;
  stats: AdminDashboardStats | null;
  classrooms: Classroom[];
  loadError: string | null;
  lastUpdated: Date | null;
  isRefreshing: boolean;
  isCsvModalOpen: boolean;
  setIsCsvModalOpen: (open: boolean) => void;
  loadData: (preserveCurrentData?: boolean) => Promise<void>;
  onNavigate: (page: PlatformPage) => void;
}> = ({
  locale,
  copy,
  stats,
  classrooms,
  loadError,
  lastUpdated,
  isRefreshing,
  isCsvModalOpen,
  setIsCsvModalOpen,
  loadData,
  onNavigate,
}) => (
  <div className="space-y-5 sm:space-y-6">
    <AdminDashboardHeader
      locale={locale}
      lastUpdated={lastUpdated}
      timezone={stats?.timezone}
      isRefreshing={isRefreshing}
      onOpenCsv={() => setIsCsvModalOpen(true)}
      onAddUser={() => onNavigate('users')}
      onRefresh={() => loadData(true)}
      onNavigate={onNavigate}
    />
    {loadError && stats && (
      <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200" role="status">
        {loadError}
      </p>
    )}
    <AdminDashboardModuleDirectory locale={locale} onNavigate={onNavigate} />
    {stats && <AdminDashboardMetrics locale={locale} stats={stats} />}
    <section aria-labelledby="academic-analytics-heading" className="space-y-3">
      <h3 id="academic-analytics-heading" className="sr-only">{copy.academicAnalytics}</h3>
      <AcademicAnalyticsPanel locale={locale} onNavigate={onNavigate} />
    </section>
    <AdminDashboardOperations
      classrooms={classrooms}
      recentLogs={stats?.recentLogs ?? []}
      locale={locale}
      timezone={stats?.timezone}
      onNavigate={onNavigate}
    />
    <CsvImportModal
      locale={locale}
      isOpen={isCsvModalOpen}
      onClose={() => setIsCsvModalOpen(false)}
      onSuccess={() => loadData(true)}
      classrooms={classrooms}
    />
  </div>
);

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({ onNavigate }) => {
  const { locale } = usePlatformLocale();
  const copy = adminDashboardMessages[locale];
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);
  const dashboard = useAdminDashboardData(copy);

  if (dashboard.isLoading && !dashboard.stats) return <DashboardLoadingState copy={copy} />;
  if (dashboard.loadError && !dashboard.stats) {
    return (
      <DashboardErrorState
        copy={copy}
        message={dashboard.loadError}
        onRetry={() => dashboard.loadData()}
      />
    );
  }

  return (
    <AdminDashboardView
      locale={locale}
      copy={copy}
      stats={dashboard.stats}
      classrooms={dashboard.classrooms}
      loadError={dashboard.loadError}
      lastUpdated={dashboard.lastUpdated}
      isRefreshing={dashboard.isRefreshing}
      isCsvModalOpen={isCsvModalOpen}
      setIsCsvModalOpen={setIsCsvModalOpen}
      loadData={dashboard.loadData}
      onNavigate={onNavigate}
    />
  );
};
