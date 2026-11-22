import { BookOpen, AlertCircle, Loader2 } from 'lucide-react';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryUploads = (model: DigitalLibraryPageModel) => {
  const {
    myResources,
    myResourcesLoading,
    myResourcesError,
    activeTab,
    loadMyResources,
    handleOpenPreview,
    handleTogglePublishResource,
    handleEditResource,
    handleDeleteResource,
  } = model;
  return (
    activeTab === 'MY_UPLOADS' && (
      <div className="space-y-4">
        <div className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-white">مواردي المرفوعة</h2>
            <p className="mt-1 text-xs text-slate-400">الموارد التي أنشأها حسابك الحالي داخل المؤسسة.</p>
          </div>
          <span className="text-xs text-cyan-300">{myResources.length} مورد</span>
        </div>
        {myResourcesLoading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            جاري تحميل مواردك...
          </div>
        ) : myResourcesError ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-3xl border border-rose-500/30 bg-rose-950/20 p-10 text-center"
          >
            <AlertCircle className="h-8 w-8 text-rose-400" />
            <p className="text-sm text-rose-200">{myResourcesError}</p>
            <button
              onClick={loadMyResources}
              className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-slate-100"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : myResources.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
            <BookOpen className="mx-auto mb-3 h-10 w-10 text-slate-600" />
            <p className="text-sm font-semibold text-slate-300">لم ترفع أي موارد بعد</p>
            <p className="mt-1 text-xs text-slate-500">ستظهر هنا الموارد التي تنشئها بهذا الحساب.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {myResources.map((resource) => (
              <article
                key={resource.id}
                className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <h3 className="truncate text-sm font-bold text-white">{resource.title}</h3>
                  <p className="line-clamp-2 text-xs text-slate-400">
                    {resource.description || 'لا يوجد وصف لهذا المورد.'}
                  </p>
                  <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
                    <span>{resource.format}</span>
                    <span>•</span>
                    <span>
                      {resource.status === 'PUBLISHED' ? 'منشور' : resource.status === 'DRAFT' ? 'مسودة' : 'مؤرشف'}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleOpenPreview(resource)}
                    className="rounded-lg bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-300"
                  >
                    معاينة
                  </button>
                  <button
                    onClick={() => handleTogglePublishResource(resource)}
                    className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300"
                  >
                    {resource.status === 'PUBLISHED' ? 'إلغاء النشر' : 'نشر'}
                  </button>
                  <button
                    onClick={() => handleEditResource(resource)}
                    className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200"
                  >
                    تعديل
                  </button>
                  <button
                    onClick={() => handleDeleteResource(resource.id)}
                    className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300"
                  >
                    حذف
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    )
  );
};
