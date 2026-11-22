import React, { useState, useEffect, useRef } from 'react';
import { platformApi } from '../services/api';
import { Course, Subject, Classroom, User, Term, PlatformPage } from '../types';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import {
  BookOpen,
  Plus,
  FileText,
  ClipboardCheck,
  Award,
  Edit,
  Trash2,
} from 'lucide-react';

interface CoursesListPageProps {
  onNavigate: (page: PlatformPage, detail?: { query?: Record<string, string> }) => void;
  onSelectCourse?: (courseId: string) => void;
}

export const CoursesListPage: React.FC<CoursesListPageProps> = ({ onNavigate, onSelectCourse }) => {
  const { user } = usePlatformAuth();
  const [courses, setCourses] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [teachers, setTeachers] = useState<User[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [actionError, setActionError] = useState('');
  const [referenceError, setReferenceError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [isLoadingReferences, setIsLoadingReferences] = useState(false);
  const [referencesLoaded, setReferencesLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null);
  const mounted = useRef(true);
  const listRequest = useRef(0);
  const referenceRequest = useRef(0);
  const editorSession = useRef(0);
  const saveInFlight = useRef(false);

  // Add / Edit Course Modal
  const [isAddCourseOpen, setIsAddCourseOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newSubjectId, setNewSubjectId] = useState('');
  const [newClassroomId, setNewClassroomId] = useState('');
  const [newTeacherId, setNewTeacherId] = useState('');
  const [newTermId, setNewTermId] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const isAdmin = user?.role === 'ORG_ADMIN' || user?.role === 'SUPER_ADMIN';
  const canManageCourses = isAdmin || user?.role === 'TEACHER';
  const isTeacher = user?.role === 'TEACHER';
  const eligibleTeachers = isTeacher
    ? (user?.isActive ? [user] : [])
    : [
        ...teachers.filter(teacher => teacher.isActive),
        ...(user?.role === 'ORG_ADMIN' && user.isActive && !teachers.some(teacher => teacher.id === user.id) ? [user] : []),
      ];
  const missingReferences = referencesLoaded && !(isTeacher && editingCourse) &&
    (!subjects.length || !classrooms.length || !terms.length || !eligibleTeachers.length);

  const resetDraft = () => {
    setEditingCourse(null);
    setNewTitle('');
    setNewDesc('');
    setNewSubjectId('');
    setNewClassroomId('');
    setNewTeacherId(isTeacher ? user!.id : '');
    setNewTermId('');
  };

  const invalidateEditor = () => {
    editorSession.current++;
    referenceRequest.current++;
    setIsAddCourseOpen(false);
    setEditingCourse(null);
    setIsLoadingReferences(false);
    setReferencesLoaded(false);
    setReferenceError('');
    setSaveError('');
  };

  const loadCourses = async () => {
    if (!mounted.current) return;
    const request = ++listRequest.current;
    const isCurrent = () => mounted.current && request === listRequest.current;
    setIsLoading(true);
    setListError('');
    try {
      const response = await platformApi.getCourses();
      if (isCurrent()) setCourses(response.data);
    } catch {
      if (isCurrent()) setListError('تعذر تحميل المقررات. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  const loadReferences = async (session = editorSession.current) => {
    if (!mounted.current || !canManageCourses || session !== editorSession.current || saveInFlight.current) return;
    const request = ++referenceRequest.current;
    const isCurrent = () => mounted.current && session === editorSession.current && request === referenceRequest.current;
    setIsLoadingReferences(true);
    setReferencesLoaded(false);
    setReferenceError('');
    setSaveError('');
    try {
      const [subjectResponse, classroomResponse, teacherResponse, termResponse] = await Promise.all([
        platformApi.getSubjects(),
        platformApi.getClassrooms(),
        isTeacher ? Promise.resolve({ data: [] as User[] }) : platformApi.getUsers({ role: 'TEACHER' }),
        platformApi.getTerms(),
      ]);
      if (!isCurrent()) return;
      setSubjects(subjectResponse.data);
      setClassrooms(classroomResponse.data);
      setTeachers(teacherResponse.data);
      setTerms(termResponse.data);
      setReferencesLoaded(true);
    } catch {
      if (isCurrent()) setReferenceError('تعذر تحميل بيانات إنشاء المقرر. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) setIsLoadingReferences(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void loadCourses();
    return () => {
      mounted.current = false;
      listRequest.current++;
      referenceRequest.current++;
      editorSession.current++;
    };
  }, []);

  const openEditor = () => {
    if (saveInFlight.current || !canManageCourses) return;
    invalidateEditor();
    resetDraft();
    setActionError('');
    setSubjects([]);
    setClassrooms([]);
    setTeachers([]);
    setTerms([]);
    setIsAddCourseOpen(true);
    void loadReferences(editorSession.current);
  };

  const openEditCourse = (course: Course) => {
    if (saveInFlight.current || !canManageCourses) return;
    invalidateEditor();
    setActionError('');
    setEditingCourse(course);
    setNewTitle(course.title || '');
    setNewDesc(course.description || '');
    setNewSubjectId(course.subjectId || '');
    setNewClassroomId(course.classroomId || '');
    setNewTeacherId(course.teacherId || (isTeacher ? user!.id : ''));
    setNewTermId(course.termId || '');
    setSubjects([]);
    setClassrooms([]);
    setTeachers([]);
    setTerms([]);
    setIsAddCourseOpen(true);
    void loadReferences(editorSession.current);
  };

  const closeEditor = () => {
    if (saveInFlight.current) return;
    invalidateEditor();
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveInFlight.current || !canManageCourses) return;
    const teacherId = isTeacher ? user!.id : newTeacherId;
    const isTeacherEditingExisting = Boolean(editingCourse && isTeacher);
    if (
      !referencesLoaded ||
      isLoadingReferences ||
      referenceError ||
      !newTitle.trim() ||
      (!isTeacherEditingExisting && (
        !subjects.some(subject => subject.id === newSubjectId) ||
        !classrooms.some(classroom => classroom.id === newClassroomId) ||
        !terms.some(term => term.id === newTermId) ||
        !eligibleTeachers.some(teacher => teacher.id === teacherId)
      ))
    ) {
      setSaveError('أدخل عنوان المقرر واختر المادة والشعبة والمعلم والفصل الدراسي من البيانات المتاحة.');
      return;
    }
    const session = editorSession.current;
    const isCurrent = () => mounted.current && session === editorSession.current;
    saveInFlight.current = true;
    setIsSaving(true);
    setSaveError('');
    try {
      if (editingCourse) {
        await platformApi.updateCourse(
          editingCourse.id,
          isTeacher
            ? {
                title: newTitle.trim(),
                description: newDesc,
              }
            : {
                title: newTitle.trim(),
                subjectId: newSubjectId,
                classroomId: newClassroomId,
                teacherId,
                termId: newTermId,
                description: newDesc,
              },
        );
      } else {
        await platformApi.createCourse({
          title: newTitle.trim(),
          subjectId: newSubjectId,
          classroomId: newClassroomId,
          teacherId,
          termId: newTermId,
          description: newDesc,
        });
      }
      if (!isCurrent()) return;
      invalidateEditor();
      resetDraft();
      // Refresh errors belong to the list: the creation/update has already succeeded.
      await loadCourses();
    } catch (err) {
      if (isCurrent()) {
        setSaveError(
          err instanceof Error && err.message && !/^[A-Z0-9_]+$/.test(err.message)
            ? err.message
            : editingCourse
              ? 'فشل تحديث المقرر. تحقق من الاتصال ثم أعد المحاولة.'
              : 'فشل إنشاء المقرر. تحقق من الاتصال ثم أعد المحاولة.',
        );
      }
    } finally {
      saveInFlight.current = false;
      if (mounted.current) setIsSaving(false);
    }
  };

  const handleDeleteCourse = async (course: Course) => {
    if (!isAdmin || deletingCourseId || saveInFlight.current) return;
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (!window.confirm(`هل أنت متأكد من حذف المقرر «${course.title}»؟`)) return;
    }
    setDeletingCourseId(course.id);
    setActionError('');
    try {
      await platformApi.deleteCourse(course.id);
      if (mounted.current) await loadCourses();
    } catch (err) {
      if (mounted.current) {
        setActionError(
          err instanceof Error && err.message
            ? err.message
            : 'تعذر حذف المقرر الدراسي لارتباطه بسجلات أكاديمية نشطة.',
        );
      }
    } finally {
      if (mounted.current) setDeletingCourseId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">المقررات والمناهج الدراسية</h2>
          <p className="text-xs sm:text-sm text-slate-400">
            استعراض الوحدات التعليمية، الشعب المسندة، والخطط الدراسية التفاعلية.
          </p>
        </div>

        {canManageCourses && (
          <button
            onClick={openEditor}
            disabled={isSaving}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            إنشاء مقرر دراسي جديد
          </button>
        )}
      </div>

      {listError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          <span>{listError}</span>
          <button type="button" onClick={() => void loadCourses()} className="rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-bold">إعادة تحميل المقررات</button>
        </div>
      )}

      {actionError && (
        <div role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      {/* Courses Grid */}
      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
        </div>
      ) : listError && courses.length === 0 ? null : courses.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/60 border border-slate-800 rounded-3xl space-y-2">
          <BookOpen className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-semibold text-slate-300">لا توجد مقررات دراسية متاحة حالياً</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((c) => (
            <div
              key={c.id}
              className="p-6 rounded-3xl bg-slate-900/70 border border-slate-800 hover:border-emerald-500/40 backdrop-blur-xl transition duration-300 flex flex-col justify-between space-y-4 group"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="emerald" size="sm">
                    {c.classroomName || '—'}
                  </Badge>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-400 font-mono">{c.subjectName}</span>
                    {canManageCourses && (
                      <button
                        type="button"
                        onClick={() => openEditCourse(c)}
                        title="تعديل المقرر"
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-sky-300 transition"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteCourse(c)}
                        disabled={deletingCourseId === c.id}
                        title="حذف المقرر"
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-rose-400 transition disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="font-bold text-base text-slate-100 group-hover:text-emerald-300 transition">
                    {c.title}
                  </h3>
                  {c.description && <p className="text-xs text-slate-400 mt-1.5 line-clamp-2">{c.description}</p>}
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-800/80">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>المعلم:</span>
                  <span className="font-bold text-slate-200">{c.teacherName || 'غير مسند'}</span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <button
                    onClick={() => {
                      onSelectCourse?.(c.id);
                      onNavigate('lessons', { query: { courseId: c.id } });
                    }}
                    className="p-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 flex flex-col items-center gap-1 transition"
                  >
                    <FileText className="w-3.5 h-3.5 text-emerald-400" />
                    <span>الدروس</span>
                  </button>
                  <button
                    onClick={() => {
                      onSelectCourse?.(c.id);
                      onNavigate('assignments', { query: { courseId: c.id } });
                    }}
                    className="p-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 flex flex-col items-center gap-1 transition"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 text-blue-400" />
                    <span>الواجبات</span>
                  </button>
                  <button
                    onClick={() => onNavigate('gradebook')}
                    className="p-2 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-300 flex flex-col items-center gap-1 transition"
                  >
                    <Award className="w-3.5 h-3.5 text-amber-400" />
                    <span>الدرجات</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Course Modal */}
      <Modal
        isOpen={isAddCourseOpen}
        isBusy={isSaving}
        onClose={closeEditor}
        title={editingCourse ? 'تعديل المقرر الدراسي' : 'إنشاء مقرر دراسي جديد'}
      >
        <form onSubmit={handleCreateCourse} className="space-y-4 text-sm" aria-busy={isSaving}>
          {isLoadingReferences && <p role="status" className="text-xs text-slate-400">جاري تحميل بيانات المقرر...</p>}
          {referenceError && <div role="alert" className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            <p>{referenceError}</p>
            <button type="button" onClick={() => void loadReferences()} disabled={isSaving} className="rounded-lg border border-rose-500/30 px-3 py-2 font-bold">إعادة تحميل بيانات المقرر</button>
          </div>}
          {saveError && <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{saveError}</p>}
          {missingReferences && <div role="status" className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
            {!subjects.length && <p>أضف مادة دراسية في الهيكل الأكاديمي قبل إنشاء المقرر.</p>}
            {!classrooms.length && <p>أضف شعبة دراسية في الهيكل الأكاديمي قبل إنشاء المقرر.</p>}
            {!terms.length && <p>أضف فصلًا دراسيًا في الهيكل الأكاديمي قبل إنشاء المقرر.</p>}
            {!eligibleTeachers.length && <p>لا يوجد معلم نشط متاح للإسناد. أضف معلمًا نشطًا إلى المدرسة أولًا.</p>}
          </div>}
          <fieldset disabled={isSaving} className="space-y-4 min-w-0">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">عنوان المقرر:</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => { if (!saveInFlight.current) setNewTitle(e.target.value); }}
              placeholder="مثال: الرياضيات المتقدمة - الصف العاشر"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">المادة الأساسية:</label>
              <select
                aria-label="المادة الأساسية"
                required={!editingCourse || !isTeacher}
                disabled={isLoadingReferences || Boolean(editingCourse && isTeacher)}
                value={newSubjectId}
                onChange={(e) => { if (!saveInFlight.current) setNewSubjectId(e.target.value); }}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">اختر المادة</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">الشعبة الدراسية:</label>
              <select
                aria-label="الشعبة الدراسية"
                required={!editingCourse || !isTeacher}
                disabled={isLoadingReferences || Boolean(editingCourse && isTeacher)}
                value={newClassroomId}
                onChange={(e) => { if (!saveInFlight.current) setNewClassroomId(e.target.value); }}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">اختر الشعبة</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">المعلم المسؤول:</label>
              <select
                aria-label="المعلم المسؤول"
                required={!editingCourse || !isTeacher}
                disabled={isLoadingReferences || isTeacher}
                value={newTeacherId}
                onChange={(e) => { if (!saveInFlight.current && !isTeacher) setNewTeacherId(e.target.value); }}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">اختر المعلم</option>
                {eligibleTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">الفصل الدراسي (Term):</label>
              <select
                aria-label="الفصل الدراسي"
                required={!editingCourse || !isTeacher}
                disabled={isLoadingReferences || Boolean(editingCourse && isTeacher)}
                value={newTermId}
                onChange={(e) => { if (!saveInFlight.current) setNewTermId(e.target.value); }}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">اختر الفصل الدراسي</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">وصف المقرر ومحاوره:</label>
            <textarea
              value={newDesc}
              onChange={(e) => { if (!saveInFlight.current) setNewDesc(e.target.value); }}
              rows={3}
              placeholder="نظرة عامة على المنهج وأهدافه..."
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={closeEditor}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSaving || isLoadingReferences || !referencesLoaded || !!referenceError || !!missingReferences}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {isSaving ? 'جاري حفظ المقرر...' : 'حفظ المقرر'}
            </button>
          </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
};
