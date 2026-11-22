import express from 'express';
import { db } from '../db.ts';
import { identity } from '../identity/index.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';
import {
  getStudentPersistenceError,
  getStudentRecord,
  getStudentEnrollments,
  resolveAcademicYear,
  assertEnrollmentReferences,
  StudentPersistenceError,
  assertStudentMembership,
  updateStudentRecord
} from '../studentPersistence.ts';
import type { StudentQuery } from '../studentPersistence.ts';
import { applyStudentLifecycle, applyStudentPlacement } from '../studentLifecycle.ts';
import type { StudentLifecycleStatus } from '../types.ts';
import { sanitizeString } from '../security.ts';

export const studentLifecycleRouter = express.Router();

studentLifecycleRouter.use(requireAuth);

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_LIFECYCLE_STATUSES: StudentLifecycleStatus[] = [
  'ACTIVE',
  'PROBATION',
  'SUSPENDED',
  'WITHDRAWN',
  'TRANSFERRED',
  'GRADUATED',
];

function sendStudentError(res: express.Response, error: unknown) {
  const expected = getStudentPersistenceError(error);
  const messages: Record<string, string> = {
    PLACEMENT_REQUIRED: 'حدد شعبة وعامًا دراسيًا صالحين، أو اختر التنشيط دون شعبة.',
    INACTIVE_STUDENT_ACCOUNT: 'الحساب العام معطّل؛ لا يمكن تنشيط عضوية الطالب في المدرسة.',
    INVALID_STUDENT_MEMBERSHIP: 'عضوية الطالب لا تسمح بهذا الانتقال.',
    INVALID_CLASSROOM: 'الشعبة غير صالحة في هذه المدرسة.',
    INVALID_ACADEMIC_YEAR: 'العام الدراسي غير صالح في هذه المدرسة.',
    INVALID_STUDENT_LIFECYCLE: 'لا يمكن نقل شعبة الطالب قبل تنشيط حالته الأكاديمية.',
    STUDENT_NOT_ACTIVE: 'فعّل حالة الطالب أولًا قبل تغيير الشعبة أو الترقية.',
    ACTIVE_PLACEMENT_EXISTS: 'للطالب التحاق نشط آخر؛ استخدم نقل الشعبة بدل إنشاء التحاق إضافي.',
    INVALID_PLACEMENT: 'تحديد الشعبة والعام الدراسي متاح عند التنشيط فقط.',
    STUDENT_RECORD_REQUIRED: 'يجب استكمال سجل SIS للطالب أولًا.',
    ENROLLMENT_EXISTS: 'الطالب مسجل بالفعل في العام الدراسي المحدد.',
  };
  return res.status(expected?.status ?? 500).json({
    success: false,
    error: expected?.code ?? 'SERVER_ERROR',
    message: expected ? messages[expected.code] : undefined,
  });
}

async function studentRecord(client: StudentQuery | undefined, orgId: string, studentId: string) {
  return client ? getStudentRecord(client, orgId, studentId) : db.getStudentRecordByStudentId(studentId, orgId);
}

async function studentEnrollments(client: StudentQuery | undefined, orgId: string, studentId?: string) {
  return client ? getStudentEnrollments(client, orgId, studentId) : db.getStudentEnrollments(orgId, { studentId });
}

async function placementYear(client: StudentQuery | undefined, orgId: string, classroomId?: string, academicYearId?: string) {
  if (classroomId) {
    if (client) {
      const year = await resolveAcademicYear(client, orgId, academicYearId);
      await assertEnrollmentReferences(client, orgId, classroomId, year.id);
      return year;
    }
    if (!db.getClassroomById(classroomId, orgId)) throw new StudentPersistenceError('INVALID_CLASSROOM');
    const year = academicYearId ? db.getAcademicYearById(academicYearId, orgId) : db.getCurrentAcademicYear(orgId);
    if (!year) throw new StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    return year;
  }
  if (academicYearId) {
    if (client) return resolveAcademicYear(client, orgId, academicYearId);
    const year = db.getAcademicYearById(academicYearId, orgId);
    if (!year) throw new StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    return year;
  }
}

// 1. POST /api/v1/students/:studentId/transfer (Safe Classroom Transfer / Academic Placement)
studentLifecycleRouter.post('/:studentId/transfer', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { studentId } = req.params;
    const organization = req.organization;
    const actor = req.user;
    if (!organization || !actor) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    }
    const orgId = organization.id;
    const { classroomId, academicYearId, rollNumber, reason, effectiveDate } = req.body;
    if (!classroomId || typeof classroomId !== 'string' || !classroomId.trim()) {
      throw new StudentPersistenceError('INVALID_CLASSROOM');
    }
    if (academicYearId !== undefined && academicYearId !== '' && (typeof academicYearId !== 'string' || !academicYearId.trim())) {
      throw new StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    }
    if (effectiveDate !== undefined && !DATE_REGEX.test(effectiveDate)) {
      throw new StudentPersistenceError('INVALID_DATE');
    }
    const effDate = effectiveDate ?? new Date().toISOString().slice(0, 10);
    const transferReason = reason && String(reason).trim() ? sanitizeString(String(reason)) : 'نقل الطالب إلى شعبة دراسية أخرى';
    const cleanRollNumber = rollNumber !== undefined ? sanitizeString(String(rollNumber)).trim() : undefined;
    const resolvedAcademicYearId = academicYearId === '' ? undefined : academicYearId;

    const data = await identity.transaction(async (client) => {
      const student = await identity.getUserById(studentId, orgId);
      if (!student || student.role !== 'STUDENT') throw new StudentPersistenceError('STUDENT_NOT_FOUND', 404);
      if (client) {
        await applyStudentPlacement(client, {
          orgId,
          studentId,
          classroomId: classroomId.trim(),
          academicYearId: resolvedAcademicYearId,
          rollNumber: cleanRollNumber,
          action: 'UPDATE_STUDENT_PLACEMENT',
          reason: transferReason,
          effectiveDate: effDate,
          actorId: actor.id,
          actorEmail: actor.email,
          ip: req.ip,
        });
        const enrollments = await studentEnrollments(client, orgId, studentId);
        const currentEnrollment = enrollments.find((e) => e.status === 'ACTIVE');
        const updatedStudent = await identity.getUserById(studentId, orgId);
        const record = await studentRecord(client, orgId, studentId);
        return {
          student: updatedStudent ? { ...updatedStudent, classroomId: currentEnrollment?.classroomId ?? classroomId.trim() } : student,
          record,
          enrollment: currentEnrollment,
          enrollments,
          durableHistory: true,
        };
      }
      const record = await studentRecord(undefined, orgId, studentId);
      if (record && record.status !== 'ACTIVE' && record.status !== 'PROBATION') {
        throw new StudentPersistenceError('STUDENT_NOT_ACTIVE');
      }
      const year = await placementYear(undefined, orgId, classroomId.trim(), resolvedAcademicYearId);
      const enrollments = await studentEnrollments(undefined, orgId, studentId);
      const current = year ? enrollments.find((e) => e.academicYearId === year.id) : undefined;
      if (year) {
        if (current) {
          db.updateStudentEnrollment(current.id, orgId, {
            classroomId: classroomId.trim(),
            status: 'ACTIVE',
            ...(cleanRollNumber !== undefined ? { rollNumber: cleanRollNumber } : {}),
          });
        } else {
          db.createStudentEnrollment({
            organizationId: orgId,
            studentId,
            classroomId: classroomId.trim(),
            academicYearId: year.id,
            rollNumber: cleanRollNumber,
            status: 'ACTIVE',
          });
        }
      }
      for (const enrollment of enrollments) {
        if (enrollment.status === 'ACTIVE' && enrollment.academicYearId !== year?.id) {
          db.updateStudentEnrollment(enrollment.id, orgId, { status: 'TRANSFERRED' });
        }
      }
      await identity.updateUser(studentId, orgId, { classroomId: classroomId.trim() });
      const updatedEnrollments = await studentEnrollments(undefined, orgId, studentId);
      return {
        student: await identity.getUserById(studentId, orgId),
        record,
        enrollment: updatedEnrollments.find((e) => e.status === 'ACTIVE'),
        enrollments: updatedEnrollments,
        durableHistory: false,
      };
    }, orgId, actor.id);

    if (!data.durableHistory) {
      db.logAction(orgId, actor.id, actor.email, 'UPDATE_STUDENT_PLACEMENT', 'StudentEnrollment',
        data.enrollment?.id || studentId, { studentId, classroomId: classroomId.trim(), reason: transferReason }, req.ip);
    }
    res.json({ success: true, data });
  } catch (error) {
    sendStudentError(res, error);
  }
});

// 2. POST /api/v1/students/:studentId/status-transition (Atomic core SIS lifecycle state)
studentLifecycleRouter.post('/:studentId/status-transition', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { studentId } = req.params;
    const organization = req.organization;
    const actor = req.user;
    if (!organization || !actor) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    }
    const orgId = organization.id;
    const { newStatus, reason, effectiveDate, classroomId, academicYearId } = req.body;
    if (!newStatus || !reason) throw new StudentPersistenceError('MISSING_FIELDS');
    if (!VALID_LIFECYCLE_STATUSES.includes(newStatus)) throw new StudentPersistenceError('INVALID_STATUS');
    if (effectiveDate !== undefined && !DATE_REGEX.test(effectiveDate)) throw new StudentPersistenceError('INVALID_DATE');
    const effDate = effectiveDate ?? new Date().toISOString().slice(0, 10);
    const data = await identity.transaction(async (client) => {
      const student = await identity.getUserById(studentId, orgId);
      if (!student || student.role !== 'STUDENT') throw new StudentPersistenceError('STUDENT_NOT_FOUND', 404);
      if (client) {
        const result = await applyStudentLifecycle(client, {
          orgId, studentId, newStatus, reason: sanitizeString(reason), effectiveDate: effDate,
          actorId: actor.id, actorEmail: actor.email, ip: req.ip, classroomId, academicYearId,
        });
        return { student: await identity.getUserById(studentId, orgId), record: result.record,
          previousStatus: result.event.previousStatus, event: result.event, durableHistory: true };
      }
      let record = await studentRecord(client, orgId, studentId);
      const previousStatus = record?.status || (student.isActive ? 'ACTIVE' : 'WITHDRAWN');
      if (!record) {
        record = db.createStudentRecord({
          organizationId: orgId, studentId, nationalId: student.studentIdNumber || 'N/A',
          dateOfBirth: '2010-01-01', gender: 'MALE', admissionDate: effDate, status: newStatus,
          statusReason: sanitizeString(reason), emergencyContactName: 'ولي الأمر', emergencyContactPhone: '',
          emergencyContactRelationship: 'GUARDIAN', giftedProgram: false,
        });
      } else {
        const updates = { status: newStatus as StudentLifecycleStatus, statusReason: sanitizeString(reason),
          graduationDate: newStatus === 'GRADUATED' ? effDate : record.graduationDate };
        record = db.updateStudentRecord(studentId, orgId, updates);
      }
      await identity.updateUser(studentId, orgId, {
        isActive: newStatus === 'ACTIVE' || newStatus === 'PROBATION',
        ...(['WITHDRAWN', 'TRANSFERRED', 'GRADUATED'].includes(newStatus) ? { classroomId: undefined } : {}),
      });
      if (['WITHDRAWN', 'TRANSFERRED', 'GRADUATED', 'SUSPENDED'].includes(newStatus)) {
        const status = newStatus === 'GRADUATED' ? 'GRADUATED' : newStatus === 'SUSPENDED' ? 'SUSPENDED' : 'TRANSFERRED';
        for (const enrollment of db.getStudentEnrollments(orgId, { studentId })) {
          if (enrollment.status === 'ACTIVE' || (newStatus !== 'SUSPENDED' && enrollment.status === 'SUSPENDED')) db.updateStudentEnrollment(enrollment.id, orgId, { status });
        }
      }
      return { student: await identity.getUserById(studentId, orgId), record, previousStatus, event: undefined, durableHistory: false };
    }, orgId, actor.id);
    const event = data.event ?? db.createStudentLifecycleEvent({
      organizationId: orgId, studentId, previousStatus: data.previousStatus, newStatus,
      reason: sanitizeString(reason), actionBy: actor.id, effectiveDate: effDate,
    });
    if (!data.durableHistory) db.logAction(orgId, actor.id, actor.email, 'STUDENT_LIFECYCLE_TRANSITION', 'StudentRecord',
      data.record?.id || studentId, { studentId, previousStatus: data.previousStatus, newStatus, reason }, req.ip);
    res.json({ success: true, data: { student: data.student, record: data.record, event } });
  } catch (error) {
    sendStudentError(res, error);
  }
});

// 3. POST /api/v1/students/promote-batch (Atomic core enrollment/placement changes)
studentLifecycleRouter.post('/promote-batch', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const organization = req.organization;
    const actor = req.user;
    if (!organization || !actor) {
      return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    }
    const orgId = organization.id;
    const { studentIds, targetClassroomId, targetAcademicYearId, reason } = req.body;
    if (!Array.isArray(studentIds) || !studentIds.length || !studentIds.every((id) => typeof id === 'string' && id.trim()) || !targetClassroomId || !targetAcademicYearId) {
      throw new StudentPersistenceError('MISSING_FIELDS');
    }
    const promoted = await identity.transaction(async (client) => {
      await placementYear(client, orgId, targetClassroomId, targetAcademicYearId);
      const students: string[] = [];
      for (const studentId of [...studentIds].sort()) {
        const student = await identity.getUserById(studentId, orgId);
        if (!student || student.role !== 'STUDENT') throw new StudentPersistenceError('STUDENT_NOT_FOUND', 404);
        if (client) await assertStudentMembership(client, orgId, studentId, false);
        const enrollments = await studentEnrollments(client, orgId, studentId);
        if (enrollments.some((e) => e.academicYearId === targetAcademicYearId)) throw new StudentPersistenceError('ENROLLMENT_EXISTS', 409);
        if (client) {
          await applyStudentPlacement(client, {
            orgId, studentId, classroomId: targetClassroomId, academicYearId: targetAcademicYearId,
            action: 'STUDENT_PROMOTION', closePreviousStatus: 'GRADUATED',
            reason: reason ? sanitizeString(reason) : 'ترقية أكاديمية',
            effectiveDate: new Date().toISOString().slice(0, 10), actorId: actor.id, actorEmail: actor.email, ip: req.ip,
          });
          await updateStudentRecord(client, orgId, studentId, { statusReason: reason ? sanitizeString(reason) : 'ترقية أكاديمية' });
          students.push(studentId);
          continue;
        }
        await identity.updateUser(studentId, orgId, { classroomId: targetClassroomId, isActive: true });
        for (const enrollment of enrollments) {
          if (enrollment.status === 'ACTIVE' && enrollment.academicYearId !== targetAcademicYearId) {
            db.updateStudentEnrollment(enrollment.id, orgId, { status: 'GRADUATED' });
          }
        }
        const input = { organizationId: orgId, studentId, classroomId: targetClassroomId, academicYearId: targetAcademicYearId };
        db.createStudentEnrollment({ ...input, status: 'ACTIVE' });
        const record = await studentRecord(client, orgId, studentId);
        if (record) {
          const updates = { status: 'ACTIVE' as const, statusReason: reason ? sanitizeString(reason) : 'ترقية أكاديمية' };
          db.updateStudentRecord(studentId, orgId, updates);
        }
        students.push(studentId);
      }
      return { students, durableHistory: Boolean(client) };
    }, orgId, actor.id);
    for (const studentId of promoted.durableHistory ? [] : promoted.students) {
      db.createStudentLifecycleEvent({ organizationId: orgId, studentId, previousStatus: 'ACTIVE', newStatus: 'ACTIVE',
        reason: reason ? sanitizeString(reason) : 'ترقية أكاديمية', actionBy: actor.id, effectiveDate: new Date().toISOString().slice(0, 10) });
    }
    if (!promoted.durableHistory) db.logAction(orgId, actor.id, actor.email, 'BATCH_PROMOTE_STUDENTS', 'StudentEnrollment',
      targetClassroomId, { count: promoted.students.length, studentIds: promoted.students, targetClassroomId, targetAcademicYearId }, req.ip);
    res.json({ success: true, message: 'تمت الترقية الأكاديمية', data: { promotedCount: promoted.students.length, studentIds: promoted.students } });
  } catch (error) {
    sendStudentError(res, error);
  }
});
