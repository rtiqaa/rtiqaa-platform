import express from 'express';
import { organizationRoleOf, requireAuth, requireRoles, type PlatformRequest } from '../auth.ts';
import { db } from '../db.ts';
import { identity } from '../identity/index.ts';
import {
  getStudentBehaviorRecordById,
  getStudentPersistenceError,
  StudentPersistenceError,
  updateStudentBehaviorRecord,
  type StudentBehaviorPatch,
  type StudentQuery,
} from '../studentPersistence.ts';
import { teacherCourseAccessSql } from '../teacherCourseAccess.ts';
import { sanitizeString } from '../security.ts';

const VALID_BEHAVIOR_STATUSES = ['OPEN', 'UNDER_REVIEW', 'RESOLVED'] as const;
type BehaviorStatus = (typeof VALID_BEHAVIOR_STATUSES)[number];

export const studentBehaviorUpdateRouter = express.Router();
studentBehaviorUpdateRouter.use(requireAuth);

type ValidationError = { error: string; message: string };
type BehaviorUpdate = { status?: unknown; actionTaken?: unknown };

const validateStatus = (status: unknown): ValidationError | undefined => {
  if (status === undefined) return undefined;
  if (typeof status === 'string' && VALID_BEHAVIOR_STATUSES.includes(status as BehaviorStatus)) return undefined;
  return { error: 'INVALID_BEHAVIOR_STATUS', message: 'حالة السجل السلوكي غير صالحة' };
};

const validateAction = (actionTaken: unknown): ValidationError | undefined => {
  if (actionTaken === undefined || typeof actionTaken === 'string') return undefined;
  return { error: 'INVALID_ACTION_TAKEN', message: 'الإجراء المتخذ يجب أن يكون نصًا' };
};

const validateFields = ({ status, actionTaken }: BehaviorUpdate): ValidationError | undefined => {
  if (status === undefined && actionTaken === undefined) {
    return { error: 'INVALID_BEHAVIOR_UPDATE', message: 'يجب تحديد حالة أو إجراء متخذ للتحديث' };
  }
  return validateStatus(status) ?? validateAction(actionTaken);
};

const validateUpdate = (body: unknown): ValidationError | undefined => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'INVALID_BEHAVIOR_UPDATE', message: 'أرسل الحالة أو الإجراء المتخذ فقط' };
  }
  if (Object.keys(body).some(field => field !== 'status' && field !== 'actionTaken')) {
    return { error: 'INVALID_BEHAVIOR_UPDATE', message: 'أرسل الحالة أو الإجراء المتخذ فقط' };
  }
  return validateFields(body);
};

const behaviorPatch = ({ status, actionTaken }: BehaviorUpdate): StudentBehaviorPatch => {
  const patch: StudentBehaviorPatch = {};
  if (status !== undefined) patch.status = status as BehaviorStatus;
  if (typeof actionTaken === 'string') patch.actionTaken = sanitizeString(actionTaken);
  return patch;
};

const teacherSqlScope = async (
  client: StudentQuery,
  orgId: string,
  teacherId: string,
  studentId: string,
): Promise<boolean> => {
  const [membership, courses, assignments, enrollments] = await Promise.all([
    client.query(
      `SELECT 1 FROM organization_memberships
       WHERE organization_id=$1 AND user_id=$2 AND role='STUDENT' AND status='ACTIVE'
       FOR SHARE`,
      [orgId, studentId],
    ),
    client.query(
      `SELECT c.classroom_id FROM courses c
       JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
       WHERE c.organization_id=$1 AND ${teacherCourseAccessSql('$2')}
       FOR SHARE OF c,t`,
      [orgId, teacherId],
    ),
    client.query(
      `SELECT classroom_id FROM teacher_assignments
       WHERE organization_id=$1 AND teacher_id=$2 AND status='ACTIVE'
       FOR SHARE`,
      [orgId, teacherId],
    ),
    client.query(
      `SELECT classroom_id FROM student_enrollments
       WHERE organization_id=$1 AND student_id=$2 AND status='ACTIVE'
       FOR SHARE`,
      [orgId, studentId],
    ),
  ]);
  if (membership.rowCount !== 1 || !enrollments.rowCount) return false;
  const teacherClassrooms = new Set([
    ...courses.rows.map((row) => String(row.classroom_id)),
    ...assignments.rows.map((row) => String(row.classroom_id)),
  ]);
  return enrollments.rows.some((row) => teacherClassrooms.has(String(row.classroom_id)));
};

const teacherMemoryScope = async (orgId: string, teacherId: string, studentId: string): Promise<boolean> => {
  const membership = db.getMembership(studentId, orgId);
  if (membership?.role !== 'STUDENT' || membership.status !== 'ACTIVE') return false;
  const scope = await import('../academicPersistence.ts').then(({ academicPersistence }) =>
    academicPersistence.getTeacherAcademicScope(orgId, teacherId));
  return db.getStudentEnrollments(orgId, { studentId }).some(
    (enrollment) => enrollment.status === 'ACTIVE' && scope.classroomIds.includes(enrollment.classroomId),
  );
};

const teacherCanAccessStudent = async (
  orgId: string,
  teacherId: string,
  studentId: string,
  client?: StudentQuery,
): Promise<boolean> => {
  const student = await identity.getUserById(studentId, orgId);
  if (!student || student.role !== 'STUDENT') return false;
  return client
    ? teacherSqlScope(client, orgId, teacherId, studentId)
    : teacherMemoryScope(orgId, teacherId, studentId);
};

type UpdateContext = { orgId: string; userId: string; behaviorId: string; isTeacher: boolean };

const assertBehaviorTeacherScope = async (client: StudentQuery | undefined, context: UpdateContext, studentId: string) => {
  if (!context.isTeacher) return;
  if (!await teacherCanAccessStudent(context.orgId, context.userId, studentId, client)) {
    throw new StudentPersistenceError('FORBIDDEN', 403);
  }
};

const behaviorUpdateContext = (req: PlatformRequest): UpdateContext => {
  const { organization, user } = req;
  if (!organization || !user) throw new StudentPersistenceError('FORBIDDEN', 403);
  return {
    orgId: organization.id,
    userId: user.id,
    behaviorId: req.params.behaviorId,
    isTeacher: organizationRoleOf(req) === 'TEACHER',
  };
};

const sendBehaviorError = (res: express.Response, error: unknown) => {
  const expected = getStudentPersistenceError(error);
  return res.status(expected?.status ?? 500).json({
    success: false,
    error: expected?.code ?? 'SERVER_ERROR',
  });
};

const updateAuthorizedRecord = async (
  client: StudentQuery | undefined,
  context: UpdateContext,
  patch: StudentBehaviorPatch,
) => {
  const { orgId, behaviorId } = context;
  const existing = client
    ? await getStudentBehaviorRecordById(client, orgId, behaviorId)
    : db.getStudentBehaviorRecordById(behaviorId, orgId);
  if (!existing) throw new StudentPersistenceError('RECORD_NOT_FOUND', 404);
  await assertBehaviorTeacherScope(client, context, existing.studentId);
  return client
    ? updateStudentBehaviorRecord(client, orgId, behaviorId, patch)
    : db.updateStudentBehaviorRecord(behaviorId, orgId, patch);
};

studentBehaviorUpdateRouter.put(
  '/behavior/:behaviorId',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    const validation = validateUpdate(req.body);
    if (validation) return res.status(400).json({ success: false, ...validation });

    try {
      const context = behaviorUpdateContext(req);
      const patch = behaviorPatch(req.body);
      const updated = await identity.transaction(
        client => updateAuthorizedRecord(client, context, patch),
        context.orgId,
        context.userId,
      );

      return res.json({ success: true, data: updated });
    } catch (error) {
      return sendBehaviorError(res, error);
    }
  },
);
