import React, { useEffect, useMemo, useRef, useState } from 'react';
import { platformApi } from '../services/api';
import type { Course, CurriculumUnit, Lesson } from '../types';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { renderSafeLessonContent } from '../components/SafeLessonContent';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle,
  Edit,
  FileText,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';

const emptyForm = {
  title: '',
  contentHtml: '',
  mediaUrl: '',
  unitId: '',
  isPublished: true,
};

const emptyUnitForm = {
  title: '',
  description: '',
  isPublished: true,
};

interface LessonsManagerPageProps {
  initialCourseId?: string;
}

export const LessonsManagerPage: React.FC<LessonsManagerPageProps> = ({ initialCourseId } = {}) => {
  const { user } = usePlatformAuth();
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState(initialCourseId || '');
  const [units, setUnits] = useState<CurriculumUnit[]>([]);
  const [selectedUnitFilter, setSelectedUnitFilter] = useState<string>('ALL');
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [activeLesson, setActiveLesson] = useState<Lesson | null>(null);
  const [courseSearch, setCourseSearch] = useState('');
  const [lessonSearch, setLessonSearch] = useState('');
  const [isLoadingCourses, setIsLoadingCourses] = useState(true);
  const [isLoadingLessons, setIsLoadingLessons] = useState(false);
  const [courseError, setCourseError] = useState('');
  const [lessonError, setLessonError] = useState('');
  const loadError = courseError || lessonError;
  const [actionError, setActionError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isReordering, setIsReordering] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLesson, setEditingLesson] = useState<Lesson | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [isGeneratingAI, setIsGeneratingAI] = useState(false);

  // Unit modal state
  const [isUnitModalOpen, setIsUnitModalOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<CurriculumUnit | null>(null);
  const [unitForm, setUnitForm] = useState(emptyUnitForm);
  const [isSavingUnit, setIsSavingUnit] = useState(false);
  const [isReorderingUnits, setIsReorderingUnits] = useState(false);

  const mounted = useRef(true);
  const courseRequest = useRef(0);
  const lessonRequest = useRef(0);
  const unitRequest = useRef(0);
  const courseSelection = useRef(0);
  const selectedCourseRef = useRef(initialCourseId || '');
  const activeLessonId = useRef<string | undefined>(undefined);
  const editorSession = useRef(0);
  const aiRequest = useRef(0);
  const aiBusy = useRef(false);
  const saveInFlight = useRef<(() => boolean) | null>(null);
  const reorderInFlight = useRef<(() => boolean) | null>(null);

  const isStaff = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'].includes(user?.role || '');
  const selectedCourse = courses.find((course) => course.id === selectedCourseId);

  const visibleCourses = useMemo(() => {
    const query = courseSearch.trim().toLocaleLowerCase('ar');
    if (!query) return courses;
    return courses.filter((course) =>
      [course.title, course.subjectName, course.classroomName, course.teacherName]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase('ar').includes(query)),
    );
  }, [courseSearch, courses]);

  const visibleLessons = useMemo(() => {
    const query = lessonSearch.trim().toLocaleLowerCase('ar');
    return lessons.filter((lesson) => {
      if (selectedUnitFilter === 'UNASSIGNED' && lesson.unitId) return false;
      if (selectedUnitFilter !== 'ALL' && selectedUnitFilter !== 'UNASSIGNED' && lesson.unitId !== selectedUnitFilter) {
        return false;
      }
      if (!query) return true;
      return `${lesson.title} ${lesson.contentHtml.replace(/<[^>]*>/g, ' ')}`.toLocaleLowerCase('ar').includes(query);
    });
  }, [lessonSearch, lessons, selectedUnitFilter]);

  const safeContent = useMemo(
    () => renderSafeLessonContent(activeLesson?.contentHtml || ''),
    [activeLesson?.contentHtml],
  );

  const selectLesson = (lesson: Lesson | null) => {
    activeLessonId.current = lesson?.id;
    setActiveLesson(lesson);
  };

  const captureCourse = () => {
    const version = courseSelection.current;
    const id = selectedCourseRef.current;
    return () => mounted.current && version === courseSelection.current && id === selectedCourseRef.current;
  };

  const invalidateAI = () => {
    aiRequest.current++;
    aiBusy.current = false;
    setIsGeneratingAI(false);
  };

  const resetEditor = () => {
    editorSession.current++;
    invalidateAI();
    setIsModalOpen(false);
    setEditingLesson(null);
    setForm(emptyForm);
    setIsUnitModalOpen(false);
    setEditingUnit(null);
    setUnitForm(emptyUnitForm);
    setActionError('');
  };

  const selectCourse = (courseId: string) => {
    courseSelection.current++;
    lessonRequest.current++;
    unitRequest.current++;
    selectedCourseRef.current = courseId;
    setSelectedCourseId(courseId);
    setUnits([]);
    setSelectedUnitFilter('ALL');
    setLessons([]);
    selectLesson(null);
    setLessonSearch('');
    setLessonError('');
    setIsLoadingLessons(false);
    reorderInFlight.current = null;
    setIsReordering(false);
    setIsReorderingUnits(false);
    resetEditor();
  };

  const loadUnits = async (courseId: string) => {
    if (!mounted.current || !courseId || courseId !== selectedCourseRef.current) return;
    if (typeof platformApi.getUnitsByCourse !== 'function') return;
    const request = ++unitRequest.current;
    const currentCourse = captureCourse();
    const isCurrent = () => currentCourse() && request === unitRequest.current;
    try {
      const response = await platformApi.getUnitsByCourse(courseId);
      if (!isCurrent()) return;
      setUnits(Array.isArray(response?.units) ? response.units : []);
    } catch {
      if (isCurrent()) setUnits([]);
    }
  };

  const loadLessons = async (courseId: string, preferredLessonId?: string) => {
    if (!mounted.current || !courseId || courseId !== selectedCourseRef.current) return;
    const request = ++lessonRequest.current;
    const currentCourse = captureCourse();
    const isCurrent = () => currentCourse() && request === lessonRequest.current;
    const targetId = preferredLessonId || activeLessonId.current;
    setLessons([]);
    selectLesson(null);
    setIsLoadingLessons(true);
    setLessonError('');
    void loadUnits(courseId);
    try {
      const response = await platformApi.getLessons(courseId);
      if (!isCurrent()) return;
      setLessons(response.data);
      selectLesson(response.data.find((lesson) => lesson.id === targetId) || response.data[0] || null);
    } catch {
      if (isCurrent()) setLessonError('تعذر تحميل الدروس. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) setIsLoadingLessons(false);
    }
  };

  const loadCourses = async () => {
    if (!mounted.current) return;
    const request = ++courseRequest.current;
    const preferredCourseId = selectedCourseRef.current;
    const isCurrent = () => mounted.current && request === courseRequest.current;
    selectCourse('');
    setIsLoadingCourses(true);
    setCourseError('');
    try {
      const response = await platformApi.getCourses();
      if (!isCurrent()) return;
      setCourses(response.data);
      const nextId = response.data.some((course) => course.id === preferredCourseId)
        ? preferredCourseId : response.data[0]?.id || '';
      selectCourse(nextId);
      if (nextId) await loadLessons(nextId);
    } catch {
      if (!isCurrent()) return;
      setCourses([]);
      setCourseError('تعذر تحميل المواد الدراسية. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) setIsLoadingCourses(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void loadCourses();
    return () => {
      mounted.current = false;
      courseRequest.current++;
      lessonRequest.current++;
      unitRequest.current++;
      courseSelection.current++;
      editorSession.current++;
      aiRequest.current++;
    };
  }, []);

  const handleCourseChange = (courseId: string) => {
    // Invalidate synchronously, before a response can land between selection and render.
    courseRequest.current++;
    setIsLoadingCourses(false);
    setCourseError('');
    selectCourse(courseId);
    void loadLessons(courseId);
  };

  const closeEditor = () => {
    if (saveInFlight.current) return;
    resetEditor();
  };

  const openCreate = () => {
    if (saveInFlight.current?.()) return;
    resetEditor();
    setForm({
      ...emptyForm,
      unitId: selectedUnitFilter !== 'ALL' && selectedUnitFilter !== 'UNASSIGNED' ? selectedUnitFilter : '',
    });
    setIsModalOpen(true);
  };

  const openEdit = (lesson: Lesson) => {
    if (saveInFlight.current?.() || lesson.courseId !== selectedCourseRef.current) return;
    resetEditor();
    setEditingLesson(lesson);
    setForm({
      title: lesson.title,
      contentHtml: lesson.contentHtml,
      mediaUrl: lesson.mediaUrl || '',
      unitId: lesson.unitId || '',
      isPublished: lesson.isPublished,
    });
    setIsModalOpen(true);
  };

  const updateForm = (changes: Partial<typeof emptyForm>) => {
    if (saveInFlight.current?.()) return;
    // A result generated for an earlier title/content must not replace manual edits.
    invalidateAI();
    setForm((current) => ({ ...current, ...changes }));
    setActionError('');
  };

  const handleAIAssistLesson = async () => {
    if (aiBusy.current || saveInFlight.current?.()) return;
    if (!form.title.trim()) {
      setActionError('يرجى كتابة عنوان الدرس أولاً ليتمكن الذكاء الاصطناعي من توليد المحتوى المناسب.');
      return;
    }
    const currentCourse = captureCourse();
    const session = editorSession.current;
    const request = ++aiRequest.current;
    const isCurrent = () => currentCourse() && session === editorSession.current && request === aiRequest.current;
    aiBusy.current = true;
    setIsGeneratingAI(true);
    setActionError('');
    try {
      const response = await platformApi.aiTeacherAssistant({
        prompt: `قم بصياغة محتوى تعليمي مفصل وجذاب بصيغة HTML لدرس بعنوان: "${form.title}". قم بتضمين مقدمة وأهداف وعناصر الشرح وأمثلة وأسئلة تفكير ختامية.`,
        courseId: selectedCourseId || undefined,
      });
      if (isCurrent() && response.success && response.data) setForm((current) => ({ ...current, contentHtml: response.data.text }));
    } catch {
      if (isCurrent()) setActionError('تعذر التوليد الذكي. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) {
        aiBusy.current = false;
        setIsGeneratingAI(false);
      }
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saveInFlight.current || aiBusy.current || !selectedCourseId ||
        selectedCourseId !== selectedCourseRef.current || !form.title.trim() || !form.contentHtml.trim()) return;
    const courseId = selectedCourseId;
    const currentCourse = captureCourse();
    const session = editorSession.current;
    const isCurrent = () => currentCourse() && session === editorSession.current;
    saveInFlight.current = isCurrent;
    setIsSaving(true);
    setActionError('');
    try {
      const payload: Partial<Lesson> = {
        title: form.title,
        contentHtml: form.contentHtml,
        mediaUrl: form.mediaUrl,
        isPublished: form.isPublished,
        ...(form.unitId
          ? { unitId: form.unitId }
          : editingLesson?.unitId
            ? { unitId: undefined }
            : {}),
      };
      const response = editingLesson
        ? await platformApi.updateLesson(editingLesson.id, {
            ...payload,
            ...(editingLesson.unitId && !form.unitId ? ({ unitId: null } as unknown as Partial<Lesson>) : {}),
          })
        : await platformApi.createLesson({ ...payload, courseId });
      if (!isCurrent()) return;
      resetEditor();
      await loadLessons(courseId, response.data.id);
    } catch {
      if (isCurrent()) setActionError('فشل حفظ الدرس. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      saveInFlight.current = null;
      if (mounted.current) setIsSaving(false);
    }
  };

  const handleDelete = async (lesson: Lesson) => {
    if (saveInFlight.current?.() || lesson.courseId !== selectedCourseRef.current) return;
    if (!window.confirm(`هل أنت متأكد من حذف درس «${lesson.title}»؟`)) return;
    const courseId = selectedCourseRef.current;
    const isCurrent = captureCourse();
    const session = editorSession.current;
    setActionError('');
    try {
      await platformApi.deleteLesson(lesson.id);
      if (isCurrent()) await loadLessons(courseId);
    } catch {
      if (isCurrent() && session === editorSession.current) setActionError('فشل حذف الدرس. تحقق من الاتصال ثم أعد المحاولة.');
    }
  };

  const moveLesson = async (lessonId: string, direction: -1 | 1) => {
    if (saveInFlight.current?.() || reorderInFlight.current?.()) return;
    const currentIndex = lessons.findIndex((lesson) => lesson.id === lessonId);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= lessons.length) return;
    const courseId = selectedCourseRef.current;
    const currentCourse = captureCourse();
    const request = ++lessonRequest.current;
    const isCurrent = () => currentCourse() && request === lessonRequest.current;
    const session = editorSession.current;
    const reordered = [...lessons];
    [reordered[currentIndex], reordered[nextIndex]] = [reordered[nextIndex], reordered[currentIndex]];
    reorderInFlight.current = isCurrent;
    setIsReordering(true);
    setActionError('');
    try {
      const response = await platformApi.reorderLessons(courseId, reordered.map((lesson) => lesson.id));
      if (!isCurrent()) return;
      setLessons(response.data);
      selectLesson(response.data.find((lesson) => lesson.id === activeLessonId.current) || response.data[0] || null);
    } catch {
      if (!isCurrent()) return;
      if (session === editorSession.current) setActionError('تعذر حفظ ترتيب الدروس. تحقق من الاتصال ثم أعد المحاولة.');
      await loadLessons(courseId);
    } finally {
      if (reorderInFlight.current === isCurrent) {
        reorderInFlight.current = null;
        if (mounted.current) setIsReordering(false);
      }
    }
  };

  // --- Curriculum Units Handlers ---
  const openCreateUnit = () => {
    if (saveInFlight.current?.() || isSavingUnit) return;
    resetEditor();
    setIsUnitModalOpen(true);
  };

  const openEditUnit = (unit: CurriculumUnit) => {
    if (saveInFlight.current?.() || isSavingUnit || unit.courseId !== selectedCourseRef.current) return;
    resetEditor();
    setEditingUnit(unit);
    setUnitForm({
      title: unit.title,
      description: unit.description || '',
      isPublished: unit.isPublished,
    });
    setIsUnitModalOpen(true);
  };

  const handleSaveUnit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSavingUnit || !selectedCourseId || selectedCourseId !== selectedCourseRef.current || !unitForm.title.trim()) return;
    const courseId = selectedCourseId;
    const isCurrent = captureCourse();
    setIsSavingUnit(true);
    setActionError('');
    try {
      if (editingUnit) {
        await platformApi.updateUnit(editingUnit.id, {
          title: unitForm.title.trim(),
          description: unitForm.description.trim() || undefined,
          isPublished: unitForm.isPublished,
        });
      } else {
        await platformApi.createUnit({
          courseId,
          title: unitForm.title.trim(),
          description: unitForm.description.trim() || undefined,
          isPublished: unitForm.isPublished,
        });
      }
      if (!isCurrent()) return;
      resetEditor();
      await loadUnits(courseId);
      await loadLessons(courseId);
    } catch {
      if (isCurrent()) setActionError('تعذر حفظ الوحدة الدراسية. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (mounted.current) setIsSavingUnit(false);
    }
  };

  const handleDeleteUnit = async (unit: CurriculumUnit) => {
    if (isSavingUnit || unit.courseId !== selectedCourseRef.current) return;
    if (!window.confirm(`هل أنت متأكد من حذف الوحدة الدراسية «${unit.title}»؟ سيتم الإبقاء على الدروس مع فك ارتباطها بالوحدة.`)) return;
    const courseId = selectedCourseRef.current;
    const isCurrent = captureCourse();
    setActionError('');
    try {
      await platformApi.deleteUnit(unit.id);
      if (!isCurrent()) return;
      if (selectedUnitFilter === unit.id) setSelectedUnitFilter('ALL');
      await loadUnits(courseId);
      await loadLessons(courseId);
    } catch {
      if (isCurrent()) setActionError('تعذر حذف الوحدة الدراسية. تحقق من الاتصال ثم أعد المحاولة.');
    }
  };

  const moveUnit = async (unitId: string, direction: -1 | 1) => {
    if (isReorderingUnits || typeof platformApi.reorderUnits !== 'function') return;
    const currentIndex = units.findIndex((u) => u.id === unitId);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= units.length) return;
    const courseId = selectedCourseRef.current;
    const isCurrent = captureCourse();
    const reordered = [...units];
    [reordered[currentIndex], reordered[nextIndex]] = [reordered[nextIndex], reordered[currentIndex]];
    setIsReorderingUnits(true);
    setActionError('');
    try {
      const response = await platformApi.reorderUnits(courseId, reordered.map((u) => u.id));
      if (!isCurrent()) return;
      if (Array.isArray(response?.units)) setUnits(response.units);
    } catch {
      if (isCurrent()) {
        setActionError('تعذر حفظ ترتيب الوحدات الدراسية.');
        await loadUnits(courseId);
      }
    } finally {
      if (mounted.current) setIsReorderingUnits(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <header className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-white sm:text-2xl">المواد والدروس والمحتوى التعليمي</h2>
            <p className="text-xs text-slate-400 sm:text-sm">استعرض موادك، وابحث في الوحدات والدروس، وافتح المحتوى المتاح لدورك.</p>
          </div>
          {isStaff && selectedCourseId && (
            <div className="flex flex-wrap items-center gap-2">
              {typeof platformApi.createUnit === 'function' && (
                <button type="button" onClick={openCreateUnit} className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/20">
                  <Layers className="h-4 w-4" /> إضافة وحدة
                </button>
              )}
              <button type="button" onClick={openCreate} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400">
                <Plus className="h-4 w-4" /> إضافة درس
              </button>
            </div>
          )}
        </div>

        <div className="grid gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 md:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-300">البحث في المواد</span>
            <span className="relative block">
              <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input value={courseSearch} onChange={(event) => setCourseSearch(event.target.value)} placeholder="اسم المادة أو الشعبة أو المعلم" className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2.5 pr-9 pl-3 text-xs text-slate-200 outline-none focus:border-emerald-500" />
            </span>
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-300">المادة المختارة</span>
            <select value={selectedCourseId} onChange={(event) => handleCourseChange(event.target.value)} disabled={isLoadingCourses || courses.length === 0} className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 text-xs font-semibold text-slate-200 outline-none focus:border-emerald-500 disabled:opacity-60">
              {visibleCourses.length === 0 && <option value="">لا توجد مادة مطابقة</option>}
              {visibleCourses.map((course) => <option key={course.id} value={course.id}>{course.title} — {course.classroomName || course.subjectName || 'مادة دراسية'}</option>)}
            </select>
          </label>
        </div>

        {selectedCourse && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <Badge variant="emerald">{selectedCourse.subjectName || 'مادة دراسية'}</Badge>
            <span>{selectedCourse.title}</span>
            {selectedCourse.classroomName && <span>• {selectedCourse.classroomName}</span>}
            {selectedCourse.teacherName && <span>• {selectedCourse.teacherName}</span>}
          </div>
        )}
      </header>

      {loadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-rose-800/70 bg-rose-950/30 p-4 text-sm text-rose-200 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{loadError}</span>
          <button type="button" onClick={() => courseError ? void loadCourses() : void loadLessons(selectedCourseRef.current)} className="flex items-center justify-center gap-2 rounded-lg bg-rose-900/60 px-3 py-2 text-xs font-bold"><RefreshCw className="h-3.5 w-3.5" />إعادة المحاولة</button>
        </div>
      )}

      {actionError && !isModalOpen && !isUnitModalOpen && <div role="alert" className="rounded-xl border border-rose-800/70 bg-rose-950/30 p-3 text-xs text-rose-200">{actionError}</div>}

      {isLoadingCourses ? (
        <div className="flex min-h-64 items-center justify-center rounded-3xl border border-slate-800 bg-slate-900/40 text-sm text-slate-400"><Loader2 className="ml-2 h-5 w-5 animate-spin text-emerald-500" />جاري تحميل المواد...</div>
      ) : courses.length === 0 && !loadError ? (
        <div className="rounded-3xl border border-dashed border-slate-700 bg-slate-900/30 p-12 text-center">
          <BookOpen className="mx-auto mb-3 h-10 w-10 text-slate-600" />
          <h3 className="font-bold text-slate-300">لا توجد مواد متاحة لهذا الحساب</h3>
          <p className="mt-1 text-xs text-slate-500">تظهر هنا المواد المرتبطة بالمدرسة والشعبة أو المعلّم المسند.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <aside className="space-y-3 lg:col-span-4">
            {units.length > 0 && (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-emerald-400" />
                    الوحدات الدراسية ({units.length})
                  </span>
                  {selectedUnitFilter !== 'ALL' && (
                    <button type="button" onClick={() => setSelectedUnitFilter('ALL')} className="text-[11px] font-semibold text-emerald-400 hover:underline">
                      عرض الكل
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {units.map((unit, unitIdx) => {
                    const isSelectedUnit = selectedUnitFilter === unit.id;
                    return (
                      <div key={unit.id} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${isSelectedUnit ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200' : 'border-slate-800 bg-slate-950/70 text-slate-300'}`}>
                        <button type="button" onClick={() => setSelectedUnitFilter(isSelectedUnit ? 'ALL' : unit.id)} className="flex-1 text-right truncate font-semibold">
                          <span>{unitIdx + 1}. {unit.title}</span>
                          {!unit.isPublished && <span className="mr-1.5 text-[10px] text-amber-400">(مسودة)</span>}
                        </button>
                        {isStaff && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button type="button" onClick={() => void moveUnit(unit.id, -1)} disabled={unitIdx === 0 || isReorderingUnits} title="تحريك الوحدة لأعلى" className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300 disabled:opacity-30"><ArrowUp className="h-3 w-3" /></button>
                            <button type="button" onClick={() => void moveUnit(unit.id, 1)} disabled={unitIdx === units.length - 1 || isReorderingUnits} title="تحريك الوحدة لأسفل" className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300 disabled:opacity-30"><ArrowDown className="h-3 w-3" /></button>
                            <button type="button" onClick={() => openEditUnit(unit)} title="تعديل الوحدة" className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"><Edit className="h-3 w-3" /></button>
                            <button type="button" onClick={() => void handleDeleteUnit(unit)} title="حذف الوحدة" className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"><Trash2 className="h-3 w-3" /></button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between"><span className="text-xs font-bold text-slate-300">الدروس ({lessons.length})</span>{isReordering && <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />}</div>
              <span className="relative block">
                <Search className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input value={lessonSearch} onChange={(event) => setLessonSearch(event.target.value)} placeholder="ابحث في عنوان الدرس أو محتواه" className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2.5 pr-9 pl-3 text-xs text-slate-200 outline-none focus:border-emerald-500" />
              </span>
            </div>

            {isLoadingLessons ? (
              <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-xs text-slate-400"><Loader2 className="ml-2 h-4 w-4 animate-spin text-emerald-500" />جاري تحميل الدروس...</div>
            ) : lessonError ? null : visibleLessons.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/30 p-8 text-center text-xs text-slate-500">{lessons.length === 0 ? 'لا توجد دروس في هذه المادة بعد.' : 'لا توجد نتائج مطابقة لبحثك.'}</div>
            ) : (
              <div className="space-y-2">
                {visibleLessons.map((lesson) => {
                  const actualIndex = lessons.findIndex((item) => item.id === lesson.id);
                  const isActive = activeLesson?.id === lesson.id;
                  const unitTitle = lesson.unitTitle || units.find((u) => u.id === lesson.unitId)?.title;
                  return (
                    <article key={lesson.id} className={`rounded-2xl border p-3 transition ${isActive ? 'border-emerald-500/40 bg-emerald-500/15' : 'border-slate-800 bg-slate-900/70 hover:bg-slate-800/50'}`}>
                      <button type="button" onClick={() => selectLesson(lesson)} className="flex w-full items-start gap-3 text-right">
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${isActive ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>{actualIndex + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold leading-5 text-slate-200">{lesson.title}</span>
                          {unitTitle && <span className="mt-0.5 block text-[10px] text-slate-400">{unitTitle}</span>}
                          <span className={`mt-1 block text-[10px] ${lesson.isPublished ? 'text-emerald-400' : 'text-amber-400'}`}>{lesson.isPublished ? 'منشور' : 'مسودة'}</span>
                        </span>
                      </button>
                      {isStaff && (
                        <div className="mt-2 flex items-center justify-end gap-1 border-t border-slate-800/70 pt-2">
                          <button type="button" onClick={() => void moveLesson(lesson.id, -1)} disabled={actualIndex === 0 || isReordering} title="تحريك لأعلى" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-300 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => void moveLesson(lesson.id, 1)} disabled={actualIndex === lessons.length - 1 || isReordering} title="تحريك لأسفل" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-300 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => openEdit(lesson)} title="تعديل الدرس" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-sky-300"><Edit className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => void handleDelete(lesson)} title="حذف الدرس" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </aside>

          <main className="lg:col-span-8">
            {activeLesson ? (
              <article className="space-y-6 rounded-3xl border border-slate-800 bg-slate-900/80 p-5 shadow-2xl sm:p-8">
                <div className="space-y-3 border-b border-slate-800 pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={activeLesson.isPublished ? 'emerald' : 'amber'}>{activeLesson.isPublished ? 'درس منشور' : 'مسودة'}</Badge>
                      {(activeLesson.unitTitle || units.find((u) => u.id === activeLesson.unitId)?.title) && (
                        <Badge variant="slate">{activeLesson.unitTitle || units.find((u) => u.id === activeLesson.unitId)?.title}</Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500">آخر تحديث: {new Date(activeLesson.updatedAt).toLocaleDateString('ar-SA')}</span>
                  </div>
                  <h3 className="text-xl font-bold leading-tight text-white sm:text-2xl">{activeLesson.title}</h3>
                </div>
                {activeLesson.mediaUrl && /^https?:\/\//i.test(activeLesson.mediaUrl) && <div className="max-h-80 overflow-hidden rounded-2xl border border-slate-800 bg-slate-950"><img src={activeLesson.mediaUrl} alt="" className="h-full w-full object-cover" /></div>}
                <div className="prose prose-invert max-w-none text-sm leading-7 text-slate-200">{safeContent}</div>
                {activeLesson.attachments && activeLesson.attachments.length > 0 && (
                  <div className="space-y-2 border-t border-slate-800 pt-4"><span className="flex items-center gap-2 text-xs font-bold text-slate-300"><FileText className="h-4 w-4 text-emerald-400" />مراجع الدرس</span>{activeLesson.attachments.map((attachment) => <div key={`${attachment.url}-${attachment.name}`} className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">{attachment.name} <span className="text-slate-500">({attachment.size})</span></div>)}</div>
                )}
              </article>
            ) : (
              <div className="rounded-3xl border border-dashed border-slate-700 bg-slate-900/30 p-14 text-center"><BookOpen className="mx-auto mb-3 h-10 w-10 text-slate-600" /><p className="text-sm font-semibold text-slate-400">{lessons.length ? 'اختر درسًا من القائمة لعرض محتواه.' : 'ستظهر تفاصيل الدرس هنا بعد إضافته.'}</p></div>
            )}
          </main>
        </div>
      )}

      <Modal isOpen={isModalOpen} isBusy={isSaving} onClose={closeEditor} title={editingLesson ? 'تعديل الدرس' : 'إضافة درس جديد'} maxWidth="2xl">
        <form onSubmit={handleSave} className="space-y-4 text-sm" dir="rtl" aria-busy={isSaving}>
          <fieldset disabled={isSaving} className="space-y-4 min-w-0">
          {actionError && <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-800/70 bg-rose-950/30 p-3 text-xs text-rose-200"><AlertCircle className="h-4 w-4" />{actionError}</div>}
          <label className="block space-y-1.5"><span className="text-xs font-semibold text-slate-300">عنوان الدرس</span><input required maxLength={255} value={form.title} onChange={(event) => updateForm({ title: event.target.value })} className="w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 text-slate-200 outline-none focus:border-emerald-500" /></label>
          {units.length > 0 && (
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-300">الوحدة الدراسية (اختياري)</span>
              <select value={form.unitId} onChange={(event) => updateForm({ unitId: event.target.value })} className="w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 text-xs text-slate-200 outline-none focus:border-emerald-500">
                <option value="">بدون وحدة محددة</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
              </select>
            </label>
          )}
          <label className="block space-y-1.5"><span className="text-xs font-semibold text-slate-300">رابط صورة إثرائية (اختياري)</span><input type="url" maxLength={2048} value={form.mediaUrl} onChange={(event) => updateForm({ mediaUrl: event.target.value })} placeholder="https://..." className="w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 text-left text-xs text-slate-200 outline-none focus:border-emerald-500" dir="ltr" /></label>
          <div className="space-y-1.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><label htmlFor="lesson-content" className="text-xs font-semibold text-slate-300">محتوى الدرس (نص أو HTML آمن)</label><button type="button" onClick={() => void handleAIAssistLesson()} disabled={isGeneratingAI} className="flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-950/60 px-2.5 py-1.5 text-[11px] font-bold text-emerald-400 disabled:opacity-50"><Sparkles className="h-3.5 w-3.5" />{isGeneratingAI ? 'جاري الصياغة...' : 'صياغة بالذكاء الاصطناعي'}</button></div>
            <textarea id="lesson-content" required rows={10} maxLength={200000} value={form.contentHtml} onChange={(event) => updateForm({ contentHtml: event.target.value })} className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs text-slate-200 outline-none focus:border-emerald-500" />
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.isPublished} onChange={(event) => updateForm({ isPublished: event.target.checked })} className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500" /><span className="text-xs font-medium text-slate-300">نشر الدرس وإتاحته للطلاب</span></label>
          <div className="flex flex-col-reverse gap-2 pt-3 sm:flex-row sm:justify-end"><button type="button" onClick={closeEditor} disabled={isSaving} className="rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-300 disabled:opacity-50">إلغاء</button><button type="submit" disabled={isSaving || isGeneratingAI} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 disabled:opacity-50">{isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}{editingLesson ? 'حفظ التعديلات' : 'إنشاء الدرس'}</button></div>
          </fieldset>
        </form>
      </Modal>

      <Modal isOpen={isUnitModalOpen} isBusy={isSavingUnit} onClose={closeEditor} title={editingUnit ? 'تعديل الوحدة الدراسية' : 'إضافة وحدة دراسية جديدة'} maxWidth="lg">
        <form onSubmit={handleSaveUnit} className="space-y-4 text-sm" dir="rtl" aria-busy={isSavingUnit}>
          <fieldset disabled={isSavingUnit} className="space-y-4 min-w-0">
            {actionError && <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-800/70 bg-rose-950/30 p-3 text-xs text-rose-200"><AlertCircle className="h-4 w-4" />{actionError}</div>}
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-300">عنوان الوحدة الدراسية</span>
              <input required maxLength={255} value={unitForm.title} onChange={(e) => setUnitForm((prev) => ({ ...prev, title: e.target.value }))} className="w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-2.5 text-slate-200 outline-none focus:border-emerald-500" />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-300">وصف الوحدة (اختياري)</span>
              <textarea rows={3} maxLength={10000} value={unitForm.description} onChange={(e) => setUnitForm((prev) => ({ ...prev, description: e.target.value }))} className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-200 outline-none focus:border-emerald-500" />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={unitForm.isPublished} onChange={(e) => setUnitForm((prev) => ({ ...prev, isPublished: e.target.checked }))} className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500" />
              <span className="text-xs font-medium text-slate-300">نشر الوحدة الدراسية وإتاحتها للطلاب</span>
            </label>
            <div className="flex flex-col-reverse gap-2 pt-3 sm:flex-row sm:justify-end">
              <button type="button" onClick={closeEditor} disabled={isSavingUnit} className="rounded-xl bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-300 disabled:opacity-50">إلغاء</button>
              <button type="submit" disabled={isSavingUnit} className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 disabled:opacity-50">
                {isSavingUnit ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                {editingUnit ? 'حفظ الوحدة' : 'إنشاء الوحدة'}
              </button>
            </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
};

