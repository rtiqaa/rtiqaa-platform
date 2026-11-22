import React, { useRef, useState } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { platformApi } from '../../services/api';
import { refreshAfterAcademicWrite } from './academicWriteFeedback';
import { useAcademicMutationContext } from './academicMutationContext';
import type { Subject } from '../../types';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';

interface Props {
  subjects: Subject[];
  onRefresh: () => Promise<void>;
}

export const AcademicSubjectsSection: React.FC<Props> = ({ subjects, onRefresh }) => {
  const [isAddSubjectOpen, setIsAddSubjectOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  // Subject
  const [newSubName, setNewSubName] = useState('');
  const [newSubCode, setNewSubCode] = useState('');
  const [newSubDesc, setNewSubDesc] = useState('');
  const [newSubColor, setNewSubColor] = useState('#10b981');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const beginMutationContext = useAcademicMutationContext();


  const handleCreateSubject = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const name = newSubName.trim();
    const code = newSubCode.trim().toUpperCase();
    if (!name || !code) {
      alert('اسم المادة ورمزها مطلوبان.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.createSubject({
        name, code, description: newSubDesc.trim(), color: newSubColor,
      });
      setIsAddSubjectOpen(false);
      setNewSubName('');
      setNewSubCode('');
      setNewSubDesc('');
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر إنشاء المادة');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleUpdateSubject = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current || !editingSubject) return;
    const name = editingSubject.name.trim();
    const code = editingSubject.code.trim().toUpperCase();
    if (!name || !code) {
      alert('اسم المادة ورمزها مطلوبان.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.updateSubject(editingSubject.id, {
        name, code, color: editingSubject.color,
        description: editingSubject.description?.trim(),
      });
      setEditingSubject(null);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر تحديث المادة');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleDeleteSubject = async (id: string) => {
    if (pending.current) return;
    if (!window.confirm('هل أنت متأكد من حذف هذه المادة الدراسية؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.deleteSubject(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حذف المادة');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" aria-label="المواد الدراسية" dir="rtl">
      <div className="flex justify-start">
        <button type="button" disabled={saving} onClick={() => setIsAddSubjectOpen(true)}
          className="px-4 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" /> إضافة مادة دراسية
        </button>
      </div>
      {!subjects.length && (
        <p className="p-5 rounded-2xl border border-slate-800 bg-slate-900/60 text-slate-400 text-sm">
          لا توجد مواد دراسية في هذه المؤسسة بعد.
        </p>
      )}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {subjects.map((s) => (
            <div
              key={s.id}
              className="p-6 rounded-3xl bg-slate-900/60 border border-slate-800 hover:border-purple-500/30 transition space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3.5 h-3.5 rounded-full ring-2 ring-slate-800"
                      style={{ backgroundColor: s.color || '#8b5cf6' }}
                    />
                    <span className="font-bold text-sm text-slate-100">{s.name}</span>
                  </div>
                  <Badge variant="purple" size="sm">
                    {s.code}
                  </Badge>
                </div>
                {s.description ? (
                  <p className="text-xs text-slate-400 leading-relaxed line-clamp-3">{s.description}</p>
                ) : (
                  <p className="text-xs text-slate-500 italic">لا يوجد وصف للمادة</p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                <span className="text-slate-500 font-mono text-[11px]">ID: {s.id.substring(0, 10)}...</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setEditingSubject({ ...s })} disabled={saving}
                    className="p-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 transition"
                    title="تعديل المادة"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDeleteSubject(s.id)} disabled={saving}
                    className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition flex items-center gap-1"
                    title="حذف المادة"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="text-[11px]">حذف</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      {/* Add Subject Modal */}
      <Modal isOpen={isAddSubjectOpen} isBusy={saving} onClose={() => { if (!saving) setIsAddSubjectOpen(false); }} title="إضافة مادة دراسية جديدة">
        <form onSubmit={handleCreateSubject} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">اسم المادة:</label>
            <input
              type="text"
              required
              value={newSubName}
              onChange={(e) => setNewSubName(e.target.value)}
              placeholder="مثال: علم البيانات والذكاء الاصطناعي"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">رمز المادة (Code):</label>
              <input
                type="text"
                required
                value={newSubCode}
                onChange={(e) => setNewSubCode(e.target.value.toUpperCase())}
                placeholder="AI-201"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">اللون التعريفي:</label>
              <input
                type="color"
                value={newSubColor}
                onChange={(e) => setNewSubColor(e.target.value)}
                className="w-full h-10 p-1 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">وصف المادة:</label>
            <textarea
              value={newSubDesc}
              onChange={(e) => setNewSubDesc(e.target.value)}
              rows={3}
              placeholder="مخرجات التعلم والمحاور الرئيسية..."
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => setIsAddSubjectOpen(false)} disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={saving}
              className="px-5 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold"
            >
              {saving ? 'جارٍ الحفظ...' : 'حفظ المادة'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(editingSubject)} isBusy={saving} onClose={() => { if (!saving) setEditingSubject(null); }} title="تعديل المادة الدراسية">
        {editingSubject && (
          <form onSubmit={handleUpdateSubject} className="space-y-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">اسم المادة:</label>
              <input
                required
                value={editingSubject.name}
                onChange={(e) => setEditingSubject({ ...editingSubject, name: e.target.value })}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-purple-500 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">رمز المادة:</label>
                <input
                  required
                  value={editingSubject.code}
                  onChange={(e) => setEditingSubject({ ...editingSubject, code: e.target.value.toUpperCase() })}
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:border-purple-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">اللون التعريفي:</label>
                <input
                  type="color"
                  value={editingSubject.color || '#10b981'}
                  onChange={(e) => setEditingSubject({ ...editingSubject, color: e.target.value })}
                  className="w-full h-10 p-1 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">وصف المادة:</label>
              <textarea
                value={editingSubject.description || ''}
                onChange={(e) => setEditingSubject({ ...editingSubject, description: e.target.value })}
                rows={3}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-purple-500 focus:outline-none text-xs"
              />
            </div>
            <div className="flex items-center justify-end gap-3 pt-3">
              <button type="button" onClick={() => setEditingSubject(null)} disabled={saving} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold">إلغاء</button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-purple-500 hover:bg-purple-400 text-slate-950 font-bold">{saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}</button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
};
