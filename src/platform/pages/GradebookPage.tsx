import React, { useState, useEffect, useRef } from 'react';
import { platformApi } from '../services/api';
import { Course, Assessment, AssessmentCategory, AssessmentStatus, GradebookMatrix, StudentAcademicPerformanceSummary, ParentStudentLink, PlatformPage } from '../types';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { Badge } from '../components/Badge';
import {
  Award,
  Download,
  Plus,
  Edit3,
  Trash2,
  CheckCircle2,
  AlertCircle,
  X,
} from 'lucide-react';

const CATEGORY_LABELS: Record<AssessmentCategory, string> = {
  HOMEWORK: 'واجب منزلي',
  ASSIGNMENT: 'واجب دراسي',
  QUIZ: 'اختبار قصير',
  EXAM: 'امتحان رئيسي',
  PROJECT: 'مشروع / بحث',
  CLASSWORK: 'مشاركة صفية',
  PARTICIPATION: 'مشاركة صفية',
  PRACTICAL: 'تقييم عملي',
  MIDTERM: 'امتحان نصفي',
  FINAL: 'امتحان نهائي',
  OTHER: 'تقييم آخر',
};

const CATEGORY_COLORS: Record<AssessmentCategory, 'blue' | 'amber' | 'purple' | 'emerald' | 'rose'> = {
  HOMEWORK: 'blue',
  ASSIGNMENT: 'blue',
  QUIZ: 'amber',
  EXAM: 'rose',
  PROJECT: 'purple',
  CLASSWORK: 'emerald',
  PARTICIPATION: 'emerald',
  PRACTICAL: 'purple',
  MIDTERM: 'amber',
  FINAL: 'rose',
  OTHER: 'blue',
};

const STATUS_LABELS: Record<AssessmentStatus, string> = {
  DRAFT: 'مسودة',
  PUBLISHED: 'منشور',
  CLOSED: 'مغلق',
  ARCHIVED: 'مؤرشف',
};

type AssessmentRoster = Awaited<ReturnType<typeof platformApi.getAssessmentGrades>>['data']['roster'];
type ScoreInput = { score: string; feedback: string };
type PageReadTarget = 'courses' | 'matrix' | 'assessments' | 'student';
const errorMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const hasSupportedPrecision = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) <= 1e-7;

export interface GradebookPageProps {
  onNavigate?: (page: PlatformPage, detail?: string) => void;
  initialCourseId?: string;
  initialStudentId?: string;
  onStudentChange?: (studentId: string) => void;
}

export const GradebookPage: React.FC<GradebookPageProps> = ({ onNavigate, initialCourseId, initialStudentId, onStudentChange } = {}) => {
  const { user, activeContext } = usePlatformAuth();
  const isStudent = user?.role === 'STUDENT';
  const isParent = user?.role === 'PARENT';
  const isStudentOrParent = isStudent || isParent;
  const isAdmin = user?.role === 'ORG_ADMIN' || user?.role === 'SUPER_ADMIN';
  const canManage = isAdmin || user?.role === 'TEACHER';
  const scopeKey = JSON.stringify([
    activeContext?.organizationId || user?.organizationId, user?.id, user?.role,
    activeContext?.type, activeContext?.membershipId, activeContext?.role,
  ]);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const requestGeneration = useRef(0);
  const rosterGeneration = useRef(0);
  // Ref ownership closes the interval before React commits disabled controls.
  const pendingWrite = useRef<object | null>(null);
  const renderedRequest = requestGeneration.current;
  const renderedRoster = rosterGeneration.current;
  const isCurrentRequest = (generation: number) => scopeRef.current === scopeKey && requestGeneration.current === generation;

  // Teacher / Admin State
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [gradebookData, setGradebookData] = useState<GradebookMatrix | null>(null);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [readErrors, setReadErrors] = useState<Partial<Record<PageReadTarget, string>>>({});
  const readError = Object.values(readErrors).filter(Boolean).join(' ');
  const clearReadError = (target: PageReadTarget) =>
    setReadErrors(previous => ({ ...previous, [target]: undefined }));
  const failRead = (target: PageReadTarget, message: string) =>
    setReadErrors(previous => ({ ...previous, [target]: message }));
  const [changingAssessmentId, setChangingAssessmentId] = useState<string | null>(null);

  // Assessment Creation Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<AssessmentCategory>('QUIZ');
  const [newMaxScore, setNewMaxScore] = useState<number>(20);
  const [newWeight, setNewWeight] = useState<number>(10);
  const [newDueDate, setNewDueDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [newStatus, setNewStatus] = useState<'DRAFT' | 'PUBLISHED'>('DRAFT');
  const [isSubmittingAssessment, setIsSubmittingAssessment] = useState(false);
  const [assessmentError, setAssessmentError] = useState('');

  // Assessment Edit Modal State
  const [editingAssessment, setEditingAssessment] = useState<Assessment | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<AssessmentCategory>('QUIZ');
  const [editMaxScore, setEditMaxScore] = useState<number>(20);
  const [editDueDate, setEditDueDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [editStatus, setEditStatus] = useState<AssessmentStatus>('DRAFT');
  const [isUpdatingAssessment, setIsUpdatingAssessment] = useState(false);
  const [editAssessmentError, setEditAssessmentError] = useState('');

  // Assessment Delete Confirmation Modal State
  const [deletingAssessment, setDeletingAssessment] = useState<Assessment | null>(null);
  const [isDeletingAssessment, setIsDeletingAssessment] = useState(false);
  const [deleteAssessmentError, setDeleteAssessmentError] = useState('');

  // Grade Entry Modal State
  const [activeAssessment, setActiveAssessment] = useState<Assessment | null>(null);
  const [assessmentRoster, setAssessmentRoster] = useState<AssessmentRoster>([]);
  const [inputScores, setInputScores] = useState<Record<string, ScoreInput>>({});
  const [changedStudentIds, setChangedStudentIds] = useState<Set<string>>(new Set());
  const [isLoadingRoster, setIsLoadingRoster] = useState(false);
  const [rosterLoadFailed, setRosterLoadFailed] = useState(false);
  const [isSavingGrades, setIsSavingGrades] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState('');
  const [gradeError, setGradeError] = useState('');
  const canGrade = canManage && activeAssessment?.status === 'PUBLISHED';
  const isWriting = isSavingGrades || isSubmittingAssessment || isUpdatingAssessment || isDeletingAssessment || changingAssessmentId !== null;
  const isCurrentControl = () => isCurrentRequest(renderedRequest);
  const isCurrentEditorControl = () => isCurrentControl() && renderedRoster === rosterGeneration.current;
  const beginWrite = () => {
    if (!canManage || !isCurrentControl() || pendingWrite.current) return null;
    const operation = {};
    pendingWrite.current = operation;
    return operation;
  };
  const ownsWrite = (operation: object, generation: number) =>
    pendingWrite.current === operation && isCurrentRequest(generation);

  const openCreateModal = () => {
    if (!canManage || !selectedCourseId || isLoading || pendingWrite.current || !isCurrentEditorControl()) return;
    ++rosterGeneration.current;
    setActiveAssessment(null);
    setEditingAssessment(null);
    setDeletingAssessment(null);
    setAssessmentError('');
    setShowCreateModal(true);
  };
  const closeCreateModal = () => {
    if (!showCreateModal || pendingWrite.current || !isCurrentEditorControl()) return;
    ++rosterGeneration.current;
    setShowCreateModal(false);
  };

  const openEditModal = (assessment: Assessment) => {
    if (!canManage || !selectedCourseId || isLoading || pendingWrite.current || !isCurrentEditorControl()) return;
    if (!assessments.some(item => item.id === assessment.id)) return;
    ++rosterGeneration.current;
    setActiveAssessment(null);
    setShowCreateModal(false);
    setDeletingAssessment(null);
    setEditingAssessment(assessment);
    setEditTitle(assessment.title);
    setEditCategory(assessment.category);
    setEditMaxScore(Number(assessment.maxScore));
    setEditDueDate(assessment.dueDate ? String(assessment.dueDate).slice(0, 10) : new Date().toISOString().split('T')[0]);
    setEditStatus(assessment.status);
    setEditAssessmentError('');
  };
  const closeEditModal = () => {
    if (!editingAssessment || pendingWrite.current || !isCurrentEditorControl()) return;
    ++rosterGeneration.current;
    setEditingAssessment(null);
    setEditAssessmentError('');
  };

  const openDeleteModal = (assessment: Assessment) => {
    if (!canManage || !selectedCourseId || isLoading || pendingWrite.current || !isCurrentEditorControl()) return;
    if (!assessments.some(item => item.id === assessment.id)) return;
    ++rosterGeneration.current;
    setActiveAssessment(null);
    setShowCreateModal(false);
    setEditingAssessment(null);
    setDeletingAssessment(assessment);
    setDeleteAssessmentError('');
  };
  const closeDeleteModal = () => {
    if (!deletingAssessment || pendingWrite.current || !isCurrentEditorControl()) return;
    ++rosterGeneration.current;
    setDeletingAssessment(null);
    setDeleteAssessmentError('');
  };

  // Student / Parent Performance State
  const [studentPerformance, setStudentPerformance] = useState<StudentAcademicPerformanceSummary | null>(null);
  const [parentLinks, setParentLinks] = useState<ParentStudentLink[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>(initialStudentId || '');

  const loadTeacherData = async (generation: number) => {
    if (!isCurrentRequest(generation)) return;
    clearReadError('courses');
    try {
      const res = await platformApi.getCourses();
      if (!isCurrentRequest(generation)) return;
      setCourses(res.data);
      if (res.data.length > 0) {
        const hasRequestedCourse = typeof initialCourseId === 'string' && initialCourseId.length > 0;
        const requestedCourseId = hasRequestedCourse
          ? (res.data.some(course => course.id === initialCourseId) ? initialCourseId : '')
          : res.data[0].id;
        setSelectedCourseId(requestedCourseId);
        if (requestedCourseId) {
          await Promise.all([loadGradebook(requestedCourseId, generation), loadAssessments(requestedCourseId, generation)]);
        }
      }
    } catch (e) {
      if (isCurrentRequest(generation)) failRead('courses', 'تعذر تحميل المقررات. أعد المحاولة.');
    } finally {
      if (isCurrentRequest(generation)) setIsLoading(false);
    }
  };

  const loadParentChildGrades = async (childId: string, generation: number) => {
    if (!isCurrentRequest(generation) || !childId || childId === user?.id) return;
    clearReadError('student');
    try {
      const res = await platformApi.getMyGrades(childId);
      if (isCurrentRequest(generation)) setStudentPerformance(res.data);
    } catch (e) {
      if (isCurrentRequest(generation)) {
        setStudentPerformance(null);
        failRead('student', 'تعذر تحميل كشف الدرجات. أعد المحاولة.');
      }
    } finally {
      if (isCurrentRequest(generation)) setIsLoading(false);
    }
  };

  const loadStudentData = async (generation: number, requestedChildId = selectedChildId) => {
    if (!isCurrentRequest(generation)) return;
    clearReadError('student');
    if (isParent) {
      try {
        const linksRes = await platformApi.getParentStudentLinks();
        if (!isCurrentRequest(generation)) return;
        if (!Array.isArray(linksRes?.data)) throw new Error('INVALID_PARENT_LINKS');
        const links = linksRes.data.filter((link) => link && link.studentId && link.studentId !== user?.id);
        setParentLinks(links);
        if (requestedChildId && !links.some((link) => link.studentId === requestedChildId)) {
          setStudentPerformance(null);
          failRead('student', 'الطالب المطلوب غير مرتبط بحسابك في هذه المؤسسة. اختر طالبًا مرتبطًا أو أعد المحاولة.');
          setIsLoading(false);
          return;
        }
        if (links.length === 0) {
          setSelectedChildId('');
          setStudentPerformance(null);
          setIsLoading(false);
          return;
        }
        const targetChildId = requestedChildId || links[0].studentId;
        setSelectedChildId(targetChildId);
        await loadParentChildGrades(targetChildId, generation);
      } catch (e) {
        if (isCurrentRequest(generation)) {
          setParentLinks([]);
          setStudentPerformance(null);
          failRead('student', 'تعذر تحميل كشف الدرجات. أعد المحاولة.');
          setIsLoading(false);
        }
      }
      return;
    }
    try {
      const res = await platformApi.getMyGrades();
      if (isCurrentRequest(generation)) setStudentPerformance(res.data);
    } catch (e) {
      if (isCurrentRequest(generation)) {
        setStudentPerformance(null);
        failRead('student', 'تعذر تحميل كشف الدرجات. أعد المحاولة.');
      }
    } finally {
      if (isCurrentRequest(generation)) setIsLoading(false);
    }
  };

  const handleChildChange = async (childId: string) => {
    if (!isParent || !isCurrentControl() || !childId || childId === user?.id) return;
    if (!parentLinks.some((link) => link.studentId === childId)) return;
    if (onStudentChange) {
      onStudentChange(childId);
      return;
    }
    const generation = ++requestGeneration.current;
    setSelectedChildId(childId);
    setStudentPerformance(null);
    setReadErrors({});
    setError('');
    setIsLoading(true);
    await loadParentChildGrades(childId, generation);
  };

  const loadGradebook = async (courseId: string, generation = requestGeneration.current) => {
    if (!isCurrentRequest(generation)) return;
    clearReadError('matrix');
    try {
      const res = await platformApi.getCourseGradebook(courseId);
      if (isCurrentRequest(generation)) setGradebookData(res.data);
    } catch (e) {
      if (isCurrentRequest(generation)) {
        setGradebookData(null);
        failRead('matrix', 'تعذر تحميل سجل الدرجات. أعد المحاولة.');
      }
    }
  };

  const loadAssessments = async (courseId: string, generation = requestGeneration.current) => {
    if (!isCurrentRequest(generation)) return;
    clearReadError('assessments');
    try {
      const res = await platformApi.getAssessments({ courseId });
      if (isCurrentRequest(generation)) setAssessments(res.data);
    } catch (e) {
      if (isCurrentRequest(generation)) {
        setAssessments([]);
        failRead('assessments', 'تعذر تحميل التقييمات. أعد المحاولة.');
      }
    }
  };

  const handleRetryRead = async () => {
    if (!readError || isLoading || pendingWrite.current || activeAssessment || showCreateModal ||
      editingAssessment || deletingAssessment || !isCurrentEditorControl()) return;
    // Advancing synchronously also invalidates repeated clicks and old retry controls.
    const generation = ++requestGeneration.current;
    ++rosterGeneration.current;
    setReadErrors({});
    setIsLoading(true);
    if (isStudentOrParent) {
      setStudentPerformance(null);
      if (isParent && selectedChildId && parentLinks.some((l) => l.studentId === selectedChildId)) {
        await loadParentChildGrades(selectedChildId, generation);
      } else {
        await loadStudentData(generation);
      }
    } else if (canManage) {
      if (selectedCourseId) {
        setGradebookData(null);
        setAssessments([]);
        await Promise.all([loadGradebook(selectedCourseId, generation), loadAssessments(selectedCourseId, generation)]);
        if (isCurrentRequest(generation)) setIsLoading(false);
      } else {
        await loadTeacherData(generation);
      }
    } else if (isCurrentRequest(generation)) {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const generation = ++requestGeneration.current;
    ++rosterGeneration.current;
    pendingWrite.current = null;
    setReadErrors({});
    setRosterLoadFailed(false);
    setAssessmentRoster([]);
    setInputScores({});
    setChangedStudentIds(new Set());
    setIsLoadingRoster(false);
    setSaveSuccessMsg('');
    setCourses([]);
    setSelectedCourseId('');
    setGradebookData(null);
    setAssessments([]);
    setStudentPerformance(null);
    setParentLinks([]);
    setSelectedChildId(initialStudentId || '');
    setActiveAssessment(null);
    setShowCreateModal(false);
    setEditingAssessment(null);
    setDeletingAssessment(null);
    setNewTitle('');
    setNewStatus('DRAFT');
    setError('');
    setGradeError('');
    setAssessmentError('');
    setEditAssessmentError('');
    setDeleteAssessmentError('');
    setIsSubmittingAssessment(false);
    setIsUpdatingAssessment(false);
    setIsDeletingAssessment(false);
    setIsSavingGrades(false);
    setChangingAssessmentId(null);
    setIsLoading(true);
    if (isStudentOrParent) void loadStudentData(generation, initialStudentId || '');
    else if (canManage) void loadTeacherData(generation);
    else setIsLoading(false);
    return () => { ++requestGeneration.current; ++rosterGeneration.current; pendingWrite.current = null; };
  }, [scopeKey]);

  const handleCourseChange = async (id: string) => {
    if (!canManage || !isCurrentControl() || pendingWrite.current || !courses.some(course => course.id === id)) return;
    const generation = ++requestGeneration.current;
    ++rosterGeneration.current;
    setSelectedCourseId(id);
    setReadErrors({});
    setRosterLoadFailed(false);
    setGradebookData(null);
    setAssessments([]);
    setActiveAssessment(null);
    setShowCreateModal(false);
    setEditingAssessment(null);
    setDeletingAssessment(null);
    setError('');
    setIsLoading(true);
    await Promise.all([loadGradebook(id, generation), loadAssessments(id, generation)]);
    if (isCurrentRequest(generation)) setIsLoading(false);
  };

  const handleCreateAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !showCreateModal || !isCurrentEditorControl() || pendingWrite.current || !selectedCourseId || !newTitle.trim() || isSubmittingAssessment) return;
    setAssessmentError('');
    if (!Number.isFinite(newMaxScore) || newMaxScore <= 0 || newMaxScore > 9999.99 || !hasSupportedPrecision(newMaxScore) || !Number.isFinite(newWeight) || newWeight < 0 || newWeight > 100 || !hasSupportedPrecision(newWeight)) {
      setAssessmentError('أدخل درجة عظمى بين 0.01 و9999.99 ووزنًا بين 0 و100، بمنزلتين عشريتين كحد أقصى.');
      return;
    }
    const generation = requestGeneration.current;
    const operation = beginWrite();
    if (!operation) return;
    const isCurrentWrite = () => ownsWrite(operation, generation);
    setIsSubmittingAssessment(true);
    try {
      await platformApi.createAssessment({
        courseId: selectedCourseId,
        title: newTitle.trim(),
        category: newCategory,
        maxScore: Number(newMaxScore),
        weightPercentage: Number(newWeight),
        dueDate: newDueDate,
        status: newStatus,
      });
      if (!isCurrentWrite()) return;
      ++rosterGeneration.current;
      setShowCreateModal(false);
      setNewTitle('');
      await Promise.all([loadGradebook(selectedCourseId, generation), loadAssessments(selectedCourseId, generation)]);
    } catch (e) {
      if (isCurrentWrite()) setAssessmentError('تعذر إضافة التقييم. احتفظنا بالبيانات؛ تحقق منها ثم أعد الحفظ.');
    } finally {
      if (isCurrentWrite()) {
        pendingWrite.current = null;
        setIsSubmittingAssessment(false);
      }
    }
  };

  const handleUpdateAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !editingAssessment || !isCurrentEditorControl() || pendingWrite.current || !selectedCourseId || !editTitle.trim() || isUpdatingAssessment) return;
    setEditAssessmentError('');
    if (!Number.isFinite(editMaxScore) || editMaxScore <= 0 || editMaxScore > 9999.99 || !hasSupportedPrecision(editMaxScore)) {
      setEditAssessmentError('أدخل درجة عظمى بين 0.01 و9999.99 بمنزلتين عشريتين كحد أقصى.');
      return;
    }
    const generation = requestGeneration.current;
    const operation = beginWrite();
    if (!operation) return;
    const isCurrentWrite = () => ownsWrite(operation, generation);
    setIsUpdatingAssessment(true);
    try {
      await platformApi.updateAssessment(editingAssessment.id, {
        title: editTitle.trim(),
        category: editCategory,
        maxScore: Number(editMaxScore),
        dueDate: editDueDate,
        status: editStatus,
      });
      if (!isCurrentWrite()) return;
      ++rosterGeneration.current;
      setEditingAssessment(null);
      setEditAssessmentError('');
      await Promise.all([loadGradebook(selectedCourseId, generation), loadAssessments(selectedCourseId, generation)]);
    } catch (e) {
      if (isCurrentWrite()) {
        const msg = errorMessage(e, '');
        setEditAssessmentError(msg ? `تعذر تعديل التقييم: ${msg}` : 'تعذر تعديل التقييم. تحقق من البيانات ثم أعد المحاولة.');
      }
    } finally {
      if (isCurrentWrite()) {
        pendingWrite.current = null;
        setIsUpdatingAssessment(false);
      }
    }
  };

  const handleConfirmDeleteAssessment = async () => {
    if (!canManage || !deletingAssessment || !isCurrentEditorControl() || pendingWrite.current || !selectedCourseId || isDeletingAssessment) return;
    setDeleteAssessmentError('');
    const generation = requestGeneration.current;
    const operation = beginWrite();
    if (!operation) return;
    const isCurrentWrite = () => ownsWrite(operation, generation);
    setIsDeletingAssessment(true);
    try {
      await platformApi.deleteAssessment(deletingAssessment.id);
      if (!isCurrentWrite()) return;
      ++rosterGeneration.current;
      setDeletingAssessment(null);
      setDeleteAssessmentError('');
      await Promise.all([loadGradebook(selectedCourseId, generation), loadAssessments(selectedCourseId, generation)]);
    } catch (e) {
      if (isCurrentWrite()) {
        const msg = errorMessage(e, '');
        setDeleteAssessmentError(msg ? `تعذر حذف التقييم: ${msg}` : 'تعذر حذف التقييم. قد يحتوي التقييم على درجات مسجلة.');
      }
    } finally {
      if (isCurrentWrite()) {
        pendingWrite.current = null;
        setIsDeletingAssessment(false);
      }
    }
  };

  const handleAssessmentStatus = async (assessment: Assessment, status: AssessmentStatus) => {
    if (!canManage || !isCurrentEditorControl() || pendingWrite.current || activeAssessment || showCreateModal ||
      editingAssessment || deletingAssessment ||
      !assessments.some(item => item.id === assessment.id) ||
      changingAssessmentId || ((assessment.status === 'CLOSED' || assessment.status === 'ARCHIVED') && !isAdmin)) return;
    const generation = requestGeneration.current;
    const operation = beginWrite();
    if (!operation) return;
    const isCurrentWrite = () => ownsWrite(operation, generation);
    setChangingAssessmentId(assessment.id);
    setError('');
    try {
      await platformApi.updateAssessment(assessment.id, { status });
      if (isCurrentWrite()) await Promise.all([loadGradebook(selectedCourseId, generation), loadAssessments(selectedCourseId, generation)]);
    } catch (e) {
      if (isCurrentWrite()) setError('تعذر تغيير حالة التقييم. تحقق من حالته ثم أعد المحاولة.');
    } finally {
      if (isCurrentWrite()) {
        pendingWrite.current = null;
        setChangingAssessmentId(null);
      }
    }
  };

  const handleOpenGradingModal = async (assessment: Assessment) => {
    if (!canManage || !isCurrentEditorControl() || pendingWrite.current || isLoading ||
      !assessments.some(item => item.id === assessment.id)) return;
    setShowCreateModal(false);
    setEditingAssessment(null);
    setDeletingAssessment(null);
    const generation = requestGeneration.current;
    const rosterRequest = ++rosterGeneration.current;
    const isCurrentRoster = () => isCurrentRequest(generation) && rosterRequest === rosterGeneration.current;
    setActiveAssessment(assessment);
    setIsSavingGrades(false);
    setAssessmentRoster([]);
    setInputScores({});
    setChangedStudentIds(new Set());
    setGradeError('');
    setIsLoadingRoster(true);
    setRosterLoadFailed(false);
    setSaveSuccessMsg('');
    try {
      const res = await platformApi.getAssessmentGrades(assessment.id);
      if (!isCurrentRoster()) return;
      setActiveAssessment(res.data.assessment);
      setAssessmentRoster(res.data.roster);
      const initialMap: Record<string, ScoreInput> = {};
      res.data.roster.forEach((item) => {
        initialMap[item.studentId] = {
          score: item.score !== undefined ? String(item.score) : '',
          feedback: item.feedback || '',
        };
      });
      setInputScores(initialMap);
    } catch (e) {
      if (isCurrentRoster()) {
        setRosterLoadFailed(true);
        setGradeError('تعذر تحميل قائمة الطلاب لهذا التقييم. أعد المحاولة.');
      }
    } finally {
      if (isCurrentRoster()) setIsLoadingRoster(false);
    }
  };

  const updateScoreInput = (studentId: string, changes: Partial<ScoreInput>) => {
    if (!canGrade || !isCurrentEditorControl() || pendingWrite.current || isLoadingRoster ||
      !assessmentRoster.some(student => student.studentId === studentId)) return;
    setInputScores(previous => ({ ...previous, [studentId]: { ...(previous[studentId] ?? { score: '', feedback: '' }), ...changes } }));
    setChangedStudentIds(previous => new Set(previous).add(studentId));
    setGradeError('');
    setSaveSuccessMsg('');
  };

  const closeGradingModal = () => {
    if (!isCurrentEditorControl() || pendingWrite.current) return;
    ++rosterGeneration.current;
    setActiveAssessment(null);
    setRosterLoadFailed(false);
    setIsLoadingRoster(false);
    setIsSavingGrades(false);
  };

  const handleSaveGradesBatch = async () => {
    if (!isCurrentEditorControl() || pendingWrite.current || !activeAssessment || !canGrade || isLoadingRoster || isSavingGrades) return;
    setGradeError('');
    const changedRows = assessmentRoster.filter((student) => changedStudentIds.has(student.studentId));
    if (!changedRows.length) {
      setGradeError('أدخل درجة واحدة على الأقل أو عدّل درجة موجودة قبل الحفظ.');
      return;
    }
    const payload: { studentId: string; score: number; feedback: string }[] = [];
    for (const student of changedRows) {
      const input = inputScores[student.studentId];
      const score = input?.score.trim() ? Number(input.score) : NaN;
      if (!Number.isFinite(score) || score < 0 || score > activeAssessment.maxScore || !hasSupportedPrecision(score)) {
        setGradeError(`أدخل درجة رقمية بين 0 و${activeAssessment.maxScore} بمنزلتين عشريتين كحد أقصى للطالب ${student.studentName}. الحقل الفارغ لا يساوي صفرًا.`);
        return;
      }
      payload.push({ studentId: student.studentId, score, feedback: input.feedback });
    }
    const generation = requestGeneration.current;
    const rosterRequest = rosterGeneration.current;
    const operation = beginWrite();
    if (!operation) return;
    const isCurrentRoster = () => ownsWrite(operation, generation) && rosterRequest === rosterGeneration.current;
    setIsSavingGrades(true);
    setSaveSuccessMsg('');
    try {
      await platformApi.recordAssessmentGradesBatch(activeAssessment.id, payload);
      if (!isCurrentRoster()) return;
      setSaveSuccessMsg('تم حفظ الدرجات بنجاح!');
      setChangedStudentIds(new Set());
      await Promise.all([loadGradebook(selectedCourseId, generation), loadAssessments(selectedCourseId, generation)]);
    } catch (e) {
      if (isCurrentRoster()) setGradeError('تعذر حفظ الدرجات. احتفظنا بإدخالاتك؛ تحقق منها ثم أعد الحفظ.');
    } finally {
      if (isCurrentRoster()) {
        pendingWrite.current = null;
        setIsSavingGrades(false);
      }
    }
  };

  const handleExportCsv = async () => {
    if (!selectedCourseId) return;
    const generation = requestGeneration.current;
    setError('');
    try {
      const res = await platformApi.exportGradebookCsv(selectedCourseId);
      if (!isCurrentRequest(generation)) return;
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', res.fileName || `gradebook_${selectedCourseId}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e) {
      if (isCurrentRequest(generation)) setError(errorMessage(e, 'فشل تصدير كشف الدرجات'));
    }
  };

  const readErrorNotice = readError && (
    <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm space-y-2">
      <p>{readError}</p>
      <button type="button" onClick={handleRetryRead}
        disabled={isLoading || isWriting || !!activeAssessment || showCreateModal || !!editingAssessment || !!deletingAssessment}
        className="px-3 py-1.5 rounded-lg bg-slate-800 text-white disabled:opacity-50">
        إعادة المحاولة
      </button>
    </div>
  );

  if (isStudentOrParent) {
    const visibleCourses = initialCourseId
      ? studentPerformance?.courses.filter((course) => course.courseId === initialCourseId) || []
      : studentPerformance?.courses || [];
    const activeChildName =
      studentPerformance?.studentName ||
      parentLinks.find((link) => link.studentId === selectedChildId)?.studentName;
    return (
      <div className="space-y-6">
        {error && <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">{error}</div>}
        {readErrorNotice}
        {/* Header */}
        <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-purple-950/50 via-slate-900/80 to-slate-950/80 border border-purple-500/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <Badge variant="purple">السجل الأكاديمي المعتمد &bull; Official Academic Transcript</Badge>
            <h2 className="text-xl sm:text-2xl font-black text-white">كشف الدرجات والتقييمات الأكاديمية</h2>
            <p className="text-xs sm:text-sm text-slate-300">
              {initialCourseId
                ? 'تفاصيل المقرر المحدد. المعدل والتقدير العام يشملان جميع المقررات.'
                : isParent && activeChildName
                ? `تقرير تفصيلي لأداء الطالب: ${activeChildName}`
                : 'تقرير تفصيلي لجميع المقررات، التقييمات، الاختبارات والواجبات المنجزة.'}
            </p>
            <p className="text-[11px] text-slate-400">
              يُحسب المعدل من مجموع النقاط المكتسبة مقسومًا على مجموع الدرجات العظمى للعناصر المرصودة.
            </p>
          </div>

          <div className="flex items-center gap-4 bg-slate-900/90 border border-purple-500/30 p-4 rounded-2xl">
            <div className="text-center">
              <span className="text-[11px] text-slate-400 block">المعدل العام (مجموع النقاط)</span>
              <span className="text-xl font-black text-purple-300">
                {studentPerformance ? `${studentPerformance.overallGpaPercent}%` : '—'}
              </span>
            </div>
            <div className="h-8 w-px bg-slate-800" />
            <div className="text-center">
              <span className="text-[11px] text-slate-400 block">التقدير العام</span>
              <span className="text-xl font-black text-emerald-400">
                {studentPerformance?.letterGrade || '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Parent Child Selector when > 1 linked children */}
        {isParent && parentLinks.length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <span className="text-xs font-bold text-white block">اختر الابن / الطالب لعرض كشف درجاته</span>
              <span className="text-[11px] text-slate-400 block">
                الطالب المحدد: {activeChildName || 'اختر الطالب'}
              </span>
            </div>
            <select
              aria-label="اختر الطالب"
              value={parentLinks.some((link) => link.studentId === selectedChildId) ? selectedChildId : ''}
              disabled={isLoading}
              onChange={(e) => handleChildChange(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs font-semibold text-slate-200 focus:border-purple-500 focus:outline-none"
            >
              <option value="" disabled>اختر الطالب</option>
              {parentLinks.map((link) => (
                <option key={link.studentId} value={link.studentId}>
                  {link.studentName || link.studentId}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Courses Breakdown */}
        {isLoading && <p className="text-sm text-slate-400">جاري تحميل كشف الدرجات...</p>}
        {isParent && !isLoading && !error && !readError && parentLinks.length === 0 && (
          <div className="p-8 rounded-3xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
            <p className="text-sm font-bold text-slate-200">لا يوجد أبناء مرتبطون بحسابك في هذه المؤسسة</p>
            <p className="text-xs text-slate-400">
              يرجى التواصل مع إدارة المدرسة لربط حساب الطالب بحساب ولي الأمر لعرض سجل الدرجات والتقييمات.
            </p>
          </div>
        )}
        {!isLoading && !error && !readError && (!isParent || parentLinks.length > 0) && !visibleCourses.length && (
          <p className="text-sm text-slate-400">{initialCourseId ? 'المقرر المطلوب غير متاح في كشف الدرجات.' : 'لا توجد درجات متاحة للعرض.'}</p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleCourses.map((c) => (
            <div key={c.courseId} className="p-5 rounded-3xl bg-slate-900/60 border border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-white">{c.courseTitle}</h3>
                  <p className="text-xs text-slate-400">{c.teacherName || 'معلم المادة'}</p>
                </div>
                <Badge variant={c.percentage >= 90 ? 'emerald' : c.percentage >= 75 ? 'blue' : 'amber'}>
                  {c.percentage}% ({c.letterGrade})
                </Badge>
              </div>

              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800/80 flex items-center justify-between text-xs">
                <span className="text-slate-400">مجموع النقاط المكتسبة / العظمى:</span>
                <span className="font-mono font-bold text-white">
                  {c.earnedPoints} / {c.maxPossiblePoints}
                </span>
              </div>

              {c.assessments && c.assessments.length > 0 && (
                <div className="space-y-2">
                  <span className="text-[11px] font-bold text-slate-400 block">تفاصيل التقييمات والواجبات:</span>
                  <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                    {c.assessments.map((ass) => {
                      const isAssignmentItem = Boolean(ass.isAssignment || ass.category === 'ASSIGNMENT');
                      return (
                        <div
                          key={ass.assessmentId}
                          className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800/60 space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-slate-200">{ass.title}</span>
                                <Badge variant={isAssignmentItem ? 'blue' : 'purple'} size="sm">
                                  {isAssignmentItem ? 'واجب' : 'تقييم'}
                                </Badge>
                              </div>
                              <span className="text-[10px] text-slate-400 block">
                                {CATEGORY_LABELS[ass.category] || ass.category}
                              </span>
                            </div>
                            <div className="text-end shrink-0">
                              {ass.status === 'GRADED' ? (
                                <div className="flex flex-col items-end gap-0.5">
                                  <span className="font-mono font-bold text-emerald-400">
                                    {ass.score ?? 0} / {ass.maxScore}
                                  </span>
                                  <span className="text-[10px] font-semibold text-emerald-300">تم التصحيح</span>
                                </div>
                              ) : ass.status === 'SUBMITTED' || ass.status === 'PENDING_GRADING' ? (
                                <span className="text-[11px] font-semibold text-sky-400">تم التسليم — قيد التصحيح</span>
                              ) : ass.status === 'MISSED' ? (
                                <span className="text-[11px] font-semibold text-rose-400">لم يُسلّم</span>
                              ) : (
                                <span className="text-[11px] text-amber-400">قيد الرصد</span>
                              )}
                            </div>
                          </div>
                          {ass.feedback && (
                            <div className="text-[11px] text-slate-300 bg-slate-900/90 border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                              <span className="text-slate-400 font-semibold">ملاحظات المعلم: </span>
                              <span>{ass.feedback}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Teacher / Admin View
  return (
    <div className="space-y-6">
      {error && <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">{error}</div>}
      {readErrorNotice}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">سجل الدرجات وكشوف التقييم</h2>
          <p className="text-xs sm:text-sm text-slate-400">
            إدارة الاختبارات والواجبات، رصد الدرجات المباشر، وتصدير كشوف التقييم المعتمدة.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <select
            value={selectedCourseId}
            disabled={isLoading || isWriting}
            onChange={(e) => handleCourseChange(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.classroomName})
              </option>
            ))}
          </select>

          <button
            onClick={openCreateModal}
            disabled={!canManage || !selectedCourseId || isLoading || isWriting}
            className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            إضافة تقييم / اختبار
          </button>

          <button
            onClick={handleExportCsv}
            disabled={!gradebookData}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-emerald-500/30 hover:border-emerald-400 text-emerald-300 font-bold text-xs transition flex items-center gap-1.5 shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            تصدير CSV
          </button>
        </div>
      </div>

      {/* Assessments Bar */}
      {assessments.length > 0 && (
        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Award className="w-4 h-4 text-emerald-400" />
              التقييمات والاختبارات الحالية ({assessments.length})
            </h3>
            <span className="text-[11px] text-slate-400">الرصد متاح للتقييمات المنشورة فقط</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {assessments.map((ass) => (
              <div
                key={ass.id}
                className="p-3 rounded-xl bg-slate-950 border border-slate-800 transition space-y-2 group"
              >
                <button type="button" disabled={isLoading || isWriting} onClick={() => handleOpenGradingModal(ass)} className="w-full text-start space-y-2">
                <div className="flex items-center justify-between">
                  <Badge variant={CATEGORY_COLORS[ass.category] || 'blue'} size="sm">
                    {CATEGORY_LABELS[ass.category] || ass.category}
                  </Badge>
                  <span className="text-[11px] font-mono text-emerald-400 font-bold">{ass.maxScore} درجة</span>
                </div>
                <h4 className="font-bold text-xs text-slate-200 group-hover:text-emerald-300 transition truncate">
                  {ass.title}
                </h4>
                <span className="text-[11px] text-slate-400">{STATUS_LABELS[ass.status]}</span>
                <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-900">
                  <span>الاستحقاق: {ass.dueDate ? String(ass.dueDate).slice(0, 10) : '—'}</span>
                  <span className="text-emerald-400 flex items-center gap-1">
                    <Edit3 className="w-3 h-3" />
                    {ass.status === 'PUBLISHED' ? 'رصد الدرجات' : 'عرض فقط'}
                  </span>
                </div>
                </button>
                {canManage && onNavigate && (ass.category === 'QUIZ' || ass.category === 'EXAM') && (
                  <div className="pt-1 border-t border-slate-900 space-y-1">
                    <button
                      type="button"
                      onClick={() => onNavigate('quiz-author', ass.id)}
                      className="w-full text-center py-1 rounded-lg bg-indigo-950/60 text-indigo-300 border border-indigo-800/80 hover:bg-indigo-900/60 text-[11px] font-medium transition"
                    >
                      إعداد أسئلة الاختبار الإلكتروني
                    </button>
                    {(ass.status === 'PUBLISHED' || ass.status === 'CLOSED') && (
                      <button
                        type="button"
                        onClick={() => onNavigate('quiz-review', ass.id)}
                        className="w-full text-center py-1 rounded-lg bg-purple-950/60 text-purple-300 border border-purple-800/80 hover:bg-purple-900/60 text-[11px] font-medium transition"
                      >
                        مراجعة وتصحيح الإجابات
                      </button>
                    )}
                  </div>
                )}
                {canManage && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-300 pt-1 border-t border-slate-900">
                    {ass.status === 'DRAFT' && (
                      <button
                        type="button"
                        disabled={isLoading || isWriting || !!activeAssessment || showCreateModal || !!editingAssessment || !!deletingAssessment}
                        onClick={() => handleAssessmentStatus(ass, 'PUBLISHED')}
                      >
                        نشر التقييم
                      </button>
                    )}
                    {ass.status === 'PUBLISHED' && (
                      <button
                        type="button"
                        disabled={isLoading || isWriting || !!activeAssessment || showCreateModal || !!editingAssessment || !!deletingAssessment}
                        onClick={() => handleAssessmentStatus(ass, 'CLOSED')}
                      >
                        إغلاق الرصد
                      </button>
                    )}
                    {isAdmin && (ass.status === 'CLOSED' || ass.status === 'ARCHIVED') && (
                      <button
                        type="button"
                        disabled={isLoading || isWriting || !!activeAssessment || showCreateModal || !!editingAssessment || !!deletingAssessment}
                        onClick={() => handleAssessmentStatus(ass, 'PUBLISHED')}
                      >
                        إعادة فتح للرصد
                      </button>
                    )}
                    <button
                      type="button"
                      data-assessment-action="edit"
                      data-assessment-id={ass.id}
                      disabled={isLoading || isWriting || !!activeAssessment || showCreateModal || !!editingAssessment || !!deletingAssessment}
                      onClick={() => openEditModal(ass)}
                      className="text-sky-300 hover:text-sky-200 disabled:opacity-50"
                    >
                      تعديل التقييم
                    </button>
                    <button
                      type="button"
                      data-assessment-action="delete"
                      data-assessment-id={ass.id}
                      disabled={isLoading || isWriting || !!activeAssessment || showCreateModal || !!editingAssessment || !!deletingAssessment}
                      onClick={() => openDeleteModal(ass)}
                      className="text-rose-300 hover:text-rose-200 disabled:opacity-50"
                    >
                      حذف التقييم
                    </button>
                    {changingAssessmentId === ass.id && <span className="text-slate-400">جاري الحفظ...</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Grade Matrix Table */}
      <div className="rounded-3xl bg-slate-900/60 border border-slate-800 overflow-hidden shadow-2xl">
        <div className="p-4 bg-slate-950/80 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-400" />
              <span className="font-bold text-xs text-slate-200">
                {gradebookData?.course?.title || 'مصفوفة الدرجات'} &bull; شعبة {gradebookData?.course?.classroomName || 'الصف'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              يُحسب المعدل من مجموع النقاط المكتسبة مقسومًا على مجموع الدرجات العظمى للعناصر المرصودة.
            </p>
          </div>
          <Badge variant="emerald" size="sm">
            متوسط الشعبة: {gradebookData?.classAveragePercentage != null ? `${gradebookData.classAveragePercentage}%` : '—'}
          </Badge>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs text-slate-300">
            <thead className="bg-slate-950/90 border-b border-slate-800 text-slate-400 font-bold">
              <tr>
                <th className="px-6 py-3.5 text-start">اسم الطالب</th>
                <th className="px-4 py-3.5 text-start">الرقم الأكاديمي</th>
                {gradebookData?.assessments?.map((asg) => {
                  const isAssignmentCol = Boolean(asg.isAssignment || asg.category === 'ASSIGNMENT');
                  return (
                    <th key={asg.id} className="px-4 py-3.5 text-center">
                      <div className="flex items-center justify-center gap-1.5 flex-wrap">
                        <span>{asg.title}</span>
                        <Badge variant={isAssignmentCol ? 'blue' : 'purple'} size="sm">
                          {isAssignmentCol ? 'واجب' : 'تقييم'}
                        </Badge>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono font-normal">({asg.maxScore} درجة)</div>
                    </th>
                  );
                })}
                <th className="px-6 py-3.5 text-center font-black text-emerald-400">المجموع</th>
                <th className="px-6 py-3.5 text-center font-black text-emerald-400">النسبة</th>
                <th className="px-4 py-3.5 text-center font-black text-purple-400">التقدير</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-medium">
              {isLoading ? (
                <tr>
                  <td colSpan={12} className="text-center py-12">
                    <div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin mx-auto" />
                  </td>
                </tr>
              ) : !gradebookData?.students || gradebookData.students.length === 0 ? (
                <tr>
                  <td colSpan={12} className="text-center py-12 text-slate-500">
                    {readErrors.courses || readErrors.matrix ? 'تعذر تحميل سجل الدرجات. استخدم إعادة المحاولة.' : 'لا توجد بيانات طلاب أو تقييمات مسجلة في هذا المقرر'}
                  </td>
                </tr>
              ) : (
                gradebookData.students.map((row) => (
                  <tr key={row.studentId} className="hover:bg-slate-800/30 transition">
                    <td className="px-6 py-3.5 font-bold text-slate-100">{row.studentName}</td>
                    <td className="px-4 py-3.5 font-mono text-slate-400">{row.studentIdNumber || '—'}</td>
                    {gradebookData.assessments?.map((asg) => {
                      const scoreObj = row.scores[asg.id];
                      return (
                        <td key={asg.id} className="px-4 py-3.5 text-center font-mono">
                          {scoreObj?.score !== undefined ? (
                            <div>
                              <span className="text-slate-200 font-bold">{scoreObj.score}</span>
                              {scoreObj.feedback && (
                                <div className="text-[10px] font-sans font-normal text-slate-400 mt-0.5">
                                  ملاحظات المعلم: {scoreObj.feedback}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-6 py-3.5 text-center font-mono font-bold text-slate-100">
                      {row.totalEarned} / {row.totalMax}
                    </td>
                    <td className="px-6 py-3.5 text-center">
                      <Badge
                        variant={
                          row.percentage >= 90 ? 'emerald' : row.percentage >= 75 ? 'blue' : 'amber'
                        }
                        size="sm"
                      >
                        {row.percentage}%
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5 text-center font-bold text-purple-300">
                      {row.letterGrade || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Assessment Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                إضافة تقييم / اختبار جديد
              </h3>
              <button onClick={closeCreateModal} disabled={isSubmittingAssessment} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAssessment} className="space-y-3.5 text-xs">
              {assessmentError && <p role="alert" className="text-rose-300">{assessmentError}</p>}
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">عنوان التقييم</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: الاختبار القصير الأول (الوحدة الأولى)"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">نوع التقييم</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as AssessmentCategory)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([cat, label]) => (
                      <option key={cat} value={cat}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">الدرجة العظمى</label>
                  <input
                    type="number"
                    min={0.01}
                    max={9999.99}
                    step={0.01}
                    required
                    value={newMaxScore}
                    onChange={(e) => setNewMaxScore(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">تاريخ الاستحقاق</label>
                  <input
                    type="date"
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">حالة التقييم</label>
                  <select value={newStatus} onChange={(event) => setNewStatus(event.target.value as 'DRAFT' | 'PUBLISHED')} className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200">
                    <option value="DRAFT">مسودة — للمدير والمعلم المسؤول فقط</option>
                    <option value="PUBLISHED">منشور — متاح لرصد الدرجات</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeCreateModal}
                  disabled={isSubmittingAssessment}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold hover:bg-slate-700 transition"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAssessment}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition"
                >
                  {isSubmittingAssessment ? 'جاري الحفظ...' : 'حفظ التقييم'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Assessment Modal */}
      {editingAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-sky-400" />
                تعديل بيانات التقييم
              </h3>
              <button type="button" onClick={closeEditModal} disabled={isUpdatingAssessment} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateAssessment} className="space-y-3.5 text-xs">
              {editAssessmentError && <p role="alert" className="text-rose-300">{editAssessmentError}</p>}
              <div className="space-y-1">
                <label className="text-slate-300 font-semibold">عنوان التقييم</label>
                <input
                  type="text"
                  required
                  placeholder="مثال: الاختبار القصير الأول (الوحدة الأولى)"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">نوع التقييم</label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as AssessmentCategory)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-sky-500 focus:outline-none"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([cat, label]) => (
                      <option key={cat} value={cat}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">الدرجة العظمى</label>
                  <input
                    type="number"
                    min={0.01}
                    max={9999.99}
                    step={0.01}
                    required
                    value={editMaxScore}
                    onChange={(e) => setEditMaxScore(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-sky-500 focus:outline-none font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">تاريخ الاستحقاق</label>
                  <input
                    type="date"
                    value={editDueDate}
                    onChange={(e) => setEditDueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold">حالة التقييم</label>
                  <select
                    value={editStatus}
                    onChange={(event) => setEditStatus(event.target.value as AssessmentStatus)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200"
                  >
                    <option value="DRAFT">مسودة — للمدير والمعلم المسؤول فقط</option>
                    <option value="PUBLISHED">منشور — متاح لرصد الدرجات</option>
                    <option value="CLOSED">مغلق</option>
                    <option value="ARCHIVED">مؤرشف</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeEditModal}
                  disabled={isUpdatingAssessment}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold hover:bg-slate-700 transition"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingAssessment}
                  className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold transition"
                >
                  {isUpdatingAssessment ? 'جاري التحديث...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Assessment Confirmation Modal */}
      {deletingAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-400" />
                تأكيد حذف التقييم
              </h3>
              <button type="button" onClick={closeDeleteModal} disabled={isDeletingAssessment} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-slate-300 leading-relaxed">
              هل أنت متأكد من رغبتك في حذف التقييم <span className="font-bold text-white">«{deletingAssessment.title}»</span>؟ لا يمكن حذف التقييم إذا كانت هناك درجات مرصودة للطلاب.
            </p>

            {deleteAssessmentError && (
              <p role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300">
                {deleteAssessmentError}
              </p>
            )}

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={isDeletingAssessment}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold hover:bg-slate-700 transition"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAssessment}
                disabled={isDeletingAssessment}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold transition"
              >
                {isDeletingAssessment ? 'جاري الحذف...' : 'تأكيد الحذف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Grading Modal */}
      {activeAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="w-full max-w-2xl p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-4 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-emerald-400" />
                  {canGrade ? 'رصد درجات' : 'عرض درجات'}: {activeAssessment.title}
                </h3>
                <span className="text-xs text-slate-400">
                  الدرجة العظمى: {activeAssessment.maxScore} نقطة &bull; النوع: {CATEGORY_LABELS[activeAssessment.category]}
                </span>
              </div>
              <button onClick={closeGradingModal} disabled={isSavingGrades} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            {!canGrade && <p className="text-xs text-amber-300">هذا التقييم {STATUS_LABELS[activeAssessment.status]} وللعرض فقط. الرصد متاح عندما تكون حالته منشورًا.</p>}
            {canGrade && <p className="text-xs text-slate-400">تُحفظ الصفوف المعدلة فقط. اترك الطالب دون درجة إن لم يُقيّم بعد؛ الخانة الفارغة لا تُحفظ كصفر.</p>}
            {gradeError && <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{gradeError}</div>}
            {rosterLoadFailed && <button type="button"
              onClick={() => handleOpenGradingModal(activeAssessment)}
              disabled={isLoadingRoster || isWriting}
              className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs disabled:opacity-50">
              إعادة تحميل قائمة الطلاب
            </button>}

            {saveSuccessMsg && (
              <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                {saveSuccessMsg}
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {isLoadingRoster ? (
                <div className="text-center py-8">
                  <div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin mx-auto" />
                </div>
              ) : (
                assessmentRoster.map((st) => (
                  <div
                    key={st.studentId}
                    className="p-3 rounded-2xl bg-slate-950 border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <span className="font-bold text-slate-200 block">{st.studentName}</span>
                      <span className="text-[11px] font-mono text-slate-400">{st.studentIdNumber || 'رقم أكاديمي —'}</span>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-400 text-[11px]">الدرجة:</span>
                        <input
                          type="number"
                          min={0}
                          max={activeAssessment.maxScore}
                          step={0.01}
                          placeholder="—"
                          disabled={!canGrade || isSavingGrades}
                          value={inputScores[st.studentId]?.score ?? ''}
                          onChange={(e) => updateScoreInput(st.studentId, { score: e.target.value })}
                          className="w-16 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-center font-mono font-bold text-white focus:border-emerald-500 focus:outline-none"
                        />
                        <span className="text-slate-500 font-mono">/ {activeAssessment.maxScore}</span>
                      </div>

                      <input
                        type="text"
                        placeholder="ملاحظات المعلم (اختياري)..."
                        disabled={!canGrade || isSavingGrades}
                        value={inputScores[st.studentId]?.feedback || ''}
                        onChange={(e) => updateScoreInput(st.studentId, { feedback: e.target.value })}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 text-xs focus:border-emerald-500 focus:outline-none w-44"
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-slate-800 pt-3 flex items-center justify-between">
              <span className="text-xs text-slate-400">عدد الطلاب: {rosterLoadFailed ? '—' : assessmentRoster.length}</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={closeGradingModal}
                  disabled={isSavingGrades}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold text-xs hover:bg-slate-700 transition"
                >
                  إغلاق
                </button>
                {canGrade && <button
                  onClick={handleSaveGradesBatch}
                  disabled={isSavingGrades || isLoadingRoster || changedStudentIds.size === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
                >
                  {isSavingGrades ? 'جاري الحفظ...' : 'اعتماد وحفظ الدرجات'}
                </button>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
