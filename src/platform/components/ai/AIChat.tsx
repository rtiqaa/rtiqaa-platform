import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Bot,
  Plus,
  Trash2,
  BookOpen,
  HelpCircle,
  FileText,
  GraduationCap,
  MessageSquare,
  AlertCircle,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import { AIFeatureType, UserRole } from '../../types';
import { AIMessage } from './AIMessage';
import { AIInput } from './AIInput';
import { AIUsageIndicator } from './AIUsageIndicator';
import { useAIChat } from './useAIChat';

interface AIChatProps {
  userRole?: UserRole;
  userName?: string;
  initialCourseId?: string;
  initialLessonId?: string;
}

export const AIChat: React.FC<AIChatProps> = ({ userRole, userName, initialCourseId, initialLessonId }) => {
  const allowAcademicContext = userRole === 'STUDENT' || userRole === 'TEACHER' || userRole === 'ORG_ADMIN' || userRole === 'SUPER_ADMIN';
  const [selectedCourseId, setSelectedCourseId] = useState(initialCourseId || '');
  const [selectedLessonId, setSelectedLessonId] = useState(initialLessonId || '');
  const {
    conversations, activeConversationId, messages, courses, usageSummary,
    lessons, fetchingLessons, lessonsError, retryLessons,
    contextCourseId, fetchingCourses, coursesError, retryCourses,
    loading, fetchingHistory, fetchingMessages, messageLoadFailed, deletingId, error, historyError, failedPrompt,
    selectConversation, startNewChat, deleteConversation, sendMessage, retryHistory, retryMessages,
  } = useAIChat(selectedCourseId, allowAcademicContext);
  const isTeacher = userRole === 'TEACHER' || userRole === 'ORG_ADMIN' || userRole === 'SUPER_ADMIN';
  const isParent = userRole === 'PARENT';
  const [draft, setDraft] = useState('');
  const [selectedFeature, setSelectedFeature] = useState<AIFeatureType>(
    isParent ? 'parent_assistant' : isTeacher ? 'teacher_assistant' : 'student_tutor'
  );
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const busy = loading || fetchingHistory || fetchingMessages || Boolean(deletingId);
  const sendUnavailable = busy || messageLoadFailed || fetchingLessons || Boolean(lessonsError) ||
    (allowAcademicContext && Boolean(selectedCourseId) && fetchingCourses);

  useEffect(() => {
    if (!allowAcademicContext || (!fetchingCourses && selectedCourseId !== contextCourseId)) {
      setSelectedCourseId('');
      setSelectedLessonId('');
    }
  }, [allowAcademicContext, fetchingCourses, selectedCourseId, contextCourseId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleSendMessage = async (prompt: string) => {
    if (sendUnavailable) return false;
    const sent = await sendMessage({
      prompt, courseId: contextCourseId || undefined,
      lessonId: lessons.some(lesson => lesson.id === selectedLessonId) ? selectedLessonId : undefined, feature: selectedFeature,
    });
    setDraft(sent ? '' : prompt);
    return sent;
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:h-[calc(100dvh-140px)] lg:min-h-[600px]" dir="rtl">
      {/* Sidebar: Conversations History & AI Quota (4 cols) */}
      <div className="lg:col-span-4 flex flex-col gap-4 lg:h-full min-h-0">
        {/* New Chat Button */}
        <button
          type="button"
          onClick={() => { startNewChat(); setDraft(''); }}
          disabled={loading || Boolean(deletingId)}
          className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold py-3 px-4 rounded-2xl transition shadow-md shadow-emerald-600/10 flex items-center justify-center gap-2 text-sm disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          <span>محادثة ذكية جديدة</span>
        </button>

        {/* AI Usage Indicator Card */}
        <AIUsageIndicator summary={usageSummary} />

        {/* Conversations List */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-3.5 flex-1 flex flex-col min-h-0 shadow-sm max-h-64 lg:max-h-none">
          <div className="flex items-center justify-between pb-2.5 mb-2 border-b border-slate-100">
            <div className="flex items-center gap-1.5 font-bold text-xs text-slate-800">
              <MessageSquare className="w-4 h-4 text-emerald-600" />
              <span>سجل المحادثات السابقة</span>
            </div>
            <span className="text-[11px] text-slate-400 font-mono">
              {conversations.length} محادثة
            </span>
          </div>

          {historyError && (
            <div role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-xs text-red-700">
              <p>{historyError}</p>
              <button type="button" onClick={() => void retryHistory()} disabled={fetchingHistory}
                className="mt-2 font-bold underline disabled:opacity-50">إعادة تحميل السجل</button>
            </div>
          )}
          <div className="overflow-y-auto flex-1 space-y-1.5 pr-1 pl-1" aria-label="سجل المحادثات" aria-busy={fetchingHistory}>
            {fetchingHistory && conversations.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">جاري تحميل السجل...</div>
            ) : conversations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                <Bot className="w-8 h-8 text-slate-300 stroke-1" />
                <span>لا توجد محادثات سابقة بعد. ابدأ بطرح سؤالك الآن!</span>
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition text-xs ${
                      isActive
                        ? 'bg-emerald-50 text-emerald-950 font-bold border border-emerald-200/70 shadow-xs'
                        : 'hover:bg-slate-50 text-slate-700 border border-transparent'
                    }`}
                  >
                    <button type="button" onClick={() => { selectConversation(conv.id); setDraft(''); }}
                      disabled={loading || Boolean(deletingId)} aria-pressed={isActive}
                      className="flex items-center gap-2 min-w-0 text-right flex-1 py-1 disabled:opacity-50">
                      <Sparkles
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isActive ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{conv.title}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void deleteConversation(conv.id)}
                      disabled={loading || Boolean(deletingId)}
                      aria-label={`حذف المحادثة: ${conv.title}`}
                      className="lg:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-50 p-2 hover:text-red-600 rounded transition text-slate-400 shrink-0"
                      title="حذف المحادثة"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Main Chat Stage (8 cols) */}
      <div className="lg:col-span-8 bg-white border border-slate-200/80 rounded-2xl shadow-sm flex flex-col h-[640px] max-h-[85dvh] lg:max-h-none lg:h-full min-w-0 overflow-hidden">
        {/* Header with Feature Mode & Course Scoping Controls */}
        <div className="p-3.5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
          {/* Mode Selector */}
          <div className="flex items-center gap-1 bg-slate-200/60 p-1 rounded-xl flex-wrap">
            {isTeacher ? (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('teacher_assistant')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'teacher_assistant'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'teacher_assistant'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  مساعد المعلم
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('lesson_planner')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'lesson_planner'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'lesson_planner'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  تحضير الدروس
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('question_generator')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'question_generator'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'question_generator'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  صانع الاختبارات
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('feedback_generator')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'feedback_generator'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'feedback_generator'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  تغذية راجعة
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('diagnostic_intervention')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'diagnostic_intervention'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'diagnostic_intervention'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  تشخيص وتدخل
                </button>
              </>
            ) : isParent ? (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('parent_assistant')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'parent_assistant'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'parent_assistant'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  مستشار ولي الأمر
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('learning_recommendations')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'learning_recommendations'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'learning_recommendations'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  توصيات التعلم
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('content_explainer')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'content_explainer'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'content_explainer'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  شرح وتبسيط المنهاج
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('student_tutor')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'student_tutor'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'student_tutor'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                  المرشد السقراطي
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('content_explainer')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'content_explainer'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'content_explainer'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  تبسيط المفاهيم
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('learning_recommendations')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'learning_recommendations'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'learning_recommendations'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  توصياتي الأكاديمية
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFeature('lesson_summary')}
                  disabled={busy}
                  aria-pressed={selectedFeature === 'lesson_summary'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    selectedFeature === 'lesson_summary'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  تلخيص الدرس
                </button>
              </>
            )}
          </div>

          {/* Scoped Context Pickers (Course & Lesson) */}
          {allowAcademicContext ? <div className="flex items-center gap-2 max-w-full flex-wrap">
            <select
              value={contextCourseId}
              aria-label="المقرر الدراسي"
              disabled={busy || fetchingCourses || Boolean(coursesError) || courses.length === 0}
              onChange={(e) => {
                setSelectedCourseId(e.target.value);
                setSelectedLessonId('');
              }}
              className="text-xs bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-slate-700 focus:outline-none focus:border-emerald-500 font-medium max-w-full"
            >
              <option value="">سياق عام دون مقرر محدد</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>

            {contextCourseId && lessons.length > 0 && (
              <select
                value={selectedLessonId}
                aria-label="الدرس"
                disabled={busy}
                onChange={(e) => setSelectedLessonId(e.target.value)}
                className="text-xs bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-slate-700 focus:outline-none focus:border-emerald-500 font-medium max-w-[160px] truncate"
              >
                <option value="">سياق المقرر دون درس محدد</option>
                {lessons.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                  </option>
                ))}
              </select>
            )}
          </div> : <p className="text-xs text-slate-500">{isParent ? 'سياق عام لدعم الأسرة' : 'سياق عام'}</p>}
          {allowAcademicContext && fetchingCourses && <p role="status" className="text-xs text-slate-500">جاري تحميل المقررات المتاحة...</p>}
          {allowAcademicContext && coursesError && (
            <div role="alert" className="text-xs text-red-700">
              <p>{coursesError}</p>
              <button type="button" disabled={fetchingCourses || busy} onClick={() => {
                setSelectedCourseId(''); setSelectedLessonId(''); retryCourses();
              }} className="mt-1 font-bold underline disabled:opacity-50">إعادة تحميل المقررات</button>
            </div>
          )}
          {allowAcademicContext && !fetchingCourses && !coursesError && courses.length === 0 && (
            <p role="status" className="text-xs text-slate-500">لا توجد مقررات متاحة لحسابك. يمكنك استخدام السياق العام.</p>
          )}
          {contextCourseId && !fetchingLessons && !lessonsError && lessons.length === 0 && (
            <p role="status" className="text-xs text-slate-500">لا توجد دروس متاحة في هذا المقرر. يمكنك استخدام سياق المقرر.</p>
          )}
        </div>

          {fetchingLessons && <p role="status" className="text-xs text-slate-500">جاري تحميل دروس المقرر...</p>}
          {lessonsError && (
            <div role="alert" className="text-xs text-red-700">
              <p>{lessonsError}</p>
              <button type="button" disabled={busy} onClick={retryLessons} className="mt-1 font-bold underline disabled:opacity-50">إعادة تحميل الدروس</button>
            </div>
          )}

        {/* Error Notification */}
        {(error || messageLoadFailed) && (
          <div role="alert" className="bg-red-50 border-y border-red-200 px-4 py-2 text-xs text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span className="flex-1">{error || 'تعذر تحميل رسائل المحادثة. حاول مرة أخرى.'}</span>
            {failedPrompt ? (
              <button type="button" disabled={sendUnavailable} onClick={() => void handleSendMessage(failedPrompt)}
                className="font-bold underline shrink-0 disabled:opacity-50">إعادة الإرسال</button>
            ) : messageLoadFailed && (
              <button type="button" disabled={busy} onClick={() => void retryMessages()}
                className="font-bold underline shrink-0 disabled:opacity-50">إعادة تحميل الرسائل</button>
            )}
          </div>
        )}

        {/* Messages Feed */}
        <div role="log" aria-label="رسائل المساعد الذكي" aria-live="polite" aria-relevant="additions"
          aria-busy={loading || fetchingMessages} className="flex-1 min-h-0 p-4 overflow-y-auto space-y-2">
          {fetchingMessages ? (
            <div role="status" className="p-6 text-center text-sm text-slate-500">جاري تحميل رسائل المحادثة...</div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 max-w-lg mx-auto">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center mb-4 shadow-lg shadow-emerald-600/20">
                <Sparkles className="w-8 h-8" />
              </div>

              <h3 className="text-lg font-black text-slate-900 mb-1">
                {isParent
                  ? 'مستشار ولي الأمر الذكي (Rtiqa AI)'
                  : isTeacher
                  ? 'مساعد المعلم الذكي (Rtiqa AI)'
                  : 'مرشد رتقاء السقراطي الذكي'}
              </h3>

              <p className="text-xs text-slate-600 mb-4 leading-relaxed">
                {isParent
                  ? 'مساعدك الذكي لتفسير نتائج ابنك الأكاديمية، وتقديم نصائح تربوية وتوصيات لتعزيز شغفه وتفوقه الدراسي.'
                  : isTeacher
                  ? 'أداة أكاديمية متقدمة لمساعدتك في إعداد خطط الدروس، وتصميم سلالم التقييم، وتوليد أسئلة الاختبارات المعيارية بسرعة ودقة.'
                  : 'مساعدك التعليمي التفاعلي الذي يوجهك خطوة بخطوة ويفسر لك المسائل دون إعطاء الإجابات المباشرة لتطوير مهاراتك الذاتية.'}
              </p>

              {/* Quick Starter Suggestions */}
              <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
                {isParent ? (
                  <>
                    <button
                      type="button"
                      disabled={sendUnavailable}
                      onClick={() => void handleSendMessage('كيف أساعد ابني في تحسين درجاته في مادة الرياضيات وتنظيم وقت المذاكرة؟')}
                      className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 text-xs text-slate-700 text-right transition"
                    >
                      💡 نصائح لتنظيم وقت المذاكرة
                    </button>
                    <button
                      type="button"
                      disabled={sendUnavailable}
                      onClick={() => void handleSendMessage('ما هي أفضل الأنشطة اللاصفية لتنمية المهارات العلمية والتحليلية في هذه المرحلة؟')}
                      className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 text-xs text-slate-700 text-right transition"
                    >
                      🌱 أنشطة تنمية التفكير التحليلي
                    </button>
                  </>
                ) : isTeacher ? (
                  <>
                    <button
                      type="button"
                      disabled={sendUnavailable}
                      onClick={() => void handleSendMessage('أعد خطة درس نموذجية خماسية المراحل لموضوع: مقدمة في الدوال الأسية')}
                      className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 text-xs text-slate-700 text-right transition"
                    >
                      📋 خطة درس خماسية نموذجية
                    </button>
                    <button
                      type="button"
                      disabled={sendUnavailable}
                      onClick={() => void handleSendMessage('ولّد 5 أسئلة اختيار من متعدد متدرجة الصعوبة وفق هرم بلوم')}
                      className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 text-xs text-slate-700 text-right transition"
                    >
                      🎯 توليد بنك أسئلة معياري
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={sendUnavailable}
                      onClick={() => void handleSendMessage('اشرح لي الفرق بين الدوال الخطية والدوال التربيعية بمثال واقعي')}
                      className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 text-xs text-slate-700 text-right transition"
                    >
                      🔍 شرح مفهوم الدوال بالأمثلة
                    </button>
                    <button
                      type="button"
                      disabled={sendUnavailable}
                      onClick={() => void handleSendMessage('وجهني بطريقة سقراطية لحل معادلة تربيعية خطوة بخطوة')}
                      className="p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 text-xs text-slate-700 text-right transition"
                    >
                      🧠 تمرين تفاعلي سقراطي
                    </button>
                  </>
                )}
              </div>

              <div className="w-full bg-slate-50 border border-slate-200/80 rounded-2xl p-3 text-right">
                <div className="text-[11px] font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>معايير الأمان والخصوصية الأكاديمية:</span>
                </div>
                <ul className="text-[11px] text-slate-500 space-y-1">
                  <li className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                    عزل تام لبيانات المؤسسة والطلاب (Multi-Tenant Isolation).
                  </li>
                  <li className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                    حماية تلقائية من تسريب البيانات والتوجيهات الخبيثة.
                  </li>
                </ul>
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg) => (
                <AIMessage key={msg.id} message={msg} userName={userName} />
              ))}
              {loading && (
                <div className="flex items-center gap-2.5 my-3 bg-slate-50 border border-slate-200/60 rounded-2xl p-3 text-xs text-slate-500 w-fit">
                  <Bot className="w-4 h-4 text-emerald-600 animate-pulse" />
                  <span>مرشد رتقاء يفكّر ويحلل المخرجات...</span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Input Area */}
        <div className="p-3.5 border-t border-slate-100 bg-white">
          <AIInput onSend={handleSendMessage} isLoading={loading} disabled={sendUnavailable} userRole={userRole} value={draft} onChange={setDraft} />
        </div>
      </div>
    </div>
  );
};
