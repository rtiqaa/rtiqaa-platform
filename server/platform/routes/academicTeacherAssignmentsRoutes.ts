import { academicUpdates, optionalAcademicNumber } from './academicInput.ts';
import { academicOrganization, academicUser } from './academicRequestContext.ts';
import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';
import { academicPersistence, TeacherAssignmentError } from '../academicPersistence.ts';

const academicWeeklyHours = (value: unknown): number => value === undefined ? 4 : Number(value);

const hasTeacherAssignmentFields = (body: PlatformRequest['body']): boolean =>
  Boolean(body.teacherId && body.subjectId && body.classroomId && (body.courseId || body.academicYearId));

const teacherAssignmentContext = (body: PlatformRequest['body']) => ({
  courseId: body.courseId || undefined,
  academicYearId: body.academicYearId || undefined,
});

const teacherAssignmentDefaults = (body: PlatformRequest['body']) => ({
  role: body.role || 'PRIMARY_TEACHER',
  weeklyHours: academicWeeklyHours(body.weeklyHours),
  status: body.status || 'ACTIVE',
});

export const academicTeacherAssignmentsRoutes = express.Router();

// ==========================================
// 6. Teacher Assignments
// ==========================================

const teacherAssignmentMessage: Record<string, string> = {
  INVALID_TEACHER: 'المعلم غير نشط أو لا يملك عضوية صالحة للتدريس في المدرسة',
  INVALID_SUBJECT: 'المادة غير صالحة لهذه المدرسة',
  INVALID_CLASSROOM: 'الشعبة غير صالحة لهذه المدرسة',
  INVALID_ACADEMIC_YEAR: 'السنة الأكاديمية مطلوبة ويجب أن تتبع المدرسة',
  INVALID_COURSE: 'المقرر غير صالح لهذه المدرسة',
  ASSIGNMENT_COURSE_MISMATCH: 'بيانات المادة أو الشعبة أو السنة لا تطابق المقرر',
  DUPLICATE_ASSIGNMENT: 'يوجد تكليف نشط مطابق بالفعل',
  INVALID_ASSIGNMENT_ROLE: 'دور التكليف غير صالح',
  INVALID_ASSIGNMENT_STATUS: 'حالة التكليف غير صالحة',
  INVALID_WEEKLY_HOURS: 'النصاب الأسبوعي يجب أن يكون بين ساعة و40 ساعة',
};

const sendTeacherAssignmentError = (error: unknown, res: express.Response): boolean => {
  if (!(error instanceof TeacherAssignmentError)) return false;
  res.status(error.status).json({
    success: false,
    error: error.code,
    message: teacherAssignmentMessage[error.code] || 'تعذر حفظ تكليف المعلم',
  });
  return true;
};

academicTeacherAssignmentsRoutes.get('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { role, id: userId } = academicUser(req);
    const orgId = academicOrganization(req).id;
    const { teacherId, classroomId, courseId, academicYearId, subjectId } = req.query as Record<string, string>;

    let filterTeacher = teacherId;
    if (role === 'TEACHER') {
      filterTeacher = userId; // Teacher can only see their own assignments
    }

    const assignments = await academicPersistence.getTeacherAssignments(orgId, {
      teacherId: filterTeacher,
      classroomId,
      courseId,
      academicYearId,
      subjectId,
    });
    return res.json({ success: true, data: assignments });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTeacherAssignmentsRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { teacherId, subjectId, classroomId } = req.body;
    if (!hasTeacherAssignmentFields(req.body)) {
      return res.status(400).json({
        success: false,
        error: 'MISSING_FIELDS',
        message: 'المعلم والمادة والشعبة والسنة الأكاديمية أو المقرر مطلوبة',
      });
    }

    const orgId = academicOrganization(req).id;
    const assignment = await academicPersistence.createTeacherAssignment({
      organizationId: orgId,
      teacherId: String(teacherId),
      subjectId: String(subjectId),
      classroomId: String(classroomId),
      ...teacherAssignmentContext(req.body),
      ...teacherAssignmentDefaults(req.body),
    });

    return res.status(201).json({ success: true, data: assignment });
  } catch (error) {
    if (sendTeacherAssignmentError(error, res)) return res;
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTeacherAssignmentsRoutes.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const existing = await academicPersistence.getTeacherAssignmentById(req.params.id, academicOrganization(req).id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'تكليف المعلم غير موجود' });
    }
    const { teacherId, subjectId, classroomId, role, weeklyHours, status, courseId, academicYearId } = req.body;
    const orgId = academicOrganization(req).id;

    const updated = await academicPersistence.updateTeacherAssignment(req.params.id, orgId, academicUpdates({
      teacherId,
      subjectId,
      classroomId,
      courseId,
      academicYearId,
      role,
      weeklyHours: optionalAcademicNumber(weeklyHours),
      status,
    }));

    return res.json({ success: true, data: updated });
  } catch (error) {
    if (sendTeacherAssignmentError(error, res)) return res;
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTeacherAssignmentsRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await academicPersistence.deleteTeacherAssignment(req.params.id, academicOrganization(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'التكليف غير موجود' });
    }
    return res.json({ success: true, message: 'تم حذف تكليف المعلم بنجاح' });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
