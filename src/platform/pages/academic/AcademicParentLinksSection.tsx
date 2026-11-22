import React, { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { platformApi } from '../../services/api';
import { refreshAfterAcademicWrite } from './academicWriteFeedback';
import { useAcademicMutationContext } from './academicMutationContext';
import type { ParentStudentLink, ParentRelationshipType, User } from '../../types';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';

interface Props {
  parentLinks: ParentStudentLink[];
  parents: User[];
  students: User[];
  onRefresh: () => Promise<void>;
}

// The existing parent-student API remains the authorization boundary.
export const AcademicParentLinksSection: React.FC<Props> = ({ parentLinks, parents, students, onRefresh }) => {
  // Parent Link
  const [newLinkParentId, setNewLinkParentId] = useState('');
  const [newLinkStudentId, setNewLinkStudentId] = useState('');
  const [newLinkRelationship, setNewLinkRelationship] = useState<ParentRelationshipType>('FATHER');
  const [newLinkEmergency, setNewLinkEmergency] = useState(true);
  const [isAddParentLinkOpen, setIsAddParentLinkOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const beginMutationContext = useAcademicMutationContext();

  const openCreate = () => {
    if (!parents.length || !students.length) return;
    setNewLinkParentId(parents[0].id);
    setNewLinkStudentId(students[0].id);
    setNewLinkRelationship('FATHER');
    setNewLinkEmergency(true);
    setIsAddParentLinkOpen(true);
  };

  const handleCreateParentLink = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending.current) return;
    if (!parents.some((parent) => parent.id === newLinkParentId)
      || !students.some((student) => student.id === newLinkStudentId)) {
      alert('اختر ولي أمر وطالبًا صحيحين.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.createParentStudentLink({
        parentId: newLinkParentId,
        studentId: newLinkStudentId,
        relationship: newLinkRelationship,
        isEmergencyContact: newLinkEmergency,
      });
      setIsAddParentLinkOpen(false);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر ربط ولي الأمر');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  const handleDeleteParentLink = async (id: string) => {
    if (pending.current || !window.confirm('هل أنت متأكد من فك ارتباط ولي الأمر بالطالب؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setSaving(true);
    try {
      await platformApi.deleteParentStudentLink(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر فك الارتباط');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" aria-label="روابط أولياء الأمور والطلاب" dir="rtl">
      <button type="button" onClick={openCreate} disabled={saving || !parents.length || !students.length}
        title={!parents.length || !students.length ? 'أضف ولي أمر وطالبًا أولًا' : undefined}
        className="px-4 py-2 rounded-xl bg-rose-500 text-slate-950 font-bold text-xs flex gap-1.5 items-center disabled:opacity-50">
        <Plus className="w-3.5 h-3.5" /> ربط ولي أمر بطالب
      </button>
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-3xl border border-slate-800 bg-slate-900/60">
            <table className="w-full text-right text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="px-6 py-4">ولي الأمر</th>
                  <th className="px-6 py-4">الطالب</th>
                  <th className="px-6 py-4">صلة القرابة</th>
                  <th className="px-6 py-4">جهة اتصال للطوارئ</th>
                  <th className="px-6 py-4">تاريخ الربط</th>
                  <th className="px-6 py-4 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {parentLinks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-500 italic">
                      لا توجد روابط بين أولياء الأمور والطلاب حالياً
                    </td>
                  </tr>
                ) : (
                  parentLinks.map((link) => (
                    <tr key={link.id} className="hover:bg-slate-800/30 transition">
                      <td className="px-6 py-4 font-bold text-slate-100">{link.parentName}</td>
                      <td className="px-6 py-4 font-bold text-emerald-400">{link.studentName}</td>
                      <td className="px-6 py-4">
                        <Badge variant="blue" size="sm">
                          {link.relationship === 'FATHER'
                            ? 'الأب'
                            : link.relationship === 'MOTHER'
                            ? 'الأم'
                            : link.relationship === 'GUARDIAN'
                            ? 'ولي أمر / وصي'
                            : 'صلة أخرى'}
                        </Badge>
                      </td>
                      <td className="px-6 py-4">
                        {link.isEmergencyContact ? (
                          <Badge variant="rose" size="sm">جهة طوارئ معتمدة</Badge>
                        ) : (
                          <span className="text-slate-500">لا</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-[11px] text-slate-400">{new Date(link.createdAt).toLocaleDateString('ar-SA')}</td>
                      <td className="px-6 py-4 text-left">
                        <button
                          onClick={() => handleDeleteParentLink(link.id)} disabled={saving}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition"
                          title="فك الارتباط"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      {/* Add Parent Link Modal */}
      <Modal isOpen={isAddParentLinkOpen} isBusy={saving} onClose={() => { if (!saving) setIsAddParentLinkOpen(false); }} title="ربط ولي أمر بطالب">
        <form onSubmit={handleCreateParentLink} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">ولي الأمر:</label>
            <select
              value={newLinkParentId}
              onChange={(e) => setNewLinkParentId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-rose-500 focus:outline-none"
            >
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} ({p.email || p.phone})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">الطالب:</label>
            <select
              value={newLinkStudentId}
              onChange={(e) => setNewLinkStudentId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-rose-500 focus:outline-none"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.studentIdNumber || s.email})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">صلة القرابة:</label>
            <select
              value={newLinkRelationship}
              onChange={(e) => setNewLinkRelationship(e.target.value as ParentRelationshipType)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-rose-500 focus:outline-none"
            >
              <option value="FATHER">الأب (Father)</option>
              <option value="MOTHER">الأم (Mother)</option>
              <option value="GUARDIAN">ولي أمر / وصي قانوني (Guardian)</option>
              <option value="OTHER">أخرى (Other)</option>
            </select>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="linkEmergency"
              checked={newLinkEmergency}
              onChange={(e) => setNewLinkEmergency(e.target.checked)}
              className="w-4 h-4 rounded bg-slate-950 border-slate-800 text-rose-500 focus:ring-rose-500"
            />
            <label htmlFor="linkEmergency" className="text-xs text-slate-300 cursor-pointer">
              اعتماده كجهة اتصال أساسية للطوارئ
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => setIsAddParentLinkOpen(false)} disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={saving}
              className="px-5 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold"
            >
              {saving ? 'جارٍ الحفظ...' : 'حفظ الربط'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
};
