import React, { useState } from 'react';
import { ArrowUpRight, Layers, ShieldCheck } from 'lucide-react';
import { platformApi } from '../services/api';
import type { Classroom, PlatformPage } from '../types';
import {
  adminDashboardMessages,
  formatDashboardAuditAction,
  formatDashboardDateTime,
} from './adminDashboardMessages';
import type { RecentAuditLog } from './adminDashboardTypes';
import type { PlatformLocale } from './usePlatformLocale.ts';

interface AdminDashboardOperationsProps {
  classrooms: Classroom[];
  recentLogs: RecentAuditLog[];
  locale: PlatformLocale;
  timezone?: string;
  onNavigate: (page: PlatformPage) => void;
}

type DashboardCopy = (typeof adminDashboardMessages)[PlatformLocale];

const ClassroomStructurePanel: React.FC<{
  classrooms: Classroom[];
  copy: DashboardCopy;
  locale: PlatformLocale;
  onNavigate: (page: PlatformPage) => void;
}> = ({ classrooms, copy, locale, onNavigate }) => {
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  return (
    <div className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-200">
          <Layers className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          {copy.structure}
        </h3>
        <button
          type="button"
          onClick={() => onNavigate('academic')}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 text-xs text-emerald-400 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        >
          {copy.viewAll}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-2.5">
        {classrooms.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">{copy.noClassrooms}</p>
        ) : classrooms.slice(0, 4).map((classroom) => (
          <div
            key={classroom.id}
            className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-950 p-3"
          >
            <span className="block min-w-0 truncate text-xs font-bold text-slate-200">{classroom.name}</span>
            <span className="shrink-0 text-[11px] text-slate-400">
              {copy.capacity}:{' '}
              {classroom.capacity == null
                ? copy.capacityUnknown
                : `${number(classroom.capacity)} ${copy.studentsUnit}`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

const AuditLogStatus: React.FC<{
  isVisible: boolean;
  isLoading: boolean;
  hasError: boolean;
  copy: DashboardCopy;
  onRetry: () => void;
}> = ({ isVisible, isLoading, hasError, copy, onRetry }) => (
  <>
    {isVisible && isLoading && (
      <p className="py-3 text-center text-xs text-slate-400" role="status">{copy.auditLoading}</p>
    )}
    {isVisible && hasError && (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3" role="alert">
        <span className="text-xs text-rose-300">{copy.auditLoadError}</span>
        <button type="button" onClick={onRetry} className="min-h-10 rounded-lg px-3 text-xs font-bold text-slate-100 hover:bg-slate-800">
          {copy.auditRetry}
        </button>
      </div>
    )}
  </>
);

const AuditLogRow: React.FC<{
  log: RecentAuditLog;
  copy: DashboardCopy;
  locale: PlatformLocale;
  timezone?: string;
}> = ({ log, copy, locale, timezone }) => (
  <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-950 p-3 text-xs">
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" />
      <div className="min-w-0">
        <span className="block truncate font-bold text-slate-200">{formatDashboardAuditAction(log.action, locale)}</span>
        <span className="block truncate text-[11px] text-slate-400">{log.userEmail || copy.system}</span>
      </div>
    </div>
    <time className="shrink-0 text-[10px] text-slate-500" dateTime={log.timestamp}>
      {formatDashboardDateTime(new Date(log.timestamp), locale, timezone)}
    </time>
  </div>
);

const hasAuditLogEntries = (logs: RecentAuditLog[], logsLoaded: boolean) =>
  logsLoaded && logs.length > 0;

const shouldShowEmptyAuditMessage = (
  showEntries: boolean,
  isLoading: boolean,
  hasError: boolean,
) => !showEntries && !isLoading && !hasError;

const AuditLogEntries: React.FC<{
  logs: RecentAuditLog[];
  logsLoaded: boolean;
  isLoading: boolean;
  hasError: boolean;
  copy: DashboardCopy;
  locale: PlatformLocale;
  timezone?: string;
}> = ({ logs, logsLoaded, isLoading, hasError, copy, locale, timezone }) => {
  const showEntries = hasAuditLogEntries(logs, logsLoaded);
  const showEmptyMessage = shouldShowEmptyAuditMessage(showEntries, isLoading, hasError);
  let content: React.ReactNode = null;

  if (showEntries) {
    content = logs.map((log) => (
      <AuditLogRow key={log.id} log={log} copy={copy} locale={locale} timezone={timezone} />
    ));
  } else if (showEmptyMessage) {
    content = <p className="py-4 text-center text-xs text-slate-500">{copy.noRecentActivity}</p>;
  }

  return (
    <div id="admin-audit-log-list" className="max-h-[32rem] space-y-2 overflow-y-auto">
      {content}
    </div>
  );
};

const AuditLogPanel: React.FC<{
  recentLogs: RecentAuditLog[];
  copy: DashboardCopy;
  locale: PlatformLocale;
  timezone?: string;
}> = ({ recentLogs, copy, locale, timezone }) => {
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [auditLogs, setAuditLogs] = useState<RecentAuditLog[] | null>(null);
  const [isAuditLoading, setIsAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState(false);

  const loadAuditLogs = async () => {
    setIsAuditLoading(true);
    setAuditError(false);
    try {
      const response = await platformApi.getAuditLogs();
      if (!response.success || !Array.isArray(response.data)) throw new Error('Invalid audit log response');
      setAuditLogs(response.data as RecentAuditLog[]);
    } catch {
      setAuditError(true);
    } finally {
      setIsAuditLoading(false);
    }
  };

  const toggleAuditLogs = () => {
    if (showAllLogs) {
      setShowAllLogs(false);
      return;
    }
    setShowAllLogs(true);
    if (auditLogs === null && !isAuditLoading) loadAuditLogs();
  };
  const visibleLogs = showAllLogs ? auditLogs ?? [] : recentLogs;
  const logsLoaded = !showAllLogs || auditLogs !== null;

  return (
    <div className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/60 p-5 sm:col-span-2 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-200">
          <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          {copy.recentActivity}
        </h3>
        <button
          type="button"
          onClick={toggleAuditLogs}
          disabled={isAuditLoading}
          aria-expanded={showAllLogs}
          aria-controls="admin-audit-log-list"
          className="min-h-10 rounded-lg px-2 text-xs font-semibold text-emerald-400 hover:underline disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        >
          {showAllLogs ? copy.auditShowRecent : copy.auditShowAll}
        </button>
      </div>
      <AuditLogStatus
        isVisible={showAllLogs}
        isLoading={isAuditLoading}
        hasError={auditError}
        copy={copy}
        onRetry={loadAuditLogs}
      />
      <AuditLogEntries
        logs={visibleLogs}
        logsLoaded={logsLoaded}
        isLoading={isAuditLoading}
        hasError={auditError}
        copy={copy}
        locale={locale}
        timezone={timezone}
      />
    </div>
  );
};

export const AdminDashboardOperations: React.FC<AdminDashboardOperationsProps> = ({
  classrooms,
  recentLogs,
  locale,
  timezone,
  onNavigate,
}) => {
  const copy = adminDashboardMessages[locale];

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-3 sm:gap-5">
      <ClassroomStructurePanel
        classrooms={classrooms}
        copy={copy}
        locale={locale}
        onNavigate={onNavigate}
      />
      <AuditLogPanel recentLogs={recentLogs} copy={copy} locale={locale} timezone={timezone} />
    </section>
  );
};
