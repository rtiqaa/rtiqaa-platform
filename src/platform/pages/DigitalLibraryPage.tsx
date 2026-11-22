import {
  renderLibraryHeader,
  renderLibraryFeedback,
  renderLibraryMetadataError,
  renderLibraryInitialResourceError,
  renderLibraryStatsLoading,
  renderLibraryStatsError,
  renderLibraryStats,
  renderLibraryTabs,
} from './library/LibraryOverview';
import { renderLibraryExplore } from './library/LibraryExplore';
import { renderLibraryUploads } from './library/LibraryUploads';
import { renderLibraryUnits } from './library/LibraryUnits';
import { renderLibraryAnalytics } from './library/LibraryAnalytics';
import { renderLibraryPreview } from './library/LibraryPreviewDialog';
import { renderLibraryResourceEditor } from './library/LibraryResourceEditor';
import { renderLibraryUnitEditor } from './library/LibraryUnitEditor';

import React, { useState, useEffect, useRef } from 'react';
import { platformApi } from '../services/api';
import {
  LibraryResource,
  LibraryResourceType,
  LibraryStats,
  CurriculumUnit,
  Lesson,
  Course,
  Subject,
  GradeLevel,
  Term,
  ResourceActivityAction,
} from '../types';
import { usePlatformAuth } from '../context/PlatformAuthContext';

import { BookOpen, FileText, Video, Presentation, FileSpreadsheet, Sparkles } from 'lucide-react';

import { PlatformPage } from '../types';

interface DigitalLibraryPageProps {
  initialResourceId?: string;
  onNavigate?: (page: PlatformPage, detail?: { subPage?: string; id?: string }) => void;
}

const withoutRecordKey = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  if (!(key in record)) return record;
  const remaining = { ...record };
  delete remaining[key];
  return remaining;
};

const nextCourseRequestId = (requestIds: Map<string, number>, courseId: string): number => {
  const requestId = (requestIds.get(courseId) ?? 0) + 1;
  requestIds.set(courseId, requestId);
  return requestId;
};

const textOrEmpty = (value: string | undefined) => value || '';
const textOrNull = (value: string) => value || null;

const applyMetadataResult = <T,>(
  result: PromiseSettledResult<{ data?: T[] }>,
  setData: (data: T[]) => void,
  failures: string[],
  label: string,
  errorLabel: string,
) => {
  if (result.status === 'fulfilled') {
    setData(result.value.data || []);
  } else {
    console.error(errorLabel, result.reason);
    failures.push(label);
  }
};

const useDigitalLibraryPageModel = ({ initialResourceId, onNavigate }: DigitalLibraryPageProps) => {
  const { user } = usePlatformAuth();

  const resourcesRequestId = useRef(0);
  const recordedPreviewNavigation = useRef<string | null>(null);
  const unitRequestIds = useRef(new Map<string, number>());
  const lessonRequestIds = useRef(new Map<string, number>());
  const [resources, setResources] = useState<LibraryResource[]>([]);
  const [myResources, setMyResources] = useState<LibraryResource[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [gradeLevels, setGradeLevels] = useState<GradeLevel[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [units, setUnits] = useState<CurriculumUnit[]>([]);
  const [lessons, setLessons] = useState<Lesson[]>([]);

  // Filtering & Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');
  const [selectedGrade, setSelectedGrade] = useState<string>('ALL');
  const [selectedTerm, setSelectedTerm] = useState<string>('ALL');
  const [selectedCourse, setSelectedCourse] = useState<string>('ALL');
  const [selectedUnit, setSelectedUnit] = useState<string>('ALL');
  const [selectedLesson, setSelectedLesson] = useState<string>('ALL');

  // Loading & View state
  const [isLoading, setIsLoading] = useState(true);
  const [resourcesError, setResourcesError] = useState<string | null>(null);
  const [myResourcesLoading, setMyResourcesLoading] = useState(false);
  const [myResourcesError, setMyResourcesError] = useState<string | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [unitsError, setUnitsError] = useState<string | null>(null);
  const [courseUnitsLoading, setCourseUnitsLoading] = useState<Record<string, boolean>>({});
  const [courseUnitsErrors, setCourseUnitsErrors] = useState<Record<string, string>>({});
  const [lessonsLoading, setLessonsLoading] = useState<Record<string, boolean>>({});
  const [lessonsErrors, setLessonsErrors] = useState<Record<string, string>>({});
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [initialResourceError, setInitialResourceError] = useState<string | null>(null);
  const [previewResource, setPreviewResource] = useState<LibraryResource | null>(null);
  const [activeTab, setActiveTab] = useState<'EXPLORE' | 'CURRICULUM_UNITS' | 'MY_UPLOADS' | 'ANALYTICS'>('EXPLORE');

  // Add / Edit Resource Modal
  const [isAddResourceModalOpen, setIsAddResourceModalOpen] = useState(false);
  const [editingResource, setEditingResource] = useState<LibraryResource | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newType, setNewType] = useState<LibraryResourceType>('DOCUMENT');
  const [newFormat, setNewFormat] = useState('pdf');
  const [newExternalUrl, setNewExternalUrl] = useState('');
  const [newSubjectId, setNewSubjectId] = useState('');
  const [newGradeLevelId, setNewGradeLevelId] = useState('');
  const [newCourseId, setNewCourseId] = useState('');
  const [newUnitId, setNewUnitId] = useState('');
  const [newLessonId, setNewLessonId] = useState('');
  const [newVisibility, setNewVisibility] = useState<'PUBLIC_SCHOOL' | 'COURSE_STUDENTS' | 'TEACHERS_ONLY' | 'PRIVATE'>(
    'PUBLIC_SCHOOL',
  );
  const [newStatus, setNewStatus] = useState<'PUBLISHED' | 'DRAFT' | 'ARCHIVED'>('PUBLISHED');
  const [removeExistingFile, setRemoveExistingFile] = useState(false);
  const [newTags, setNewTags] = useState('');
  const [isGeneratingAISummary, setIsGeneratingAISummary] = useState(false);
  const [newAiSummary, setNewAiSummary] = useState('');
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Unit Manager Modal
  const [isAddUnitModalOpen, setIsAddUnitModalOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<CurriculumUnit | null>(null);
  const [unitCourseId, setUnitCourseId] = useState('');
  const [unitTitle, setUnitTitle] = useState('');
  const [unitDescription, setUnitDescription] = useState('');

  const canManage = user?.role === 'ORG_ADMIN' || user?.role === 'SUPER_ADMIN' || user?.role === 'TEACHER';
  const canManageResource = (res: LibraryResource) => {
    if (!canManage || !user) return false;
    if (user.role === 'ORG_ADMIN' || user.role === 'SUPER_ADMIN') return true;
    return res.uploadedBy === user.id;
  };

  const finishLessonsLoading = (courseId: string, requestId: number) => {
    if (requestId === lessonRequestIds.current.get(courseId)) {
      setLessonsLoading((current) => ({ ...current, [courseId]: false }));
    }
  };

  const loadLessonsForCourse = async (courseId: string) => {
    const requestId = nextCourseRequestId(lessonRequestIds.current, courseId);
    setLessonsLoading((current) => ({ ...current, [courseId]: true }));
    setLessonsErrors((current) => withoutRecordKey(current, courseId));
    try {
      const res = await platformApi.getLessons(courseId);
      if (requestId !== lessonRequestIds.current.get(courseId)) return;
      setLessons((current) => [...current.filter((lesson) => lesson.courseId !== courseId), ...(res.data || [])]);
    } catch (e) {
      if (requestId !== lessonRequestIds.current.get(courseId)) return;
      console.error('Error loading lessons for course', e);
      setLessonsErrors((current) => ({ ...current, [courseId]: 'تعذر تحميل دروس هذا المقرر.' }));
    } finally {
      finishLessonsLoading(courseId, requestId);
    }
  };

  const updateCourseUnits = (courseId: string, courseUnits: CurriculumUnit[] | undefined) => {
    if (courseUnits) setUnits((current) => [...current.filter((unit) => unit.courseId !== courseId), ...courseUnits]);
  };

  const finishCourseUnitsLoading = (courseId: string, requestId: number) => {
    if (requestId === unitRequestIds.current.get(courseId)) {
      setCourseUnitsLoading((current) => ({ ...current, [courseId]: false }));
    }
  };

  const loadUnitsForCourse = async (courseId: string) => {
    const requestId = nextCourseRequestId(unitRequestIds.current, courseId);
    setCourseUnitsLoading((current) => ({ ...current, [courseId]: true }));
    setCourseUnitsErrors((current) => withoutRecordKey(current, courseId));
    try {
      const res = await platformApi.getUnitsByCourse(courseId);
      if (requestId !== unitRequestIds.current.get(courseId)) return;
      updateCourseUnits(courseId, res.units);
    } catch (e) {
      if (requestId !== unitRequestIds.current.get(courseId)) return;
      console.error('Error loading units for course', e);
      setCourseUnitsErrors((current) => ({ ...current, [courseId]: 'تعذر تحميل وحدات هذا المقرر.' }));
    } finally {
      finishCourseUnitsLoading(courseId, requestId);
    }
  };

  const loadAllUnits = async () => {
    setUnitsLoading(true);
    setUnitsError(null);
    try {
      const res = await platformApi.getLibraryUnits();
      setUnits(res.units || []);
    } catch (e) {
      console.error('Error loading library units', e);
      setUnitsError('تعذر تحميل الوحدات الدراسية. يرجى المحاولة مرة أخرى.');
    } finally {
      setUnitsLoading(false);
    }
  };

  const loadStats = async () => {
    setStatsLoading(true);
    setStatsError(null);
    try {
      const res = await platformApi.getLibraryStats();
      setStats(res.stats);
    } catch (e) {
      console.error('Error loading library analytics', e);
      setStatsError('تعذر تحميل تحليلات المكتبة. يرجى المحاولة مرة أخرى.');
    } finally {
      setStatsLoading(false);
    }
  };

  const loadInitialData = async () => {
    setMetadataLoading(true);
    setMetadataError(null);
    try {
      const [coursesResult, subjectsResult, gradesResult, termsResult] = await Promise.allSettled([
        platformApi.getCourses(),
        platformApi.getSubjects(),
        platformApi.getGradeLevels(),
        platformApi.getTerms(),
      ]);
      const failures: string[] = [];
      applyMetadataResult(coursesResult, setCourses, failures, 'المقررات', 'Error loading library courses');
      applyMetadataResult(subjectsResult, setSubjects, failures, 'المواد', 'Error loading library subjects');
      applyMetadataResult(gradesResult, setGradeLevels, failures, 'الصفوف', 'Error loading library grade levels');
      applyMetadataResult(termsResult, setTerms, failures, 'الفصول الدراسية', 'Error loading library academic terms');
      if (failures.length) setMetadataError(`تعذر تحميل بيانات ${failures.join(' و')}. أعد المحاولة لاحقًا.`);
      if (canManage) await loadStats();
    } finally {
      setMetadataLoading(false);
    }
  };

  const buildSelectedResourceFilter = () => {
    const filter: {
      resourceType?: string;
      subjectId?: string;
      gradeLevelId?: string;
      termId?: string;
      courseId?: string;
      unitId?: string;
      lessonId?: string;
      search?: string;
    } = {};
    const addSelection = (key: keyof typeof filter, value: string) => {
      if (value !== 'ALL') filter[key] = value;
    };
    addSelection('resourceType', selectedType);
    addSelection('subjectId', selectedSubject);
    addSelection('gradeLevelId', selectedGrade);
    addSelection('termId', selectedTerm);
    addSelection('courseId', selectedCourse);
    addSelection('unitId', selectedUnit);
    addSelection('lessonId', selectedLesson);
    if (searchQuery.trim()) filter.search = searchQuery.trim();
    return filter;
  };

  const finishResourcesLoading = (requestId: number) => {
    if (requestId === resourcesRequestId.current) setIsLoading(false);
  };

  const loadResources = async () => {
    const requestId = ++resourcesRequestId.current;
    setIsLoading(true);
    setResourcesError(null);
    try {
      const res = await platformApi.getLibraryResources(buildSelectedResourceFilter());
      if (requestId !== resourcesRequestId.current) return;
      setResources(res.resources || []);
    } catch (e) {
      if (requestId !== resourcesRequestId.current) return;
      console.error('Error loading library resources', e);
      setResourcesError('تعذر تحميل موارد المكتبة. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      finishResourcesLoading(requestId);
    }
  };

  const loadMyResources = async () => {
    setMyResourcesLoading(true);
    setMyResourcesError(null);
    try {
      const res = await platformApi.getLibraryResources({ mine: true });
      setMyResources(res.resources || []);
    } catch (e) {
      console.error('Error loading current user library resources', e);
      setMyResourcesError('تعذر تحميل مواردك المرفوعة. يرجى المحاولة مرة أخرى.');
    } finally {
      setMyResourcesLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    loadResources();
    return () => {
      resourcesRequestId.current += 1;
    };
  }, [selectedType, selectedSubject, selectedGrade, selectedTerm, selectedCourse, selectedUnit, selectedLesson, searchQuery]);

  useEffect(() => {
    if (activeTab === 'MY_UPLOADS') loadMyResources();
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'CURRICULUM_UNITS') loadAllUnits();
  }, [activeTab]);

  useEffect(() => {
    if (newCourseId) {
      loadUnitsForCourse(newCourseId);
      loadLessonsForCourse(newCourseId);
    }
  }, [newCourseId]);

  useEffect(() => {
    if (selectedCourse !== 'ALL') {
      loadUnitsForCourse(selectedCourse);
      loadLessonsForCourse(selectedCourse);
    }
  }, [selectedCourse]);

  const handleRecordActivity = async (resource: LibraryResource, action: ResourceActivityAction) => {
    try {
      const res = await platformApi.recordResourceActivity(resource.id, action, {
        courseId: resource.courseId,
        lessonId: resource.lessonId,
      });
      if (res.resource) {
        setResources((prev) => prev.map((r) => (r.id === res.resource.id ? res.resource : r)));
        if (previewResource?.id === res.resource.id) {
          setPreviewResource(res.resource);
        }
      }
    } catch (e) {
      console.error('Activity record error', e);
    }
  };

  const handleDownloadResource = async (resource: LibraryResource) => {
    if (!resource.storageObjectId) return;
    try {
      const result = await platformApi.getStorageDownloadUrl(resource.storageObjectId, resource.title);
      if (!result.success || !result.data?.downloadUrl) throw new Error('تعذر إنشاء رابط آمن للملف.');
      window.open(result.data.downloadUrl, '_blank', 'noopener,noreferrer');
      await handleRecordActivity(resource, 'DOWNLOADED');
    } catch (e) {
      console.error('Library file download failed', e);
      setFeedbackBanner({ type: 'error', message: e instanceof Error ? e.message : 'تعذر فتح الملف التعليمي.' });
    }
  };

  useEffect(() => {
    if (!initialResourceId) {
      setPreviewResource(null);
      setInitialResourceError(null);
      return;
    }

    let active = true;
    setInitialResourceError(null);
    platformApi
      .getLibraryResource(initialResourceId)
      .then((res) => {
        if (!active) return;
        if (!res.resource) {
          setInitialResourceError('تعذر فتح المورد المطلوب. قد لا يكون متاحًا لحسابك أو لم يعد موجودًا.');
          return;
        }
        setPreviewResource(res.resource);
        if (recordedPreviewNavigation.current === res.resource.id) {
          recordedPreviewNavigation.current = null;
        } else {
          void handleRecordActivity(res.resource, 'VIEWED');
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error('Error loading linked library resource', error);
        setInitialResourceError('تعذر فتح المورد المطلوب. قد لا يكون متاحًا لحسابك أو لم يعد موجودًا.');
      });
    return () => {
      active = false;
    };
  }, [initialResourceId]);

  const handleOpenPreview = (res: LibraryResource) => {
    setPreviewResource(res);
    if (onNavigate) recordedPreviewNavigation.current = res.id;
    void handleRecordActivity(res, 'VIEWED');
    if (onNavigate) {
      onNavigate('library', { subPage: 'resource', id: res.id });
    }
  };

  const handleClosePreview = () => {
    setPreviewResource(null);
    if (onNavigate) {
      onNavigate('library');
    }
  };

  const handleAIAssistSummary = async () => {
    if (!newTitle.trim()) {
      setFormError('يرجى كتابة عنوان المورد أولاً لتوليد الملخص والكلمات المفتاحية.');
      return;
    }
    setIsGeneratingAISummary(true);
    try {
      const prompt = `قم بصياغة ملخص تعليمي مركز واقتراح 4 وسوم دقيقة باللغة العربية للمورد التعليمي التالي:
العنوان: ${newTitle}
الوصف: ${newDescription || 'غير محدد'}
نوع المورد: ${newType}
الصيغة: ${newFormat}`;

      const res = await platformApi.aiTeacherAssistant({ prompt });
      if (res.success && res.data) {
        setNewAiSummary(res.data.text);
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'خطأ غير معروف';
      setFormError(`تعذر التوليد الذكي: ${message}`);
    } finally {
      setIsGeneratingAISummary(false);
    }
  };

  const requiredResourceFieldsError = () => {
    if (!newTitle.trim() || !newType || !newFormat.trim()) {
      return 'يرجى ملء الحقول الإلزامية (العنوان، النوع، الصيغة).';
    }
    return null;
  };

  const resourceFileError = () => {
    if (selectedFile && newExternalUrl.trim()) {
      return 'اختر ملفًا مرفوعًا أو رابطًا خارجيًا، وليس كليهما.';
    }
    return null;
  };

  const resourceCourseError = () => {
    if (newVisibility === 'COURSE_STUDENTS' && !newCourseId && !newUnitId) {
      return 'يجب ربط المورد بمقرر دراسي عند قصر ظهوره على طلاب المقرر.';
    }
    return null;
  };

  const resourceValidationError = () => requiredResourceFieldsError() || resourceFileError() || resourceCourseError();

  const uploadSelectedResourceFile = async () => {
    if (!selectedFile) return undefined;
    setUploadProgress(0);
    const upload = await platformApi.uploadFileToStorage({
      file: selectedFile,
      resourceType: 'curriculum_document',
      resourceId: editingResource?.id || `library_upload_${globalThis.crypto.randomUUID()}`,
      customMetadata: {
        purpose: 'library_resource',
        ...(newCourseId ? { courseId: newCourseId } : {}),
      },
      onProgress: setUploadProgress,
    });
    return upload.id;
  };

  const resourceExternalUrl = () =>
    selectedFile ? undefined : newExternalUrl.trim() || (editingResource ? '' : undefined);

  const resourceStorageId = (uploadedStorageObjectId: string | undefined) =>
    selectedFile ? uploadedStorageObjectId : removeExistingFile ? null : undefined;

  const resourceLinkFields = (uploadedStorageObjectId: string | undefined) => ({
    externalUrl: resourceExternalUrl(),
    storageObjectId: resourceStorageId(uploadedStorageObjectId),
    subjectId: textOrNull(newSubjectId),
    gradeLevelId: textOrNull(newGradeLevelId),
    courseId: textOrNull(newCourseId),
    unitId: textOrNull(newUnitId),
    lessonId: textOrNull(newLessonId),
  });

  const resourcePayload = (uploadedStorageObjectId: string | undefined) => ({
    title: newTitle.trim(),
    description: newDescription.trim() || null,
    resourceType: newType,
    format: newFormat.trim(),
    ...resourceLinkFields(uploadedStorageObjectId),
    visibility: newVisibility,
    status: newStatus,
    tags: newTags.split(/[,،]+/u).map((tag) => tag.trim()).filter(Boolean),
    aiSummary: newAiSummary || null,
  });

  const refreshAfterResourceSave = async () => {
    await Promise.all([loadResources(), ...(canManage ? [loadStats(), loadMyResources()] : [])]);
  };

  const showCleanupWarning = (wasEdit: boolean, res: Awaited<ReturnType<typeof platformApi.updateLibraryResource>>) => {
    if (wasEdit && 'cleanupWarning' in res && res.cleanupWarning) {
      setFeedbackBanner({ type: 'error', message: `تم تحديث بيانات المورد التعليمي بنجاح. ${res.cleanupWarning}` });
    }
  };

  const resetForm = () => {
    setNewTitle('');
    setNewDescription('');
    setNewType('DOCUMENT');
    setNewFormat('pdf');
    setNewExternalUrl('');
    setSelectedFile(null);
    setRemoveExistingFile(false);
    setNewSubjectId('');
    setNewGradeLevelId('');
    setNewCourseId('');
    setNewUnitId('');
    setNewLessonId('');
    setNewVisibility('PUBLIC_SCHOOL');
    setNewStatus('PUBLISHED');
    setNewTags('');
    setNewAiSummary('');
    setFormError(null);
    setEditingResource(null);
  };

  const onResourceSaved = async (res: Awaited<ReturnType<typeof platformApi.updateLibraryResource>>) => {
    if (!res.resource) return;
    setIsAddResourceModalOpen(false);
    const wasEdit = Boolean(editingResource);
    resetForm();
    setFeedbackBanner({
      type: 'success',
      message: wasEdit ? 'تم تحديث بيانات المورد التعليمي بنجاح.' : 'تم إضافة وحفظ المورد التعليمي بنجاح.',
    });
    await refreshAfterResourceSave();
    showCleanupWarning(wasEdit, res);
  };

  const reportResourceSaveFailure = async (error: unknown, uploadedStorageObjectId: string | undefined) => {
    let message = error instanceof Error ? error.message : 'خطأ غير معروف';
    if (uploadedStorageObjectId) {
      try {
        await platformApi.deleteStorageObject(uploadedStorageObjectId);
      } catch (cleanupError) {
        console.error('Failed to clean up an unlinked library upload', cleanupError);
        message += ' كما تعذر تنظيف الملف المرفوع غير المرتبط.';
      }
    }
    setFormError(`تعذر حفظ المورد: ${message}`);
  };

  const handleCreateResource = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const validationError = resourceValidationError();
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setIsSubmitting(true);
    let uploadedStorageObjectId: string | undefined;
    try {
      if (selectedFile) uploadedStorageObjectId = await uploadSelectedResourceFile();
      const payload = resourcePayload(uploadedStorageObjectId);
      const res = editingResource
        ? await platformApi.updateLibraryResource(editingResource.id, payload)
        : await platformApi.createLibraryResource(payload);
      await onResourceSaved(res);
    } catch (e) {
      await reportResourceSaveFailure(e, uploadedStorageObjectId);
    } finally {
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  const handleTogglePublishResource = async (resource: LibraryResource) => {
    const nextStatus = resource.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    try {
      const res = await platformApi.updateLibraryResource(resource.id, { status: nextStatus });
      if (res.resource) {
        setFeedbackBanner({
          type: 'success',
          message:
            nextStatus === 'PUBLISHED' ? 'تم نشر المورد التعليمي بنجاح.' : 'تم تحويل المورد إلى مسودة غير منشورة.',
        });
        if (previewResource?.id === resource.id) {
          setPreviewResource(res.resource);
        }
        await Promise.all([loadResources(), ...(canManage ? [loadStats(), loadMyResources()] : [])]);
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'تعذر تحديث حالة نشر المورد';
      setFeedbackBanner({ type: 'error', message });
    }
  };

  const setResourceAcademicFields = (resource: LibraryResource) => {
    setNewSubjectId(textOrEmpty(resource.subjectId));
    setNewGradeLevelId(textOrEmpty(resource.gradeLevelId));
    setNewCourseId(textOrEmpty(resource.courseId));
    setNewUnitId(textOrEmpty(resource.unitId));
    setNewLessonId(textOrEmpty(resource.lessonId));
  };

  const handleEditResource = (resource: LibraryResource) => {
    setEditingResource(resource);
    setNewTitle(resource.title);
    setNewDescription(textOrEmpty(resource.description));
    setNewType(resource.resourceType);
    setNewFormat(resource.format);
    setNewExternalUrl(textOrEmpty(resource.externalUrl));
    setResourceAcademicFields(resource);
    setNewVisibility(resource.visibility);
    setNewStatus(resource.status || 'PUBLISHED');
    setRemoveExistingFile(false);
    setNewTags((resource.tags || []).join('، '));
    setNewAiSummary(textOrEmpty(resource.aiSummary));
    setSelectedFile(null);
    setFormError(null);
    setIsAddResourceModalOpen(true);
  };

  const handleCreateUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!editingUnit && !unitCourseId) || !unitTitle.trim()) {
      setFeedbackBanner({ type: 'error', message: 'يرجى اختيار المقرر وكتابة عنوان الوحدة.' });
      return;
    }

    try {
      const res = editingUnit
        ? await platformApi.updateUnit(editingUnit.id, {
            title: unitTitle.trim(),
            description: unitDescription.trim() || undefined,
          })
        : await platformApi.createUnit({
            courseId: unitCourseId,
            title: unitTitle.trim(),
            description: unitDescription.trim() || undefined,
          });

      if (res.unit) {
        setIsAddUnitModalOpen(false);
        const targetCourseId = editingUnit ? editingUnit.courseId : unitCourseId;
        setEditingUnit(null);
        setUnitTitle('');
        setUnitDescription('');
        setFeedbackBanner({
          type: 'success',
          message: editingUnit ? 'تم تحديث الوحدة الدراسية بنجاح.' : 'تم إنشاء الوحدة الدراسية بنجاح.',
        });
        if (selectedCourse === targetCourseId || newCourseId === targetCourseId) {
          loadUnitsForCourse(targetCourseId);
        }
        if (activeTab === 'CURRICULUM_UNITS') loadAllUnits();
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'خطأ غير معروف';
      setFeedbackBanner({ type: 'error', message: `تعذر حفظ الوحدة: ${message}` });
    }
  };

  const handleEditUnit = (unit: CurriculumUnit) => {
    setEditingUnit(unit);
    setUnitCourseId(unit.courseId);
    setUnitTitle(unit.title);
    setUnitDescription(unit.description || '');
    setIsAddUnitModalOpen(true);
  };

  const handleDeleteUnit = async (unit: CurriculumUnit) => {
    if (!window.confirm('هل أنت متأكد من رغبتك في حذف هذه الوحدة الدراسية؟')) return;
    try {
      await platformApi.deleteUnit(unit.id);
      setUnits((prev) => prev.filter((u) => u.id !== unit.id));
      setFeedbackBanner({ type: 'success', message: 'تم حذف الوحدة الدراسية بنجاح.' });
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'خطأ غير معروف';
      setFeedbackBanner({ type: 'error', message: `تعذر حذف الوحدة: ${message}` });
    }
  };

  const handleDeleteResource = async (id: string) => {
    if (!window.confirm('هل أنت متأكد من رغبتك في حذف هذا المورد التعليمي؟')) return;
    try {
      const response = await platformApi.deleteLibraryResource(id);
      setResources((prev) => prev.filter((r) => r.id !== id));
      setMyResources((prev) => prev.filter((r) => r.id !== id));
      if (previewResource?.id === id) setPreviewResource(null);
      setFeedbackBanner(response.cleanupWarning
        ? { type: 'error', message: `تم حذف المورد التعليمي. ${response.cleanupWarning}` }
        : { type: 'success', message: 'تم حذف المورد التعليمي بنجاح.' });
      if (canManage) {
        await Promise.all([loadStats(), loadMyResources()]);
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'خطأ غير معروف';
      setFeedbackBanner({ type: 'error', message: `تعذر حذف المورد: ${message}` });
    }
  };

  const getTypeIcon = (type: LibraryResourceType) => {
    switch (type) {
      case 'DOCUMENT':
        return <FileText className="w-4 h-4 text-blue-400" />;
      case 'VIDEO':
        return <Video className="w-4 h-4 text-rose-400" />;
      case 'PRESENTATION':
        return <Presentation className="w-4 h-4 text-amber-400" />;
      case 'SPREADSHEET':
        return <FileSpreadsheet className="w-4 h-4 text-emerald-400" />;
      case 'INTERACTIVE':
        return <Sparkles className="w-4 h-4 text-purple-400" />;
      default:
        return <BookOpen className="w-4 h-4 text-cyan-400" />;
    }
  };

  const getTypeBadgeColor = (type: LibraryResourceType) => {
    switch (type) {
      case 'DOCUMENT':
        return 'blue';
      case 'VIDEO':
        return 'rose';
      case 'PRESENTATION':
        return 'amber';
      case 'SPREADSHEET':
        return 'emerald';
      case 'INTERACTIVE':
        return 'purple';
      default:
        return 'cyan';
    }
  };

  return {
    resources,
    myResources,
    stats,
    courses,
    subjects,
    gradeLevels,
    terms,
    units,
    lessons,
    searchQuery,
    setSearchQuery,
    selectedType,
    setSelectedType,
    selectedSubject,
    setSelectedSubject,
    selectedGrade,
    setSelectedGrade,
    selectedTerm,
    setSelectedTerm,
    selectedCourse,
    setSelectedCourse,
    selectedUnit,
    setSelectedUnit,
    selectedLesson,
    setSelectedLesson,
    isLoading,
    resourcesError,
    myResourcesLoading,
    myResourcesError,
    statsLoading,
    statsError,
    unitsLoading,
    unitsError,
    courseUnitsLoading,
    courseUnitsErrors,
    lessonsLoading,
    lessonsErrors,
    lessonsError: selectedCourse === 'ALL' ? null : lessonsErrors[selectedCourse] || null,
    metadataLoading,
    metadataError,
    initialResourceError,
    previewResource,
    setPreviewResource,
    activeTab,
    setActiveTab,
    isAddResourceModalOpen,
    setIsAddResourceModalOpen,
    editingResource,
    isSubmitting,
    uploadProgress,
    selectedFile,
    setSelectedFile,
    newTitle,
    setNewTitle,
    newDescription,
    setNewDescription,
    newType,
    setNewType,
    newFormat,
    setNewFormat,
    newExternalUrl,
    setNewExternalUrl,
    newSubjectId,
    setNewSubjectId,
    newGradeLevelId,
    setNewGradeLevelId,
    newCourseId,
    setNewCourseId,
    newUnitId,
    setNewUnitId,
    newLessonId,
    setNewLessonId,
    newVisibility,
    setNewVisibility,
    newStatus,
    setNewStatus,
    removeExistingFile,
    setRemoveExistingFile,
    newTags,
    setNewTags,
    isGeneratingAISummary,
    newAiSummary,
    feedbackBanner,
    setFeedbackBanner,
    formError,
    isAddUnitModalOpen,
    setIsAddUnitModalOpen,
    editingUnit,
    setEditingUnit,
    unitCourseId,
    setUnitCourseId,
    unitTitle,
    setUnitTitle,
    unitDescription,
    setUnitDescription,
    canManage,
    canManageResource,
    loadInitialData,
    loadAllUnits,
    loadUnitsForCourse,
    loadLessonsForCourse,
    loadStats,
    loadResources,
    loadMyResources,
    handleRecordActivity,
    handleDownloadResource,
    handleOpenPreview,
    handleClosePreview,
    handleAIAssistSummary,
    handleCreateResource,
    handleTogglePublishResource,
    handleEditResource,
    handleCreateUnit,
    handleEditUnit,
    handleDeleteUnit,
    handleDeleteResource,
    resetForm,
    getTypeIcon,
    getTypeBadgeColor,
  };
};

export type DigitalLibraryPageModel = ReturnType<typeof useDigitalLibraryPageModel>;

export const DigitalLibraryPage: React.FC<DigitalLibraryPageProps> = (props) => {
  const model = useDigitalLibraryPageModel(props);
  return (
    <div className="space-y-6">
      {renderLibraryHeader(model)}
      {renderLibraryFeedback(model)}
      {renderLibraryMetadataError(model)}
      {renderLibraryInitialResourceError(model)}
      {renderLibraryStatsLoading(model)}
      {renderLibraryStatsError(model)}
      {renderLibraryStats(model)}
      {renderLibraryTabs(model)}
      {renderLibraryExplore(model)}
      {renderLibraryUploads(model)}
      {renderLibraryUnits(model)}
      {renderLibraryAnalytics(model)}
      {renderLibraryPreview(model)}
      {renderLibraryResourceEditor(model)}
      {renderLibraryUnitEditor(model)}
    </div>
  );
};
