import express from 'express';
import { db } from '../db.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';
import { getStorageService } from '../storage/service.ts';
import {
  canViewLibraryResource,
  getLibraryViewerCourseIds,
  getLibraryViewerScope,
  hasLibraryResourceOwnershipOverride,
  pickLibraryResourceUpdates,
} from '../libraryResourceSecurity.ts';
import { libraryPersistence } from '../libraryPersistence.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { teacherCanAccessCourse } from '../rbacPersistence.ts';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import type {
  CurriculumUnit,
  LibraryResource,
  LibraryResourceType,
  LibraryResourceVisibility,
  LibraryResourceStatus,
  ResourceActivityAction,
} from '../types.ts';

export const libraryRouter = express.Router();

async function teacherCanManageCourse(orgId: string, teacherId: string, courseId: string): Promise<boolean> {
  if (process.env.NODE_ENV !== 'production' && !getPostgresPool()) {
    const course = db.getCourseById(courseId, orgId);
    if (!course) return false;
    if (course.teacherId === teacherId) return true;
    return db.getTeacherAssignments(orgId, { teacherId, courseId }).some((assignment) => assignment.status === 'ACTIVE');
  }
  return teacherCanAccessCourse(orgId, teacherId, courseId);
}

function withLibraryErrors(
  operation: string,
  handler: (req: PlatformRequest, res: express.Response) => Promise<unknown>,
): (req: PlatformRequest, res: express.Response) => void {
  return (req, res) => {
    void handler(req, res).catch((error: unknown) => {
      console.error(`[LibraryRoutes] ${operation} failed:`, error);
      if (!res.headersSent) {
        res.status(500).json({
          error: 'LIBRARY_OPERATION_FAILED',
          message: 'تعذر إكمال العملية على المكتبة التعليمية. يرجى المحاولة مرة أخرى.',
        });
      }
    });
  };
}

// ==========================================
// Curriculum Units Endpoints
// ==========================================

libraryRouter.get('/units', withLibraryErrors('List units', async (req, res) => {
  const orgId = req.organization!.id;
  const units = await libraryPersistence.listUnits(orgId);
  const user = req.user!;
  if (user.role === 'STUDENT' || user.role === 'PARENT') {
    const courseIds = await getLibraryViewerCourseIds(orgId, user);
    res.json({ success: true, units: units.filter((unit) => unit.isPublished && courseIds.has(unit.courseId)) });
    return;
  }
  if (user.role === 'TEACHER') {
    const teacherCourses = await academicPersistence.getCourses(orgId, user.id);
    const courseIds = new Set(teacherCourses.map((course) => course.id));
    res.json({ success: true, units: units.filter((unit) => courseIds.has(unit.courseId)) });
    return;
  }
  res.json({ success: true, units });
}));

// List units for a course
libraryRouter.get('/units/course/:courseId', withLibraryErrors('List course units', async (req, res) => {
  const orgId = req.organization!.id;
  const course = await academicPersistence.getCourseById(req.params.courseId, orgId);
  if (!course) {
    res.status(404).json({ error: 'COURSE_NOT_FOUND', message: 'المقرر الدراسي غير موجود' });
    return;
  }
  const user = req.user!;
  if (user.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, user.id, course.id))) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'غير مصرح بعرض وحدات هذا المقرر الدراسي' });
    return;
  }
  if (user.role === 'STUDENT' || user.role === 'PARENT') {
    const courseIds = await getLibraryViewerCourseIds(orgId, user);
    if (!courseIds.has(course.id)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'غير مصرح بعرض وحدات هذا المقرر الدراسي' });
      return;
    }
    const units = await libraryPersistence.listUnits(orgId, course.id);
    res.json({ success: true, units: units.filter((unit) => unit.isPublished) });
    return;
  }
  const units = await libraryPersistence.listUnits(orgId, course.id);
  res.json({ success: true, units });
}));

// Reorder curriculum units for a course
libraryRouter.put('/units/course/:courseId/order', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Reorder units', async (req, res) => {
  const orgId = req.organization!.id;
  const course = await academicPersistence.getCourseById(req.params.courseId, orgId);
  if (!course) {
    res.status(404).json({ error: 'COURSE_NOT_FOUND', message: 'المقرر الدراسي غير موجود' });
    return;
  }
  if (req.user!.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, req.user!.id, course.id))) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'غير مصرح بترتيب وحدات هذا المقرر الدراسي' });
    return;
  }
  const unitIds = (req.body as { unitIds?: unknown })?.unitIds;
  if (!Array.isArray(unitIds) || unitIds.some((id) => typeof id !== 'string') || unitIds.length > 500) {
    res.status(400).json({ error: 'INVALID_UNIT_ORDER', message: 'ترتيب الوحدات الدراسية غير صالح' });
    return;
  }
  const reordered = await libraryPersistence.reorderUnits(course.id, orgId, unitIds);
  if (!reordered) {
    res.status(409).json({ error: 'UNIT_ORDER_CHANGED', message: 'تغيّرت قائمة الوحدات؛ أعد تحميلها ثم حاول مجدداً' });
    return;
  }
  res.json({ success: true, units: reordered });
}));

// Get single unit details
libraryRouter.get('/units/:id', withLibraryErrors('Get unit', async (req, res) => {
  const orgId = req.organization!.id;
  const unit = await libraryPersistence.getUnit(req.params.id, orgId);
  if (!unit) {
    res.status(404).json({ error: 'الوحدة الدراسية غير موجودة' });
    return;
  }
  const user = req.user!;
  if (user.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, user.id, unit.courseId))) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'غير مصرح بعرض هذه الوحدة الدراسية' });
    return;
  }
  if (
    (user.role === 'STUDENT' || user.role === 'PARENT') &&
    (!unit.isPublished || !(await getLibraryViewerCourseIds(orgId, user)).has(unit.courseId))
  ) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'الوحدة الدراسية غير متاحة حالياً' });
    return;
  }
  res.json({ success: true, unit });
}));

// Create curriculum unit (Teacher or Admin)
libraryRouter.post('/units', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Create unit', async (req, res) => {
  const orgId = req.organization!.id;
  const { courseId } = req.body;
  const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body.description === 'string' ? req.body.description.trim() : undefined;
  const orderIndex = req.body.orderIndex;
  const isPublished = req.body.isPublished;

  if (typeof courseId !== 'string' || !title || title.length > 255) {
    res.status(400).json({ error: 'المقرر الدراسي وعنوان الوحدة مطلوبان' });
    return;
  }
  if (description && description.length > 10000) {
    res.status(400).json({ error: 'وصف الوحدة أطول من الحد المسموح' });
    return;
  }
  if (orderIndex !== undefined && (!Number.isInteger(orderIndex) || orderIndex < 1)) {
    res.status(400).json({ error: 'ترتيب الوحدة غير صالح' });
    return;
  }
  if (isPublished !== undefined && typeof isPublished !== 'boolean') {
    res.status(400).json({ error: 'حالة نشر الوحدة غير صالحة' });
    return;
  }
  if (!(await libraryPersistence.validateReferences(orgId, { courseId }))) {
    res.status(400).json({ error: 'المقرر الدراسي غير موجود في المؤسسة الحالية' });
    return;
  }
  if (req.user!.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, req.user!.id, courseId))) {
    res.status(403).json({ error: 'غير مصرح بإدارة وحدات هذا المقرر الدراسي' });
    return;
  }

  const existingUnits = await libraryPersistence.listUnits(orgId, courseId);
  const unit = await libraryPersistence.createUnit({
    organizationId: orgId,
    courseId,
    title,
    description: description || undefined,
    orderIndex: orderIndex ?? (existingUnits.length > 0 ? Math.max(...existingUnits.map((u) => u.orderIndex)) + 1 : 1),
    isPublished: isPublished !== false,
  });

  res.status(201).json({ success: true, unit });
}));

// Update curriculum unit
libraryRouter.put('/units/:id', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Update unit', async (req, res) => {
  const orgId = req.organization!.id;
  const existingUnit = await libraryPersistence.getUnit(req.params.id, orgId);
  if (!existingUnit) {
    res.status(404).json({ error: 'تعذر تعديل الوحدة الدراسية' });
    return;
  }
  if (req.user!.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, req.user!.id, existingUnit.courseId))) {
    res.status(403).json({ error: 'غير مصرح بتعديل وحدات هذا المقرر الدراسي' });
    return;
  }

  const { title, description, orderIndex, isPublished } = req.body;
  const updates: Pick<Partial<CurriculumUnit>, 'title' | 'description' | 'orderIndex' | 'isPublished'> = {};
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 255) {
      res.status(400).json({ error: 'عنوان الوحدة غير صالح' });
      return;
    }
    updates.title = title.trim();
  }
  if (description !== undefined) {
    if (typeof description !== 'string' || description.length > 10000) {
      res.status(400).json({ error: 'وصف الوحدة غير صالح' });
      return;
    }
    updates.description = description.trim() || undefined;
  }
  if (orderIndex !== undefined) {
    if (!Number.isInteger(orderIndex) || orderIndex < 1) {
      res.status(400).json({ error: 'ترتيب الوحدة غير صالح' });
      return;
    }
    updates.orderIndex = orderIndex;
  }
  if (isPublished !== undefined) {
    if (typeof isPublished !== 'boolean') {
      res.status(400).json({ error: 'حالة نشر الوحدة غير صالحة' });
      return;
    }
    updates.isPublished = isPublished;
  }

  const updated = await libraryPersistence.updateUnit(req.params.id, orgId, updates);

  if (!updated) {
    res.status(404).json({ error: 'تعذر تعديل الوحدة الدراسية' });
    return;
  }

  res.json({ success: true, unit: updated });
}));

// Delete curriculum unit
libraryRouter.delete('/units/:id', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Delete unit', async (req, res) => {
  const orgId = req.organization!.id;
  const existingUnit = await libraryPersistence.getUnit(req.params.id, orgId);
  if (!existingUnit) {
    res.status(404).json({ error: 'تعذر حذف الوحدة الدراسية' });
    return;
  }
  if (req.user!.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, req.user!.id, existingUnit.courseId))) {
    res.status(403).json({ error: 'غير مصرح بحذف وحدات هذا المقرر الدراسي' });
    return;
  }
  const success = await libraryPersistence.deleteUnit(req.params.id, orgId);
  if (!success) {
    res.status(404).json({ error: 'تعذر حذف الوحدة الدراسية' });
    return;
  }
  res.json({ success: true });
}));

// ==========================================
// Digital Library Resources Endpoints
// ==========================================

const RESOURCE_TYPES: LibraryResourceType[] = [
  'DOCUMENT',
  'PRESENTATION',
  'SPREADSHEET',
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'EXTERNAL_LINK',
  'INTERACTIVE',
];
const RESOURCE_VISIBILITIES: LibraryResourceVisibility[] = [
  'PUBLIC_SCHOOL',
  'COURSE_STUDENTS',
  'TEACHERS_ONLY',
  'PRIVATE',
];
const RESOURCE_STATUSES: LibraryResourceStatus[] = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];

function queryText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function hasInvalidReference(body: Record<string, unknown>): boolean {
  return ['subjectId', 'gradeLevelId', 'courseId', 'unitId', 'lessonId'].some((key) => {
    const value = body[key];
    return value !== undefined && value !== null && value !== '' && typeof value !== 'string';
  });
}

function isExternalUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeTags(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20 || !value.every((tag) => typeof tag === 'string')) return undefined;
  const tags = value.map((tag: string) => tag.trim()).filter(Boolean);
  if (tags.some((tag) => tag.length > 64)) return undefined;
  return Array.from(new Set(tags));
}

// Get library statistics (Staff only)
libraryRouter.get('/resources/stats', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Get resource stats', async (req, res) => {
  const stats = await libraryPersistence.getStats(req.organization!.id);
  res.json({ success: true, stats });
}));

// Query and filter library resources
libraryRouter.get('/resources', withLibraryErrors('List resources', async (req, res) => {
  const orgId = req.organization!.id;
  const user = req.user!;
  const mine = req.query.mine === 'true';
  if (mine && !['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN'].includes(user.role)) {
    res.status(403).json({ error: 'غير مصرح بعرض الموارد المرفوعة' });
    return;
  }
  const viewerScope = await getLibraryViewerScope(orgId, user);

  const resources = await libraryPersistence.listResources(orgId, {
    subjectId: queryText(req.query.subjectId),
    gradeLevelId: queryText(req.query.gradeLevelId),
    termId: queryText(req.query.termId),
    courseId: queryText(req.query.courseId),
    unitId: queryText(req.query.unitId),
    lessonId: queryText(req.query.lessonId),
    resourceType: queryText(req.query.resourceType) as LibraryResourceType | undefined,
    status: queryText(req.query.status) as LibraryResourceStatus | undefined,
    visibility: queryText(req.query.visibility) as LibraryResourceVisibility | undefined,
    search: queryText(req.query.search),
    role: user.role,
    userId: user.id,
    enrolledCourseIds: Array.from(viewerScope.enrolledCourseIds),
    enrolledGradeLevelIds: Array.from(viewerScope.enrolledGradeLevelIds),
    courseGradePairs: viewerScope.courseGradePairs,
    hasActiveEnrollment: viewerScope.hasActiveEnrollment,
    mine,
  });

  res.json({
    success: true,
    resources: resources.filter((resource) => canViewLibraryResource(resource, user, viewerScope)),
  });
}));

// Get single resource
libraryRouter.get('/resources/:id', withLibraryErrors('Get resource', async (req, res) => {
  const orgId = req.organization!.id;
  const user = req.user!;
  const resource = await libraryPersistence.getResource(req.params.id, orgId);
  if (!resource) {
    res.status(404).json({ error: 'المورد التعليمي غير موجود' });
    return;
  }

  const viewerScope = await getLibraryViewerScope(orgId, user);
  if (!canViewLibraryResource(resource, user, viewerScope)) {
    res.status(403).json({ error: 'غير مصرح بالوصول إلى هذا المورد' });
    return;
  }

  res.json({ success: true, resource });
}));

// Create new resource (Teachers / Admins)
libraryRouter.post('/resources', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Create resource', async (req, res) => {
  const orgId = req.organization!.id;
  const user = req.user!;
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : undefined;
  const resourceType = body.resourceType;
  const format = typeof body.format === 'string' ? body.format.trim() : '';
  const tags = normalizeTags(body.tags);
  const visibility = body.visibility ?? 'PUBLIC_SCHOOL';
  const status = body.status ?? 'PUBLISHED';
  const externalUrl = body.externalUrl;
  const storageObjectId = body.storageObjectId;
  const referenceFields = {
    subjectId: queryText(body.subjectId),
    gradeLevelId: queryText(body.gradeLevelId),
    courseId: queryText(body.courseId),
    unitId: queryText(body.unitId),
    lessonId: queryText(body.lessonId),
  };

  if (hasInvalidReference(body)) {
    res.status(400).json({ error: 'أحد المراجع المرتبطة بالمورد غير صالح' });
    return;
  }
  if (!title || title.length > 255 || !format || format.length > 64 || !RESOURCE_TYPES.includes(resourceType)) {
    res.status(400).json({ error: 'عنوان المورد ونوعه وصيغته حقول إلزامية وصالحة' });
    return;
  }
  if (description && description.length > 10000) {
    res.status(400).json({ error: 'وصف المورد أطول من الحد المسموح' });
    return;
  }
  if (!tags) {
    res.status(400).json({ error: 'قائمة الكلمات المفتاحية غير صالحة' });
    return;
  }
  if (!RESOURCE_VISIBILITIES.includes(visibility) || !RESOURCE_STATUSES.includes(status)) {
    res.status(400).json({ error: 'حالة النشر أو صلاحية الظهور غير صالحة' });
    return;
  }
  if (!referenceFields.courseId && referenceFields.unitId) {
    const unit = await libraryPersistence.getUnit(referenceFields.unitId, orgId);
    if (unit?.courseId) {
      referenceFields.courseId = unit.courseId;
    }
  }
  if (!referenceFields.courseId && referenceFields.lessonId) {
    const lessonCourseId = await libraryPersistence.getLessonCourseId(referenceFields.lessonId, orgId);
    if (lessonCourseId) {
      referenceFields.courseId = lessonCourseId;
    }
  }
  if (visibility === 'COURSE_STUDENTS' && !referenceFields.courseId) {
    res.status(400).json({ error: 'يجب ربط المورد بمقرر عند قصر ظهوره على طلابه' });
    return;
  }
  if (externalUrl !== undefined && externalUrl !== null && externalUrl !== '' && !isExternalUrl(externalUrl)) {
    res.status(400).json({ error: 'يجب إدخال رابط ويب صالح باستخدام HTTP أو HTTPS' });
    return;
  }
  if (storageObjectId !== undefined && storageObjectId !== null && typeof storageObjectId !== 'string') {
    res.status(400).json({ error: 'الملف المرفق غير صالح' });
    return;
  }
  if (storageObjectId && externalUrl) {
    res.status(400).json({ error: 'اختر ملفًا مرفوعًا أو رابطًا خارجيًا، وليس كليهما' });
    return;
  }
  if (body.aiSearchable !== undefined && typeof body.aiSearchable !== 'boolean') {
    res.status(400).json({ error: 'إعداد قابلية البحث غير صالح' });
    return;
  }
  if (body.aiSummary !== undefined && (typeof body.aiSummary !== 'string' || body.aiSummary.length > 10000)) {
    res.status(400).json({ error: 'ملخص المورد غير صالح' });
    return;
  }

  const referencesValid = await libraryPersistence.validateReferences(orgId, {
    ...referenceFields,
    storageObjectId: storageObjectId || undefined,
    uploadedBy: user.id,
  });
  if (!referencesValid) {
    res.status(400).json({ error: 'INVALID_RESOURCE_REFERENCE', message: 'أحد المراجع المرتبطة بالمورد غير صالح لهذه المؤسسة' });
    return;
  }
  if (referenceFields.courseId) {
    if (user.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, user.id, referenceFields.courseId))) {
      res.status(403).json({ error: 'غير مصرح بإضافة موارد لهذا المقرر الدراسي' });
      return;
    }
    if (!referenceFields.subjectId || !referenceFields.gradeLevelId) {
      const course = await academicPersistence.getCourseById(referenceFields.courseId, orgId);
      if (course) {
        if (!referenceFields.subjectId && course.subjectId) {
          referenceFields.subjectId = course.subjectId;
        }
        if (!referenceFields.gradeLevelId && course.classroomId) {
          const classrooms = await academicPersistence.getClassrooms(orgId);
          const classroom = classrooms.find((c) => c.id === course.classroomId);
          if (classroom?.gradeLevelId) {
            referenceFields.gradeLevelId = classroom.gradeLevelId;
          }
        }
      }
    }
  }
  const storageObject = storageObjectId
    ? await getStorageService().getMetadataPersisted(storageObjectId, orgId)
    : undefined;
  if (storageObjectId && (!storageObject || storageObject.uploadedBy !== user.id)) {
    res.status(400).json({ error: 'INVALID_RESOURCE_FILE', message: 'الملف غير مكتمل أو لا تملك صلاحية ربطه بهذا المورد' });
    return;
  }

  const { resource } = await libraryPersistence.createResourceWithActivity({
    organizationId: orgId,
    title,
    description: description || undefined,
    resourceType: resourceType as LibraryResourceType,
    format,
    ...referenceFields,
    storageObjectId: storageObjectId || undefined,
    externalUrl: typeof externalUrl === 'string' && externalUrl ? externalUrl : undefined,
    fileSize: storageObject?.sizeBytes ?? 0,
    fileType: storageObject?.contentType,
    tags,
    uploadedBy: user.id,
    authorName: user.fullName || 'معلم',
    visibility: visibility as LibraryResourceVisibility,
    status: status as LibraryResourceStatus,
    aiSearchable: body.aiSearchable !== false,
    aiSummary: typeof body.aiSummary === 'string' && body.aiSummary ? body.aiSummary : undefined,
  }, {
    userId: user.id,
    userRole: user.role,
    action: 'ATTACHED',
    courseId: referenceFields.courseId,
    lessonId: referenceFields.lessonId,
  });

  res.status(201).json({ success: true, resource });
}));

// Update resource
libraryRouter.put('/resources/:id', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Update resource', async (req, res) => {
  const orgId = req.organization!.id;
  const user = req.user!;
  const existing = await libraryPersistence.getResource(req.params.id, orgId);

  if (!existing) {
    res.status(404).json({ error: 'المورد التعليمي غير موجود' });
    return;
  }

  // Teacher can only edit their own resources unless admin, and must have course access if course-scoped
  if (user.role === 'TEACHER') {
    if (existing.uploadedBy !== user.id) {
      res.status(403).json({ error: 'غير مصرح بتعديل هذا المورد' });
      return;
    }
    if (existing.courseId && !(await teacherCanManageCourse(orgId, user.id, existing.courseId))) {
      res.status(403).json({ error: 'غير مصرح بتعديل هذا المورد' });
      return;
    }
  }

  if (hasLibraryResourceOwnershipOverride(req.body, existing)) {
    res.status(400).json({ error: 'RESOURCE_OWNERSHIP_MISMATCH', message: 'لا يمكن نقل المورد إلى مؤسسة أو مالك آخر' });
    return;
  }

  const updates = pickLibraryResourceUpdates(req.body);
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && hasInvalidReference(req.body)) {
    res.status(400).json({ error: 'أحد المراجع المرتبطة بالمورد غير صالح' });
    return;
  }
  if (updates.title !== undefined) {
    if (typeof updates.title !== 'string' || !updates.title.trim() || updates.title.trim().length > 255) {
      res.status(400).json({ error: 'عنوان المورد غير صالح' });
      return;
    }
    updates.title = updates.title.trim();
  }
  if (
    updates.description !== undefined &&
    updates.description !== null &&
    (typeof updates.description !== 'string' || updates.description.length > 10000)
  ) {
    res.status(400).json({ error: 'وصف المورد غير صالح' });
    return;
  }
  if (updates.resourceType !== undefined && !RESOURCE_TYPES.includes(updates.resourceType)) {
    res.status(400).json({ error: 'نوع المورد غير صالح' });
    return;
  }
  if (updates.format !== undefined && (typeof updates.format !== 'string' || !updates.format.trim() || updates.format.trim().length > 64)) {
    res.status(400).json({ error: 'صيغة المورد غير صالحة' });
    return;
  }
  if (updates.format !== undefined) updates.format = updates.format.trim();
  if (updates.visibility !== undefined && !RESOURCE_VISIBILITIES.includes(updates.visibility)) {
    res.status(400).json({ error: 'صلاحية ظهور المورد غير صالحة' });
    return;
  }
  if (updates.status !== undefined && !RESOURCE_STATUSES.includes(updates.status)) {
    res.status(400).json({ error: 'حالة المورد غير صالحة' });
    return;
  }
  if (updates.aiSearchable !== undefined && typeof updates.aiSearchable !== 'boolean') {
    res.status(400).json({ error: 'إعداد قابلية البحث غير صالح' });
    return;
  }
  if (
    updates.aiSummary !== undefined &&
    updates.aiSummary !== null &&
    (typeof updates.aiSummary !== 'string' || updates.aiSummary.length > 10000)
  ) {
    res.status(400).json({ error: 'ملخص المورد غير صالح' });
    return;
  }
  if (updates.courseId === undefined && updates.unitId) {
    const unit = await libraryPersistence.getUnit(updates.unitId, orgId);
    if (unit?.courseId) {
      updates.courseId = unit.courseId;
    }
  }
  if (updates.courseId === undefined && updates.lessonId) {
    const lessonCourseId = await libraryPersistence.getLessonCourseId(updates.lessonId, orgId);
    if (lessonCourseId) {
      updates.courseId = lessonCourseId;
    }
  }
  const nextVisibility = updates.visibility ?? existing.visibility;
  const nextCourseId = updates.courseId === undefined ? existing.courseId : updates.courseId || undefined;
  const nextUnitId = updates.unitId === undefined ? existing.unitId : updates.unitId || undefined;
  const nextLessonId = updates.lessonId === undefined ? existing.lessonId : updates.lessonId || undefined;
  if (!nextCourseId && (nextUnitId || nextLessonId)) {
    res.status(400).json({
      error: 'INVALID_RESOURCE_REFERENCE',
      message: 'لا يمكن الاحتفاظ بوحدة أو درس بعد إزالة المقرر المرتبط بهما',
    });
    return;
  }
  if (nextVisibility === 'COURSE_STUDENTS' && !nextCourseId) {
    res.status(400).json({ error: 'يجب ربط المورد بمقرر عند قصر ظهوره على طلابه' });
    return;
  }
  if (updates.tags !== undefined) {
    const normalizedTags = normalizeTags(updates.tags);
    if (!normalizedTags) {
      res.status(400).json({ error: 'قائمة الكلمات المفتاحية غير صالحة' });
      return;
    }
    updates.tags = normalizedTags;
  }
  const storageObjectIdInput = req.body?.storageObjectId;
  if (
    storageObjectIdInput !== undefined &&
    storageObjectIdInput !== null &&
    storageObjectIdInput !== '' &&
    typeof storageObjectIdInput !== 'string'
  ) {
    res.status(400).json({ error: 'الملف المرفق غير صالح' });
    return;
  }
  if (updates.externalUrl !== undefined && updates.externalUrl !== null && updates.externalUrl !== '' && !isExternalUrl(updates.externalUrl)) {
    res.status(400).json({ error: 'يجب إدخال رابط ويب صالح باستخدام HTTP أو HTTPS' });
    return;
  }
  const clearAttachedFile = Boolean(
    existing.storageObjectId &&
    ((updates.externalUrl && storageObjectIdInput === undefined) ||
      storageObjectIdInput === null ||
      storageObjectIdInput === ''),
  );
  const nextStorageObjectId = clearAttachedFile
    ? undefined
    : storageObjectIdInput === undefined
    ? existing.storageObjectId
    : typeof storageObjectIdInput === 'string' && storageObjectIdInput
    ? storageObjectIdInput
    : undefined;
  const clearExternalUrl = Boolean(
    updates.externalUrl === '' ||
    updates.externalUrl === null ||
    (storageObjectIdInput && existing.externalUrl),
  );
  const nextExternalUrl = updates.externalUrl === undefined
    ? storageObjectIdInput ? undefined : existing.externalUrl
    : typeof updates.externalUrl === 'string' && updates.externalUrl
    ? updates.externalUrl
    : undefined;
  if (nextStorageObjectId && nextExternalUrl) {
    res.status(400).json({ error: 'اختر ملفًا مرفوعًا أو رابطًا خارجيًا، وليس كليهما' });
    return;
  }
  const referencesValid = await libraryPersistence.validateReferences(orgId, {
    subjectId: updates.subjectId === undefined ? existing.subjectId : updates.subjectId || undefined,
    gradeLevelId: updates.gradeLevelId === undefined ? existing.gradeLevelId : updates.gradeLevelId || undefined,
    courseId: updates.courseId === undefined ? existing.courseId : updates.courseId || undefined,
    unitId: updates.unitId === undefined ? existing.unitId : updates.unitId || undefined,
    lessonId: updates.lessonId === undefined ? existing.lessonId : updates.lessonId || undefined,
    storageObjectId: nextStorageObjectId,
    uploadedBy:
      updates.storageObjectId && updates.storageObjectId !== existing.storageObjectId
        ? user.id
        : undefined,
    currentResourceId: existing.id,
  });
  if (!referencesValid) {
    res.status(400).json({ error: 'INVALID_RESOURCE_REFERENCE', message: 'أحد المراجع المرتبطة بالمورد غير صالح لهذه المؤسسة' });
    return;
  }
  if (nextCourseId) {
    if (user.role === 'TEACHER' && !(await teacherCanManageCourse(orgId, user.id, nextCourseId))) {
      res.status(403).json({ error: 'غير مصرح بربط المورد بهذا المقرر الدراسي' });
      return;
    }
    if (updates.courseId && updates.courseId !== existing.courseId) {
      const course = await academicPersistence.getCourseById(nextCourseId, orgId);
      if (course) {
        if (updates.subjectId === undefined && course.subjectId) {
          updates.subjectId = course.subjectId;
        }
        if (updates.gradeLevelId === undefined && course.classroomId) {
          const classrooms = await academicPersistence.getClassrooms(orgId);
          const classroom = classrooms.find((c) => c.id === course.classroomId);
          if (classroom?.gradeLevelId) {
            updates.gradeLevelId = classroom.gradeLevelId;
          }
        }
      }
    }
  }

  const storageObject = nextStorageObjectId
    ? await getStorageService().getMetadataPersisted(nextStorageObjectId, orgId)
    : undefined;
  if (
    updates.storageObjectId &&
    updates.storageObjectId !== existing.storageObjectId &&
    (!storageObject || storageObject.uploadedBy !== user.id)
  ) {
    res.status(400).json({ error: 'INVALID_RESOURCE_FILE', message: 'الملف غير مكتمل أو لا تملك صلاحية ربطه بهذا المورد' });
    return;
  }
  if (storageObjectIdInput !== undefined) {
    updates.storageObjectId = typeof storageObjectIdInput === 'string' && storageObjectIdInput
      ? storageObjectIdInput
      : undefined;
  }
  if (updates.externalUrl !== undefined && !updates.externalUrl) {
    updates.externalUrl = undefined;
  }
  if (storageObjectIdInput !== undefined) {
    updates.fileSize = storageObject?.sizeBytes ?? 0;
    updates.fileType = storageObject?.contentType;
  }
  if (updates.externalUrl !== undefined && updates.externalUrl !== existing.externalUrl) {
    updates.fileSize = 0;
    updates.fileType = undefined;
  }

  const updated = await libraryPersistence.updateResource(
    req.params.id,
    orgId,
    updates,
    clearAttachedFile,
    clearExternalUrl,
  );
  if (!updated) {
    res.status(404).json({ error: 'المورد التعليمي غير موجود' });
    return;
  }
  let cleanupWarning: string | undefined;
  if (existing.storageObjectId && existing.storageObjectId !== updated.storageObjectId) {
    try {
      const deleted = await getStorageService().deleteObject(existing.storageObjectId, orgId, user);
      if (!deleted) throw new Error('LIBRARY_FILE_CLEANUP_FAILED');
    } catch (error) {
      console.error('[LibraryRoutes] Resource updated but previous file cleanup failed:', error);
      cleanupWarning = 'تم تحديث المورد، لكن تعذر تنظيف الملف السابق من التخزين.';
    }
  }
  res.json({ success: true, resource: updated, ...(cleanupWarning ? { cleanupWarning } : {}) });
}));

// Delete resource
libraryRouter.delete('/resources/:id', requireRoles(['ORG_ADMIN', 'TEACHER', 'SUPER_ADMIN']), withLibraryErrors('Delete resource', async (req, res) => {
  const orgId = req.organization!.id;
  const user = req.user!;
  const existing = await libraryPersistence.getResource(req.params.id, orgId);

  if (!existing) {
    res.status(404).json({ error: 'المورد التعليمي غير موجود' });
    return;
  }

  if (user.role === 'TEACHER') {
    if (existing.uploadedBy !== user.id) {
      res.status(403).json({ error: 'غير مصرح بحذف هذا المورد' });
      return;
    }
    if (existing.courseId && !(await teacherCanManageCourse(orgId, user.id, existing.courseId))) {
      res.status(403).json({ error: 'غير مصرح بحذف هذا المورد' });
      return;
    }
  }

  const success = await libraryPersistence.deleteResource(req.params.id, orgId);
  if (!success) {
    res.status(404).json({ error: 'المورد التعليمي غير موجود' });
    return;
  }
  let cleanupWarning: string | undefined;
  if (existing.storageObjectId) {
    try {
      const fileDeleted = await getStorageService().deleteObject(existing.storageObjectId, orgId, user);
      if (!fileDeleted) throw new Error('LIBRARY_FILE_CLEANUP_FAILED');
    } catch (error) {
      console.error('[LibraryRoutes] Resource deleted but attached file cleanup failed:', error);
      cleanupWarning = 'حُذف المورد، لكن لم يكتمل تنظيف ملفه من التخزين. يلزم إعادة محاولة تنظيف الملف.';
    }
  }
  res.json({ success: true, ...(cleanupWarning ? { cleanupWarning } : {}) });
}));

// Record user activity (Viewed, Downloaded, Completed)
libraryRouter.post('/resources/:id/activity', withLibraryErrors('Record resource activity', async (req, res) => {
  const orgId = req.organization!.id;
  const user = req.user!;
  const { action } = req.body;

  if (typeof action !== 'string' || !['VIEWED', 'DOWNLOADED', 'COMPLETED'].includes(action)) {
    res.status(400).json({ error: 'نوع النشاط غير صالح' });
    return;
  }
  const resource = await libraryPersistence.getResource(req.params.id, orgId);
  if (!resource) {
    res.status(404).json({ error: 'المورد التعليمي غير موجود' });
    return;
  }
  const viewerScope = await getLibraryViewerScope(orgId, user);
  if (!canViewLibraryResource(resource, user, viewerScope)) {
    res.status(403).json({ error: 'غير مصرح بالوصول إلى هذا المورد' });
    return;
  }

  const activity = await libraryPersistence.recordActivity({
    organizationId: orgId,
    resourceId: req.params.id,
    userId: user.id,
    userRole: user.role,
    action: action as ResourceActivityAction,
    courseId: resource.courseId,
    lessonId: resource.lessonId,
  });

  const updatedResource = await libraryPersistence.getResource(req.params.id, orgId);

  res.json({
    success: true,
    activity,
    resource: updatedResource,
  });
}));
