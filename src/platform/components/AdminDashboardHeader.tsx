import React from 'react';
import {
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  GraduationCap,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { PlatformPage } from '../types';
import type { PlatformLocale } from './usePlatformLocale.ts';
import { adminDashboardMessages, formatDashboardDateTime } from './adminDashboardMessages';
import { Badge } from './Badge';

interface AdminDashboardHeaderProps {
  locale: PlatformLocale;
  lastUpdated: Date | null;
  timezone?: string;
  isRefreshing: boolean;
  onOpenCsv: () => void;
  onAddUser: () => void;
  onRefresh: () => void;
  onNavigate: (page: PlatformPage) => void;
}

const DashboardHeroCopy: React.FC<Pick<AdminDashboardHeaderProps, 'locale' | 'lastUpdated' | 'timezone'>> = ({
  locale,
  lastUpdated,
  timezone,
}) => {
  const copy = adminDashboardMessages[locale];

  return (
    <div className="z-10 min-w-0 space-y-2">
      <Badge variant="emerald">{copy.badge}</Badge>
      <h2 className="text-xl font-black leading-snug text-white sm:text-2xl">{copy.title}</h2>
      <p className="max-w-2xl text-xs leading-6 text-slate-300 sm:text-sm">{copy.description}</p>
      {lastUpdated && (
        <p className="flex items-center gap-1.5 text-[11px] text-slate-400" aria-live="polite">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{copy.lastUpdated}: {formatDashboardDateTime(lastUpdated, locale, timezone)}</span>
        </p>
      )}
    </div>
  );
};

const DashboardPrimaryActions: React.FC<Pick<AdminDashboardHeaderProps, 'locale' | 'isRefreshing' | 'onOpenCsv' | 'onAddUser' | 'onRefresh'>> = ({
  locale,
  isRefreshing,
  onOpenCsv,
  onAddUser,
  onRefresh,
}) => {
  const copy = adminDashboardMessages[locale];

  return (
    <div className="z-10 flex flex-wrap gap-2 md:max-w-[390px] md:justify-end">
      <button
              type="button"
              onClick={onOpenCsv}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-slate-900 px-3 py-2 text-xs font-bold text-emerald-300 transition hover:border-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 sm:flex-none"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              {copy.importStudents}
            </button>
            <button
              type="button"
              onClick={onAddUser}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white sm:flex-none"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {copy.addUser}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              aria-label={copy.refresh}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 transition hover:border-emerald-400 disabled:cursor-wait disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <RefreshCw
                className={isRefreshing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">
                {isRefreshing ? copy.refreshing : copy.refresh}
              </span>
            </button>
    </div>
  );
};

export const AdminDashboardHeader: React.FC<AdminDashboardHeaderProps> = ({
  locale,
  lastUpdated,
  timezone,
  isRefreshing,
  onOpenCsv,
  onAddUser,
  onRefresh,
  onNavigate,
}) => {
  const copy = adminDashboardMessages[locale];

  return (
    <>
      <section className="relative flex flex-col gap-4 overflow-hidden rounded-3xl border border-emerald-500/20 bg-gradient-to-r from-emerald-950/60 via-slate-900/80 to-slate-950/80 p-5 backdrop-blur-xl sm:p-7 md:flex-row md:items-center md:justify-between">
        <DashboardHeroCopy locale={locale} lastUpdated={lastUpdated} timezone={timezone} />

        <DashboardPrimaryActions
          locale={locale}
          isRefreshing={isRefreshing}
          onOpenCsv={onOpenCsv}
          onAddUser={onAddUser}
          onRefresh={onRefresh}
        />
      </section>

      <section
        aria-label={copy.quickActions}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3"
      >
        <button
          type="button"
          onClick={() => onNavigate('students')}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-emerald-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        >
          <GraduationCap className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          {copy.openStudents}
        </button>
        <button
          type="button"
          onClick={() => onNavigate('attendance')}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-blue-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        >
          <ClipboardCheck className="h-4 w-4 text-blue-400" aria-hidden="true" />
          {copy.openAttendance}
        </button>
        <button
          type="button"
          onClick={() => onNavigate('courses')}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-purple-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        >
          <BookOpen className="h-4 w-4 text-purple-400" aria-hidden="true" />
          {copy.openCourses}
        </button>
        <button
          type="button"
          onClick={() => onNavigate('assignments')}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-amber-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
        >
          <ClipboardList className="h-4 w-4 text-amber-400" aria-hidden="true" />
          {copy.openAssignments}
        </button>
      </section>
    </>
  );
};
