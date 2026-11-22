import React from 'react';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import type { PlatformPage } from '../types';
import { FEATURE_REGISTRY } from '../registry/FeatureRegistry';
import type { PlatformLocale } from './usePlatformLocale.ts';
import { adminDashboardMessages } from './adminDashboardMessages';

const adminModuleIds: PlatformPage[] = [
  'students',
  'users',
  'academic',
  'attendance',
  'courses',
  'lessons',
  'assignments',
  'quizzes',
  'gradebook',
  'library',
  'ai-assistant',
  'settings',
];

const isAdminModule = (id: PlatformPage) => {
  const feature = FEATURE_REGISTRY.find((entry) => entry.id === id);
  if (!feature || feature.status !== 'LIVE' || feature.requiresId) return false;
  return !feature.roles
    || feature.roles.some((role) => role === 'ORG_ADMIN' || role === 'SUPER_ADMIN');
};

const adminModules = adminModuleIds
  .map((id) => FEATURE_REGISTRY.find((entry) => entry.id === id))
  .filter((feature): feature is NonNullable<typeof feature> => Boolean(feature && isAdminModule(feature.id)));

interface AdminDashboardModuleDirectoryProps {
  locale: PlatformLocale;
  onNavigate: (page: PlatformPage) => void;
}

export const AdminDashboardModuleDirectory: React.FC<AdminDashboardModuleDirectoryProps> = ({
  locale,
  onNavigate,
}) => {
  const copy = adminDashboardMessages[locale];
  const moduleCount = new Intl.NumberFormat(locale).format(adminModules.length);

  return (
    <details className="group rounded-2xl border border-slate-800 bg-slate-900/40">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">
        <span className="min-w-0">
          <span id="dashboard-modules-heading" className="block text-sm font-bold text-slate-200">
            {copy.modulesTitle}
          </span>
          <span className="mt-1 block text-xs leading-5 text-slate-400">
            {copy.modulesDescription}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs font-semibold text-emerald-400">
          {copy.modulesCount.replace('{count}', moduleCount)}
          <ChevronDown
            className="h-4 w-4 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </span>
      </summary>

      <nav aria-labelledby="dashboard-modules-heading" className="border-t border-slate-800 p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {adminModules.map((feature) => {
            const Icon = feature.icon;
            return (
              <button
                key={feature.id}
                type="button"
                onClick={() => onNavigate(feature.id)}
                aria-label={`${feature.label[locale]}: ${feature.summary[locale]}`}
                className="group/item flex min-h-12 items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-start text-xs font-semibold text-slate-200 transition hover:border-emerald-500/50 hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                <Icon className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                <span className="min-w-0 flex-1">{feature.label[locale]}</span>
                <ArrowUpRight
                  className="h-3.5 w-3.5 shrink-0 text-slate-500 transition group-hover/item:text-emerald-400"
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </nav>
    </details>
  );
};
