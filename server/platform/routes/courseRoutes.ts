import { toQuizHttpError } from '../quiz/httpErrors.ts';
import { identity } from '../identity/index.ts';
import express from 'express';
import { academicPersistence, CourseDeleteRestrictedError, InvalidCourseTeacherError } from '../academicPersistence.ts';
import { lessonPersistence } from '../lessonPersistence.ts';
import { libraryPersistence } from '../libraryPersistence.ts';
import { getLibraryViewerCourseIds } from '../libraryResourceSecurity.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';
import { getStudentCourseIds } from '../rbacPersistence.ts';

export const courseRouter = express.Router();

courseRouter.use(requireAuth);

// School membership, rather than the user's primary school or legacy role, grants teaching authority.
async function resolveCourseTeacher(teacherId: unknown, organizationId: string) {
  if (typeof teacherId !== 'string' || !teacherId.trim()) return undefined;
  const teacher = await identity.getUserById(teacherId);
  if (!teacher?.isActive) return undefined;
  const membership = await identity.getMembership(teacher.id, organizationId);
  if (!membership || membership.status !== 'ACTIVE' ||
      (membership.role !== 'TEACHER' && membership.role !== 'ORG_ADMIN')) return undefined;
  return teacher;
}

// GET /api/v1/courses (Filtered by role: teachers see assigned, students see enrolled courses, admins see all)
courseRouter.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { role, id: userId } = req.user!;
    let courses = await academicPersistence.getCourses(
      req.organization!.id,
      role === 'TEACHER' ? userId : undefined,
    );

    if (role === 'STUDENT') {
      const studentCourseIds = await getStudentCourseIds(req.organization!.id, userId);
      courses = courses.filter((c) => studentCourseIds.has(c.id));
    } else if (role === 'PARENT') {
      const parentCourseIds = await getLibraryViewerCourseIds(req.organization!.id, req.user!);
      courses = courses.filter((c) => parentCourseIds.has(c.id));
    }

    res.json({ success: true, data: courses });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/courses/:id
courseRouter.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const course = await academicPersistence.getCourseById(req.params.id, orgId);
    if (!course) return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود' });

    if (req.user!.role === 'STUDENT' && !(await getStudentCourseIds(orgId, req.user!.id)).has(course.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذا المقرر' });
    }
    if (req.user!.role === 'PARENT' && !(await getLibraryViewerCourseIds(orgId, req.user!)).has(course.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذا المقرر' });
    }
    if (req.user!.role === 'TEACHER' &&
        !await academicPersistence.isTeacherAssignedToCourse(orgId, req.user!.id, course.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'هذا المقرر ليس مسنداً إليك' });
    }

    const isLearnerViewer = req.user!.role === 'STUDENT' || req.user!.role === 'PARENT';
    const [units, lessons, assignments, students] = await Promise.all([
      libraryPersistence.listUnits(orgId, course.id),
      lessonPersistence.getByCourse(course.id, orgId),
      academicPersistence.getAssignmentsByCourse(course.id, orgId),
      academicPersistence.getCourseEnrolledStudents(course.id, orgId),
    ]);
    const unpublishedUnitIds = new Set(units.filter((u) => !u.isPublished).map((u) => u.id));
    const filteredUnits = isLearnerViewer ? units.filter((u) => u.isPublished) : units;
    const filteredLessons = isLearnerViewer
      ? lessons.filter((l) => l.isPublished && (!l.unitId || !unpublishedUnitIds.has(l.unitId)))
      : lessons;

    res.json({
      success: true,
      data: {
        ...course,
        units: filteredUnits,
        lessons: filteredLessons,
        assignments,
        studentsCount: students.length,
        students: isLearnerViewer ? [] : students,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/courses (teachers may create only a course assigned to themselves)
courseRouter.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { subjectId, termId, classroomId, title, description, teacherId } = req.body;
    if (!subjectId || !termId || !classroomId || !title) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'المادة والفصل والشعبة وعنوان المقرر مطلوبة' });
    }

    const orgId = req.organization!.id;

    if (!(await academicPersistence.isSubjectInOrg(subjectId, orgId))) {
      return res.status(400).json({ success: false, error: 'INVALID_SUBJECT', message: 'المادة غير صالحة' });
    }
    if (!(await academicPersistence.isTermInOrg(termId, orgId))) {
      return res.status(400).json({ success: false, error: 'INVALID_TERM', message: 'الفصل الدراسي غير صالح' });
    }
    if (!(await identity.isClassroomInOrg(classroomId, orgId))) {
      return res.status(400).json({ success: false, error: 'INVALID_CLASSROOM', message: 'الشعبة الدراسية غير صالحة' });
    }

    const canAssignTeacher = req.user!.role === 'ORG_ADMIN' || req.user!.role === 'SUPER_ADMIN';
    const teacher = await resolveCourseTeacher(canAssignTeacher && teacherId !== undefined ? teacherId : req.user!.id, orgId);
    if (!teacher) {
      return res.status(400).json({ success: false, error: 'INVALID_TEACHER', message: 'المعلم المحدد غير نشط أو لا يملك عضوية صالحة للتدريس في المدرسة' });
    }

    const course = await academicPersistence.createCourse({
      organizationId: orgId,
      subjectId,
      termId,
      classroomId,
      title: String(title).trim(),
      description: description ? String(description).trim() : undefined,
      teacherId: teacher.id,
    });

    res.json({ success: true, data: course });
  } catch (error) {
    if (error instanceof InvalidCourseTeacherError) {
      return res.status(400).json({ success: false, error: 'INVALID_TEACHER', message: 'المعلم المحدد غير نشط أو لا يملك عضوية صالحة للتدريس في المدرسة' });
    }
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// PUT /api/v1/courses/:id (Admins or assigned teacher)
courseRouter.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const course = await academicPersistence.getCourseById(req.params.id, orgId);
    if (!course) {
      return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود' });
    }

    if (req.user!.role === 'TEACHER' &&
        !await academicPersistence.isTeacherAssignedToCourse(orgId, req.user!.id, course.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية تعديل هذا المقرر' });
    }

    const { title, description, subjectId, classroomId, termId, teacherId } = req.body;

    if (req.user!.role === 'TEACHER' &&
        [subjectId, classroomId, termId, teacherId].some((value) => value !== undefined)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا يملك المعلم صلاحية تغيير نطاق المقرر أو إسناده' });
    }

    if (subjectId && !(await academicPersistence.isSubjectInOrg(subjectId, orgId))) {
      return res.status(400).json({ success: false, error: 'INVALID_SUBJECT', message: 'المادة غير صالحة' });
    }
    if (termId && !(await academicPersistence.isTermInOrg(termId, orgId))) {
      return res.status(400).json({ success: false, error: 'INVALID_TERM', message: 'الفصل الدراسي غير صالح' });
    }
    if (classroomId && !(await identity.isClassroomInOrg(classroomId, orgId))) {
      return res.status(400).json({ success: false, error: 'INVALID_CLASSROOM', message: 'الشعبة الدراسية غير صالحة' });
    }

    let finalTeacherId: string | undefined;
    if ((req.user!.role === 'ORG_ADMIN' || req.user!.role === 'SUPER_ADMIN') && teacherId !== undefined) {
      const teacher = await resolveCourseTeacher(teacherId, orgId);
      if (!teacher) {
        return res.status(400).json({ success: false, error: 'INVALID_TEACHER', message: 'المعلم المحدد غير نشط أو لا يملك عضوية صالحة للتدريس في المدرسة' });
      }
      finalTeacherId = teacher.id;
    }

    const updated = await academicPersistence.updateCourse(req.params.id, orgId, {
      title: title ? String(title).trim() : undefined,
      description: description !== undefined ? String(description).trim() : undefined,
      subjectId,
      classroomId,
      termId,
      ...(finalTeacherId !== undefined ? { teacherId: finalTeacherId } : {}),
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof InvalidCourseTeacherError) {
      return res.status(400).json({ success: false, error: 'INVALID_TEACHER', message: 'المعلم المحدد غير نشط أو لا يملك عضوية صالحة للتدريس في المدرسة' });
    }
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// DELETE /api/v1/courses/:id (Admins only)
courseRouter.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const course = await academicPersistence.getCourseById(req.params.id, orgId);
    if (!course) {
      return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود' });
    }

    const success = await academicPersistence.deleteCourse(req.params.id, orgId);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'فشل حذف المقرر' });
    }

    res.json({ success: true, message: 'تم حذف المقرر بنجاح' });
  } catch (error) {
    const quiz = toQuizHttpError(error);
    if (quiz) {
      res.status(quiz.status).json(quiz.body);
      return;
    }
    if (
      error instanceof CourseDeleteRestrictedError ||
      (error instanceof Error && error.message === 'COURSE_DELETE_RESTRICTED')
    ) {
      return res.status(400).json({
        success: false,
        error: 'COURSE_DELETE_RESTRICTED',
        message: 'لا يمكن حذف المقرر لوجود تسليمات واجبات أو درجات مرصودة أو سجلات حضور مرتبطة به',
      });
    }
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
