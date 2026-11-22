import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import { hasAssessmentDependency } from '../assessmentIntegrityPersistence.ts';
import { db } from '../db.ts';
import { identity } from '../identity/index.ts';
import { getStudentEnrollments } from '../studentPersistence.ts';
import type { PlatformRequest } from '../auth.ts';

export const academicIntegrityGuards = express.Router();

type DeleteKind = 'year' | 'term' | 'grade' | 'subject' | 'classroom';
type DeleteTarget = { kind: DeleteKind; id: string };
type GuardContext = { target: DeleteTarget; organizationId: string; userId: string };

const DELETE_PATH = /^\/(years|terms|grades|subjects|classrooms)\/([^/]+)$/;
const DELETE_KIND_BY_SEGMENT = {
  years: 'year',
  terms: 'term',
  grades: 'grade',
  subjects: 'subject',
  classrooms: 'classroom',
} as const;

const deleteTarget = (req: PlatformRequest): DeleteTarget | null => {
  const match = req.method === 'DELETE' ? DELETE_PATH.exec(req.path) : null;
  if (!match) return null;
  const [, segment, id] = match;
  return { kind: DELETE_KIND_BY_SEGMENT[segment as keyof typeof DELETE_KIND_BY_SEGMENT], id };
};

const conflict = (res: express.Response, error: string, message: string) =>
  res.status(409).json({ success: false, error, message });

const hasEnrollments = (
  organizationId: string,
  userId: string,
  filters: { academicYearId?: string; classroomId?: string },
): Promise<boolean> => identity.transaction((client) => {
  if (!client) return Promise.resolve(db.getStudentEnrollments(organizationId, filters).length > 0);
  return getStudentEnrollments(client, organizationId, filters).then((enrollments) => enrollments.length > 0);
}, organizationId, userId);

const guardYear = async (target: DeleteTarget, organizationId: string, userId: string, res: express.Response) => {
  const terms = await academicPersistence.getTerms(organizationId, target.id);
  if (terms.length > 0) return conflict(res, 'ACADEMIC_YEAR_HAS_TERMS', 'لا يمكن حذف السنة الأكاديمية قبل نقل أو حذف الفصول الدراسية المرتبطة بها');

  const assignments = await academicPersistence.getTeacherAssignments(organizationId, { academicYearId: target.id });
  if (assignments.length > 0) return conflict(res, 'ACADEMIC_YEAR_HAS_TEACHER_ASSIGNMENTS', 'لا يمكن حذف السنة الأكاديمية قبل معالجة تكليفات المعلمين المرتبطة بها');

  if (await hasEnrollments(organizationId, userId, { academicYearId: target.id })) {
    return conflict(res, 'ACADEMIC_YEAR_HAS_ENROLLMENTS', 'لا يمكن حذف السنة الأكاديمية لأنها تحتوي على سجلات تسجيل طلاب');
  }

  if (await hasAssessmentDependency(organizationId, { academicYearId: target.id })) {
    return conflict(res, 'ACADEMIC_YEAR_HAS_ASSESSMENTS', 'لا يمكن حذف السنة الأكاديمية لأنها مرتبطة بسجل تقييمات يجب الحفاظ عليه');
  }
  return null;
};

const guardGrade = async (target: DeleteTarget, organizationId: string, res: express.Response) => {
  const classrooms = await academicPersistence.getClassrooms(organizationId, target.id);
  if (classrooms.length > 0) return conflict(res, 'GRADE_HAS_CLASSROOMS', 'لا يمكن حذف المرحلة الدراسية قبل نقل أو حذف الشعب المرتبطة بها');
  return null;
};

const courseDependency = (kind: DeleteKind, id: string, course: { termId?: string; subjectId?: string; classroomId?: string }) => {
  const references = { term: course.termId, subject: course.subjectId, classroom: course.classroomId };
  return kind in references && references[kind as keyof typeof references] === id;
};

const assessmentFilters = (target: DeleteTarget) => {
  if (target.kind === 'term') return { termId: target.id };
  if (target.kind === 'subject') return { subjectId: target.id };
  if (target.kind === 'classroom') return { classroomId: target.id };
  return null;
};

const guardCourseAndAssessmentHistory = async (target: DeleteTarget, organizationId: string, res: express.Response) => {
  const filters = assessmentFilters(target);
  if (!filters) return null;
  const courseErrors = {
    term: ['TERM_HAS_COURSES', 'لا يمكن حذف الفصل الدراسي قبل نقل أو حذف المقررات المرتبطة به'],
    subject: ['SUBJECT_HAS_COURSES', 'لا يمكن حذف المادة قبل نقل أو حذف المقررات المرتبطة بها'],
    classroom: ['CLASSROOM_HAS_COURSES', 'لا يمكن حذف الشعبة قبل نقل أو حذف المقررات المرتبطة بها'],
  } as const;
  const courses = await academicPersistence.getCourses(organizationId);
  if (courses.some((course) => courseDependency(target.kind, target.id, course))) {
    const [error, message] = courseErrors[target.kind as keyof typeof courseErrors];
    return conflict(res, error, message);
  }

  const assessmentErrors = {
    term: ['TERM_HAS_ASSESSMENTS', 'لا يمكن حذف الفصل الدراسي لأنه مرتبط بسجل تقييمات يجب الحفاظ عليه'],
    subject: ['SUBJECT_HAS_ASSESSMENTS', 'لا يمكن حذف المادة لأنها مرتبطة بسجل تقييمات يجب الحفاظ عليه'],
    classroom: ['CLASSROOM_HAS_ASSESSMENTS', 'لا يمكن حذف الشعبة لأنها مرتبطة بسجل تقييمات يجب الحفاظ عليه'],
  } as const;
  if (await hasAssessmentDependency(organizationId, filters)) {
    const [error, message] = assessmentErrors[target.kind as keyof typeof assessmentErrors];
    return conflict(res, error, message);
  }
  return null;
};

const guardSubject = async (target: DeleteTarget, organizationId: string, res: express.Response) => {
  if (target.kind !== 'subject') return null;
  const assignments = await academicPersistence.getTeacherAssignments(organizationId, { subjectId: target.id });
  if (assignments.length > 0) return conflict(res, 'SUBJECT_HAS_TEACHER_ASSIGNMENTS', 'لا يمكن حذف المادة قبل معالجة تكليفات المعلمين المرتبطة بها');
  return null;
};

const guardClassroomAssignments = async (classroomId: string, organizationId: string, res: express.Response) => {
  const assignments = await academicPersistence.getTeacherAssignments(organizationId, { classroomId });
  if (assignments.length > 0) return conflict(res, 'CLASSROOM_HAS_TEACHER_ASSIGNMENTS', 'لا يمكن حذف الشعبة قبل معالجة تكليفات المعلمين المرتبطة بها');
  return null;
};

const guardClassroomAttendance = async (classroomId: string, organizationId: string, res: express.Response) => {
  const [sessions, records] = await Promise.all([
    academicPersistence.getAttendanceSessions(organizationId, { classroomId }),
    academicPersistence.getAttendanceRecords(organizationId, { classroomId }),
  ]);
  if (sessions.length > 0 || records.length > 0) return conflict(res, 'CLASSROOM_HAS_ATTENDANCE_HISTORY', 'لا يمكن حذف الشعبة لأنها تحتوي على سجل حضور تاريخي يجب الحفاظ عليه');
  return null;
};

const guardClassroom = async (target: DeleteTarget, organizationId: string, userId: string, res: express.Response) => {
  if (target.kind !== 'classroom') return null;
  if (await hasEnrollments(organizationId, userId, { classroomId: target.id })) {
    return conflict(res, 'CLASSROOM_HAS_ENROLLMENTS', 'لا يمكن حذف الشعبة لأنها تحتوي على سجلات تسجيل طلاب يجب الحفاظ عليها');
  }
  return await guardClassroomAssignments(target.id, organizationId, res)
    || await guardClassroomAttendance(target.id, organizationId, res);
};

const runIntegrityGuard = async (
  target: DeleteTarget,
  organizationId: string,
  userId: string,
  res: express.Response,
) => {
  if (target.kind === 'year') return guardYear(target, organizationId, userId, res);
  if (target.kind === 'grade') return guardGrade(target, organizationId, res);
  return await guardCourseAndAssessmentHistory(target, organizationId, res)
    || await guardSubject(target, organizationId, res)
    || await guardClassroom(target, organizationId, userId, res);
};

const canRunIntegrityGuard = (req: PlatformRequest) =>
  req.user?.role === 'ORG_ADMIN' || req.user?.role === 'SUPER_ADMIN';

const getGuardContext = (req: PlatformRequest): GuardContext | null => {
  const target = deleteTarget(req);
  if (!target || !canRunIntegrityGuard(req)) return null;
  const organizationId = req.organization?.id;
  const userId = req.user?.id;
  return organizationId && userId ? { target, organizationId, userId } : null;
};

const finishGuard = (result: unknown, next: express.NextFunction) => result || next();
const guardFailure = (res: express.Response) => res.status(500).json({ success: false, error: 'SERVER_ERROR' });

academicIntegrityGuards.use((req: PlatformRequest, res: express.Response, next: express.NextFunction) => {
  const context = getGuardContext(req);
  if (!context) return next();
  return runIntegrityGuard(context.target, context.organizationId, context.userId, res)
    .then((result) => finishGuard(result, next))
    .catch(() => guardFailure(res));
});
