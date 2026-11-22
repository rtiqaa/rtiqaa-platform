import { X, ArrowLeftRight } from 'lucide-react';

import type { StudentEnrollmentStatus } from '../../types';
import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentPlacement = (model: StudentsPageModel) => {
  const {
    classrooms,
    academicYears,
    isTransferOpen,
    isTransferSaving,
    transferError,
    transferForm,
    setTransferForm,
    closeTransferModal,
    handleSaveTransferOrEnrollment,
    selectedStudentObj,
  } = model;

  const renderFooter = () => {
    const renderForm = () => {
      const renderFields = () => {
        const renderFooter2 = () => (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1 font-medium">الشعبة الدراسية (الصف) *</label>
              <select
                required={transferForm.mode === 'TRANSFER'}
                value={transferForm.classroomId}
                onChange={(e) => setTransferForm({ ...transferForm, classroomId: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-teal-500"
              >
                <option value="">اختر الشعبة الدراسية</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {transferForm.mode === 'TRANSFER' ? (
              <div>
                <label className="block text-slate-400 mb-1 font-medium">السنة الدراسية</label>
                <select
                  value={transferForm.academicYearId}
                  onChange={(e) => setTransferForm({ ...transferForm, academicYearId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  <option value="">العام الدراسي الحالي الافتراضي</option>
                  {academicYears.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-slate-400 mb-1 font-medium">حالة التسجيل في الصف *</label>
                <select
                  value={transferForm.enrollmentStatus}
                  onChange={(e) =>
                    setTransferForm({
                      ...transferForm,
                      enrollmentStatus: e.target.value as StudentEnrollmentStatus,
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  <option value="ACTIVE">قيد نشط (ACTIVE)</option>
                  <option value="SUSPENDED">موقوف مؤقتاً (SUSPENDED)</option>
                  <option value="TRANSFERRED">منقول (TRANSFERRED)</option>
                  <option value="WITHDRAWN">منسحب (WITHDRAWN)</option>
                  <option value="GRADUATED">متخرج (GRADUATED)</option>
                </select>
              </div>
            )}
          </div>
        );

        const renderPanel = () => (
          <div className="flex gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => setTransferForm({ ...transferForm, mode: 'TRANSFER' })}
              className={`flex-1 py-2 rounded-lg font-bold transition-colors ${
                transferForm.mode === 'TRANSFER' ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              نقل الشعبة / تسكين جديد
            </button>
            <button
              type="button"
              onClick={() => setTransferForm({ ...transferForm, mode: 'ENROLLMENT_STATUS' })}
              className={`flex-1 py-2 rounded-lg font-bold transition-colors ${
                transferForm.mode === 'ENROLLMENT_STATUS'
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              تغيير حالة القيد الحالي
            </button>
          </div>
        );

        const renderFooter3 = () => (
          <div className="pt-3 border-t border-slate-800 flex justify-end gap-2">
            <button
              type="button"
              onClick={closeTransferModal}
              className="px-3 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isTransferSaving}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold disabled:opacity-50"
            >
              {isTransferSaving
                ? 'جارٍ الحفظ...'
                : transferForm.mode === 'TRANSFER'
                  ? 'اعتماد التسكين / النقل'
                  : 'حفظ حالة القيد'}
            </button>
          </div>
        );

        return (
          <fieldset disabled={isTransferSaving} className="space-y-4">
            {transferError && (
              <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-300">
                {transferError}
              </div>
            )}

            {transferForm.enrollmentId && renderPanel()}

            {renderFooter2()}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1 font-medium">رقم الكشف في الشعبة (اختياري)</label>
                <input
                  type="text"
                  placeholder="مثال: 12"
                  value={transferForm.rollNumber}
                  onChange={(e) => setTransferForm({ ...transferForm, rollNumber: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-teal-500"
                />
              </div>
              {transferForm.mode === 'TRANSFER' && (
                <div>
                  <label className="block text-slate-400 mb-1 font-medium">تاريخ سريان النقل / التسكين</label>
                  <input
                    type="date"
                    value={transferForm.effectiveDate}
                    onChange={(e) => setTransferForm({ ...transferForm, effectiveDate: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-teal-500"
                  />
                </div>
              )}
            </div>

            {transferForm.mode === 'TRANSFER' && (
              <div>
                <label className="block text-slate-400 mb-1 font-medium">سبب النقل / ملاحظات القرار</label>
                <input
                  type="text"
                  placeholder="مثال: موازنة أعداد الطلاب بين الشعب..."
                  value={transferForm.reason}
                  onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-teal-500"
                />
              </div>
            )}

            {renderFooter3()}
          </fieldset>
        );
      };

      return (
        <form onSubmit={handleSaveTransferOrEnrollment} aria-busy={isTransferSaving} className="p-5 space-y-4 text-xs">
          {renderFields()}
        </form>
      );
    };

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-teal-400" />
            <span>تسكين الطالب ونقل الشعبة وحالة القيد ({selectedStudentObj?.fullName})</span>
          </h2>
          <button
            aria-label="إغلاق نافذة التسكين والنقل"
            disabled={isTransferSaving}
            onClick={closeTransferModal}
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
    isTransferOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
