import React, { useState } from 'react';
import { useQuizAttempt, type SaveState } from '../components/quiz/useQuizAttempt.ts';
import type { PlatformPage } from '../types.ts';
import type { AnswerValue, StudentAttemptDto, StudentQuestionDto, QuizResultDto } from '../../../shared/quizContracts.ts';

export interface QuizAttemptPageProps {
  attemptId: string;
  onNavigate?: (page: PlatformPage, detail?: string) => void;
}

type AnswerHandler = (questionId: string, value: AnswerValue) => void;

const SAVE_STATUS: Record<SaveState, { className: string; label: string }> = {
  SAVED: { className: "text-xs px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full font-medium", label: "✓ جميع الإجابات محفوظة" },
  SAVING: { className: "text-xs px-3 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-full font-medium animate-pulse", label: "⏳ جاري الحفظ..." },
  UNSAVED: { className: "text-xs px-3 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-full font-medium", label: "⚠️ تعديلات غير محفوظة" },
  CONFLICT: { className: "text-xs px-3 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-full font-medium", label: "❌ تعارض في الحفظ" },
};

const renderSaveStatus = (state: SaveState, editable: boolean) => {
  if (!editable) return null;
  const status = SAVE_STATUS[state];
  return <div className="flex items-center gap-2"><span className={status.className}>{status.label}</span></div>;
};

const renderGradedResult = (result: QuizResultDto | undefined) => {
  if (!result) return null;
  if (result.score === undefined || result.score === null) return null;
  return (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-center space-y-2">
          <h2 className="text-xl font-bold text-emerald-900">تم رصد نتيجة الاختبار</h2>
          <div className="text-3xl font-extrabold text-emerald-700" data-testid="attempt-final-score">
            {result.score} / {result.maxScore}
          </div>
          <p className="text-xs text-emerald-600">
            مصدر التقييم: {result.gradingSource === 'QUIZ_AUTO' ? 'تصحيح آلي مباشر' : 'مراجعة وتصحيح المعلم'}
          </p>
        </div>
  );
};

const renderAttemptOutcome = (attempt: StudentAttemptDto) => {
  if (attempt.status === 'GRADED') return renderGradedResult(attempt.result);
  if (attempt.status === 'NEEDS_REVIEW') return (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-6 text-center space-y-2">
          <h2 className="text-lg font-bold text-blue-900">تم تسليم الاختبار بنجاح</h2>
          <p className="text-sm text-blue-700">
            إجاباتك محفوظة بأمان. الاختبار يحتوي على أسئلة مقالية وهو قيد مراجعة وتصحيح المعلم حالياً، وسيتم إعلان الدرجة النهائية فور اكتمال المراجعة.
          </p>
        </div>
  );
  return null;
};

const renderAttemptAlerts = (error: string | null, saveState: SaveState, reload: () => Promise<void>) => <>
      {/* Error or Conflict Alerts */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
          {error}
        </div>
      )}

      {saveState === 'CONFLICT' && (
        <div className="p-4 bg-amber-50 border border-amber-300 text-amber-800 rounded-xl text-sm font-medium flex items-center justify-between">
          <span>⚠️ تم حفظ إجابات أحدث من جلسة أو تبويب آخر. أعد التحميل للمزامنة.</span>
          <button
            type="button"
            onClick={reload}
            className="px-3 py-1 bg-amber-700 text-white rounded-lg text-xs font-bold hover:bg-amber-800"
          >
            إعادة التحميل
          </button>
        </div>
      )}


</>;

const renderMultipleChoice = (question: StudentQuestionDto, currentVal: AnswerValue | undefined, disabled: boolean, onAnswer: AnswerHandler) => (
                <div className="space-y-2.5 pt-2">
                  {question.options?.map((opt) => (
                    <label
                      key={opt.id}
                      className={`flex items-center gap-3 p-3.5 rounded-xl border transition cursor-pointer ${
                        currentVal === opt.id
                          ? 'border-indigo-600 bg-indigo-50/50 font-semibold text-indigo-950'
                          : 'border-gray-200 hover:border-gray-300 text-gray-800'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`q_${question.id}`}
                        checked={currentVal === opt.id}
                        onChange={() => onAnswer(question.id, opt.id)}
                        disabled={disabled}
                        className="w-4 h-4 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>{opt.text}</span>
                    </label>
                  ))}
                </div>
);

const renderTrueFalse = (question: StudentQuestionDto, currentVal: AnswerValue | undefined, disabled: boolean, onAnswer: AnswerHandler) => (
                <div className="flex items-center gap-4 pt-2">
                  <label
                    className={`flex-1 flex items-center justify-center gap-2 p-3.5 rounded-xl border transition cursor-pointer text-center font-bold ${
                      currentVal === true
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                        : 'border-gray-200 hover:border-gray-300 text-gray-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`q_${question.id}`}
                      checked={currentVal === true}
                      onChange={() => onAnswer(question.id, true)}
                      disabled={disabled}
                      className="w-4 h-4 text-emerald-600"
                    />
                    <span>صح (True)</span>
                  </label>

                  <label
                    className={`flex-1 flex items-center justify-center gap-2 p-3.5 rounded-xl border transition cursor-pointer text-center font-bold ${
                      currentVal === false
                        ? 'border-rose-600 bg-rose-50 text-rose-950'
                        : 'border-gray-200 hover:border-gray-300 text-gray-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`q_${question.id}`}
                      checked={currentVal === false}
                      onChange={() => onAnswer(question.id, false)}
                      disabled={disabled}
                      className="w-4 h-4 text-rose-600"
                    />
                    <span>خطأ (False)</span>
                  </label>
                </div>
);

const renderShortAnswer = (question: StudentQuestionDto, currentVal: AnswerValue | undefined, disabled: boolean, onAnswer: AnswerHandler) => (
                <div className="pt-2 space-y-1">
                  <textarea
                    rows={4}
                    value={typeof currentVal === 'string' ? currentVal : ''}
                    onChange={(e) => onAnswer(question.id, e.target.value)}
                    disabled={disabled}
                    maxLength={10000}
                    placeholder="اكتب إجابتك هنا..."
                    className="w-full p-3.5 border border-gray-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-gray-900 disabled:bg-gray-50 leading-relaxed"
                  />
                  <div className="text-left text-xs text-gray-400">
                    {(typeof currentVal === 'string' ? currentVal.length : 0)} / 10000 حرف
                  </div>
                </div>
);

const renderAnswer = (question: StudentQuestionDto, value: AnswerValue | undefined, disabled: boolean, onAnswer: AnswerHandler) => {
  switch (question.kind) {
    case 'MCQ': return renderMultipleChoice(question, value, disabled, onAnswer);
    case 'TRUE_FALSE': return renderTrueFalse(question, value, disabled, onAnswer);
    case 'SHORT_ANSWER': return renderShortAnswer(question, value, disabled, onAnswer);
    default: return null;
  }
};

const renderQuestion = (question: StudentQuestionDto, index: number, currentVal: AnswerValue | undefined, disabled: boolean, onAnswer: AnswerHandler) => (
            <div key={question.id} className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <span className="font-bold text-gray-800 text-lg">السؤال {index + 1}</span>
                <span className="text-xs font-semibold px-2.5 py-1 bg-gray-100 text-gray-600 rounded-full">
                  {question.points} {question.points === 1 ? 'درجة' : 'درجات'}
                </span>
              </div>

              <div className="text-gray-900 font-medium text-base whitespace-pre-wrap leading-relaxed">
                {question.prompt}
              </div>

              {renderAnswer(question, currentVal, disabled, onAnswer)}
            </div>

);

const answerFieldsDisabled = (editable: boolean, pending: boolean) => !editable || pending;

const SAVE_BLOCKED = new Set<SaveState>(['SAVING', 'SAVED', 'CONFLICT']);
const SUBMIT_BLOCKED = new Set<SaveState>(['SAVING', 'CONFLICT']);
const SAVE_HINTS: Record<SaveState, string> = {
  UNSAVED: 'سيحفظ النظام التعديلات تلقائياً على الخادم بعد لحظات، أو يمكنك حفظها الآن.',
  SAVED: 'إجاباتك محفوظة على الخادم. يمكنك المراجعة ثم التسليم النهائي.',
  SAVING: '', CONFLICT: '',
};

const renderAttemptActions = (editable: boolean, saveState: SaveState, pending: boolean, save: () => Promise<StudentAttemptDto | null>, openConfirm: () => void) => {
  if (!editable) return null;
  return (
        <div className="fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur border-t border-gray-200 p-4 shadow-lg z-40">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
            <div className="text-xs text-gray-500 hidden sm:block">
              {SAVE_HINTS[saveState]}
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={() => save()}
                disabled={pending || SAVE_BLOCKED.has(saveState)}
                className="px-5 py-2.5 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 disabled:opacity-50 transition text-sm"
              >
                {saveState === 'SAVING' ? 'جاري الحفظ...' : 'حفظ الإجابات'}
              </button>

              <button
                type="button"
                onClick={openConfirm}
                disabled={pending || SUBMIT_BLOCKED.has(saveState)}
                className="px-6 py-2.5 bg-emerald-600 text-white font-bold rounded-xl hover:bg-emerald-700 disabled:opacity-50 transition text-sm shadow-sm"
              >
                تسليم الاختبار النهائي
              </button>
            </div>
          </div>
        </div>
  );
};

const renderSubmitConfirmation = (visible: boolean, pending: boolean, onCancel: () => void, onConfirm: () => Promise<void>) => {
  if (!visible) return null;
  return (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 text-right" dir="rtl">
            <h3 className="text-lg font-bold text-gray-900">تأكيد تسليم الاختبار النهائي</h3>
            <p className="text-sm text-gray-600 leading-relaxed">
              عند التسليم النهائي، لن تتمكن من تعديل أي إجابات وستنتهي محاولتك. هل أنت متأكد من تسليم الاختبار الآن؟
            </p>
            <div className="flex items-center justify-end gap-3 pt-3">
              <button
                type="button"
                onClick={onCancel}
                disabled={pending}
                className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
              >
                متابعة الإجابة
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={pending}
                className="px-5 py-2 text-sm font-bold bg-emerald-600 text-white hover:bg-emerald-700 rounded-lg"
              >
                {pending ? 'جاري التسليم...' : 'نعم، تسليم نهائي'}
              </button>
            </div>
          </div>
        </div>
  );
};

export const QuizAttemptPage: React.FC<QuizAttemptPageProps> = ({ attemptId, onNavigate }) => {
  const {
    attempt,
    draftAnswers,
    saveState,
    pending,
    error,
    setAnswer,
    save,
    submit,
    reload,
  } = useQuizAttempt(attemptId);

  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  if (pending && !attempt) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <div className="text-gray-500 font-medium">جاري تحميل أسئلة الاختبار ومحاولتك...</div>
      </div>
    );
  }

  if (!attempt) {
    return (
      <div className="max-w-3xl mx-auto p-8 text-center space-y-4">
        <p className="text-red-600 font-medium">{error || 'لم يتم العثور على المحاولة أو لا تملك صلاحية الوصول إليها.'}</p>
        <button
          type="button"
          onClick={() => onNavigate?.('quizzes')}
          className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm"
        >
          العودة للاختبارات
        </button>
      </div>
    );
  }

  const isEditable = attempt.status === 'IN_PROGRESS';

  const handleAnswer: AnswerHandler = (questionId, value) => {
    if (!isEditable) return;
    setAnswer(questionId, value);
  };

  const handleConfirmSubmit = async () => {
    const res = await submit();
    if (res) {
      setShowSubmitConfirm(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20 text-right" dir="rtl">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate?.('quizzes')}
          className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
        >
          ← العودة إلى قائمة الاختبارات
        </button>

        {/* Save Status Tag */}
        {renderSaveStatus(saveState, isEditable)}
      </div>

      {/* Result Card if GRADED */}
      {renderAttemptOutcome(attempt)}

      {renderAttemptAlerts(error, saveState, reload)}

      {/* Questions Form */}
      <div className="space-y-6">{attempt.questions.map((question, index) => renderQuestion(question, index, draftAnswers.get(question.id), answerFieldsDisabled(isEditable, pending), handleAnswer))}</div>

      {renderAttemptActions(isEditable, saveState, pending, save, () => setShowSubmitConfirm(true))}

      {renderSubmitConfirmation(showSubmitConfirm, pending, () => setShowSubmitConfirm(false), handleConfirmSubmit)}
    </div>
  );
};
