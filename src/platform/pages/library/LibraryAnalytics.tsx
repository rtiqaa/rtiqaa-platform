import { AlertCircle, Loader2, GraduationCap, BarChart3 } from 'lucide-react';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryAnalytics = (model: DigitalLibraryPageModel) => {
  const { stats, statsLoading, statsError, activeTab, loadStats } = model;

  const renderHeader = (stats: NonNullable<DigitalLibraryPageModel['stats']>) => {
    const renderHeader2 = () => (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* By Subject Chart / Breakdown */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-3xl p-6 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-cyan-400" />
            <span>توزيع الموارد حسب المواد الدراسية</span>
          </h3>

          <div className="space-y-3">
            {stats.bySubject.map((s) => (
              <div key={s.subjectId} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">{s.subjectName}</span>
                  <span className="text-cyan-400 font-bold">{s.count} موارد</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-950 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 rounded-full"
                    style={{
                      width: `${Math.min(100, (s.count / Math.max(1, stats.totalResources)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* By Grade Chart / Breakdown */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-3xl p-6 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <GraduationCap className="w-4 h-4 text-emerald-400" />
            <span>توزيع الموارد حسب الصفوف والمراحل</span>
          </h3>

          <div className="space-y-3">
            {stats.byGrade.map((g) => (
              <div key={g.gradeLevelId} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">{g.gradeLevelName}</span>
                  <span className="text-emerald-400 font-bold">{g.count} موارد</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-950 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full"
                    style={{
                      width: `${Math.min(100, (g.count / Math.max(1, stats.totalResources)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );

    return <div className="space-y-6">{renderHeader2()}</div>;
  };

  const renderErrorState = () =>
    !statsLoading &&
    !statsError &&
    stats?.totalResources === 0 && (
      <div className="rounded-3xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
        <BarChart3 className="mx-auto mb-3 h-10 w-10 text-slate-600" />
        <p className="text-sm font-semibold text-slate-300">لا توجد بيانات تحليلية بعد</p>
        <p className="mt-1 text-xs text-slate-500">ستظهر الإحصاءات عند إضافة موارد وتسجيل تفاعل عليها.</p>
      </div>
    );

  const renderLoadingState = () =>
    statsLoading && (
      <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" />
        جاري تحميل التحليلات...
      </div>
    );

  return (
    activeTab === 'ANALYTICS' && (
      <div className="space-y-6">
        {renderLoadingState()}
        {statsError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-950/20 p-4 text-xs text-rose-200"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {statsError}
            </span>
            <button onClick={loadStats} className="shrink-0 font-bold underline">
              إعادة المحاولة
            </button>
          </div>
        )}
        {renderErrorState()}
        {stats && stats.totalResources > 0 && renderHeader(stats)}
      </div>
    )
  );
};
