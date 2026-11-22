import { Badge } from '../../components/Badge';

import { StatCard } from '../../components/StatCard';
import {
  BookOpen,
  Layers,
  Plus,
  Eye,
  Download,
  CheckCircle2,
  User as UserIcon,
  AlertCircle,
  FolderPlus,
  BookMarked,
  BarChart3,
  Compass,
} from 'lucide-react';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryHeader = (model: DigitalLibraryPageModel) => {
  const { setIsAddResourceModalOpen, setIsAddUnitModalOpen, canManage, resetForm } = model;

  const renderPanel = () => (
    <div className="flex flex-wrap items-center gap-2">
      {canManage && (
        <>
          <button
            onClick={() => setIsAddUnitModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 flex items-center gap-2 transition"
          >
            <FolderPlus className="w-4 h-4 text-emerald-400" />
            <span>إضافة وحدة دراسية</span>
          </button>

          <button
            onClick={() => {
              resetForm();
              setIsAddResourceModalOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-xs font-bold text-slate-950 flex items-center gap-2 shadow-lg shadow-cyan-500/20 transition"
          >
            <Plus className="w-4 h-4" />
            <span>رفع / إضافة مورد تعليمي</span>
          </button>
        </>
      )}
    </div>
  );

  const renderHeader = () => (
    <div className="flex items-center gap-4">
      <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-cyan-500 to-blue-500 p-0.5 shadow-lg shadow-cyan-500/20 flex items-center justify-center">
        <BookMarked className="w-6 h-6 text-slate-950" />
      </div>
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black text-white">المكتبة التعليمية الرقمية والمحتوى المنهجي</h1>
          <Badge variant="cyan" size="sm">
            Phase 5.1
          </Badge>
        </div>
        <p className="text-xs text-slate-400 mt-1">
          مستودع الأصول والمقررات الرقمية التفاعلية، تنظيم الوحدات الدراسية، والتكامل مع الذكاء الاصطناعي
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-6 rounded-3xl border border-slate-800 backdrop-blur-xl">
      {renderHeader()}

      {renderPanel()}
    </div>
  );
};

export const renderLibraryFeedback = (model: DigitalLibraryPageModel) => {
  const { feedbackBanner, setFeedbackBanner } = model;
  return (
    feedbackBanner && (
      <div
        role="status"
        className={`flex items-center justify-between gap-2 rounded-2xl border p-4 text-xs ${
          feedbackBanner.type === 'success'
            ? 'border-emerald-500/30 bg-emerald-950/20 text-emerald-200'
            : 'border-rose-500/30 bg-rose-950/20 text-rose-200'
        }`}
      >
        <span className="flex items-center gap-2">
          {feedbackBanner.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{feedbackBanner.message}</span>
        </span>
        <button onClick={() => setFeedbackBanner(null)} className="text-[11px] underline">
          إغلاق
        </button>
      </div>
    )
  );
};

export const renderLibraryMetadataError = (model: DigitalLibraryPageModel) => {
  const { metadataError, metadataLoading, loadInitialData } = model;
  return (
    metadataError && (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4 text-xs text-amber-200"
      >
        <span className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {metadataError}
        </span>
        <button
          onClick={() => { loadInitialData(); }}
          disabled={metadataLoading}
          className="shrink-0 font-bold underline disabled:opacity-50"
        >
          {metadataLoading ? 'جارٍ إعادة المحاولة...' : 'إعادة المحاولة'}
        </button>
      </div>
    )
  );
};

export const renderLibraryInitialResourceError = (model: DigitalLibraryPageModel) => {
  const { initialResourceError } = model;
  return (
    initialResourceError && (
      <div
        role="alert"
        className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-950/20 p-4 text-xs text-rose-200"
      >
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span>{initialResourceError}</span>
      </div>
    )
  );
};

export const renderLibraryStatsLoading = (model: DigitalLibraryPageModel) => {
  const { statsLoading, canManage } = model;
  return canManage && statsLoading && <div className="text-xs text-slate-400">جاري تحميل تحليلات المكتبة...</div>;
};

export const renderLibraryStatsError = (model: DigitalLibraryPageModel) => {
  const { statsError, canManage, loadStats } = model;
  return (
    canManage &&
    statsError && (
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
    )
  );
};

export const renderLibraryStats = (model: DigitalLibraryPageModel) => {
  const { stats, canManage } = model;
  return (
    canManage &&
    stats && (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="إجمالي الأصول التعليمية"
          value={stats.totalResources.toString()}
          subtitle="مستندات، عروض، فيديوهات، وتطبيقات"
          icon={BookOpen}
          color="cyan"
        />
        <StatCard
          title="المشاهدات والتصفح"
          value={stats.totalViews.toString()}
          subtitle="تفاعل الطلاب والمعلمين مع الأصول"
          icon={Eye}
          color="blue"
        />
        <StatCard
          title="التحميلات والاستخدام"
          value={stats.totalDownloads.toString()}
          subtitle="المذكرات والملفات المحملة للتعلم الذاتي"
          icon={Download}
          color="emerald"
        />
        <StatCard
          title="الإنجازات المكتملة"
          value={stats.totalCompletions.toString()}
          subtitle="إتمام الوحدات والتجارب التفاعلية"
          icon={CheckCircle2}
          color="purple"
        />
      </div>
    )
  );
};

export const renderLibraryTabs = (model: DigitalLibraryPageModel) => {
  const { resources, activeTab, setActiveTab, canManage, isLoading, resourcesError } = model;
  const resourceCount = isLoading ? '…' : resourcesError ? '—' : resources.length;

  const renderAction = () => (
    <button
      onClick={() => setActiveTab('EXPLORE')}
      className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
        activeTab === 'EXPLORE'
          ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
      }`}
    >
      <Compass className="w-4 h-4" />
      <span>استكشاف المكتبة والأصول ({resourceCount})</span>
    </button>
  );

  const renderAction2 = () => (
    <button
      onClick={() => setActiveTab('CURRICULUM_UNITS')}
      className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
        activeTab === 'CURRICULUM_UNITS'
          ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
      }`}
    >
      <Layers className="w-4 h-4" />
      <span>الوحدات الدراسية والفصول</span>
    </button>
  );

  const renderManageTabs = () => (
    <>
      {canManage && (
        <button
          onClick={() => setActiveTab('MY_UPLOADS')}
          className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
            activeTab === 'MY_UPLOADS'
              ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <UserIcon className="w-4 h-4" />
          <span>مواردي المرفوعة</span>
        </button>
      )}

      {canManage && (
        <button
          onClick={() => setActiveTab('ANALYTICS')}
          className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
            activeTab === 'ANALYTICS'
              ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>تحليلات التعلم والمكتبة</span>
        </button>
      )}
    </>
  );

  return (
    <div
      role="tablist"
      aria-label="أقسام المكتبة"
      className="flex items-center gap-2 overflow-x-auto border-b border-slate-800 pb-2"
    >
      {renderAction()}

      {renderAction2()}

      {renderManageTabs()}
    </div>
  );
};
