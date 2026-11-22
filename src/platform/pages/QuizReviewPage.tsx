import React, { useState, useEffect } from 'react';
import { quizApi } from '../services/quizApi.ts';
import type { PlatformPage } from '../types.ts';
import type { StaffReviewDto, ReviewMark } from '../../../shared/quizContracts.ts';

export interface QuizReviewPageProps {
  assessmentId?: string;
  attemptId?: string;
  onNavigate?: (page: PlatformPage, detail?: string) => void;
  initialQueue?: StaffReviewDto[];
  initialReview?: StaffReviewDto;
  initialNextCursor?: string;
  initialConflict?: boolean;
  initialCanonicalReview?: StaffReviewDto;
}

export const QuizReviewPage: React.FC<QuizReviewPageProps> = ({
  assessmentId = '',
  attemptId: initialAttemptId,
  onNavigate,
  initialQueue,
  initialReview,
  initialNextCursor,
  initialConflict,
  initialCanonicalReview,
}) => {
  const hasInitialData = initialQueue !== undefined || initialReview !== undefined;
  const [queue, setQueue] = useState<StaffReviewDto[]>(initialQueue || []);
  const [nextCursor, setNextCursor] = useState<string | undefined>(initialNextCursor);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    initialAttemptId || initialReview?.attemptId || null
  );
  const [currentReview, setCurrentReview] = useState<StaffReviewDto | null>(initialReview || null);
  const [inputMarks, setInputMarks] = useState<Record<string, number>>(() => {
    if (!initialReview) return {};
    const marksMap: Record<string, number> = {};
    initialReview.marks.forEach(m => {
      marksMap[m.questionId] = m.score;
    });
    return marksMap;
  });
  const [invalidMarks, setInvalidMarks] = useState<Record<string, boolean>>({});
  const [isLoading, setIsLoading] = useState(!hasInitialData);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(Boolean(initialConflict));
  const [canonicalReview, setCanonicalReview] = useState<StaffReviewDto | null>(initialCanonicalReview || null);
  const [showFinalizeConfirm, setShowFinalizeConfirm] = useState(false);

  const loadQueue = async (cursor?: string) => {
    if (cursor) {
      setIsLoadingMore(true);
    } else {
      setIsLoading(true);
    }
    setError(null);
    try {
      if (selectedAttemptId) {
        const reviewData = await quizApi.getReview(selectedAttemptId);
        setCurrentReview(reviewData);
        const marksMap: Record<string, number> = {};
        reviewData.marks.forEach(m => {
          marksMap[m.questionId] = m.score;
        });
        setInputMarks(marksMap);
      } else if (assessmentId) {
        const pageData = await quizApi.listReviews(assessmentId, cursor);
        if (cursor) {
          setQueue(prev => [...prev, ...pageData.items]);
        } else {
          setQueue(pageData.items);
        }
        setNextCursor(pageData.nextCursor);
      }
    } catch (err: any) {
      setError(err.message || 'تعذر تحميل بيانات المراجعة والتصحيح.');
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!hasInitialData) {
      loadQueue();
    }
  }, [assessmentId, selectedAttemptId]);

  const handleSelectAttempt = (attId: string) => {
    setSelectedAttemptId(attId);
  };

  const handleBackToQueue = () => {
    setSelectedAttemptId(null);
    setCurrentReview(null);
    setConflict(false);
    setCanonicalReview(null);
    setError(null);
  };

  const handleMarkChange = (questionId: string, val: string) => {
    if (val === '') {
      setInputMarks(prev => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
      setInvalidMarks(prev => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
      return;
    }
    const num = parseFloat(val);
    if (isNaN(num) || num < 0) {
      // Retain invalid state without silently coercing to zero
      setInvalidMarks(prev => ({ ...prev, [questionId]: true }));
      setInputMarks(prev => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    } else {
      setInvalidMarks(prev => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
      setInputMarks(prev => ({
        ...prev,
        [questionId]: num,
      }));
    }
  };

  const handleSaveMarks = async (finalize: boolean) => {
    if (!currentReview || currentReview.status === 'GRADED' || isSaving) return;

    if (Object.keys(invalidMarks).length > 0) {
      setError('توجد درجات غير صالحة. يرجى تصحيح القيم المدخلة.');
      return;
    }

    if (finalize) {
      const missing = currentReview.requiredManualIds.filter(
        qid => inputMarks[qid] === undefined || isNaN(inputMarks[qid])
      );
      if (missing.length > 0) {
        setError('يجب رصد درجات لجميع الأسئلة المقالية المطلوبة قبل الاعتماد النهائي.');
        return;
      }
    }

    setIsSaving(true);
    setError(null);
    setConflict(false);

    try {
      const marksPayload: ReviewMark[] = Object.entries(inputMarks)
        .filter(([qid, score]) => currentReview.requiredManualIds.includes(qid) && score !== undefined && !isNaN(score))
        .map(([questionId, score]) => ({
          questionId,
          score,
        }));

      const updated = await quizApi.saveReview(currentReview.attemptId, {
        expectedReviewRevision: currentReview.reviewRevision,
        finalize,
        marks: marksPayload,
      });

      setCurrentReview(updated);
      const newMarks: Record<string, number> = {};
      updated.marks.forEach(m => {
        newMarks[m.questionId] = m.score;
      });
      setInputMarks(newMarks);
      setShowFinalizeConfirm(false);
    } catch (err: any) {
      if (err.message?.includes('409') || err.message?.includes('QUIZ_CHANGED') || err.message?.includes('تعارض')) {
        setConflict(true);
        try {
          const canonical = await quizApi.getReview(currentReview.attemptId);
          setCanonicalReview(canonical);
        } catch {
          // Keep current view if background fetch fails
        }
      } else {
        setError(err.message || 'فشل حفظ درجات المراجعة. تحقق من القيم.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleAcceptCanonicalMarks = () => {
    if (!canonicalReview) return;
    const acceptedMarks: Record<string, number> = {};
    canonicalReview.marks.forEach(m => {
      acceptedMarks[m.questionId] = m.score;
    });
    setInputMarks(acceptedMarks);
    setInvalidMarks({});
    setCurrentReview(canonicalReview);
    setConflict(false);
    setCanonicalReview(null);
  };

  const handleKeepMyMarksWithNewRevision = () => {
    if (!canonicalReview || !currentReview) return;
    setCurrentReview({
      ...currentReview,
      reviewRevision: canonicalReview.reviewRevision,
    });
    setConflict(false);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <div className="text-gray-500 font-medium">جاري تحميل قائمة تصحيح ومراجعة الاختبار...</div>
      </div>
    );
  }

  // View: Single Attempt Grading View
  if (selectedAttemptId && currentReview) {
    const isGraded = currentReview.status === 'GRADED';

    return (
      <div className="max-w-4xl mx-auto space-y-6 pb-20 text-right" dir="rtl">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={handleBackToQueue}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            ← العودة إلى قائمة المراجعة
          </button>

          {isGraded ? (
            <span className="text-xs px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full font-bold">
              تم الاعتماد النهائي (الدرجة: {currentReview.result?.score} / {currentReview.result?.maxScore})
            </span>
          ) : (
            <span className="text-xs px-3 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-full font-bold">
              قيد المراجعة (إصدار المراجعة: {currentReview.reviewRevision})
            </span>
          )}
        </div>

        {/* Student & Attempt Header Card */}
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
          <h2 className="text-xl font-bold text-gray-900 mb-1">
            مراجعة وتصحيح محاولة الطالب: {currentReview.studentName}
          </h2>
          <p className="text-xs text-gray-500">
            معرف الطالب: {currentReview.studentId} | معرف المحاولة: {currentReview.attemptId}
          </p>
        </div>

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
            {error}
          </div>
        )}

        {conflict && (
          <div className="p-5 bg-amber-50 border border-amber-300 text-amber-900 rounded-2xl text-sm space-y-3">
            <div className="font-bold text-base flex items-center gap-2 text-amber-800">
              <span>⚠️</span>
              <span>تعارض في إصدار المراجعة: تم تعديل أو اعتماد درجات بواسطة مراجع آخر بالتزامن.</span>
            </div>

            {canonicalReview && canonicalReview.marks.length > 0 && (
              <div className="bg-white p-3 rounded-xl border border-amber-200 text-xs space-y-1">
                <span className="font-bold text-gray-700">الدرجات المسجلة حالياً على الخادم:</span>
                <div className="flex flex-wrap gap-2 pt-1">
                  {canonicalReview.marks.map(m => (
                    <span key={m.questionId} className="px-2 py-1 bg-gray-100 rounded text-gray-800 font-medium">
                      سؤال {m.questionId}: {m.score}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 pt-1">
              {canonicalReview && (
                <button
                  type="button"
                  onClick={handleAcceptCanonicalMarks}
                  className="px-4 py-2 bg-amber-700 text-white rounded-xl text-xs font-bold hover:bg-amber-800 transition"
                >
                  قبول درجات الخادم ومزامنة المسودة
                </button>
              )}
              {canonicalReview && (
                <button
                  type="button"
                  onClick={handleKeepMyMarksWithNewRevision}
                  className="px-4 py-2 bg-white border border-amber-400 text-amber-800 rounded-xl text-xs font-bold hover:bg-amber-100 transition"
                >
                  الاحتفاظ بمسودتي وتحديث رقم المراجعة
                </button>
              )}
              <button
                type="button"
                onClick={() => loadQueue()}
                className="px-3 py-2 bg-gray-200 text-gray-700 rounded-xl text-xs font-semibold hover:bg-gray-300"
              >
                إعادة تحميل الصفحة
              </button>
            </div>
          </div>
        )}

        {/* List of answers requiring review */}
        <div className="space-y-6">
          <h3 className="font-bold text-gray-800 text-lg">الأسئلة المقالية المطلوب تقييمها:</h3>

          {currentReview.requiredManualIds.length === 0 ? (
            <div className="bg-gray-50 border border-gray-200 rounded-2xl p-8 text-center text-gray-500 text-sm">
              لا توجد أسئلة مقالية تتطلب تدخلاً يدوياً لهذه المحاولة.
            </div>
          ) : (
            currentReview.requiredManualIds.map((qid, idx) => {
              const answerItem = currentReview.answers.find(a => a.questionId === qid);
              const answerText = typeof answerItem?.value === 'string' ? answerItem.value : '(لم يكتب الطالب إجابة)';
              const currentScore = inputMarks[qid] ?? '';

              return (
                <div key={qid} className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm space-y-4">
                  <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                    <span className="font-bold text-gray-800">السؤال المقالي {idx + 1}</span>
                    <span className="text-xs text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full font-semibold">
                      يتطلب تقييم المعلم
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 mb-1">إجابة الطالب المقدمة:</label>
                    <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl text-gray-800 text-sm leading-relaxed whitespace-pre-wrap">
                      {answerText}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 pt-2">
                    <label className="text-sm font-bold text-gray-700">الدرجة الممنوحة:</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={currentScore}
                      onChange={(e) => handleMarkChange(qid, e.target.value)}
                      disabled={isGraded || isSaving}
                      className="w-32 px-3 py-2 border border-gray-300 rounded-xl text-sm font-bold focus:ring-2 focus:ring-indigo-500 disabled:bg-gray-50"
                      placeholder="0.00"
                    />
                    {invalidMarks[qid] && (
                      <span className="text-xs text-red-600 font-bold">الدرجة غير صالحة</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Actions */}
        {!isGraded && (
          <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex items-center justify-between gap-4">
            <div className="text-xs text-gray-500">
              يمكنك حفظ الدرجات كمسودة واستكمالها لاحقاً، أو اعتمادها نهائياً لتثبيتها في دفتر الدرجات.
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => handleSaveMarks(false)}
                disabled={isSaving}
                className="px-5 py-2.5 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 text-sm disabled:opacity-50"
              >
                {isSaving ? 'جاري الحفظ...' : 'حفظ كمسودة مراجعة'}
              </button>

              <button
                type="button"
                onClick={() => setShowFinalizeConfirm(true)}
                disabled={isSaving}
                className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 text-sm disabled:opacity-50 shadow-sm"
              >
                اعتماد النتيجة النهائية
              </button>
            </div>
          </div>
        )}

        {/* Finalize Confirmation Modal */}
        {showFinalizeConfirm && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 text-right" dir="rtl">
              <h3 className="text-lg font-bold text-gray-900">تأكيد اعتماد النتيجة النهائية</h3>
              <p className="text-sm text-gray-600 leading-relaxed">
                عند الاعتماد النهائي، سيتم احتساب المجموع الكلي ورصد الدرجة نهائياً في دفتر درجات المادة وإعلانها للطالب. لن يمكن تعديل الدرجة بعد ذلك. هل تود المتابعة؟
              </p>
              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowFinalizeConfirm(false)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveMarks(true)}
                  disabled={isSaving}
                  className="px-5 py-2 text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg"
                >
                  {isSaving ? 'جاري الاعتماد...' : 'نعم، اعتماد النتيجة'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // View: Review Queue List
  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-16 text-right" dir="rtl">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate?.('gradebook')}
          className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
        >
          ← العودة إلى دفتر الدرجات
        </button>

        <h1 className="text-xl font-bold text-gray-900">قائمة مراجعة وتصحيح الاختبار</h1>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
          {error}
        </div>
      )}

      <div className="space-y-4">
        {queue.length === 0 ? (
          <div className="bg-gray-50 border-2 border-dashed border-gray-200 rounded-2xl p-12 text-center text-gray-500">
            لا توجد محاولات مقدمة بانتظار المراجعة أو التصحيح حالياً لهذا التقييم.
          </div>
        ) : (
          queue.map((item) => (
            <div
              key={item.attemptId}
              className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex items-center justify-between"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-gray-900 text-base">{item.studentName}</h3>
                  {item.status === 'NEEDS_REVIEW' && (
                    <span className="text-xs px-2.5 py-0.5 bg-blue-50 text-blue-700 font-semibold border border-blue-200 rounded-full">
                      بانتظار التصحيح
                    </span>
                  )}
                  {item.status === 'GRADED' && (
                    <span className="text-xs px-2.5 py-0.5 bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200 rounded-full">
                      تم الاعتماد ({item.result?.score} / {item.result?.maxScore})
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-400">
                  عدد الأسئلة المقالية المطلوب مراجعتها: {item.requiredManualIds.length}
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleSelectAttempt(item.attemptId)}
                className="px-4 py-2 bg-indigo-600 text-white font-bold rounded-xl text-xs hover:bg-indigo-700 transition"
              >
                {item.status === 'GRADED' ? 'عرض المراجعة' : 'بدء التصحيح'}
              </button>
            </div>
          ))
        )}

        {nextCursor && (
          <div className="text-center pt-4">
            <button
              type="button"
              onClick={() => loadQueue(nextCursor)}
              disabled={isLoadingMore}
              className="px-6 py-2.5 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 text-sm shadow-sm disabled:opacity-50"
            >
              {isLoadingMore ? 'جاري التحميل...' : 'تحميل المزيد من المحاولات'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
