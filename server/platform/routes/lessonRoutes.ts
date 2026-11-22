import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import { lessonPersistence, type LessonCreateInput, type LessonUpdateInput } from '../lessonPersistence.ts';
import { libraryPersistence } from '../libraryPersistence.ts';
import { getLibraryViewerCourseIds } from '../libraryResourceSecurity.ts';
import { getStudentCourseIds } from '../rbacPersistence.ts';
import type { Course, Lesson } from '../types.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';

export const lessonRouter = express.Router();

lessonRouter.use(requireAuth);

type Attachment = NonNullable<Lesson['attachments']>[number];

type AssignmentAwareAcademicPersistence = typeof academicPersistence & {
  isTeacherAssignedToCourse?: (organizationId: string, teacherId: string, courseId: string) => Promise<boolean>;
};

async function teacherCanAccessCourse(req: PlatformRequest, course: Course): Promise<boolean> {
  const assignmentCheck = (academicPersistence as AssignmentAwareAcademicPersistence).isTeacherAssignedToCourse;
  return assignmentCheck
    ? assignmentCheck(req.organization!.id, req.user!.id, course.id)
    : course.teacherId === req.user!.id;
}

async function canReadCourse(req: PlatformRequest, course: Course): Promise<boolean> {
  if (req.user!.role === 'STUDENT') {
    return (await getStudentCourseIds(req.organization!.id, req.user!.id)).has(course.id);
  }
  if (req.user!.role === 'PARENT') {
    return (await getLibraryViewerCourseIds(req.organization!.id, req.user!)).has(course.id);
  }
  if (req.user!.role === 'TEACHER') return teacherCanAccessCourse(req, course);
  return req.user!.role === 'ORG_ADMIN' || req.user!.role === 'SUPER_ADMIN';
}

async function canManageCourse(req: PlatformRequest, course: Course): Promise<boolean> {
  if (req.user!.role === 'TEACHER') return teacherCanAccessCourse(req, course);
  return req.user!.role === 'ORG_ADMIN' || req.user!.role === 'SUPER_ADMIN';
}

async function filterStudentVisibleLessons(
  organizationId: string,
  courseId: string,
  lessons: Lesson[],
): Promise<Lesson[]> {
  const publishedLessons = lessons.filter((lesson) => lesson.isPublished);
  if (!publishedLessons.some((lesson) => Boolean(lesson.unitId))) {
    return publishedLessons;
  }
  const units = await libraryPersistence.listUnits(organizationId, courseId);
  const unpublishedUnitIds = new Set(units.filter((unit) => !unit.isPublished).map((unit) => unit.id));
  return publishedLessons.filter((lesson) => !lesson.unitId || !unpublishedUnitIds.has(lesson.unitId));
}

function text(value: unknown, name: string, max: number, required: boolean): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`INVALID_${name}`);
    return undefined;
  }
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error(`INVALID_${name}`);
  }
  return value.trim();
}

function mediaUrl(value: unknown): string | undefined {
  const candidate = text(value, 'MEDIA_URL', 2048, false);
  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error();
    return candidate;
  } catch {
    throw new Error('INVALID_MEDIA_URL');
  }
}

function attachments(value: unknown): Attachment[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) throw new Error('INVALID_ATTACHMENTS');
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('INVALID_ATTACHMENTS');
    const candidate = item as Record<string, unknown>;
    const name = text(candidate.name, 'ATTACHMENTS', 255, true)!;
    const url = text(candidate.url, 'ATTACHMENTS', 2048, true)!;
    const size = text(candidate.size, 'ATTACHMENTS', 64, true)!;
    if (Object.keys(candidate).some((key) => !['name', 'url', 'size'].includes(key))) throw new Error('INVALID_ATTACHMENTS');
    return { name, url, size };
  });
}

function resourceIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50) throw new Error('INVALID_RESOURCES');
  const ids = value.map((item) => text(item, 'RESOURCES', 64, true)!);
  return Array.from(new Set(ids));
}

function parseCreate(body: unknown, organizationId: string): LessonCreateInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('INVALID_LESSON');
  const input = body as Record<string, unknown>;
  const allowed = new Set(['courseId', 'unitId', 'title', 'contentHtml', 'mediaUrl', 'attachments', 'resourceIds', 'isPublished', 'orderIndex']);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new Error('INVALID_LESSON_FIELD');
  if (input.isPublished !== undefined && typeof input.isPublished !== 'boolean') throw new Error('INVALID_PUBLISH_STATUS');
  return {
    organizationId,
    courseId: text(input.courseId, 'COURSE', 64, true)!,
    unitId: text(input.unitId, 'UNIT', 64, false),
    title: text(input.title, 'TITLE', 255, true)!,
    contentHtml: text(input.contentHtml, 'CONTENT', 200_000, true)!,
    mediaUrl: mediaUrl(input.mediaUrl),
    attachments: attachments(input.attachments) ?? [],
    resourceIds: resourceIds(input.resourceIds),
    isPublished: input.isPublished === undefined ? true : input.isPublished,
  };
}

function parseUpdate(body: unknown): LessonUpdateInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('INVALID_LESSON');
  const input = body as Record<string, unknown>;
  const allowed = new Set(['unitId', 'title', 'contentHtml', 'mediaUrl', 'attachments', 'resourceIds', 'isPublished']);
  if (Object.keys(input).length === 0 || Object.keys(input).some((key) => !allowed.has(key))) throw new Error('INVALID_LESSON_FIELD');
  if (input.isPublished !== undefined && typeof input.isPublished !== 'boolean') throw new Error('INVALID_PUBLISH_STATUS');
  const result: LessonUpdateInput = {};
  if (input.unitId !== undefined) result.unitId = input.unitId === null || input.unitId === '' ? '' : text(input.unitId, 'UNIT', 64, false);
  if (input.title !== undefined) result.title = text(input.title, 'TITLE', 255, true)!;
  if (input.contentHtml !== undefined) result.contentHtml = text(input.contentHtml, 'CONTENT', 200_000, true)!;
  if (input.mediaUrl !== undefined) result.mediaUrl = input.mediaUrl === '' ? '' : mediaUrl(input.mediaUrl);
  if (input.attachments !== undefined) result.attachments = attachments(input.attachments);
  if (input.resourceIds !== undefined) result.resourceIds = resourceIds(input.resourceIds);
  if (input.isPublished !== undefined) result.isPublished = input.isPublished;
  return result;
}

function validationFailure(res: express.Response, error: unknown) {
  const code = error instanceof Error && error.message.startsWith('INVALID_') ? error.message : undefined;
  if (!code) return false;
  res.status(400).json({ success: false, error: code, message: 'بيانات الدرس غير صالحة' });
  return true;
}

function serverFailure(res: express.Response, operation: string, error: unknown) {
  console.error(`[lessonRoutes:${operation}]`, error);
  res.status(500).json({ success: false, error: 'SERVER_ERROR' });
}

lessonRouter.get('/course/:courseId', async (req: PlatformRequest, res: express.Response) => {
  try {
    const organizationId = req.organization!.id;
    const course = await academicPersistence.getCourseById(req.params.courseId, organizationId);
    if (!course) return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود' });
    if (!await canReadCourse(req, course)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح لك بالوصول لهذا المقرر' });
    const lessons = await lessonPersistence.getByCourse(course.id, organizationId);
    const filtered =
      req.user!.role === 'STUDENT' || req.user!.role === 'PARENT'
        ? await filterStudentVisibleLessons(organizationId, course.id, lessons)
        : lessons;
    res.json({ success: true, data: filtered });
  } catch (error) {
    serverFailure(res, 'list', error);
  }
});

lessonRouter.put('/course/:courseId/order', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const organizationId = req.organization!.id;
    const course = await academicPersistence.getCourseById(req.params.courseId, organizationId);
    if (!course) return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود' });
    if (!await canManageCourse(req, course)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بترتيب دروس هذا المقرر' });
    const lessonIds = (req.body as { lessonIds?: unknown })?.lessonIds;
    if (!Array.isArray(lessonIds) || lessonIds.some((id) => typeof id !== 'string') || lessonIds.length > 500) {
      return res.status(400).json({ success: false, error: 'INVALID_LESSON_ORDER', message: 'ترتيب الدروس غير صالح' });
    }
    const reordered = await lessonPersistence.reorder(course.id, organizationId, lessonIds);
    if (!reordered) return res.status(409).json({ success: false, error: 'LESSON_ORDER_CHANGED', message: 'تغيّرت قائمة الدروس؛ أعد تحميلها ثم حاول مجددًا' });
    res.json({ success: true, data: reordered });
  } catch (error) {
    serverFailure(res, 'reorder', error);
  }
});

lessonRouter.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const organizationId = req.organization!.id;
    const lesson = await lessonPersistence.getById(req.params.id, organizationId);
    if (!lesson) return res.status(404).json({ success: false, error: 'LESSON_NOT_FOUND', message: 'الدرس غير موجود' });
    const course = await academicPersistence.getCourseById(lesson.courseId, organizationId);
    if (!course) return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND' });
    if (!await canReadCourse(req, course)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'الدرس غير متاح حالياً' });
    }
    if (req.user!.role === 'STUDENT' || req.user!.role === 'PARENT') {
      if (!lesson.isPublished) {
        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'الدرس غير متاح حالياً' });
      }
      if (lesson.unitId) {
        const unit = await libraryPersistence.getUnit(lesson.unitId, organizationId);
        if (unit && !unit.isPublished) {
          return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'الدرس غير متاح حالياً' });
        }
      }
    }
    res.json({ success: true, data: lesson });
  } catch (error) {
    serverFailure(res, 'detail', error);
  }
});

lessonRouter.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const organizationId = req.organization!.id;
    const input = parseCreate(req.body, organizationId);
    const course = await academicPersistence.getCourseById(input.courseId, organizationId);
    if (!course) return res.status(400).json({ success: false, error: 'INVALID_COURSE', message: 'المقرر غير موجود في المؤسسة' });
    if (!await canManageCourse(req, course)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا يمكنك إضافة دروس لمقرر لا تدرسه' });
    const lesson = await lessonPersistence.create(input);
    res.json({ success: true, data: lesson });
  } catch (error) {
    if (validationFailure(res, error)) return;
    serverFailure(res, 'create', error);
  }
});

lessonRouter.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const organizationId = req.organization!.id;
    const lesson = await lessonPersistence.getById(req.params.id, organizationId);
    if (!lesson) return res.status(404).json({ success: false, error: 'LESSON_NOT_FOUND', message: 'الدرس غير موجود' });
    const course = await academicPersistence.getCourseById(lesson.courseId, organizationId);
    if (!course || !await canManageCourse(req, course)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بتعديل هذا الدرس' });
    const updated = await lessonPersistence.update(lesson.id, organizationId, parseUpdate(req.body));
    res.json({ success: true, data: updated });
  } catch (error) {
    if (validationFailure(res, error)) return;
    serverFailure(res, 'update', error);
  }
});

lessonRouter.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const organizationId = req.organization!.id;
    const lesson = await lessonPersistence.getById(req.params.id, organizationId);
    if (!lesson) return res.status(404).json({ success: false, error: 'LESSON_NOT_FOUND', message: 'الدرس غير موجود' });
    const course = await academicPersistence.getCourseById(lesson.courseId, organizationId);
    if (!course || !await canManageCourse(req, course)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بحذف هذا الدرس' });
    await lessonPersistence.delete(lesson.id, organizationId);
    res.json({ success: true, message: 'Lesson deleted' });
  } catch (error) {
    serverFailure(res, 'delete', error);
  }
});

