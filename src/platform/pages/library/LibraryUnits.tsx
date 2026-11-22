import { Badge } from '../../components/Badge';

import { BookOpen, Compass, Plus, Trash2, Edit, AlertCircle, Loader2 } from 'lucide-react';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryUnits = (model: DigitalLibraryPageModel) => {
  const {
    resources,
    courses,
    units,
    isLoading: resourcesLoading,
    resourcesError,
    unitsLoading,
    unitsError,
    activeTab,
    setActiveTab,
    setSelectedCourse,
    setSelectedTerm,
    setSelectedUnit,
    setSelectedLesson,
    setIsAddUnitModalOpen,
    setEditingUnit,
    setUnitTitle,
    setUnitDescription,
    canManage,
    loadAllUnits,
    handleEditUnit,
    handleDeleteUnit,
  } = model;

  const renderHeader = () => (
    <div className="bg-slate-900/60 p-4 rounded-2xl border border-slate-800 flex items-center justify-between">
      <div>
        <h2 className="text-sm font-bold text-white">هيكل الوحدات المنهجية والفصول الدراسية</h2>
        <p className="text-xs text-slate-400">تنظيم المحتوى التعليمي في وحدات مترابطة تتبع معايير المنهج الوطني</p>
      </div>
      {canManage && (
        <button
          onClick={() => {
            setEditingUnit(null);
            setUnitTitle('');
            setUnitDescription('');
            setIsAddUnitModalOpen(true);
          }}
          className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة وحدة جديدة</span>
        </button>
      )}
    </div>
  );

  return (
    activeTab === 'CURRICULUM_UNITS' && (
      <div className="space-y-4">
        {renderHeader()}

        {unitsLoading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            جاري تحميل الوحدات الدراسية...
          </div>
        ) : unitsError ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-3xl border border-rose-500/30 bg-rose-950/20 p-10 text-center"
          >
            <AlertCircle className="h-8 w-8 text-rose-400" />
            <p className="text-sm text-rose-200">{unitsError}</p>
            <button
              onClick={loadAllUnits}
              className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-slate-100"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : courses.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center text-sm text-slate-400">
            لا توجد مقررات متاحة لعرض وحداتها.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {courses.map((course) => {
              const courseUnits = units.filter((u) => u.courseId === course.id);
              const courseResources = resources.filter((r) => r.courseId === course.id);

              const renderHeader2 = () => (
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center">
                      <BookOpen className="w-4 h-4 text-cyan-400" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">{course.title}</h3>
                      <p className="text-[11px] text-slate-400">{course.subjectName || 'مقرر دراسي'}</p>
                    </div>
                  </div>
                  <Badge variant="cyan" size="sm">
                    {courseUnits.length} وحدات
                  </Badge>
                </div>
              );

              return (
                <div key={course.id} className="bg-slate-900/70 border border-slate-800 rounded-2xl p-5 space-y-4">
                  {renderHeader2()}

                  {/* Units List */}
                  <div className="space-y-2">
                    {courseUnits.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">لم يتم تنظيم وحدات لهذا المقرر بعد.</p>
                    ) : (
                      courseUnits.map((u) => {
                        const unitRes = courseResources.filter((r) => r.unitId === u.id);

                        const renderPanel = () => (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTerm(course.termId || 'ALL');
                                setSelectedCourse(course.id);
                                setSelectedUnit(u.id);
                                setSelectedLesson('ALL');
                                setActiveTab('EXPLORE');
                              }}
                              className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/10"
                            >
                              <Compass className="h-3.5 w-3.5" />
                              استكشاف موارد الوحدة
                            </button>
                            <span className="text-[11px] text-cyan-400 font-semibold px-2 py-1 rounded bg-cyan-500/10">
                              {resourcesLoading ? '…' : resourcesError ? '—' : unitRes.length} أصول مطابقة
                            </span>
                            {canManage && (
                              <>
                                <button
                                  onClick={() => handleEditUnit(u)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-cyan-500/10 transition"
                                  title="تعديل الوحدة"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleDeleteUnit(u)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition"
                                  title="حذف الوحدة"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        );

                        return (
                          <div
                            key={u.id}
                            className="p-3 rounded-xl bg-slate-950 border border-slate-800/60 hover:border-slate-700 flex items-center justify-between transition"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="w-5 h-5 rounded-full bg-slate-800 text-slate-300 text-[10px] font-bold flex items-center justify-center">
                                  {u.orderIndex}
                                </span>
                                <h4 className="text-xs font-bold text-slate-200">{u.title}</h4>
                              </div>
                              {u.description && <p className="text-[11px] text-slate-400 pr-7">{u.description}</p>}
                            </div>

                            {renderPanel()}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    )
  );
};
