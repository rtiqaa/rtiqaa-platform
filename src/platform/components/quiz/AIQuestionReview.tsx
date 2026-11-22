import React, { useEffect, useRef, useState } from 'react';
import { platformApi } from '../../services/api.ts';
import { quizApi, type QuestionBankItem } from '../../services/quizApi.ts';
import type { AuthorQuestion } from '../../../../shared/quizContracts.ts';
import { QuestionEditor } from './QuestionEditor.tsx';
import { parseQuestionSuggestions, reviewedQuestionInput } from './aiQuestionSuggestions.ts';

interface AIQuestionReviewProps {
  courseId: string;
  onSaved: (item: QuestionBankItem) => void;
}

export const AIQuestionReview: React.FC<AIQuestionReviewProps> = ({ courseId, onSaved }) => {
  const [topic, setTopic] = useState('');
  const [count, setCount] = useState(5);
  const [questions, setQuestions] = useState<AuthorQuestion[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(false);
  const epoch = useRef(0);
  const generationPending = useRef(false);
  const savePending = useRef<string | null>(null);
  const currentCourse = useRef(courseId);
  const previewSession = useRef<number | null>(null);
  const liveQuestions = useRef(new Map<string, AuthorQuestion>());
  const savedQuestions = useRef(new Set<string>());

  const clearSuggestions = () => {
    epoch.current += 1;
    generationPending.current = false;
    savePending.current = null;
    previewSession.current = null;
    liveQuestions.current.clear(); savedQuestions.current.clear();
    setQuestions([]); setSavedIds([]); setGenerating(false); setSavingId(null); setError(null);
  };

  useEffect(() => {
    alive.current = true;
    currentCourse.current = courseId;
    clearSuggestions(); setTopic('');
    return () => { alive.current = false; epoch.current += 1; };
  }, [courseId]);

  const isCurrent = (request: number, session: number) =>
    alive.current && epoch.current === request && platformApi.isCurrentSession(session);

  const generate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!alive.current || currentCourse.current !== courseId || generationPending.current || savePending.current) return;
    const cleanTopic = topic.trim();
    if (!cleanTopic || cleanTopic.length > 500 || !Number.isInteger(count) || count < 1 || count > 10) {
      setError('اكتب موضوعًا للأسئلة واختر عددًا صحيحًا من 1 إلى 10.'); return;
    }
    if (questions.some(question => !savedIds.includes(question.id))) {
      setError('احفظ المقترحات أو ألغها قبل توليد مجموعة جديدة.'); return;
    }
    generationPending.current = true;
    const request = ++epoch.current;
    const session = platformApi.getSessionGeneration();
    setGenerating(true); setError(null); setQuestions([]); setSavedIds([]);
    liveQuestions.current.clear(); savedQuestions.current.clear(); previewSession.current = null;
    try {
      const response = await platformApi.aiGenerateQuestions({ topic: cleanTopic, courseId, questionCount: count, difficulty: 'intermediate' });
      if (!isCurrent(request, session)) return;
      if (!response.success) throw new Error('تعذر توليد الأسئلة. أعد المحاولة.');
      const suggestions = parseQuestionSuggestions(response.data?.questions);
      const previews = suggestions.map((question, position): AuthorQuestion => ({ ...question, id: `ai_${crypto.randomUUID()}`, position }));
      liveQuestions.current = new Map(previews.map(question => [question.id, question]));
      previewSession.current = session;
      setQuestions(previews);
    } catch (err) {
      if (isCurrent(request, session)) setError(err instanceof Error ? err.message : 'تعذر توليد الأسئلة.');
    } finally {
      if (alive.current && epoch.current === request) { generationPending.current = false; setGenerating(false); }
    }
  };

  const save = async (question: AuthorQuestion) => {
    if (!alive.current || currentCourse.current !== courseId || previewSession.current === null ||
      !platformApi.isCurrentSession(previewSession.current) || savePending.current ||
      generationPending.current || savedQuestions.current.has(question.id)) return;
    const reviewed = liveQuestions.current.get(question.id);
    if (!reviewed) return;
    let input;
    try { input = reviewedQuestionInput(reviewed); }
    catch (err) { setError(err instanceof Error ? err.message : 'راجع بيانات السؤال.'); return; }
    savePending.current = question.id;
    const request = ++epoch.current;
    const session = platformApi.getSessionGeneration();
    setSavingId(question.id); setError(null);
    try {
      const item = await quizApi.createQuestionBankItem(input);
      if (!isCurrent(request, session)) return;
      savedQuestions.current.add(question.id);
      setSavedIds(current => [...current, question.id]);
      onSaved(item);
    } catch (err) {
      if (isCurrent(request, session)) {
        const message = err instanceof Error ? err.message : 'تعذر حفظ السؤال في البنك.';
        setError(`${message} إذا انقطع الاتصال، حدّث بنك الأسئلة للتحقق من الحفظ قبل المحاولة مجددًا.`);
      }
    } finally {
      if (alive.current && epoch.current === request) { savePending.current = null; setSavingId(null); }
    }
  };

  const busy = generating || savingId !== null;
  const unreviewed = questions.some(question => !savedIds.includes(question.id));
  return (
    <section aria-label="مراجعة أسئلة الذكاء الاصطناعي" className="mb-5 space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4" dir="rtl">
      <div>
        <h3 className="font-bold text-gray-900">اقتراح أسئلة بالذكاء الاصطناعي</h3>
        <p className="mt-1 text-sm text-gray-600">راجع صياغة كل سؤال وإجابته ودرجته قبل حفظه. لا تُحفظ المقترحات أو تُنشر تلقائيًا.</p>
      </div>
      <form onSubmit={generate} className="space-y-3">
        <label className="block text-sm text-gray-700" htmlFor="ai-question-topic">موضوع الأسئلة</label>
        <input id="ai-question-topic" aria-label="موضوع الأسئلة" required maxLength={500} value={topic} onChange={event => setTopic(event.target.value)} disabled={busy} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        <div className="max-w-xs">
          <label className="space-y-1 text-sm text-gray-700">عدد الأسئلة
            <input aria-label="عدد الأسئلة" type="number" min={1} max={10} step={1} required value={count} onChange={event => setCount(Number(event.target.value))} disabled={busy} className="block w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
        </div>
        <button type="submit" disabled={busy || unreviewed} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{generating ? 'جاري اقتراح الأسئلة...' : 'توليد مقترحات للمراجعة'}</button>
      </form>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {generating && <p role="status" className="text-sm text-gray-600">جاري إعداد المقترحات؛ لن يُحفظ أي سؤال دون اختيارك.</p>}
      {(generating || questions.length > 0) && <button type="button" onClick={clearSuggestions} disabled={savingId !== null} className="text-sm text-gray-600 underline disabled:opacity-50">إلغاء المقترحات</button>}
      {questions.map((question, index) => {
        const saved = savedIds.includes(question.id);
        return <article key={question.id} className="space-y-2">
          <QuestionEditor question={question} index={index} totalQuestions={questions.length} editable={!busy && !saved}
            onChange={updated => {
              const latest = liveQuestions.current.get(question.id);
              if (!latest || savePending.current || savedQuestions.current.has(question.id)) return;
              const next = { ...updated, id: latest.id, position: latest.position };
              liveQuestions.current.set(question.id, next);
              setQuestions(current => current.map(value => value.id === question.id ? next : value));
            }}
            onRemove={() => {
              if (savePending.current) return;
              liveQuestions.current.delete(question.id);
              setQuestions(current => current.filter(value => value.id !== question.id));
            }} />
          <button type="button" aria-label={`حفظ السؤال ${index + 1} في البنك`} onClick={() => void save(question)} disabled={busy || saved} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saved ? 'محفوظ في البنك' : savingId === question.id ? 'جاري الحفظ...' : 'راجعت السؤال — حفظ في بنك الأسئلة'}</button>
          {saved && <p role="status" className="text-sm text-emerald-700">تم الحفظ في البنك. يمكنك استيراده إلى مسودة الاختبار من القائمة أدناه.</p>}
        </article>;
      })}
    </section>
  );
};
