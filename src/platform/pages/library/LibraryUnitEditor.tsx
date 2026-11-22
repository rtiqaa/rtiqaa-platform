import { Modal } from '../../components/Modal';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryUnitEditor = (model: DigitalLibraryPageModel) => {
  const {
    courses,
    isAddUnitModalOpen,
    setIsAddUnitModalOpen,
    editingUnit,
    setEditingUnit,
    unitCourseId,
    setUnitCourseId,
    unitTitle,
    setUnitTitle,
    unitDescription,
    setUnitDescription,
    handleCreateUnit,
  } = model;

  const renderForm = () => (
    <form onSubmit={handleCreateUnit} className="space-y-4">
      <div className="space-y-1.5">
        <label className="text-xs font-bold text-slate-300">المقرر الدراسي *</label>
        <select
          required
          disabled={Boolean(editingUnit)}
          value={unitCourseId}
          onChange={(e) => setUnitCourseId(e.target.value)}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-60"
        >
          <option value="">-- اختر المقرر الدراسي --</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-bold text-slate-300">عنوان الوحدة أو الفصل الدراسي *</label>
        <input
          type="text"
          required
          placeholder="مثال: الوحدة الثالثة: المتجهات والهندسة الفضائية"
          value={unitTitle}
          onChange={(e) => setUnitTitle(e.target.value)}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-bold text-slate-300">وصف الوحدة والمخرجات التعليمية</label>
        <textarea
          rows={3}
          placeholder="الأهداف والمفاهيم الأساسية التي تغطيها هذه الوحدة..."
          value={unitDescription}
          onChange={(e) => setUnitDescription(e.target.value)}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
        />
      </div>

      <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
        <button
          type="button"
          onClick={() => {
            setIsAddUnitModalOpen(false);
            setEditingUnit(null);
          }}
          className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-700 transition"
        >
          إلغاء
        </button>
        <button
          type="submit"
          className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
        >
          {editingUnit ? 'حفظ تعديلات الوحدة' : 'إنشاء الوحدة الدراسية'}
        </button>
      </div>
    </form>
  );

  return (
    isAddUnitModalOpen && (
      <Modal
        isOpen
        onClose={() => {
          setIsAddUnitModalOpen(false);
          setEditingUnit(null);
        }}
        title={editingUnit ? 'تعديل الوحدة الدراسية' : 'إضافة وحدة دراسية جديدة (Curriculum Unit)'}
        maxWidth="md"
      >
        {renderForm()}
      </Modal>
    )
  );
};
