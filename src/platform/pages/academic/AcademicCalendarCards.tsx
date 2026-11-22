import React from 'react';
import { Calendar, Clock, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '../../components/Badge';
import type { AcademicYear, Term } from '../../types';

interface Props {
  years: AcademicYear[];
  terms: Term[];
  onDeleteYear: (id: string) => void;
  onDeleteTerm: (id: string) => void;
  onEditYear: (year: AcademicYear) => void;
  onEditTerm: (term: Term) => void;
  busy?: boolean;
}

const dateLabel = (value: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('ar', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(date);
};

export const AcademicCalendarCards: React.FC<Props> = ({ years, terms, onDeleteYear, onDeleteTerm, onEditYear, onEditTerm, busy = false }) => (
  <section className="space-y-4" aria-label="السنوات والفصول الأكاديمية" dir="rtl">
    {years.length === 0 && (
      <p className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
        لا توجد سنة أكاديمية. أضف سنة أولًا لتحديد الفترات التابعة لها.
      </p>
    )}
    {[...years].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.startDate.localeCompare(a.startDate)).map((year) => {
      const yearTerms = terms.filter((term) => term.academicYearId === year.id);
      return (
        <article key={year.id} className="rounded-3xl border border-slate-800 bg-slate-900/60 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-slate-100 flex items-center flex-wrap gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                {year.name}
                {year.isCurrent && <Badge variant="emerald">السنة الحالية</Badge>}
              </h3>
              <p className="text-xs text-slate-400" dir="auto">{dateLabel(year.startDate)} – {dateLabel(year.endDate)}</p>
            </div>
            <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => onEditYear(year)} title="تعديل السنة"
              aria-label={'تعديل السنة ' + year.name}
              className="p-2 rounded-xl bg-blue-500/10 text-blue-300 hover:bg-blue-500/20">
              <Pencil className="w-4 h-4" />
            </button>
            <button type="button" disabled={busy} onClick={() => onDeleteYear(year.id)} title="حذف السنة"
              aria-label={'حذف السنة ' + year.name}
              className="p-2 rounded-xl bg-rose-500/10 text-rose-400 hover:bg-rose-500/20">
              <Trash2 className="w-4 h-4" />
            </button>
            </div>
          </div>
          <div className="border-t border-slate-800 pt-3 space-y-3">
            <h4 className="font-bold text-xs text-slate-300 flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-400" />
              الفصول والفترات ({yearTerms.length})
            </h4>
            {yearTerms.length === 0 && <p className="text-xs text-slate-500">لا توجد فترات لهذه السنة بعد.</p>}
            {yearTerms.map((term) => (
              <div key={term.id} className="rounded-2xl border border-slate-800 bg-slate-950 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-2">
                  <h5 className="font-bold text-sm text-slate-100 flex items-center flex-wrap gap-2">
                    {term.name}
                    {term.isCurrent && <Badge variant="blue" size="sm">الفترة النشطة</Badge>}
                  </h5>
                  <p className="text-xs text-slate-400" dir="auto">{dateLabel(term.startDate)} – {dateLabel(term.endDate)}</p>
                </div>
                <div className="flex gap-2">
                <button type="button" disabled={busy} title="تعديل الفترة" aria-label={'تعديل الفترة ' + term.name}
                  onClick={() => onEditTerm(term)}
                  className="p-2 rounded-xl bg-blue-500/10 text-blue-300 hover:bg-blue-500/20">
                  <Pencil className="w-4 h-4" />
                </button>
                <button type="button" disabled={busy} title="حذف الفترة" aria-label={'حذف الفترة ' + term.name}
                  onClick={() => onDeleteTerm(term.id)}
                  className="p-2 rounded-xl bg-rose-500/10 text-rose-400 hover:bg-rose-500/20">
                  <Trash2 className="w-4 h-4" />
                </button>
                </div>
              </div>
            ))}
          </div>
        </article>
      );
    })}
    {terms.some((term) => !years.some((year) => year.id === term.academicYearId)) && (
      <p role="alert" className="text-xs text-rose-300">
        توجد فترات غير مرتبطة بسنة في البيانات المحمّلة. راجع سلامة السجلات.
      </p>
    )}
  </section>
);
