import React, { useRef, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { platformApi } from '../../services/api';
import { refreshAfterAcademicWrite } from './academicWriteFeedback';
import { useAcademicMutationContext } from './academicMutationContext';
import type { GradeLevel, Classroom } from '../../types';
import { Modal } from '../../components/Modal';
import { Badge } from '../../components/Badge';
import { parseClassroomCapacity, classroomCapacityDraft } from './academicClassroomCapacity';

interface Props {
  grades: GradeLevel[];
  classrooms: Classroom[];
  onRefresh: () => Promise<void>;
}

export const AcademicGradesClassroomsSection: React.FC<Props> = ({ grades, classrooms, onRefresh }) => {
  const [isAddGradeOpen, setIsAddGradeOpen] = useState(false);
  const [isAddClassOpen, setIsAddClassOpen] = useState(false);
  const [editingGrade, setEditingGrade] = useState<GradeLevel | null>(null);
  const [editingClassroom, setEditingClassroom] = useState<Classroom | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const beginMutationContext = useAcademicMutationContext();
  // Grade
  const [newGradeName, setNewGradeName] = useState('');
  const [newGradeSequence, setNewGradeSequence] = useState(1);

  // Classroom
  const [newClassName, setNewClassName] = useState('');
  const [newClassGradeId, setNewClassGradeId] = useState('');
  const [newClassCapacity, setNewClassCapacity] = useState('30');
  const unlinkedClassrooms = classrooms.filter(
    (classroom) => !grades.some((grade) => grade.id === classroom.gradeLevelId),
  );

  const openGrade = (grade?: GradeLevel) => {
    if (pending.current) return;
    setEditingGrade(grade ?? null);
    setNewGradeName(grade?.name ?? '');
    setNewGradeSequence(grade?.sequenceOrder ?? 1);
    setIsAddGradeOpen(true);
  };

  const openClassroom = (classroom?: Classroom) => {
    if (pending.current) return;
    const fallbackGradeId = grades[0]?.id ?? '';
    if (!classroom && !fallbackGradeId) return;
    setEditingClassroom(classroom ?? null);
    setNewClassName(classroom?.name ?? '');
    setNewClassGradeId(classroom?.gradeLevelId ?? fallbackGradeId);
    setNewClassCapacity(classroomCapacityDraft(classroom));
    setIsAddClassOpen(true);
  };

  const handleCreateGrade = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const name = newGradeName.trim();
    const sequenceOrder = Number(newGradeSequence);
    if (!name || !Number.isInteger(sequenceOrder) || sequenceOrder < 1 || sequenceOrder > 2147483647) {
      alert('أدخل اسم المستوى وترتيبًا صحيحًا موجبًا.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      if (editingGrade) await platformApi.updateGradeLevel(editingGrade.id, { name, sequenceOrder });
      else await platformApi.createGradeLevel({ name, sequenceOrder });
      setEditingGrade(null);
      setIsAddGradeOpen(false);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حفظ المرحلة الدراسية');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleCreateClassroom = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    const name = newClassName.trim();
    const capacity = parseClassroomCapacity(
      newClassCapacity,
      Boolean(editingClassroom && editingClassroom.capacity == null),
    );
    if (!name || !grades.some((grade) => grade.id === newClassGradeId)
      || capacity === null) {
      alert('أدخل اسم الشعبة ومرحلتها وسعة صحيحة موجبة.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      const payload = { name, gradeLevelId: newClassGradeId, ...(capacity === undefined ? {} : { capacity }) };
      if (editingClassroom) await platformApi.updateClassroom(editingClassroom.id, payload);
      else await platformApi.createClassroom(payload);
      setEditingClassroom(null);
      setIsAddClassOpen(false);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حفظ الشعبة');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const remove = async (kind: 'grade' | 'classroom', id: string) => {
    if (pending.current) return;
    const label = kind === 'grade' ? 'المرحلة الدراسية' : 'الشعبة الدراسية';
    if (!window.confirm('هل أنت متأكد من حذف ' + label + '؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      if (kind === 'grade') await platformApi.deleteGradeLevel(id);
      else await platformApi.deleteClassroom(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حذف ' + label);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleDeleteGrade = (id: string) => { void remove('grade', id); };
  const handleDeleteClassroom = (id: string) => { void remove('classroom', id); };

  return (
    <section className="space-y-4" dir="rtl" aria-label="إدارة المراحل والشعب">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => openGrade()} disabled={saving}
          className="px-3.5 py-2 rounded-xl bg-slate-900 border border-blue-500/30 text-blue-300 font-bold text-xs flex gap-1.5 items-center disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" /> مرحلة / صف
        </button>
        <button type="button" onClick={() => openClassroom()} disabled={saving || !grades.length}
          title={!grades.length ? 'أضف مستوى أكاديميًا أولًا' : undefined}
          className="px-3.5 py-2 rounded-xl bg-blue-500 text-slate-950 font-bold text-xs flex gap-1.5 items-center disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" /> شعبة / فصل
        </button>
      </div>
      {!grades.length && <p className="text-slate-400 text-sm rounded-xl border border-slate-800 p-4">
        لم تُنشأ مراحل أو مستويات أكاديمية بعد.
      </p>}
      {unlinkedClassrooms.length > 0 && (
        <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          توجد {unlinkedClassrooms.length} شعب لا تظهر مراحلها الأكاديمية في البيانات المحمّلة.
          راجع المراجع وصلاحية الوصول قبل إجراء أي تعديل.
        </p>
      )}
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {grades.map((g) => {
              const classInGrade = classrooms.filter((c) => c.gradeLevelId === g.id);
              return (
                <div key={g.id} className="p-6 rounded-3xl bg-slate-900/60 border border-slate-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-slate-100">{g.name}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant="blue" size="sm">
                          {classInGrade.length} شعب
                        </Badge>
                        <button type="button" onClick={() => openGrade(g)} disabled={saving} title="تعديل المرحلة"
                          aria-label={'تعديل المرحلة ' + g.name}
                          className="p-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 transition">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteGrade(g.id)} disabled={saving}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition"
                          title="حذف المرحلة"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-xs text-slate-400">الترتيب الأكاديمي: المستوى {g.sequenceOrder}</div>

                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <span className="text-xs font-semibold text-slate-400 block">الشعب الدراسية:</span>
                      {classInGrade.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">لا توجد شعب مسندة لهذا الصف</p>
                      ) : (
                        <div className="space-y-2">
                          {classInGrade.map((c) => (
                            <div
                              key={c.id}
                              className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs"
                            >
                              <div>
                                <span className="font-bold text-slate-200 block">{c.name}</span>
                                <span className="text-[10px] text-slate-400">السعة: {c.capacity == null ? 'غير محددة' : c.capacity + ' طالب'}</span>
                              </div>
                              <div className="flex items-center gap-2">
                              <button type="button" onClick={() => openClassroom(c)} disabled={saving}
                                title="تعديل الشعبة" aria-label={'تعديل الشعبة ' + c.name}
                                className="p-1 rounded bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 transition">
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => handleDeleteClassroom(c.id)} disabled={saving}
                                className="p-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition"
                                title="حذف الشعبة"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      <Modal isOpen={isAddGradeOpen} isBusy={saving}
        onClose={() => { if (!saving) { setIsAddGradeOpen(false); setEditingGrade(null); } }}
        title={editingGrade ? 'تعديل المرحلة / الصف' : 'إضافة مرحلة / صف دراسي'}>
        <form onSubmit={handleCreateGrade} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">اسم المرحلة / الصف:</label>
            <input
              type="text"
              required
              value={newGradeName}
              onChange={(e) => setNewGradeName(e.target.value)}
              placeholder="اسم المستوى حسب نظام المؤسسة"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">الترتيب التسلسلي:</label>
            <input
              type="number"
              required
              min={1}
              max={2147483647}
              value={newGradeSequence}
              onChange={(e) => setNewGradeSequence(Number(e.target.value))}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => { setIsAddGradeOpen(false); setEditingGrade(null); }} disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={saving}
              className="px-5 py-2 rounded-xl bg-blue-500 hover:bg-blue-400 text-slate-950 font-bold"
            >
              {saving ? 'جارٍ الحفظ...' : editingGrade ? 'حفظ التعديلات' : 'حفظ الصف الدراسي'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={isAddClassOpen} isBusy={saving}
        onClose={() => { if (!saving) { setIsAddClassOpen(false); setEditingClassroom(null); } }}
        title={editingClassroom ? 'تعديل الشعبة الدراسية' : 'إضافة شعبة / فصل دراسي جديد'}>
        <form onSubmit={handleCreateClassroom} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">المرحلة / الصف الدراسي:</label>
            <select
              value={newClassGradeId}
              onChange={(e) => setNewClassGradeId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {grades.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">اسم الشعبة:</label>
            <input
              type="text"
              required
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              placeholder="اسم الشعبة حسب نظام المؤسسة"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">السعة الاستيعابية للطلاب:</label>
            <input
              type="number"
              min={1}
              max={2147483647}
              required={!editingClassroom || editingClassroom.capacity != null}
              value={newClassCapacity}
              onChange={(e) => setNewClassCapacity(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => { setIsAddClassOpen(false); setEditingClassroom(null); }} disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={saving}
              className="px-5 py-2 rounded-xl bg-blue-500 hover:bg-blue-400 text-slate-950 font-bold"
            >
              {saving ? 'جارٍ الحفظ...' : editingClassroom ? 'حفظ التعديلات' : 'حفظ الشعبة'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
};
