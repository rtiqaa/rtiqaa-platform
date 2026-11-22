import React, { useState, useEffect } from 'react';
import { platformApi } from '../services/api.ts';
import { quizApi } from '../services/quizApi.ts';
import { usePlatformAuth } from '../context/PlatformAuthContext.tsx';
import type { Assessment, AssessmentCategory, Course, PlatformPage } from '../types.ts';
import type { AvailableQuizDto, QuizCapabilitiesDto } from '../../../shared/quizContracts.ts';

export interface QuizzesListPageProps {
  onNavigate?: (page: PlatformPage, detail?: string) => void;
  initialRole?: 'SUPER_ADMIN' | 'ORG_ADMIN' | 'TEACHER' | 'STUDENT' | 'PARENT';
  initialCourses?: Course[];
  initialAssessments?: Assessment[];
  initialAvailableQuizzes?: AvailableQuizDto[];
  initialCapabilities?: QuizCapabilitiesDto;
}

function useSafeOrganizationRole(
  fallbackRole?: 'SUPER_ADMIN' | 'ORG_ADMIN' | 'TEACHER' | 'STUDENT' | 'PARENT',
): string {
  try {
    const auth = usePlatformAuth();
    if (fallbackRole) return fallbackRole;
    if (auth.activeContext?.type === 'ORGANIZATION' && auth.activeContext.role) {
      return auth.activeContext.role;
    }
    return auth.user?.role || 'STUDENT';
  } catch {
    return fallbackRole || 'STUDENT';
  }
}

export const QuizzesListPage: React.FC<QuizzesListPageProps> = ({
  onNavigate,
  initialRole,
  initialCourses,
  initialAssessments,
  initialAvailableQuizzes,
  initialCapabilities,
}) => {
  const role = useSafeOrganizationRole(initialRole);
  const isStaff = role === 'SUPER_ADMIN' || role === 'ORG_ADMIN' || role === 'TEACHER';

  const hasStudentSeed = initialAvailableQuizzes !== undefined;
  const hasStaffSeed = initialCourses !== undefined && initialAssessments !== undefined;

  // Student State
  const [quizzes, setQuizzes] = useState<AvailableQuizDto[]>(initialAvailableQuizzes || []);
  const [capabilities, setCapabilities] = useState<QuizCapabilitiesDto | null>(initialCapabilities ?? null);
  const [startingId, setStartingId] = useState<string | null>(null);

  // Staff State
  const [courses, setCourses] = useState<Course[]>(initialCourses || []);
  const [selectedCourseId, setSelectedCourseId] = useState<string>(initialCourses?.[0]?.id || '');
  const [assessments, setAssessments] = useState<Assessment[]>(initialAssessments || []);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingAssessment, setEditingAssessment] = useState<Assessment | null>(null);
  const [deletingAssessment, setDeletingAssessment] = useState<Assessment | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [examForm, setExamForm] = useState<{
    title: string;
    category: AssessmentCategory;
    maxScore: number;
    dueDate: string;
    description: string;
    openAuthorAfterCreate: boolean;
  }>({
    title: '',
    category: 'QUIZ',
    maxScore: 10,
    dueDate: '',
    description: '',
    openAuthorAfterCreate: true,
  });

  // Shared UI State
  const [isLoading, setIsLoading] = useState(isStaff ? !hasStaffSeed : !hasStudentSeed);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadStudentData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [caps, pageData] = await Promise.all([
        quizApi.getCapabilities(),
        quizApi.listAvailable(),
      ]);
      setCapabilities(caps);
      setQuizzes(pageData.items);
    } catch (err: any) {
      setError(err.message || 'تعذر تحميل قائمة الاختبارات المتاحة.');
    } finally {
      setIsLoading(false);
    }
  };

  const loadStaffCoursesAndExams = async (courseIdOverride?: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const [caps, coursesRes] = await Promise.all([
        quizApi.getCapabilities().catch(() => null),
        platformApi.getCourses(),
      ]);
      if (caps) setCapabilities(caps);
      const courseList = coursesRes.data || [];
      setCourses(courseList);
      const targetCourseId = courseIdOverride ?? (selectedCourseId || courseList[0]?.id || '');
      setSelectedCourseId(targetCourseId);
      if (targetCourseId) {
        const assessRes = await platformApi.getAssessments({ courseId: targetCourseId });
        setAssessments(assessRes.data || []);
      } else {
        setAssessments([]);
      }
    } catch (err: any) {
      setError(err.message || 'تعذر تحميل بيانات الاختبارات الإلكترونية للمقرر.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isStaff) {
      if (!hasStaffSeed) {
        loadStaffCoursesAndExams();
      }
    } else {
      if (!hasStudentSeed) {
        loadStudentData();
      }
    }
  }, [isStaff]);

  const handleCourseChange = async (courseId: string) => {
    setSelectedCourseId(courseId);
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await platformApi.getAssessments({ courseId });
      setAssessments(res.data || []);
    } catch (err: any) {
      setError(err.message || 'تعذر تحميل اختبارات المقرر المحدد.');
    }
  };

  const handleStartAttempt = async (assessmentId: string) => {
    if (startingId || !capabilities?.canStart) return;
    setStartingId(assessmentId);
    setError(null);
    try {
      const attempt = await quizApi.startAttempt(assessmentId);
      onNavigate?.('quiz-attempt', attempt.id);
    } catch (err: any) {
      setError(err.message || 'فشل بدء الاختبار. قد تكون المحاولة بدأت مسبقاً، أعد التحميل.');
      setStartingId(null);
    }
  };

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || isMutating) return;
    setIsMutating(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const dueIso = examForm.dueDate ? new Date(examForm.dueDate).toISOString() : undefined;
      const res = await platformApi.createAssessment({
        courseId: selectedCourseId,
        title: examForm.title.trim(),
        category: examForm.category,
        maxScore: Number(examForm.maxScore),
        dueDate: dueIso,
        description: examForm.description.trim() || undefined,
        status: 'DRAFT',
      });
      if (res.success && res.data) {
        const created = res.data;
        setAssessments((prev) => [created, ...prev]);
        setShowCreateModal(false);
        setSuccessMessage('تم إنشاء مسودة الاختبار الإلكتروني بنجاح.');
        if (examForm.openAuthorAfterCreate) {
          onNavigate?.('quiz-author', created.id);
        }
      }
    } catch (err: any) {
      setError(err.message || 'تعذر إنشاء الاختبار الإلكتروني.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleOpenEditSettings = (item: Assessment) => {
    setEditingAssessment(item);
    setExamForm({
      title: item.title,
      category: item.category,
      maxScore: item.maxScore,
      dueDate: item.dueDate ? item.dueDate.slice(0, 16) : '',
      description: item.description || '',
      openAuthorAfterCreate: false,
    });
  };

  const handleSaveEditSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAssessment || isMutating) return;
    setIsMutating(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const dueIso = examForm.dueDate ? new Date(examForm.dueDate).toISOString() : undefined;
      const res = await platformApi.updateAssessment(editingAssessment.id, {
        title: examForm.title.trim(),
        category: examForm.category,
        maxScore: Number(examForm.maxScore),
        dueDate: dueIso,
        description: examForm.description.trim() || undefined,
      });
      if (res.success && res.data) {
        setAssessments((prev) => prev.map((a) => (a.id === editingAssessment.id ? res.data : a)));
        setEditingAssessment(null);
        setSuccessMessage('تم تحديث إعدادات الاختبار بنجاح.');
      }
    } catch (err: any) {
      setError(err.message || 'تعذر تحديث إعدادات الاختبار.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleToggleExamStatus = async (item: Assessment, nextStatus: 'PUBLISHED' | 'CLOSED') => {
    if (isMutating) return;
    setIsMutating(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await platformApi.updateAssessment(item.id, { status: nextStatus });
      if (res.success && res.data) {
        setAssessments((prev) => prev.map((a) => (a.id === item.id ? res.data : a)));
        setSuccessMessage(
          nextStatus === 'PUBLISHED'
            ? 'تم فتح الاختبار للطلاب بنجاح.'
            : 'تم إغلاق الاختبار بنجاح.',
        );
      }
    } catch (err: any) {
      setError(err.message || 'تعذر تغيير حالة الاختبار.');
    } finally {
      setIsMutating(false);
    }
  };

  const handleConfirmDeleteExam = async () => {
    if (!deletingAssessment || isMutating) return;
    setIsMutating(true);
    setError(null);
    setSuccessMessage(null);
    try {
      await platformApi.deleteAssessment(deletingAssessment.id);
      setAssessments((prev) => prev.filter((a) => a.id !== deletingAssessment.id));
      setDeletingAssessment(null);
      setSuccessMessage('تم حذف مسودة الاختبار بنجاح.');
    } catch (err: any) {
      setError(err.message || 'تعذر حذف الاختبار الإلكتروني.');
      setDeletingAssessment(null);
    } finally {
      setIsMutating(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <div className="text-gray-500 font-medium">
          {isStaff ? 'جاري تحميل إدارة الاختبارات الإلكترونية...' : 'جاري تحميل الاختبارات الإلكترونية المتاحة...'}
        </div>
      </div>
    );
  }

  // TEACHER / ADMIN VIEW
  if (isStaff) {
    return (
      <div className="max-w-6xl mx-auto space-y-6 pb-16 text-right" dir="rtl">
        {/* Staff Header */}
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 mb-1">إدارة الاختبارات الإلكترونية</h1>
            <p className="text-sm text-gray-500">
              إنشاء الاختبارات، ضبط الإعدادات والدرجات والمواعيد، تأليف الأسئلة وتجميدها للنشر، ومراجعة محاولات الطلاب ونتائجهم.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedCourseId}
              onChange={(e) => handleCourseChange(e.target.value)}
              className="px-4 py-2.5 bg-gray-50 border border-gray-300 rounded-xl text-sm font-bold text-gray-800"
              aria-label="اختر المقرر الدراسي"
            >
              {courses.length === 0 ? (
                <option value="">لا توجد مقررات متاحة</option>
              ) : (
                courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} {c.classroomName ? `(${c.classroomName})` : ''}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              disabled={!selectedCourseId}
              onClick={() => {
                setExamForm({
                  title: '',
                  category: 'QUIZ',
                  maxScore: 10,
                  dueDate: '',
                  description: '',
                  openAuthorAfterCreate: true,
                });
                setShowCreateModal(true);
              }}
              className="px-5 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 disabled:opacity-50 transition text-sm"
            >
              + إنشاء اختبار إلكتروني جديد
            </button>
          </div>
        </div>

        {successMessage && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-sm font-medium">
            {successMessage}
          </div>
        )}

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
            {error}
          </div>
        )}

        {/* Assessments / Exams List */}
        <div className="space-y-4">
          {assessments.length === 0 ? (
            <div className="bg-gray-50 border-2 border-dashed border-gray-200 rounded-2xl p-12 text-center text-gray-500">
              لا توجد اختبارات مسجلة لهذا المقرر بعد. اضغط على «+ إنشاء اختبار إلكتروني جديد» للبدء.
            </div>
          ) : (
            assessments.map((exam) => (
              <div
                key={exam.id}
                className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-gray-900 text-lg">{exam.title}</h3>
                    <span className="text-xs px-2.5 py-0.5 bg-indigo-50 text-indigo-700 font-semibold border border-indigo-200 rounded-full">
                      {exam.category}
                    </span>
                    {exam.status === 'DRAFT' && (
                      <span className="text-xs px-2.5 py-0.5 bg-amber-50 text-amber-700 font-semibold border border-amber-200 rounded-full">
                        مسودة (قيد الإعداد)
                      </span>
                    )}
                    {exam.status === 'PUBLISHED' && (
                      <span className="text-xs px-2.5 py-0.5 bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200 rounded-full">
                        منشور ومفتوح للطلاب
                      </span>
                    )}
                    {exam.status === 'CLOSED' && (
                      <span className="text-xs px-2.5 py-0.5 bg-slate-100 text-slate-700 font-semibold border border-slate-300 rounded-full">
                        مغلق
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-gray-500 flex flex-wrap items-center gap-3">
                    <span>الدرجة العظمى: <strong>{exam.maxScore}</strong></span>
                    <span>•</span>
                    <span>
                      {exam.dueDate
                        ? `الموعد النهائي: ${new Date(exam.dueDate).toLocaleString('ar-SA')}`
                        : 'بدون موعد نهائي محدد'}
                    </span>
                    {exam.description && (
                      <>
                        <span>•</span>
                        <span>{exam.description}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate?.('quiz-author', exam.id)}
                    className="px-4 py-2 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition text-xs"
                  >
                    {exam.status === 'DRAFT' ? 'إدارة الأسئلة والنشر' : 'عرض الأسئلة المعتمدة'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate?.('quiz-review', exam.id)}
                    className="px-4 py-2 bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold rounded-xl hover:bg-emerald-100 transition text-xs"
                  >
                    عرض المحاولات والنتائج
                  </button>

                  {exam.status === 'DRAFT' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleOpenEditSettings(exam)}
                        className="px-3.5 py-2 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 transition text-xs"
                      >
                        إعدادات الاختبار
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingAssessment(exam)}
                        className="px-3.5 py-2 bg-rose-50 border border-rose-200 text-rose-700 font-bold rounded-xl hover:bg-rose-100 transition text-xs"
                      >
                        حذف
                      </button>
                    </>
                  )}

                  {exam.status === 'PUBLISHED' && (
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => handleToggleExamStatus(exam, 'CLOSED')}
                      className="px-3.5 py-2 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 transition text-xs"
                    >
                      إغلاق الاختبار
                    </button>
                  )}

                  {exam.status === 'CLOSED' && (
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => handleToggleExamStatus(exam, 'PUBLISHED')}
                      className="px-3.5 py-2 bg-white border border-gray-300 text-gray-700 font-bold rounded-xl hover:bg-gray-50 transition text-xs"
                    >
                      فتح الاختبار للطلاب
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Create Exam Modal */}
        {showCreateModal && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <form
              onSubmit={handleCreateExam}
              className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 text-right"
              dir="rtl"
            >
              <h3 className="text-lg font-bold text-gray-900">إنشاء اختبار إلكتروني جديد</h3>
              <p className="text-xs text-gray-500">
                سيتم إنشاء التقييم في وضع المسودة (DRAFT) لتتمكن من إضافة الأسئلة وضبط الإجابات الصحيحة قبل النشر للطلاب.
              </p>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">عنوان الاختبار</label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: الاختبار الدوري الأول - الوحدة الأولى"
                    value={examForm.title}
                    onChange={(e) => setExamForm({ ...examForm, title: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">تصنيف الاختبار</label>
                    <select
                      value={examForm.category}
                      onChange={(e) => setExamForm({ ...examForm, category: e.target.value as AssessmentCategory })}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                    >
                      <option value="QUIZ">اختبار قصير (QUIZ)</option>
                      <option value="EXAM">اختبار (EXAM)</option>
                      <option value="MIDTERM">اختبار نصفي (MIDTERM)</option>
                      <option value="FINAL">اختبار نهائي (FINAL)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">الدرجة العظمى</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      step="0.25"
                      required
                      value={examForm.maxScore}
                      onChange={(e) => setExamForm({ ...examForm, maxScore: Number(e.target.value) })}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">الموعد النهائي للتسليم (اختياري)</label>
                  <input
                    type="datetime-local"
                    value={examForm.dueDate}
                    onChange={(e) => setExamForm({ ...examForm, dueDate: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">وصف وتعليمات الاختبار (اختياري)</label>
                  <textarea
                    rows={2}
                    value={examForm.description}
                    onChange={(e) => setExamForm({ ...examForm, description: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-gray-700 font-medium pt-1">
                  <input
                    type="checkbox"
                    checked={examForm.openAuthorAfterCreate}
                    onChange={(e) => setExamForm({ ...examForm, openAuthorAfterCreate: e.target.checked })}
                    className="rounded text-indigo-600"
                  />
                  <span>الانتقال مباشرة إلى شاشة تأليف الأسئلة بعد الإنشاء</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isMutating}
                  className="px-5 py-2 text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                >
                  {isMutating ? 'جاري الإنشاء...' : 'إنشاء الاختبار'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Edit Exam Settings Modal */}
        {editingAssessment && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <form
              onSubmit={handleSaveEditSettings}
              className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 text-right"
              dir="rtl"
            >
              <h3 className="text-lg font-bold text-gray-900">تعديل إعدادات الاختبار</h3>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">عنوان الاختبار</label>
                  <input
                    type="text"
                    required
                    value={examForm.title}
                    onChange={(e) => setExamForm({ ...examForm, title: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">تصنيف الاختبار</label>
                    <select
                      value={examForm.category}
                      onChange={(e) => setExamForm({ ...examForm, category: e.target.value as AssessmentCategory })}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                    >
                      <option value="QUIZ">اختبار قصير (QUIZ)</option>
                      <option value="EXAM">اختبار (EXAM)</option>
                      <option value="MIDTERM">اختبار نصفي (MIDTERM)</option>
                      <option value="FINAL">اختبار نهائي (FINAL)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">الدرجة العظمى</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      step="0.25"
                      required
                      value={examForm.maxScore}
                      onChange={(e) => setExamForm({ ...examForm, maxScore: Number(e.target.value) })}
                      className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">الموعد النهائي للتسليم (اختياري)</label>
                  <input
                    type="datetime-local"
                    value={examForm.dueDate}
                    onChange={(e) => setExamForm({ ...examForm, dueDate: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">وصف وتعليمات الاختبار (اختياري)</label>
                  <textarea
                    rows={2}
                    value={examForm.description}
                    onChange={(e) => setExamForm({ ...examForm, description: e.target.value })}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-xl text-sm text-gray-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingAssessment(null)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isMutating}
                  className="px-5 py-2 text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                >
                  {isMutating ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {deletingAssessment && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 text-right" dir="rtl">
              <h3 className="text-lg font-bold text-gray-900">تأكيد حذف الاختبار</h3>
              <p className="text-sm text-gray-600">
                هل أنت متأكد من حذف الاختبار «{deletingAssessment.title}»؟ لا يمكن التراجع عن هذا الإجراء.
              </p>
              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setDeletingAssessment(null)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  onClick={handleConfirmDeleteExam}
                  className="px-5 py-2 text-sm font-bold bg-rose-600 text-white hover:bg-rose-700 rounded-lg disabled:opacity-50"
                >
                  {isMutating ? 'جاري الحذف...' : 'تأكيد الحذف'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // STUDENT VIEW
  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-16 text-right" dir="rtl">
      {/* Header */}
      <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-gray-900 mb-2">الاختبارات الإلكترونية المتاحة</h1>
        <p className="text-sm text-gray-500">
          استعرض الاختبارات المتاحة لك، وابدأ الإجابة أو استأنف محاولتك الجارية بأمان.
        </p>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm font-medium">
          {error}
        </div>
      )}

      {/* Quizzes Grid */}
      <div className="space-y-4">
        {quizzes.length === 0 ? (
          <div className="bg-gray-50 border-2 border-dashed border-gray-200 rounded-2xl p-12 text-center text-gray-500">
            لا توجد اختبارات إلكترونية منشورة متاحة لك حالياً.
          </div>
        ) : (
          quizzes.map((quiz) => (
            <div
              key={quiz.assessmentId}
              className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-gray-900 text-lg">{quiz.title}</h3>
                  {quiz.status === 'IN_PROGRESS' && (
                    <span className="text-xs px-2.5 py-0.5 bg-amber-50 text-amber-700 font-semibold border border-amber-200 rounded-full">
                      محاولة جارية
                    </span>
                  )}
                  {quiz.status === 'NEEDS_REVIEW' && (
                    <span className="text-xs px-2.5 py-0.5 bg-blue-50 text-blue-700 font-semibold border border-blue-200 rounded-full">
                      تم التسليم - بانتظار المراجعة
                    </span>
                  )}
                  {quiz.status === 'GRADED' && (
                    <span className="text-xs px-2.5 py-0.5 bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200 rounded-full">
                      تم رصد النتيجة
                      {quiz.score !== undefined && quiz.score !== null && quiz.maxScore !== undefined
                        ? ` (${quiz.score} / ${quiz.maxScore})`
                        : ''}
                    </span>
                  )}
                </div>

                <div className="text-xs text-gray-500">
                  {quiz.deadline ? (
                    <span>الموعد النهائي: {new Date(quiz.deadline).toLocaleString('ar-SA')}</span>
                  ) : (
                    <span>بدون موعد نهائي محدد</span>
                  )}
                </div>
              </div>

              <div>
                {!quiz.attemptId ? (
                  <button
                    type="button"
                    onClick={() => handleStartAttempt(quiz.assessmentId)}
                    disabled={!capabilities?.canStart || startingId === quiz.assessmentId}
                    className="px-5 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 disabled:opacity-50 transition text-sm"
                  >
                    {startingId === quiz.assessmentId ? 'جاري البدء...' : 'بدء الاختبار'}
                  </button>
                ) : quiz.status === 'IN_PROGRESS' ? (
                  <button
                    type="button"
                    onClick={() => onNavigate?.('quiz-attempt', quiz.attemptId)}
                    className="px-5 py-2.5 bg-amber-600 text-white font-bold rounded-xl hover:bg-amber-700 transition text-sm"
                  >
                    استئناف الاختبار
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate?.('quiz-attempt', quiz.attemptId)}
                    className="px-5 py-2.5 bg-gray-100 text-gray-700 font-bold rounded-xl hover:bg-gray-300 transition text-sm border border-gray-300"
                  >
                    عرض تفاصيل المحاولة
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
