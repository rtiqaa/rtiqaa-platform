import React, { useCallback, useEffect, useRef, useState } from 'react';
import { quizApi, type QuestionBankItem, type QuestionBankItemInput } from '../../services/quizApi.ts';
import type { AuthorQuestion, QuestionKind } from '../../../../shared/quizContracts.ts';
import { AIQuestionReview } from './AIQuestionReview.tsx';

interface QuestionBankPanelProps {
  assessmentId: string;
  courseId?: string;
  draftRevision: number;
  editable: boolean;
  onImported: (question: AuthorQuestion) => Promise<void> | void;
}

type FormState = {
  kind: QuestionKind;
  prompt: string;
  points: number;
  options: Array<{ id: string; text: string }>;
  correctOptionId: string;
  correctAnswer: boolean;
};

const emptyForm = (): FormState => ({
  kind: 'MCQ',
  prompt: '',
  points: 1,
  options: [{ id: 'opt_1', text: '' }, { id: 'opt_2', text: '' }],
  correctOptionId: 'opt_1',
  correctAnswer: true,
});

const formFromItem = (item: QuestionBankItem): FormState => ({
  kind: item.kind,
  prompt: item.prompt,
  points: item.points,
  options: item.kind === 'MCQ' ? item.options.map(option => ({ ...option })) : [{ id: 'opt_1', text: '' }, { id: 'opt_2', text: '' }],
  correctOptionId: item.kind === 'MCQ' ? item.correctOptionId : 'opt_1',
  correctAnswer: item.kind === 'TRUE_FALSE' ? item.correctAnswer : true,
});

const toInput = (form: FormState): QuestionBankItemInput => {
  const common = { prompt: form.prompt.trim(), points: Number(form.points) };
  if (form.kind === 'MCQ') return { ...common, kind: 'MCQ', options: form.options, correctOptionId: form.correctOptionId };
  if (form.kind === 'TRUE_FALSE') return { ...common, kind: 'TRUE_FALSE', correctAnswer: form.correctAnswer };
  return { ...common, kind: 'SHORT_ANSWER' };
};

const validateForm = (form: FormState): string | null => {
  if (!form.prompt.trim()) return 'نص السؤال مطلوب';
  if (!Number.isFinite(form.points) || form.points <= 0) return 'درجة السؤال يجب أن تكون أكبر من صفر';
  if (form.kind !== 'MCQ') return null;
  if (form.options.length < 2 || form.options.length > 6) return 'يجب أن يحتوي سؤال الاختيار من متعدد على خيارين إلى 6 خيارات';
  if (form.options.some(option => !option.text.trim())) return 'لا يمكن ترك أي خيار فارغًا';
  if (!form.options.some(option => option.id === form.correctOptionId)) return 'حدد الإجابة الصحيحة';
  return null;
};

export const QuestionBankPanel: React.FC<QuestionBankPanelProps> = ({ assessmentId, courseId, draftRevision, editable, onImported }) => {
  const [items, setItems] = useState<QuestionBankItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<QuestionBankItem | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm());
  const loadVersion = useRef(0);

  const loadQuestionBank = useCallback(async () => {
    const version = ++loadVersion.current;
    setIsLoading(true); setError(null);
    try {
      const loaded = await quizApi.listQuestionBank();
      if (version === loadVersion.current) setItems(loaded);
    }
    catch (err: any) { if (version === loadVersion.current) setError(err?.message || 'تعذر تحميل بنك الأسئلة.'); }
    finally { if (version === loadVersion.current) setIsLoading(false); }
  }, []);

  useEffect(() => { void loadQuestionBank(); return () => { loadVersion.current += 1; }; }, [loadQuestionBank]);

  const openCreate = () => { setEditing(null); setForm(emptyForm()); setShowForm(true); setError(null); setFormError(null); };
  const openEdit = (item: QuestionBankItem) => { setEditing(item); setForm(formFromItem(item)); setShowForm(true); setError(null); setFormError(null); };

  const addOption = () => {
    if (form.options.length < 6) {
      const usedIds = new Set(form.options.map(option => option.id));
      let next = 1;
      while (usedIds.has(`opt_${next}`)) next += 1;
      setForm(current => ({ ...current, options: [...current.options, { id: `opt_${next}`, text: '' }] }));
      setFormError(null);
    }
  };

  const removeOption = (optionId: string) => {
    if (form.options.length > 2) {
      setForm(current => {
        const options = current.options.filter(option => option.id !== optionId);
        const correctOptionId = current.correctOptionId === optionId ? options[0].id : current.correctOptionId;
        return { ...current, options, correctOptionId };
      });
      setFormError(null);
    }
  };

  const saveBankItem = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const validationError = validateForm(form);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSaving(true); setError(null); setFormError(null);
    try {
      const input = toInput(form);
      if (editing) {
        const updated = await quizApi.updateQuestionBankItem(editing.id, editing.revision, input);
        setItems(current => current.map(item => item.id === updated.id ? updated : item));
      } else {
        const created = await quizApi.createQuestionBankItem(input);
        setItems(current => [created, ...current]);
      }
      setShowForm(false); setEditing(null); setForm(emptyForm());
    } catch (err: any) {
      const message = err?.message || 'تعذر حفظ السؤال في بنك الأسئلة.';
      setError(message.includes('QUESTION_BANK_CHANGED') || message.includes('409') ? 'تم تعديل السؤال من جلسة أخرى. حدّث بنك الأسئلة ثم حاول مجددًا.' : message);
    } finally { setSaving(false); }
  };

  const archiveItem = async (item: QuestionBankItem) => {
    if (archivingId || !window.confirm('هل تريد أرشفة هذا السؤال؟ لن يظهر ضمن الأسئلة المتاحة للاستيراد.')) return;
    setArchivingId(item.id); setError(null);
    try {
      await quizApi.archiveQuestionBankItem(item.id, item.revision);
      setItems(current => current.filter(candidate => candidate.id !== item.id));
      if (editing?.id === item.id) { setShowForm(false); setEditing(null); }
    } catch (err: any) {
      const message = err?.message || 'تعذر أرشفة السؤال.';
      setError(message.includes('QUESTION_BANK_CHANGED') || message.includes('409') ? 'تم تعديل السؤال من جلسة أخرى. حدّث بنك الأسئلة ثم حاول مجددًا.' : message);
    } finally { setArchivingId(null); }
  };

  const handleImport = async (itemId: string) => {
    if (!editable || importingId) return;
    setImportingId(itemId); setError(null);
    try {
      const imported = await quizApi.importQuestionBankItem(assessmentId, itemId, draftRevision);
      await onImported(imported);
    } catch (err: any) {
      const message = err?.message || 'تعذر استيراد السؤال إلى الاختبار.';
      setError(message.includes('409') || message.includes('QUIZ_CHANGED') ? 'تغيّرت مسودة الاختبار في جلسة أخرى. أعد تحميل الصفحة ثم حاول مرة أخرى.' : message);
    } finally { setImportingId(null); }
  };

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm" aria-labelledby="question-bank-heading">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><h2 id="question-bank-heading" className="text-lg font-bold text-gray-900">بنك الأسئلة</h2><p className="mt-1 text-sm text-gray-500">أنشئ الأسئلة القابلة لإعادة الاستخدام ثم استوردها إلى الاختبار.</p></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={openCreate} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-700">+ إضافة سؤال إلى البنك</button>
          <button type="button" onClick={() => void loadQuestionBank()} disabled={isLoading} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">{isLoading ? 'تحميل بنك الأسئلة...' : 'تحديث بنك الأسئلة'}</button>
        </div>
      </div>

      {editable && courseId && <AIQuestionReview key={`${assessmentId}:${courseId}`} courseId={courseId} onSaved={item => {
        loadVersion.current += 1;
        setIsLoading(false);
        setError(null);
        setItems(current => [item, ...current.filter(candidate => candidate.id !== item.id)]);
      }} />}

      {error && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert"><span>{error}</span><button type="button" onClick={() => void loadQuestionBank()} className="font-bold underline">إعادة المحاولة</button></div>}

      {showForm && (
        <form onSubmit={saveBankItem} className="mb-5 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
          <div className="flex items-center justify-between"><h3 className="font-bold text-gray-900">{editing ? 'تعديل السؤال' : 'إضافة سؤال إلى البنك'}</h3><button type="button" onClick={() => { setShowForm(false); setFormError(null); }} className="text-sm text-gray-600 underline">إلغاء</button></div>
          {formError && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{formError}</div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <select value={form.kind} onChange={event => { setForm({ ...form, kind: event.target.value as QuestionKind }); setFormError(null); }} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"><option value="MCQ">اختيار من متعدد</option><option value="TRUE_FALSE">صح / خطأ</option><option value="SHORT_ANSWER">إجابة قصيرة</option></select>
            <input type="number" min="0.01" step="0.01" value={form.points} onChange={event => { setForm({ ...form, points: Number(event.target.value) }); setFormError(null); }} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" aria-label="درجة السؤال" />
          </div>
          <textarea required maxLength={2000} value={form.prompt} onChange={event => { setForm({ ...form, prompt: event.target.value }); setFormError(null); }} className="min-h-24 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" placeholder="نص السؤال" />
          {form.kind === 'MCQ' && <div className="space-y-2">
            {form.options.map((option, index) => <div key={option.id} className="flex items-center gap-2">
              <input type="radio" name="correctOption" checked={form.correctOptionId === option.id} onChange={() => { setForm({ ...form, correctOptionId: option.id }); setFormError(null); }} aria-label={`الإجابة الصحيحة ${index + 1}`} />
              <input required maxLength={500} value={option.text} onChange={event => { setForm({ ...form, options: form.options.map((value, i) => i === index ? { ...value, text: event.target.value } : value) }); setFormError(null); }} className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" placeholder={`الخيار ${index + 1}`} />
              {form.options.length > 2 && <button type="button" onClick={() => removeOption(option.id)} className="rounded-lg border border-red-200 px-2 py-2 text-xs font-semibold text-red-700 hover:bg-red-50">حذف الخيار</button>}
            </div>)}
            <button type="button" disabled={form.options.length >= 6} onClick={addOption} className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50">إضافة خيار</button>
          </div>}
          {form.kind === 'TRUE_FALSE' && <select value={form.correctAnswer ? 'true' : 'false'} onChange={event => setForm({ ...form, correctAnswer: event.target.value === 'true' })} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"><option value="true">الإجابة الصحيحة: صح</option><option value="false">الإجابة الصحيحة: خطأ</option></select>}
          <button type="submit" disabled={saving} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديل' : 'حفظ في بنك الأسئلة'}</button>
        </form>
      )}

      {isLoading ? <div className="py-8 text-center text-sm text-gray-500">تحميل بنك الأسئلة...</div> : items.length === 0 ? <div className="rounded-xl border border-dashed border-gray-300 py-8 text-center text-sm text-gray-500">لا توجد أسئلة محفوظة في بنك الأسئلة</div> : <div className="space-y-3">{items.map(item => <article key={item.id} className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-gray-200 p-4"><div className="min-w-0 flex-1"><div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-500"><span>{item.kind === 'MCQ' ? 'اختيار من متعدد' : item.kind === 'TRUE_FALSE' ? 'صح / خطأ' : 'إجابة قصيرة'}</span><span>•</span><span>{item.points} درجة</span><span>•</span><span>إصدار {item.revision}</span></div><p className="break-words text-sm font-medium text-gray-900">{item.prompt}</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => openEdit(item)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">تعديل السؤال</button><button type="button" disabled={archivingId !== null} onClick={() => void archiveItem(item)} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">{archivingId === item.id ? 'جاري الأرشفة...' : 'أرشفة السؤال'}</button><button type="button" disabled={!editable || importingId !== null} onClick={() => void handleImport(item.id)} className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">{importingId === item.id ? 'جاري الاستيراد...' : 'استيراد السؤال'}</button></div></article>)}</div>}
    </section>
  );
};
