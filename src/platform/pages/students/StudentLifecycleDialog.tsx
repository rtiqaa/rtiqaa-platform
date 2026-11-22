import { X, Activity } from 'lucide-react';

import type { StudentLifecycleStatus } from '../../types';
import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentLifecycle = (model: StudentsPageModel) => {
  const {
    classrooms,
    academicYears,
    isTransitionOpen,
    isTransitionSaving,
    transitionError,
    transitionForm,
    setTransitionForm,
    closeTransitionModal,
    handleStatusTransition,
  } = model;

  const renderFooter = () => {
    const renderForm = () => {
      const renderFields = () => {
        const renderPanel = () => (
          <div className="space-y-3">
            <div>
              <label className="block text-slate-400 mb-1 font-medium">الشعبة عند التنشيط</label>
              <select
                value={transitionForm.classroomId}
                onChange={(e) => setTransitionForm({ ...transitionForm, classroomId: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100"
              >
                <option value="">استعادة الشعبة السابقة إذا كانت صالحة</option>
                <option value="UNPLACED">نشط دون شعبة حاليًا</option>
                {classrooms.map((classroom) => (
                  <option key={classroom.id} value={classroom.id}>
                    {classroom.name}
                  </option>
                ))}
              </select>
            </div>
            {transitionForm.classroomId && transitionForm.classroomId !== 'UNPLACED' && (
              <div>
                <label className="block text-slate-400 mb-1 font-medium">العام الدراسي</label>
                <select
                  value={transitionForm.academicYearId}
                  onChange={(e) => setTransitionForm({ ...transitionForm, academicYearId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100"
                >
                  <option value="">العام الحالي</option>
                  {academicYears.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        );

        return (
          <fieldset disabled={isTransitionSaving} className="space-y-4">
            <div>
              <label className="block text-slate-400 mb-1 font-medium">الحالة الأكاديمية الجديدة *</label>
              <select
                value={transitionForm.newStatus}
                onChange={(e) =>
                  setTransitionForm({ ...transitionForm, newStatus: e.target.value as StudentLifecycleStatus })
                }
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="ACTIVE">نشط ومنتظم (Active)</option>
                <option value="PROBATION">تحت الملاحظة الأكاديمية (Probation)</option>
                <option value="SUSPENDED">موقوف مؤقتاً (Suspended)</option>
                <option value="WITHDRAWN">منسحب نهائياً (Withdrawn)</option>
                <option value="TRANSFERRED">منقول لمدرسة أخرى (Transferred)</option>
                <option value="GRADUATED">متخرج (Graduated)</option>
              </select>
            </div>

            {(transitionForm.newStatus === 'ACTIVE' || transitionForm.newStatus === 'PROBATION') && renderPanel()}

            <div>
              <label className="block text-slate-400 mb-1 font-medium">سبب التغيير والقرار الأكاديمي *</label>
              <textarea
                required
                rows={3}
                placeholder="سبب الانتقال الأكاديمي أو القرار الإداري..."
                value={transitionForm.reason}
                onChange={(e) => setTransitionForm({ ...transitionForm, reason: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-medium">تاريخ سريان القرار</label>
              <input
                type="date"
                value={transitionForm.effectiveDate}
                onChange={(e) => setTransitionForm({ ...transitionForm, effectiveDate: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="pt-3 border-t border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeTransitionModal}
                className="px-3 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isTransitionSaving}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold disabled:opacity-50"
              >
                {isTransitionSaving ? 'جارٍ اعتماد القرار...' : 'اعتماد القرار الأكاديمي'}
              </button>
            </div>
          </fieldset>
        );
      };

      return (
        <form onSubmit={handleStatusTransition} aria-busy={isTransitionSaving} className="p-5 space-y-4 text-xs">
          {transitionError && (
            <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
              {transitionError}
            </div>
          )}
          {renderFields()}
        </form>
      );
    };

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-400" />
            <span>تعديل الحالة الأكاديمية للطالب (Lifecycle)</span>
          </h2>
          <button
            aria-label="إغلاق تعديل الحالة الأكاديمية"
            disabled={isTransitionSaving}
            onClick={closeTransitionModal}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {renderForm()}
      </div>
    );
  };

  return (
    isTransitionOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
