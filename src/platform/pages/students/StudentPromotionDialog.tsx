import { TrendingUp, X } from 'lucide-react';

import type { StudentsPageModel } from '../StudentsPage';

export const renderStudentPromotion = (model: StudentsPageModel) => {
  const {
    classrooms,
    academicYears,
    isBatchPromoteOpen,
    setIsBatchPromoteOpen,
    selectedStudentIds,
    batchForm,
    setBatchForm,
    handleBatchPromote,
  } = model;

  const renderFooter = () => {
    const renderForm = () => (
      <form onSubmit={handleBatchPromote} className="p-5 space-y-4 text-xs">
        <div>
          <label className="block text-slate-400 mb-1 font-medium">الشعبة والصف المستهدف *</label>
          <select
            required
            value={batchForm.targetClassroomId}
            onChange={(e) => setBatchForm({ ...batchForm, targetClassroomId: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
          >
            <option value="">اختر الشعبة الدراسية</option>
            {classrooms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-slate-400 mb-1 font-medium">العام الدراسي المستهدف *</label>
          <select
            required
            value={batchForm.targetAcademicYearId}
            onChange={(e) => setBatchForm({ ...batchForm, targetAcademicYearId: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
          >
            <option value="">اختر العام الدراسي</option>
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-slate-400 mb-1 font-medium">ملاحظات الترقية</label>
          <input
            type="text"
            placeholder="ترقية نهاية العام الدراسي..."
            value={batchForm.reason}
            onChange={(e) => setBatchForm({ ...batchForm, reason: e.target.value })}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-slate-100 focus:outline-none focus:border-purple-500"
          />
        </div>

        <div className="pt-3 border-t border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setIsBatchPromoteOpen(false)}
            className="px-3 py-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
          >
            إلغاء
          </button>
          <button type="submit" className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold">
            تنفيذ الترقية للطلاب المحددين
          </button>
        </div>
      </form>
    );

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-purple-400" />
            <span>الترقية والترحيل الجماعي ({selectedStudentIds.length} طالب)</span>
          </h2>
          <button onClick={() => setIsBatchPromoteOpen(false)} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {renderForm()}
      </div>
    );
  };

  return (
    isBatchPromoteOpen && (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        {renderFooter()}
      </div>
    )
  );
};
