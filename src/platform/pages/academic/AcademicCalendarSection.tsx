import React, { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { platformApi } from '../../services/api';
import { refreshAfterAcademicWrite } from './academicWriteFeedback';
import { useAcademicMutationContext } from './academicMutationContext';
import type { AcademicYear, Term } from '../../types';
import { Modal } from '../../components/Modal';
import { AcademicCalendarCards } from './AcademicCalendarCards';

interface Props {
  years: AcademicYear[];
  terms: Term[];
  onRefresh: () => Promise<void>;
}

export const AcademicCalendarSection: React.FC<Props> = ({ years, terms, onRefresh }) => {

  const [isAddYearOpen, setIsAddYearOpen] = useState(false);
  const [isAddTermOpen, setIsAddTermOpen] = useState(false);
  const [editingYear, setEditingYear] = useState<AcademicYear | null>(null);
  const [editingTerm, setEditingTerm] = useState<Term | null>(null);
  const [calendarSaving, setCalendarSaving] = useState(false);
  const pending = useRef(false);
  const beginMutationContext = useAcademicMutationContext();
  // Year
  const [newYearName, setNewYearName] = useState('');
  const [newYearStart, setNewYearStart] = useState('');
  const [newYearEnd, setNewYearEnd] = useState('');
  const [newYearIsCurrent, setNewYearIsCurrent] = useState(false);

  // Term
  const [newTermYearId, setNewTermYearId] = useState('');
  const [newTermName, setNewTermName] = useState('');
  const [newTermStart, setNewTermStart] = useState('');
  const [newTermEnd, setNewTermEnd] = useState('');
  const [newTermIsCurrent, setNewTermIsCurrent] = useState(false);
  const openCreateYear = () => {
    setEditingYear(null);
    setNewYearName('');
    setNewYearStart('');
    setNewYearEnd('');
    setNewYearIsCurrent(false);
    setIsAddYearOpen(true);
  };

  const openEditYear = (year: AcademicYear) => {
    if (pending.current) return;
    setEditingYear(year);
    setNewYearName(year.name);
    setNewYearStart(year.startDate);
    setNewYearEnd(year.endDate);
    setNewYearIsCurrent(year.isCurrent);
    setIsAddYearOpen(true);
  };

  const openCreateTerm = () => {
    setEditingTerm(null);
    setNewTermYearId(years.find((year) => year.isCurrent)?.id || years[0]?.id || '');
    setNewTermName('');
    setNewTermStart('');
    setNewTermEnd('');
    setNewTermIsCurrent(false);
    setIsAddTermOpen(true);
  };

  const openEditTerm = (term: Term) => {
    if (pending.current) return;
    setEditingTerm(term);
    setNewTermYearId(term.academicYearId);
    setNewTermName(term.name);
    setNewTermStart(term.startDate);
    setNewTermEnd(term.endDate);
    setNewTermIsCurrent(term.isCurrent);
    setIsAddTermOpen(true);
  };

  const handleCreateYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    if (!newYearName.trim() || !newYearStart || !newYearEnd || newYearStart > newYearEnd) {
      alert('أدخل اسم السنة وتواريخ صحيحة قبل الحفظ.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setCalendarSaving(true);
    try {
      const data = {
        name: newYearName.trim(),
        startDate: newYearStart,
        endDate: newYearEnd,
        isCurrent: newYearIsCurrent,
      };
      if (editingYear) await platformApi.updateAcademicYear(editingYear.id, data);
      else await platformApi.createAcademicYear(data);
      setIsAddYearOpen(false);
      setEditingYear(null);
      setNewYearName('');
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حفظ السنة الأكاديمية');
    } finally {
      pending.current = false;
      setCalendarSaving(false);
    }
  };

  const handleDeleteYear = async (id: string) => {
    if (pending.current || !window.confirm('هل أنت متأكد من حذف هذه السنة الأكاديمية؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setCalendarSaving(true);
    try {
      await platformApi.deleteAcademicYear(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'فشل حذف السنة');
    } finally {
      pending.current = false;
      setCalendarSaving(false);
    }
  };

  const handleCreateTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    const year = years.find((item) => item.id === newTermYearId);
    if (!newTermName.trim() || !year || !newTermStart || !newTermEnd ||
        newTermStart > newTermEnd || newTermStart < year.startDate || newTermEnd > year.endDate) {
      alert('اختر سنة أكاديمية وتواريخ للفترة تقع بالكامل ضمن حدود تلك السنة.');
      return;
    }
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setCalendarSaving(true);
    try {
      const data = {
        academicYearId: newTermYearId,
        name: newTermName.trim(),
        startDate: newTermStart,
        endDate: newTermEnd,
        isCurrent: newTermIsCurrent,
      };
      if (editingTerm) await platformApi.updateTerm(editingTerm.id, data);
      else await platformApi.createTerm(data);
      setIsAddTermOpen(false);
      setEditingTerm(null);
      setNewTermName('');
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'تعذر حفظ الفترة الدراسية');
    } finally {
      pending.current = false;
      setCalendarSaving(false);
    }
  };

  const handleDeleteTerm = async (id: string) => {
    if (pending.current || !window.confirm('هل أنت متأكد من حذف هذا الفصل الدراسي؟')) return;
    pending.current = true;
    const isCurrentMutation = beginMutationContext();
    setCalendarSaving(true);
    try {
      await platformApi.deleteTerm(id);
      await refreshAfterAcademicWrite(onRefresh);
    } catch (error: unknown) {
      if (isCurrentMutation()) alert(error instanceof Error ? error.message : 'فشل حذف الفصل');
    } finally {
      pending.current = false;
      setCalendarSaving(false);
    }
  };

  return (
    <section className="space-y-4" dir="rtl" aria-label="إدارة التقويم الأكاديمي">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={openCreateYear} disabled={calendarSaving}
          className="px-3.5 py-2 rounded-xl bg-slate-900 border border-emerald-500/30 hover:border-emerald-400 text-emerald-300 font-bold text-xs transition flex items-center gap-1.5 disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" /> سنة أكاديمية
        </button>
        <button type="button" onClick={openCreateTerm} disabled={!years.length || calendarSaving}
          title={!years.length ? 'أضف سنة أكاديمية أولًا' : undefined}
          className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition flex items-center gap-1.5 disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" /> فصل دراسي
        </button>
      </div>
      <AcademicCalendarCards
        years={years} terms={terms} busy={calendarSaving}
        onDeleteYear={handleDeleteYear} onDeleteTerm={handleDeleteTerm}
        onEditYear={openEditYear} onEditTerm={openEditTerm}
      />
      {/* Add Year Modal */}
      <Modal isOpen={isAddYearOpen} onClose={() => { if (!calendarSaving) { setIsAddYearOpen(false); setEditingYear(null); } }} isBusy={calendarSaving} title={editingYear ? "تعديل السنة الأكاديمية" : "إضافة سنة أكاديمية جديدة"}>
        <form onSubmit={handleCreateYear} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">اسم السنة الأكاديمية:</label>
            <input
              type="text"
              required
              value={newYearName}
              onChange={(e) => setNewYearName(e.target.value)}
              placeholder="اسم السنة وفق تقويم المؤسسة"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">تاريخ البداية:</label>
              <input
                type="date"
                required
                dir="ltr"
                value={newYearStart}
                onChange={(e) => setNewYearStart(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">تاريخ النهاية:</label>
              <input
                type="date"
                required
                dir="ltr"
                value={newYearEnd}
                onChange={(e) => setNewYearEnd(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="yearCurrent"
              checked={newYearIsCurrent}
              onChange={(e) => setNewYearIsCurrent(e.target.checked)}
              className="w-4 h-4 rounded bg-slate-950 border-slate-800 text-emerald-500 focus:ring-emerald-500"
            />
            <label htmlFor="yearCurrent" className="text-xs text-slate-300 cursor-pointer">
              تعيينها كسنة أكاديمية حالية ونشطة
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => { setIsAddYearOpen(false); setEditingYear(null); }} disabled={calendarSaving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={calendarSaving}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {editingYear ? "حفظ التعديلات" : "حفظ السنة الأكاديمية"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Term Modal */}
      <Modal isOpen={isAddTermOpen} onClose={() => { if (!calendarSaving) { setIsAddTermOpen(false); setEditingTerm(null); } }} isBusy={calendarSaving} title={editingTerm ? "تعديل الفترة الدراسية" : "إضافة فصل دراسي جديد"}>
        <form onSubmit={handleCreateTerm} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">السنة الأكاديمية التابعة:</label>
            <select
              value={newTermYearId}
              onChange={(e) => setNewTermYearId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name} {y.isCurrent ? '(الحالية)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">اسم الفصل الدراسي:</label>
            <input
              type="text"
              required
              value={newTermName}
              onChange={(e) => setNewTermName(e.target.value)}
              placeholder="مثل: الفصل الأول، الربع الثاني، أو دورة تدريبية"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">تاريخ البداية:</label>
              <input
                type="date"
                required
                dir="ltr"
                value={newTermStart}
                onChange={(e) => setNewTermStart(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">تاريخ النهاية:</label>
              <input
                type="date"
                required
                dir="ltr"
                value={newTermEnd}
                onChange={(e) => setNewTermEnd(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="termCurrent"
              checked={newTermIsCurrent}
              onChange={(e) => setNewTermIsCurrent(e.target.checked)}
              className="w-4 h-4 rounded bg-slate-950 border-slate-800 text-emerald-500 focus:ring-emerald-500"
            />
            <label htmlFor="termCurrent" className="text-xs text-slate-300 cursor-pointer">
              تعيينه كفصل دراسي حالي نشط
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => { setIsAddTermOpen(false); setEditingTerm(null); }} disabled={calendarSaving}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit" disabled={calendarSaving}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {editingTerm ? "حفظ التعديلات" : "حفظ الفصل الدراسي"}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
};
