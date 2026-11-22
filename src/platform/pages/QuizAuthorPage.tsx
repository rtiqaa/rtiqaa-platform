import React, { useEffect, useState } from 'react';
import { platformApi } from '../services/api.ts';
import { quizApi } from '../services/quizApi.ts';
import { QuestionEditor } from '../components/quiz/QuestionEditor.tsx';
import { QuestionBankPanel } from '../components/quiz/QuestionBankPanel.tsx';
import type { Assessment, AssessmentCategory, PlatformPage } from '../types.ts';
import type { AuthorQuestion, StaffDraftDto, QuestionKind } from '../../../shared/quizContracts.ts';

export interface QuizAuthorPageProps {
  assessmentId: string;
  onNavigate?: (page: PlatformPage, detail?: string) => void;
  initialAssessment?: Assessment | null;
  initialDraft?: StaffDraftDto | null;
}

export const QuizAuthorPage: React.FC<QuizAuthorPageProps> = ({
  assessmentId,
  onNavigate,
  initialAssessment,
  initialDraft,
}) => {
  const hasSeededData = initialAssessment !== undefined && initialDraft !== undefined;
  const [assessment, setAssessment] = useState<Assessment | null>(initialAssessment ?? null);
  const [draft, setDraft] = useState<StaffDraftDto | null>(initialDraft ?? null);
  const [questions, setQuestions] = useState<AuthorQuestion[]>(initialDraft?.questions || []);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isLoading, setIsLoading] = useState(!hasSeededData);
  const [isSaving, setIsSaving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [showPublishConfirm, setShowPublishConfirm] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState<{
    title: string;
    category: AssessmentCategory;
    maxScore: number;
    dueDate: string;
    description: string;
  }>({
    title: initialAssessment?.title || '',
    category: (initialAssessment?.category as AssessmentCategory) || 'QUIZ',
    maxScore: initialAssessment?.maxScore ?? 10,
    dueDate: initialAssessment?.dueDate ? initialAssessment.dueDate.slice(0, 16) : '',
    description: initialAssessment?.description || '',
  });

  const syncSettingsFromAssessment = (value: Assessment | null) => {
    if (!value) return;
    setSettingsForm({
      title: value.title || '',
      category: (value.category as AssessmentCategory) || 'QUIZ',
      maxScore: value.maxScore ?? 10,
      dueDate: value.dueDate ? value.dueDate.slice(0, 16) : '',
      description: value.description || '',
    });
  };

  const loadData = async () => {
    setIsLoading(true);
    setError(null);
    setConflict(false);
    try {
      const [assessmentResponse, draftData] = await Promise.all([
        platformApi.getAssessmentById(assessmentId),
        quizApi.getDraft(assessmentId),
      ]);
      setAssessment(assessmentResponse.data);
      syncSettingsFromAssessment(assessmentResponse.data);
      setDraft(draftData);
      setQuestions(draftData.questions || []);
      setHasUnsavedChanges(false);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات الاختبار والمسودة');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (assessmentId && !hasSeededData) void loadData();
  }, [assessmentId]);

  const totalPoints = questions.reduce((sum, question) => sum + (Number(question.points) || 0), 0);
  const pointsMatch = assessment ? Math.abs(totalPoints - assessment.maxScore) < 0.001 : false;
  const isPublished = draft?.publishedRevision !== null && draft?.publishedRevision !== undefined;

  const handleAddQuestion = (kind: QuestionKind) => {
    if (!draft?.editable) return;
    const common = {
      id: `q_${Date.now()}_${questions.length + 1}`,
      position: questions.length,
      prompt: '',
      points: 1,
    };
    let question: AuthorQuestion;
    if (kind === 'MCQ') {
      question = {
        ...common,
        kind: 'MCQ',
        options: [
          { id: 'opt_1', text: 'الخيار 1' },
          { id: 'opt_2', text: 'الخيار 2' },
        ],
        correctOptionId: 'opt_1',
      };
    } else if (kind === 'TRUE_FALSE') {
      question = { ...common, kind: 'TRUE_FALSE', correctAnswer: true };
    } else {
      question = { ...common, kind: 'SHORT_ANSWER' };
    }
    setQuestions((current) => [...current, question]);
    setHasUnsavedChanges(true);
    setSuccessMessage(null);
  };

  const handleImportedQuestion = (question: AuthorQuestion) => {
    if (!draft?.editable) return;
    setQuestions((current) => [
      ...current,
      { ...question, position: current.length },
    ]);
    setHasUnsavedChanges(true);
    setError(null);
    setSuccessMessage('تم استيراد السؤال من بنك الأسئلة إلى المسودة. احفظ المسودة لتثبيت التغيير.');
  };

  const handleUpdateQuestion = (index: number, updated: AuthorQuestion) => {
    setQuestions((current) => current.map((question, i) => (i === index ? updated : question)));
    setHasUnsavedChanges(true);
    setSuccessMessage(null);
  };

  const handleRemoveQuestion = (index: number) => {
    setQuestions((current) => current
      .filter((_, i) => i !== index)
      .map((question, i) => ({ ...question, position: i })));
    setHasUnsavedChanges(true);
    setSuccessMessage(null);
  };

  const handleMove = (index: number, direction: 'UP' | 'DOWN') => {
    const targetIndex = direction === 'UP' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= questions.length) return;
    const updated = [...questions];
    [updated[index], updated[targetIndex]] = [updated[targetIndex], updated[index]];
    setQuestions(updated.map((question, i) => ({ ...question, position: i })));
    setHasUnsavedChanges(true);
    setSuccessMessage(null);
  };

  const handleSaveDraft = async (): Promise<StaffDraftDto | null> => {
    if (!draft?.editable || isSaving) return null;
    setIsSaving(true);
    setError(null);
    setSuccessMessage(null);
    setConflict(false);
    try {
      const saved = await quizApi.saveDraft(assessmentId, {
        expectedDraftRevision: draft.draftRevision,
        questions,
      });
      setDraft(saved);
      setQuestions(saved.questions);
      setHasUnsavedChanges(false);
      setSuccessMessage('تم حفظ مسودة الأسئلة بنجاح.');
      return saved;
    } catch (err: any) {
      const message = err?.message || '';
      if (message.includes('409') || message.includes('تعارض') || message.includes('QUIZ_CHANGED')) {
        setConflict(true);
      } else {
        setError(message || 'فشل حفظ المسودة. أعد المحاولة.');
      }
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!draft?.editable || isPublishing) return;
    if (!pointsMatch) {
      setError(`مجموع درجات الأسئلة (${totalPoints.toFixed(2)}) لا يطابق الدرجة العظمى للتقييم (${assessment?.maxScore}).`);
      return;
    }
    setIsPublishing(true);
    setError(null);
    setSuccessMessage(null);
    try {
      let revisionToPublish = draft.draftRevision;
      if (draft.draftRevision === 0 || hasUnsavedChanges) {
        const saved = await quizApi.saveDraft(assessmentId, {
          expectedDraftRevision: draft.draftRevision,
          questions,
        });
        setDraft(saved);
        setQuestions(saved.questions);
        setHasUnsavedChanges(false);
        revisionToPublish = saved.draftRevision;
      }
      const published = await quizApi.publish(assessmentId, revisionToPublish);
      setDraft(published);
      setShowPublishConfirm(false);
      setSuccessMessage('تم نشر الاختبار وتجميد بنك الأسئلة بنجاح. الاختبار متاح الآن للطلاب المسجلين.');
      if (assessment) setAssessment({ ...assessment, status: 'PUBLISHED' });
    } catch (err: any) {
      setError(err?.message || 'فشل نشر الاختبار. تحقق من المدخلات والمواعيد.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSaveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!assessment || !draft?.editable || isSavingSettings) return;
    setIsSavingSettings(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const response = await platformApi.updateAssessment(assessmentId, {
        title: settingsForm.title.trim(),
        category: settingsForm.category,
        maxScore: Number(settingsForm.maxScore),
        dueDate: settingsForm.dueDate ? new Date(settingsForm.dueDate).toISOString() : undefined,
        description: settingsForm.description.trim() || undefined,
      });
      if (response.success && response.data) {
        setAssessment(response.data);
        syncSettingsFromAssessment(response.data);
        setShowSettingsModal(false);
        setSuccessMessage('تم تحديث إعدادات الاختبار بنجاح.');
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ إعدادات الاختبار.');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleTogglePublishedClose = async () => {
    if (!assessment || !isPublished || isTogglingStatus) return;
    const nextStatus = assessment.status === 'PUBLISHED' ? 'CLOSED' : 'PUBLISHED';
    setIsTogglingStatus(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const response = await platformApi.updateAssessment(assessmentId, { status: nextStatus });
      if (response.success && response.data) {
        setAssessment(response.data);
        setSuccessMessage(nextStatus === 'PUBLISHED'
          ? 'تم فتح الاختبار للطلاب المسجلين.'
          : 'تم إغلاق الاختبار وإيقاف استقبال المحاولات الجديدة.');
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تغيير حالة فتح/إغلاق الاختبار.');
    } finally {
      setIsTogglingStatus(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <div className="text-gray-500 font-medium">جاري تحميل أسئلة الاختبار ومسودته...</div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-16 text-right" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => onNavigate?.('quizzes')} className="px-4 py-2 text-sm font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100">
            ← الاختبارات الإلكترونية
          </button>
          <button type="button" onClick={() => onNavigate?.('gradebook')} className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50">
            ← العودة إلى دفتر الدرجات
          </button>
        </div>
        <div className="flex items-center gap-2">
          {isPublished ? (
            <>
              <span className="px-3 py-1 text-sm bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold rounded-full">
                تم النشر (إصدار {draft?.publishedRevision}) - محمي من التعديل
              </span>
              <button type="button" onClick={() => onNavigate?.('quiz-review', assessmentId)} className="px-4 py-1.5 text-sm font-bold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700">
                عرض المحاولات والنتائج
              </button>
              {assessment && (assessment.status === 'PUBLISHED' || assessment.status === 'CLOSED') && (
                <button type="button" onClick={handleTogglePublishedClose} disabled={isTogglingStatus} className="px-3 py-1.5 text-xs font-bold bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50">
                  {assessment.status === 'PUBLISHED' ? 'إغلاق الاختبار' : 'إعادة فتح الاختبار'}
                </button>
              )}
            </>
          ) : (
            <>
              {draft?.editable && (
                <button type="button" onClick={() => { syncSettingsFromAssessment(assessment); setShowSettingsModal(true); }} className="px-3.5 py-1.5 text-sm font-bold text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50">
                  ⚙️ إعدادات الاختبار
                </button>
              )}
              <span className="px-3 py-1 text-sm bg-amber-50 text-amber-700 border border-amber-200 font-semibold rounded-full">
                مسودة قيد التأليف (إصدار {draft?.draftRevision ?? 0})
              </span>
            </>
          )}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-2">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 mb-1">{assessment?.title || 'تأليف الاختبار الإلكتروني'}</h1>
            <p className="text-sm text-gray-500">
              المقرر: {assessment?.courseTitle || 'غير محدد'} | الدرجة العظمى المعتمدة: {assessment?.maxScore}
              {assessment?.dueDate ? ` | الموعد النهائي: ${new Date(assessment.dueDate).toLocaleString('ar-SA')}` : ' | بدون موعد نهائي محدد'}
            </p>
            {assessment?.description && <p className="text-xs text-gray-600 mt-1">{assessment.description}</p>}
          </div>
          {assessment?.status && (
            <span className={`text-xs font-bold px-3 py-1 rounded-full border ${assessment.status === 'PUBLISHED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : assessment.status === 'CLOSED' ? 'bg-slate-100 text-slate-700 border-slate-300' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
              {assessment.status === 'PUBLISHED' ? 'مفتوح للطلاب' : assessment.status === 'CLOSED' ? 'مغلق' : 'مسودة'}
            </span>
          )}
        </div>
        <div className={`mt-4 p-4 rounded-xl flex items-center justify-between ${pointsMatch ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-rose-50 border border-rose-200 text-rose-800'}`}>
          <div><span className="font-bold">مجموع درجات الأسئلة الحالية: </span><span className="text-lg font-extrabold">{totalPoints.toFixed(2)}</span> / {assessment?.maxScore}</div>
          <div className="text-xs">{pointsMatch ? '✓ مجموع الدرجات متطابق تماماً وجاهز للنشر' : '⚠️ يجب أن يتطابق مجموع درجات الأسئلة مع الدرجة العظمى للنشر'}</div>
        </div>
      </div>

      {successMessage && <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-sm font-medium">{successMessage}</div>}
      {error && <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">{error}</div>}
      {conflict && (
        <div className="p-4 bg-amber-50 border border-amber-300 text-amber-800 rounded-xl text-sm font-medium flex items-center justify-between">
          <span>⚠️ تم تعديل المسودة من جلسة أو مستخدم آخر. يرجى إعادة التحميل لمزامنة أحدث إصدار.</span>
          <button type="button" onClick={() => void loadData()} className="px-3 py-1 bg-amber-700 text-white rounded-lg text-xs font-bold hover:bg-amber-800">إعادة التحميل الآن</button>
        </div>
      )}

      {draft?.editable && (
        <QuestionBankPanel
          key={assessmentId}
          assessmentId={assessmentId}
          courseId={assessment?.courseId}
          draftRevision={draft.draftRevision}
          editable={draft.editable}
          onImported={handleImportedQuestion}
        />
      )}

      <div className="space-y-4">
        {questions.length === 0 ? (
          <div className="bg-gray-50 border-2 border-dashed border-gray-200 rounded-2xl p-12 text-center text-gray-500">
            لم يتم إضافة أي أسئلة بعد. استخدم الأزرار أدناه لإضافة أول سؤال إلى الاختبار.
          </div>
        ) : questions.map((question, index) => (
          <QuestionEditor
            key={question.id}
            question={question}
            index={index}
            totalQuestions={questions.length}
            editable={Boolean(draft?.editable)}
            onChange={(updated) => handleUpdateQuestion(index, updated)}
            onRemove={() => handleRemoveQuestion(index)}
            onMoveUp={() => handleMove(index, 'UP')}
            onMoveDown={() => handleMove(index, 'DOWN')}
          />
        ))}
      </div>

      {draft?.editable && (
        <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-gray-700">إضافة سؤال جديد:</span>
              <button type="button" onClick={() => handleAddQuestion('MCQ')} className="px-3 py-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg text-sm font-medium border border-indigo-200">+ اختيار من متعدد</button>
              <button type="button" onClick={() => handleAddQuestion('TRUE_FALSE')} className="px-3 py-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg text-sm font-medium border border-indigo-200">+ صح / خطأ</button>
              <button type="button" onClick={() => handleAddQuestion('SHORT_ANSWER')} className="px-3 py-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg text-sm font-medium border border-indigo-200">+ مقالي (إجابة قصيرة)</button>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => void handleSaveDraft()} disabled={isSaving} className="px-5 py-2.5 bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 font-bold rounded-xl disabled:opacity-50">
                {isSaving ? 'جاري الحفظ...' : 'حفظ المسودة'}
              </button>
              <button type="button" onClick={() => setShowPublishConfirm(true)} disabled={!pointsMatch || isPublishing || questions.length === 0} className="px-6 py-2.5 bg-indigo-600 text-white hover:bg-indigo-700 font-bold rounded-xl shadow-sm disabled:opacity-50">
                نشر الاختبار وتجميده
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettingsModal && draft?.editable && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 text-right" dir="rtl">
            <h3 className="text-lg font-bold text-gray-900">إعدادات الاختبار الإلكتروني</h3>
            <p className="text-xs text-gray-500">يمكن تعديل إعدادات الاختبار والدرجة العظمى والموعد النهائي طالما أن الاختبار في وضع المسودة ولم يتم نشره بعد.</p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">عنوان الاختبار</label>
                <input type="text" required value={settingsForm.title} onChange={(event) => setSettingsForm({ ...settingsForm, title: event.target.value })} className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">تصنيف الاختبار</label>
                  <select value={settingsForm.category} onChange={(event) => setSettingsForm({ ...settingsForm, category: event.target.value as AssessmentCategory })} className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900">
                    <option value="QUIZ">اختبار قصير (QUIZ)</option><option value="EXAM">اختبار (EXAM)</option><option value="MIDTERM">اختبار نصفي (MIDTERM)</option><option value="FINAL">اختبار نهائي (FINAL)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">الدرجة العظمى</label>
                  <input type="number" min={1} max={1000} step="0.25" required value={settingsForm.maxScore} onChange={(event) => setSettingsForm({ ...settingsForm, maxScore: Number(event.target.value) })} className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">الموعد النهائي للتسليم (اختياري)</label>
                <input type="datetime-local" value={settingsForm.dueDate} onChange={(event) => setSettingsForm({ ...settingsForm, dueDate: event.target.value })} className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900" />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">وصف وتعليمات الاختبار (اختياري)</label>
                <textarea rows={2} value={settingsForm.description} onChange={(event) => setSettingsForm({ ...settingsForm, description: event.target.value })} className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900" />
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 pt-3">
              <button type="button" onClick={() => setShowSettingsModal(false)} className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg">إلغاء</button>
              <button type="submit" disabled={isSavingSettings} className="px-5 py-2 text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg disabled:opacity-50">{isSavingSettings ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</button>
            </div>
          </form>
        </div>
      )}

      {showPublishConfirm && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 text-right" dir="rtl">
            <h3 className="text-lg font-bold text-gray-900">تأكيد نشر الاختبار وتجميده</h3>
            <p className="text-sm text-gray-600 leading-relaxed">عند نشر الاختبار، سيتم تجميد بنك الأسئلة والدرجات بشكل دائم ولن يمكن تعديلها أو حذفها لاحقاً. سيصبح الاختبار متاحاً للطلاب المسجلين فور النشر. هل أنت متأكد من المتابعة؟</p>
            <div className="flex items-center justify-end gap-3 pt-3">
              <button type="button" onClick={() => setShowPublishConfirm(false)} className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg">إلغاء</button>
              <button type="button" onClick={() => void handlePublish()} disabled={isPublishing} className="px-5 py-2 text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg">{isPublishing ? 'جاري النشر...' : 'تأكيد النشر'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
