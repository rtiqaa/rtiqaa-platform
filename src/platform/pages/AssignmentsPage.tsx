import React, { useState, useEffect, useRef } from 'react';
import { platformApi } from '../services/api';
import { Assignment, Course, Submission, StorageObject } from '../types';
import { usePlatformAuth } from '../context/PlatformAuthContext';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import { FileUploadZone } from '../components/FileUploadZone';
import { AttachmentViewer } from '../components/AttachmentViewer';
import {
  ClipboardCheck,
  Plus,
  Clock,
  CheckCircle,
  FileText,
  Upload,
  Award,
  AlertCircle,
  ChevronRight,
  Send,
  Paperclip,
  Download,
} from 'lucide-react';

interface AssignmentsPageProps {
  initialCourseId?: string;
  initialAssignmentId?: string;
}

export const AssignmentsPage: React.FC<AssignmentsPageProps> = ({ initialCourseId, initialAssignmentId } = {}) => {
  const { user } = usePlatformAuth();
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>(initialCourseId || '');
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selectedAssignment, setSelectedAssignment] = useState<Assignment | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const selectedAssignmentId = useRef<string | null>(initialAssignmentId || null);
  const mounted = useRef(true);

  // Modals
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [isGradeModalOpen, setIsGradeModalOpen] = useState(false);
  const [gradingSubmission, setGradingSubmission] = useState<Submission | null>(null);

  // New Assignment State
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newMaxScore, setNewMaxScore] = useState('20');
  const [newDueDate, setNewDueDate] = useState('');

  const [newCourseId, setNewCourseId] = useState('');
  const [pendingAction, setPendingAction] = useState<'create' | 'submit' | 'grade' | null>(null);
  const [actionError, setActionError] = useState('');
  const mutationInFlight = useRef(false);
  const savingSelection = useRef<(() => boolean) | null>(null);
  const isSaving = pendingAction !== null;

  const beginSave = (action: 'create' | 'submit' | 'grade') => {
    if (mutationInFlight.current) return false;
    mutationInFlight.current = true;
    savingSelection.current = captureSelection();
    setPendingAction(action);
    setActionError('');
    return true;
  };
  const finishSave = () => {
    mutationInFlight.current = false;
    savingSelection.current = null;
    if (mounted.current) setPendingAction(null);
  };
  // Drop targets are divs; a disabled fieldset alone does not suppress their events.
  const blockPendingDrop = (event: React.DragEvent) => {
    if (!mutationInFlight.current) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const closeWriteModal = (close: (open: boolean) => void) => {
    if (mutationInFlight.current) return;
    close(false);
    setActionError('');
  };

  // Student Submission State
  const [subText, setSubText] = useState('');
  const [subStorageObj, setSubStorageObj] = useState<StorageObject | null>(null);
  const [subFile, setSubFile] = useState<File | null>(null);

  // New Assignment Attachment State (Create-First -> Upload-Second)
  const [newAttachmentFile, setNewAttachmentFile] = useState<File | null>(null);
  const [newAttachmentObj, setNewAttachmentObj] = useState<StorageObject | null>(null);
  const [pendingCreatedAssignment, setPendingCreatedAssignment] = useState<Assignment | null>(null);
  const [refreshAttachmentsTrigger, setRefreshAttachmentsTrigger] = useState(0);

  // Teacher Grading State
  const [gradeScore, setGradeScore] = useState<number | ''>(20);
  const [gradeFeedback, setGradeFeedback] = useState('');

  const captureSelection = () => {
    const listVersion = listRequest.current;
    const detailVersion = detailRequest.current;
    return () => mounted.current && listVersion === listRequest.current && detailVersion === detailRequest.current;
  };

  const clearSelection = () => {
    detailRequest.current++;
    selectedAssignmentId.current = null;
    setSelectedAssignment(null);
    setIsLoadingDetail(false);
    setDetailError('');
    setActionError('');
    setIsSubmitModalOpen(false);
    setSubText('');
    setSubStorageObj(null);
    setSubFile(null);
    setIsGradeModalOpen(false);
    setGradingSubmission(null);
  };

  const loadData = async (preferredId: string | null = selectedAssignmentId.current) => {
    if (!mounted.current) return;
    const request = ++listRequest.current;
    clearSelection();
    selectedAssignmentId.current = preferredId;
    setAssignments([]);
    setIsLoading(true);
    setLoadError('');
    try {
      const [coursesRes, asgRes] = await Promise.all([
        platformApi.getCourses(),
        platformApi.getAssignments(selectedCourseId || undefined),
      ]);
      if (!mounted.current || request !== listRequest.current) return;
      setCourses(coursesRes.data);
      setAssignments(asgRes.data);
      const next = preferredId
        ? asgRes.data.find(item => item.id === preferredId)
        : asgRes.data[0];
      if (next) void loadAssignmentDetail(next.id, request);
      else if (preferredId) {
        setLoadError('الواجب المطلوب غير متاح ضمن الواجبات الحالية. اختر واجبًا آخر أو أعد المحاولة.');
      }
    } catch {
      if (!mounted.current || request !== listRequest.current) return;
      setLoadError('تعذر تحميل الواجبات. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (mounted.current && request === listRequest.current) setIsLoading(false);
    }
  };

  const handleCourseChange = (courseId: string) => {
    // Invalidate before the next effect, so a response cannot land between
    // the user's selection and the new course request.
    listRequest.current++;
    clearSelection();
    setAssignments([]);
    setLoadError('');
    setIsLoading(true);
    setSelectedCourseId(courseId);
  };

  const handleSubmissionFileDownload = async (fileAttachmentUrl: string) => {
    const match = fileAttachmentUrl.match(/^\/api\/v1\/storage\/download-url\/([^/?#]+)$/);
    if (!match) return;

    try {
      const response = await platformApi.getStorageDownloadUrl(decodeURIComponent(match[1]));
      if (!response.success || !response.data?.downloadUrl) {
        throw new Error('تعذر استخراج رابط التحميل الآمن.');
      }
      window.open(response.data.downloadUrl, '_blank', 'noopener,noreferrer');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر تحميل ملف التسليم.');
    }
  };

  const renderSubmissionAttachment = (fileAttachmentUrl: string) => {
    const isStorageLink = /^\/api\/v1\/storage\/download-url\/[^/?#]+$/.test(fileAttachmentUrl);

    return (
      <div className="flex items-center gap-2 text-emerald-300">
        <Paperclip className="w-3.5 h-3.5 flex-shrink-0" />
        {isStorageLink ? (
          <button
            type="button"
            onClick={() => handleSubmissionFileDownload(fileAttachmentUrl)}
            className="underline underline-offset-2 hover:text-emerald-200"
          >
            <Download className="mr-1 inline h-3.5 w-3.5" />
            تحميل ملف التسليم
          </button>
        ) : (
          <span className="truncate">{fileAttachmentUrl}</span>
        )}
      </div>
    );
  };

  const loadAssignmentDetail = async (id: string, listVersion = listRequest.current) => {
    if (!mounted.current) return;
    const request = ++detailRequest.current;
    if (selectedAssignmentId.current !== id) {
      setIsSubmitModalOpen(false);
      setSubText('');
      setSubStorageObj(null);
      setSubFile(null);
      setIsGradeModalOpen(false);
      setGradingSubmission(null);
    }
    selectedAssignmentId.current = id;
    setLoadError('');
    setSelectedAssignment(null);
    setDetailError('');
    setIsLoadingDetail(true);
    const isCurrent = () => mounted.current && request === detailRequest.current && listVersion === listRequest.current;
    try {
      const res = await platformApi.getAssignmentById(id);
      if (isCurrent()) setSelectedAssignment(res.data);
    } catch {
      if (isCurrent()) setDetailError('تعذر تحميل تفاصيل الواجب. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      if (isCurrent()) setIsLoadingDetail(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void loadData();
    return () => {
      mounted.current = false;
      listRequest.current++;
      detailRequest.current++;
    };
  }, [selectedCourseId]);

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutationInFlight.current) return;
    const courseId = newCourseId;
    if (!pendingCreatedAssignment && (
        !courses.some(course => course.id === courseId) || !newTitle.trim() ||
        !newMaxScore.trim() || !Number.isFinite(Number(newMaxScore)) || Number(newMaxScore) <= 0 ||
        !newDueDate || !Number.isFinite(Date.parse(newDueDate)))) {
      setActionError('اختر المقرر وأدخل عنوان الواجب ودرجة قصوى موجبة وموعد تسليم صحيح.');
      return;
    }
    if (!beginSave('create')) return;
    const isCurrent = captureSelection();

    let createdAssignment = pendingCreatedAssignment;
    try {
      if (!createdAssignment) {
        const response = await platformApi.createAssignment({
          courseId,
          title: newTitle.trim(),
          description: newDesc,
          maxScore: Number(newMaxScore),
          dueDate: newDueDate,
          attachments: [],
        });
        createdAssignment = response.data;
        if (isCurrent() && newAttachmentFile) {
          setPendingCreatedAssignment(createdAssignment);
        }
      }
    } catch {
      if (isCurrent()) setActionError('تعذر نشر الواجب. تحقق من الاتصال ثم أعد المحاولة.');
      finishSave();
      return;
    }

    try {
      if (newAttachmentFile) {
        const uploaded = await platformApi.uploadFileToStorage({
          file: newAttachmentFile,
          resourceType: 'assignment_attachment',
          resourceId: createdAssignment.id,
        });
        if (isCurrent()) {
          setNewAttachmentObj(uploaded);
          setRefreshAttachmentsTrigger(prev => prev + 1);
        }
      }
      if (!isCurrent()) return;
      setIsCreateOpen(false);
      setNewTitle('');
      setNewDesc('');
      setNewAttachmentFile(null);
      setNewAttachmentObj(null);
      setPendingCreatedAssignment(null);
      void loadData(createdAssignment.id);
    } catch {
      if (isCurrent()) {
        setActionError('تم إنشاء الواجب بنجاح، لكن تعذر رفع الملف المرفق. يمكنك إعادة المحاولة لرفع المرفق دون تكرار الواجب.');
      }
    } finally {
      finishSave();
    }
  };

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutationInFlight.current) return;
    if (!selectedAssignment || (!subText.trim() && !subStorageObj && !subFile)) {
      setActionError('يرجى كتابة نص الحل أو رفع ملف المرفق للتسليم.');
      return;
    }

    if (!beginSave('submit')) return;
    const isCurrent = captureSelection();
    try {
      let uploaded = subStorageObj;
      if (subFile && !uploaded) {
        uploaded = await platformApi.uploadFileToStorage({
          file: subFile,
          resourceType: 'assignment_submission',
          resourceId: selectedAssignment.id,
        });
        if (!isCurrent()) return;
        setSubStorageObj(uploaded);
      }
      const resolvedAttachment = uploaded
        ? `/api/v1/storage/download-url/${encodeURIComponent(uploaded.id)}`
        : '';
      await platformApi.submitAssignment(selectedAssignment.id, subText, resolvedAttachment);
      if (!isCurrent()) return;
      setIsSubmitModalOpen(false);
      setSubText('');
      setSubStorageObj(null);
      setSubFile(null);
      setRefreshAttachmentsTrigger((prev) => prev + 1);
      void loadData(selectedAssignment.id);
    } catch {
      if (isCurrent()) setActionError('تعذر تسليم الواجب. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      finishSave();
    }
  };

  const handleTeacherGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mutationInFlight.current) return;
    if (!gradingSubmission || !selectedAssignment || gradeScore === '' || !Number.isFinite(gradeScore) ||
        gradeScore < 0 || gradeScore > selectedAssignment.maxScore) {
      setActionError('أدخل درجة صحيحة بين صفر والدرجة القصوى للواجب.');
      return;
    }
    if (!beginSave('grade')) return;
    const isCurrent = captureSelection();
    try {
      await platformApi.gradeSubmission(gradingSubmission.id, gradeScore, gradeFeedback);
      if (!isCurrent()) return;
      setIsGradeModalOpen(false);
      setGradingSubmission(null);
      void loadData(selectedAssignment?.id || null);
    } catch {
      if (isCurrent()) setActionError('تعذر حفظ الدرجة. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      finishSave();
    }
  };

  // Upload widgets can finish after their original assignment view unmounts.
  const isCurrentSubmissionSelection = captureSelection();

  const isStaff = user?.role === 'ORG_ADMIN' || user?.role === 'TEACHER';
  const isStudent = user?.role === 'STUDENT';

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">الواجبات والتكليفات الأكاديمية</h2>
          <p className="text-xs sm:text-sm text-slate-400">
            إدارة المهام المدرسية، تسليمات الطلاب، والرصد الآلي للدرجات والتقييمات.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={selectedCourseId}
            onChange={(e) => handleCourseChange(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="">كافة المقررات</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>

          {isStaff && (
            <button
              onClick={() => {
                if (mutationInFlight.current && savingSelection.current?.()) return;
                setActionError('');
                setPendingCreatedAssignment(null);
                setNewAttachmentFile(null);
                setNewAttachmentObj(null);
                setNewCourseId(selectedCourseId);
                setIsCreateOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              إنشاء واجب جديد
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          <span>{loadError}</span>
          <button type="button" onClick={() => void loadData()} className="rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-bold">
            إعادة تحميل الواجبات
          </button>
        </div>
      )}

      {/* Main Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Side: Assignments List */}
        <div className="lg:col-span-5 space-y-3" aria-busy={isLoading}>
          {isLoading && (
            <div role="status" className="rounded-3xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
              جاري تحميل الواجبات...
            </div>
          )}
          {assignments.map((asg) => {
            const isSelected = selectedAssignmentId.current === asg.id;
            return (
              <div
                key={asg.id}
                role="button"
                tabIndex={0}
                aria-label={`عرض تفاصيل الواجب: ${asg.title}`}
                aria-pressed={isSelected}
                onClick={() => void loadAssignmentDetail(asg.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    void loadAssignmentDetail(asg.id);
                  }
                }}
                className={`p-5 rounded-3xl border transition cursor-pointer space-y-3 ${
                  isSelected
                    ? 'bg-emerald-500/10 border-emerald-500/40'
                    : 'bg-slate-900/70 border-slate-800/80 hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <Badge variant="blue" size="sm">
                    {asg.maxScore} نقطة
                  </Badge>
                  <span className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    الموعد: {new Date(asg.dueDate).toLocaleDateString('ar-SA')}
                  </span>
                </div>

                <div>
                  <h4 className="font-bold text-sm text-slate-100">{asg.title}</h4>
                  <p className="text-xs text-slate-400 mt-1 line-clamp-2">{asg.description}</p>
                </div>

                {isStudent && (
                  <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs">
                    <span className="text-slate-400">حالة التسليم:</span>
                    {asg.mySubmission ? (
                      asg.mySubmission.score !== undefined ? (
                        <Badge variant="emerald" size="sm">
                          تم التقييم: {asg.mySubmission.score}/{asg.maxScore}
                        </Badge>
                      ) : (
                        <Badge variant="blue" size="sm">
                          تم التسليم (قيد المراجعة)
                        </Badge>
                      )
                    ) : (
                      <Badge variant="amber" size="sm">
                        بانتظار التسليم
                      </Badge>
                    )}
                  </div>
                )}

                {isStaff && (
                  <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                    <span>
                      التسليمات: <strong className="text-slate-200">{asg.submissionsCount || 0}</strong>
                    </span>
                    <span>
                      المصحح: <strong className="text-emerald-400">{asg.gradedCount || 0}</strong>
                    </span>
                  </div>
                )}
              </div>
            );
          })}

          {!isLoading && !loadError && assignments.length === 0 && (
            <div className="p-8 text-center bg-slate-900/40 border border-slate-800 rounded-3xl text-xs text-slate-500">
              لا توجد واجبات منشورة حالياً
            </div>
          )}
        </div>

        {/* Right Side: Assignment Details, Submissions, or Student Actions */}
        <div className="lg:col-span-7">
          {isLoadingDetail ? (
            <div role="status" className="rounded-3xl border border-slate-800 bg-slate-900/40 p-12 text-center text-sm text-slate-400">
              جاري تحميل تفاصيل الواجب...
            </div>
          ) : detailError ? (
            <div role="alert" className="space-y-3 rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
              <p>{detailError}</p>
              <button type="button" onClick={() => {
                if (selectedAssignmentId.current) void loadAssignmentDetail(selectedAssignmentId.current);
              }} className="rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-bold">
                إعادة تحميل التفاصيل
              </button>
            </div>
          ) : selectedAssignment ? (
            <div className="p-6 sm:p-8 rounded-3xl bg-slate-900/80 border border-slate-800 backdrop-blur-xl space-y-6 shadow-2xl">
              <div className="border-b border-slate-800 pb-4 space-y-2">
                <div className="flex items-center justify-between">
                  <Badge variant="emerald">تفاصيل التكليف</Badge>
                  <span className="text-xs text-slate-400 font-mono">الدرجة القصوى: {selectedAssignment.maxScore}</span>
                </div>
                <h3 className="text-lg font-bold text-white">{selectedAssignment.title}</h3>
                <p className="text-xs text-slate-300 whitespace-pre-wrap">{selectedAssignment.description}</p>
                
                {/* Assignment Attachments Viewer */}
                <AttachmentViewer
                  resourceType="assignment_attachment"
                  resourceId={selectedAssignment.id}
                  title="مرفقات وأوراق عمل التكليف"
                  refreshTrigger={refreshAttachmentsTrigger}
                />
              </div>

              {/* Student View: My Submission Card or Submit Button */}
              {isStudent && (
                <div className="space-y-4">
                  {selectedAssignment.mySubmission ? (
                    <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                          <CheckCircle className="w-4 h-4 text-emerald-400" />
                          إجابتك المسلّمة
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono">
                          {new Date(selectedAssignment.mySubmission.submittedAt).toLocaleString('ar-SA')}
                        </span>
                      </div>

                      {selectedAssignment.mySubmission.submissionText && (
                        <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800/80 text-xs text-slate-200">
                          {selectedAssignment.mySubmission.submissionText}
                        </div>
                      )}

                      {selectedAssignment.mySubmission.fileAttachmentUrl && (
                        <div className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-emerald-300">
                          {renderSubmissionAttachment(selectedAssignment.mySubmission.fileAttachmentUrl)}
                        </div>
                      )}

                      {selectedAssignment.mySubmission.score !== undefined && (
                        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 space-y-1 text-xs">
                          <div className="flex items-center justify-between font-bold text-emerald-300">
                            <span>الدرجة المرصودة:</span>
                            <span>{selectedAssignment.mySubmission.score} / {selectedAssignment.maxScore}</span>
                          </div>
                          {selectedAssignment.mySubmission.teacherFeedback && (
                            <p className="text-slate-300 text-[11px] mt-1">
                              ملاحظات المعلم: {selectedAssignment.mySubmission.teacherFeedback}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-6 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center space-y-3">
                      <Clock className="w-8 h-8 text-amber-400 mx-auto" />
                      <div>
                        <span className="font-bold text-sm text-slate-100 block">لم تقم بتسليم هذا الواجب بعد</span>
                        <span className="text-xs text-slate-400">ينتهي موعد التسليم في {new Date(selectedAssignment.dueDate).toLocaleDateString('ar-SA')}</span>
                      </div>
                      <button
                        onClick={() => {
                          if (mutationInFlight.current && savingSelection.current?.()) return;
                          setActionError('');
                          setIsSubmitModalOpen(true);
                        }}
                        className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-amber-500/20 inline-flex items-center gap-2"
                      >
                        <Upload className="w-4 h-4" />
                        تسليم الواجب الآن
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Teacher View: Submissions List */}
              {isStaff && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      تسليمات الطلاب ({selectedAssignment.submissions?.length || 0})
                    </h4>
                  </div>

                  <div className="space-y-2.5">
                    {selectedAssignment.submissions && selectedAssignment.submissions.length > 0 ? (
                      selectedAssignment.submissions.map((sub) => (
                        <div
                          key={sub.id}
                          className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-1 overflow-hidden">
                            <span className="font-bold text-slate-100 block">{sub.studentName || 'طالب'}</span>
                            {sub.submissionText && <p className="text-slate-400 line-clamp-1 text-[11px]">{sub.submissionText}</p>}
                            {sub.fileAttachmentUrl && (
                              <div className="flex items-center gap-1 text-[10px] text-emerald-400">
                                {renderSubmissionAttachment(sub.fileAttachmentUrl)}
                              </div>
                            )}
                            <span className="text-[10px] text-slate-500 font-mono block">
                              تم التسليم: {new Date(sub.submittedAt).toLocaleTimeString('ar-SA')}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            {sub.score !== undefined ? (
                              <Badge variant="emerald">
                                {sub.score} / {selectedAssignment.maxScore}
                              </Badge>
                            ) : (
                              <Badge variant="amber">بانتظار الرصد</Badge>
                            )}

                            <button
                              onClick={() => {
                                if (mutationInFlight.current && savingSelection.current?.()) return;
                                setActionError('');
                                setGradingSubmission(sub);
                                setGradeScore(sub.score ?? selectedAssignment.maxScore);
                                setGradeFeedback(sub.teacherFeedback || '');
                                setIsGradeModalOpen(true);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold transition flex items-center gap-1"
                            >
                              <Award className="w-3.5 h-3.5 text-emerald-400" />
                              تقييم
                            </button>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-500 text-center py-6">لم يقم أي طالب بالتسليم حتى الآن</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-16 text-center bg-slate-900/40 border border-slate-800 rounded-3xl space-y-2">
              <ClipboardCheck className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-400">اختر تكليفاً لعرض تفاصيله وتسليماته</p>
            </div>
          )}
        </div>
      </div>

      {/* Create Assignment Modal */}
      <Modal isOpen={isCreateOpen} isBusy={isSaving} onClose={() => closeWriteModal(setIsCreateOpen)} title="إنشاء تكليف / واجب دراسي جديد">
        <form onSubmit={handleCreateAssignment} className="space-y-4 text-sm" aria-busy={isSaving}>
          {actionError && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{actionError}</div>}
          <fieldset disabled={isSaving} onDropCapture={blockPendingDrop} onDragOverCapture={blockPendingDrop} className="space-y-4 min-w-0">
          <div>
            <label htmlFor="assignment-course" className="block text-xs font-semibold text-slate-300 mb-1">مقرر الواجب:</label>
            <select id="assignment-course" aria-label="مقرر الواجب" required value={newCourseId}
              onChange={(e) => setNewCourseId(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none">
              <option value="">اختر المقرر</option>
              {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">عنوان الواجب:</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="مثال: واجب الوحدة الأولى في الجبر الخطي"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">الدرجة القصوى:</label>
              <input
                type="number"
                required
                value={newMaxScore}
                onChange={(e) => setNewMaxScore(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">آخر موعد للتسليم (Due Date):</label>
              <input
                type="datetime-local"
                required
                value={newDueDate}
                onChange={(e) => setNewDueDate(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">تفاصيل التكليف والتعليمات:</label>
            <textarea
              rows={3}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="اكتب تعليمات الحل والمسائل المطلوبة..."
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none text-xs"
            />
          </div>

          {/* Teacher File Upload Zone */}
          <FileUploadZone
            resourceType="assignment_attachment"
            resourceId={pendingCreatedAssignment?.id || ''}
            deferUpload={true}
            selectedFile={newAttachmentFile}
            onFileSelect={(file) => setNewAttachmentFile(file)}
            onUploadSuccess={(storageObj) => setNewAttachmentObj(storageObj)}
            onRemove={() => {
              setNewAttachmentFile(null);
              setNewAttachmentObj(null);
            }}
            initialStorageObject={newAttachmentObj}
            label="مرفق ورقة العمل أو ملف الأسئلة (اختياري):"
            helpText="PDF، Word، أو صور حتى 50 ميجابايت"
          />

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => {
                const createdId = pendingCreatedAssignment?.id;
                setPendingCreatedAssignment(null);
                setNewAttachmentFile(null);
                setNewAttachmentObj(null);
                closeWriteModal(setIsCreateOpen);
                if (createdId) void loadData(createdId);
              }}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {isSaving ? 'جارٍ نشر التكليف...' : pendingCreatedAssignment ? 'إعادة رفع المرفق' : 'نشر التكليف'}
            </button>
          </div>
          </fieldset>
        </form>
      </Modal>

      {/* Student Submit Modal */}
      <Modal isOpen={isSubmitModalOpen} isBusy={isSaving} onClose={() => closeWriteModal(setIsSubmitModalOpen)} title="تسليم الواجب الدراسي">
        <form onSubmit={handleStudentSubmit} className="space-y-4 text-sm" aria-busy={isSaving}>
          {actionError && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{actionError}</div>}
          <fieldset disabled={isSaving} onDropCapture={blockPendingDrop} onDragOverCapture={blockPendingDrop} className="space-y-4 min-w-0">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">إجابتك / الحل النصي (اختياري إذا أرفقت ملفاً):</label>
            <textarea
              rows={4}
              value={subText}
              onChange={(e) => setSubText(e.target.value)}
              placeholder="اكتب خطوات الحل أو ملخص الإجابة هنا..."
              className="w-full p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none text-xs"
            />
          </div>

          {/* Student Solution File Upload Zone */}
          <FileUploadZone
            resourceType="assignment_submission"
            resourceId={selectedAssignment?.id || 'submission'}
            deferUpload
            selectedFile={subFile}
            onFileSelect={(file) => {
              if (!isCurrentSubmissionSelection()) return;
              setSubFile(file);
              setSubStorageObj(null);
            }}
            onUploadSuccess={(storageObj) => {
              if (isCurrentSubmissionSelection()) setSubStorageObj(storageObj);
            }}
            onRemove={() => {
              if (isCurrentSubmissionSelection()) {
                setSubStorageObj(null);
                setSubFile(null);
              }
            }}
            initialStorageObject={subStorageObj}
            label="رفع ملف الحل أو صورة الواجب (PDF / Word / صورة):"
            helpText="سيتم رفع الملف وربطه بإجابتك عند تأكيد التسليم"
          />

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => closeWriteModal(setIsSubmitModalOpen)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              {isSaving ? 'جارٍ التسليم...' : 'تأكيد التسليم'}
            </button>
          </div>
          </fieldset>
        </form>
      </Modal>

      {/* Teacher Grade Modal */}
      <Modal
        isOpen={isGradeModalOpen}
        isBusy={isSaving} onClose={() => closeWriteModal(setIsGradeModalOpen)}
        title={`تقييم تسليم الطالب: ${gradingSubmission?.studentName || ''}`}
      >
        <form onSubmit={handleTeacherGrade} className="space-y-4 text-sm" aria-busy={isSaving}>
          {actionError && <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{actionError}</div>}
          <fieldset disabled={isSaving} onDropCapture={blockPendingDrop} onDragOverCapture={blockPendingDrop} className="space-y-4 min-w-0">
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-2">
            <div>
              <span className="font-bold block text-slate-200 mb-1">إجابة الطالب:</span>
              <p className="whitespace-pre-wrap">{gradingSubmission?.submissionText || 'لا يوجد نص مكتوب (تسليم بملف مرفق)'}</p>
            </div>

            {gradingSubmission?.fileAttachmentUrl && (
              <div className="pt-2 border-t border-slate-900 flex items-center gap-2 text-emerald-400">
                <span>ملف الحل المرفق:</span>
                {renderSubmissionAttachment(gradingSubmission.fileAttachmentUrl)}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              الدرجة المستحقة (من {selectedAssignment?.maxScore}):
            </label>
            <input
              type="number"
              step="0.5"
              min="0"
              max={selectedAssignment?.maxScore || 100}
              required
              value={gradeScore}
              onChange={(e) => setGradeScore(e.target.value === '' ? '' : Number(e.target.value))}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 font-bold focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">ملاحظات وتغذية راجعة للطالب:</label>
            <textarea
              rows={3}
              value={gradeFeedback}
              onChange={(e) => setGradeFeedback(e.target.value)}
              placeholder="أحسنت، إجابة ممتازة وخطوات دقيقة..."
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:border-emerald-500 focus:outline-none text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3">
            <button
              type="button"
              onClick={() => closeWriteModal(setIsGradeModalOpen)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              {isSaving ? 'جارٍ حفظ الدرجة...' : 'حفظ ورصد الدرجة'}
            </button>
          </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
};
