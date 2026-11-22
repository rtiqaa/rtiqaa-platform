import { academicUpdates, optionalAcademicText, suppliedAcademicText } from './academicInput.ts';
import type { IdentityConnection } from '../identity/postgresRepository.ts';
import { academicOrganization, academicUser } from './academicRequestContext.ts';
import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles, organizationRoleOf } from '../auth.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { identity } from '../identity/index.ts';
import { createStudentEnrollment, getStudentEnrollments, getStudentPersistenceError, updateStudentEnrollment } from '../studentPersistence.ts';
import { db } from '../db.ts';
import type { StudentEnrollmentStatus } from '../types.ts';
import { listParentStudentLinksInTransaction, listParentStudentLinks } from '../parentLinkPersistence.ts';

const VALID_ENROLLMENT_STATUSES: StudentEnrollmentStatus[] = [
  'ACTIVE',
  'TRANSFERRED',
  'GRADUATED',
  'SUSPENDED',
];

const finalizeCreatedEnrollment = async (req: PlatformRequest, client: IdentityConnection, enrollment: Awaited<ReturnType<typeof createStudentEnrollment>>) => {
  const { studentId, academicYearId, status } = req.body;
  const orgId = academicOrganization(req).id;
  if (status && status !== 'ACTIVE') {
    const updated = await updateStudentEnrollment(client, enrollment.id, orgId, academicUpdates({ status }));
    return { enrollment: updated ?? enrollment };
  }

  const reloaded = (await getStudentEnrollments(client, orgId, { studentId, academicYearId }))[0];
  return { enrollment: reloaded ?? enrollment };

};

const createEnrollmentInPostgres = async (req: PlatformRequest, client: IdentityConnection) => {
  const { studentId, classroomId, academicYearId, rollNumber } = req.body;
  const orgId = academicOrganization(req).id;

  const yearCheck = await client.query(
    'SELECT id FROM academic_years WHERE id = $1 AND organization_id = $2 FOR SHARE',
    [academicYearId, orgId],
  );
  if (!yearCheck.rows[0]) {
    return { error: 'INVALID_YEAR', status: 400, message: 'السنة الأكاديمية غير صالحة' };
  }

  const existing = await getStudentEnrollments(client, orgId, { studentId, academicYearId });
  if (existing.length > 0) {
    return {
      error: 'DUPLICATE_ENROLLMENT',
      status: 409,
      message: 'الطالب مسجل بالفعل في هذه السنة الأكاديمية',
      data: existing[0],
    };
  }

  const enrollment = await createStudentEnrollment(client, {
    organizationId: orgId,
    studentId,
    classroomId,
    academicYearId,
    rollNumber: optionalAcademicText(rollNumber),
  });

  return finalizeCreatedEnrollment(req, client, enrollment);

};

const createEnrollmentInMemory = (req: PlatformRequest) => {
  const { studentId, classroomId, academicYearId, rollNumber, status } = req.body;
  const orgId = academicOrganization(req).id;

  if (!db.isAcademicYearInOrg(academicYearId, orgId)) {
    return { error: 'INVALID_YEAR', status: 400, message: 'السنة الأكاديمية غير صالحة' };
  }

  const existing = db.getStudentEnrollments(orgId, { studentId, academicYearId });
  if (existing.length > 0) {
    return {
      error: 'DUPLICATE_ENROLLMENT',
      status: 409,
      message: 'الطالب مسجل بالفعل في هذه السنة الأكاديمية',
      data: existing[0],
    };
  }

  const enrollment = db.createStudentEnrollment({
    organizationId: orgId,
    studentId,
    classroomId,
    academicYearId,
    rollNumber: optionalAcademicText(rollNumber),
    status: status || 'ACTIVE',
  });

  return { enrollment };
};

const createEnrollmentInTransaction = (req: PlatformRequest, client?: IdentityConnection) => {
  if (client) return createEnrollmentInPostgres(req, client);
  return Promise.resolve(createEnrollmentInMemory(req));
};

const enrollmentMembershipPlacement = (req: PlatformRequest, row: { status: StudentEnrollmentStatus; classroom_id: string | null }) => ({
  newStatus: req.body.status ?? row.status,
  newClassroom: req.body.classroomId ?? row.classroom_id,
});

const synchronizeEnrollmentMembership = async (req: PlatformRequest, client: IdentityConnection, row: { student_id: string; classroom_id: string | null; status: StudentEnrollmentStatus }): Promise<void> => {
  const orgId = academicOrganization(req).id;
  const { newStatus, newClassroom } = enrollmentMembershipPlacement(req, row);

  if (newStatus === 'ACTIVE' && newClassroom) {
    await client.query(
      'UPDATE organization_memberships SET classroom_id = $3 WHERE organization_id = $1 AND user_id = $2',
      [orgId, row.student_id, newClassroom],
    );
  } else if (newStatus !== 'ACTIVE' && row.classroom_id) {
    await client.query(
      'UPDATE organization_memberships SET classroom_id = NULL WHERE organization_id = $1 AND user_id = $2 AND classroom_id = $3',
      [orgId, row.student_id, row.classroom_id],
    );
  }

};

const updateEnrollmentInPostgres = async (req: PlatformRequest, client: IdentityConnection) => {
  const { classroomId, rollNumber, status } = req.body;
  const orgId = academicOrganization(req).id;

  const enrRes = await client.query(
    'SELECT student_id, classroom_id, status FROM student_enrollments WHERE id = $1 AND organization_id = $2 FOR UPDATE',
    [req.params.id, orgId],
  );
  if (!enrRes.rows[0]) return { notFound: true as const };
  const row = enrRes.rows[0];

  const updated = await updateStudentEnrollment(client, req.params.id, orgId, academicUpdates({
    classroomId,
    rollNumber: suppliedAcademicText(rollNumber),
    status,
  }));

  await synchronizeEnrollmentMembership(req, client, row);

  const reloaded = (await getStudentEnrollments(client, orgId, { studentId: row.student_id })).find((e) => e.id === req.params.id);
  return { updated: reloaded ?? updated };

};

const updateEnrollmentInMemory = (req: PlatformRequest) => {
  const { classroomId, rollNumber, status } = req.body;
  const orgId = academicOrganization(req).id;

  const existing = db.getStudentEnrollmentById(req.params.id, orgId);
  if (!existing) return { notFound: true as const };

  const updated = db.updateStudentEnrollment(req.params.id, orgId, academicUpdates({
    classroomId,
    rollNumber: suppliedAcademicText(rollNumber),
    status,
  }));

  return { updated };
};

const updateEnrollmentInTransaction = (req: PlatformRequest, client?: IdentityConnection) => {
  if (client) return updateEnrollmentInPostgres(req, client);
  return Promise.resolve(updateEnrollmentInMemory(req));
};

const enrollmentTeacherScope = async (req: PlatformRequest) => {
  const role = organizationRoleOf(req);
  const userId = academicUser(req).id;
  const orgId = academicOrganization(req).id;
  const { classroomId } = req.query as Record<string, string>;
  let teacherClassroomIds: Set<string> | undefined;
  if (role === 'TEACHER') {
    const scope = await academicPersistence.getTeacherAcademicScope(orgId, userId);
    teacherClassroomIds = new Set(scope.classroomIds);
    if (classroomId && !teacherClassroomIds.has(classroomId)) {
      return { denied: true as const, teacherClassroomIds };
    }
  }
  return { denied: false as const, teacherClassroomIds };
};

const teacherVisibleEnrollments = (enrollments: Awaited<ReturnType<typeof getStudentEnrollments>>, studentId: string | undefined, allowedClassrooms: Set<string>) => {
  const scoped = enrollments.filter((enrollment) => allowedClassrooms.has(enrollment.classroomId));
  if (studentId && scoped.length === 0 && enrollments.length > 0) return { denied: true as const };
  return { denied: false as const, enrollments: scoped };
};

const enrollmentReadFilters = (req: PlatformRequest, parentChildIds: string[] | undefined) => {
  const role = organizationRoleOf(req);
  const userId = academicUser(req).id;
  const { classroomId, studentId, academicYearId, status } = req.query as Record<string, string>;
  const filters = {
    classroomId,
    studentId: role === 'STUDENT' ? userId : studentId,
    studentIds: parentChildIds && !studentId ? parentChildIds : undefined,
    academicYearId,
    status: status as StudentEnrollmentStatus | undefined,
  };
  return filters;
};

const readScopedEnrollments = (client: IdentityConnection | undefined, orgId: string, filters: ReturnType<typeof enrollmentReadFilters>) =>
  client ? getStudentEnrollments(client, orgId, filters) : Promise.resolve(db.getStudentEnrollments(orgId, filters));

const enrollmentParentScope = async (req: PlatformRequest, client?: IdentityConnection) => {
  const role = organizationRoleOf(req);
  const userId = academicUser(req).id;
  const orgId = academicOrganization(req).id;
  const { studentId } = req.query as Record<string, string>;
  let parentChildIds: string[] | undefined;
  if (role === 'PARENT') {
    const links = client
      ? await listParentStudentLinksInTransaction(client, orgId, { parentId: userId })
      : await listParentStudentLinks(orgId, { parentId: userId }, userId);
    parentChildIds = links.map((link) => link.studentId);
    if (studentId && !parentChildIds.includes(studentId)) return { denied: true as const, parentChildIds };
  }
  return { denied: false as const, parentChildIds };
};

const listEnrollmentsInTransaction = async (req: PlatformRequest, client?: IdentityConnection) => {
  const orgId = academicOrganization(req).id;
  const { studentId } = req.query as Record<string, string>;

  const parentScope = await enrollmentParentScope(req, client);
  if (parentScope.denied) return { denied: true as const };
  const parentChildIds = parentScope.parentChildIds;
  if (parentChildIds?.length === 0) return { denied: false as const, enrollments: [] };
  const teacherScope = await enrollmentTeacherScope(req);
  if (teacherScope.denied) return { denied: true as const };
  const teacherClassroomIds = teacherScope.teacherClassroomIds;
  const filters = enrollmentReadFilters(req, parentChildIds);
  const enrollments = await readScopedEnrollments(client, orgId, filters);
  if (teacherClassroomIds) return teacherVisibleEnrollments(enrollments, studentId, teacherClassroomIds);
  return {
    denied: false as const,
    enrollments,
  };

};



const sendEnrollmentError = (error: unknown, res: express.Response): express.Response => {
  const persistenceError = getStudentPersistenceError(error);
  if (persistenceError) {
    return res.status(persistenceError.status).json({
      success: false,
      error: persistenceError.code,
    });
  }
  return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
};

const enrollmentConflictData = (result: { data?: unknown }) => result.data ? { data: result.data } : {};
const requestsAnotherStudent = (role: string | undefined, studentId: string | undefined, userId: string): boolean =>
  role === 'STUDENT' && Boolean(studentId) && studentId !== userId;
const hasEnrollmentFields = (body: PlatformRequest['body']): boolean =>
  Boolean(body.studentId && body.classroomId && body.academicYearId);
const hasInvalidEnrollmentStatus = (status: StudentEnrollmentStatus | undefined): boolean =>
  Boolean(status) && !VALID_ENROLLMENT_STATUSES.includes(status as StudentEnrollmentStatus);
const isEnrollmentStudent = (student: Awaited<ReturnType<typeof identity.getUserById>>): boolean =>
  Boolean(student) && student?.role === 'STUDENT';
const hasInvalidEnrollmentClassroom = async (classroomId: string | undefined, orgId: string): Promise<boolean> => {
  if (!classroomId) return false;
  return !(await identity.isClassroomInOrg(classroomId, orgId));
};

const validateEnrollmentPlacement = async (req: PlatformRequest, res: express.Response): Promise<express.Response | undefined> => {
  const { studentId, classroomId } = req.body;
  const orgId = academicOrganization(req).id;
  const student = await identity.getUserById(studentId, orgId);
  if (!isEnrollmentStudent(student)) {
    return res.status(400).json({ success: false, error: 'INVALID_STUDENT', message: 'الطالب غير موجود أو نوع الحساب غير صحيح' });
  }
  if (!(await identity.isClassroomInOrg(classroomId, orgId))) {
    return res.status(400).json({ success: false, error: 'INVALID_CLASSROOM', message: 'الشعبة الدراسية غير صالحة' });
  }

  return undefined;
};

const validateEnrollmentInput = (req: PlatformRequest, res: express.Response): express.Response | undefined => {
  const { status } = req.body;
  if (!hasEnrollmentFields(req.body)) {
    return res.status(400).json({
      success: false,
      error: 'MISSING_FIELDS',
      message: 'الطالب والشعبة والسنة الأكاديمية مطلوبة لتسجيل الطالب',
    });
  }
  if (hasInvalidEnrollmentStatus(status)) {
    return res.status(400).json({
      success: false,
      error: 'INVALID_STATUS',
      message: 'حالة التسجيل غير صالحة',
    });
  }

  return undefined;
};

export const academicEnrollmentsRoutes = express.Router();

// ==========================================
// 7. Student Enrollments
// ==========================================



academicEnrollmentsRoutes.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const userId = academicUser(req).id;
    const orgId = academicOrganization(req).id;
    const { studentId } = req.query as Record<string, string>;
    const role = organizationRoleOf(req);

    if (requestsAnotherStudent(role, studentId, userId)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذا الطالب' });
    }

    const result = await identity.transaction((client) => listEnrollmentsInTransaction(req, client), orgId, userId);
    if (result.denied) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذا الطالب' });
    return res.json({ success: true, data: result.enrollments });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicEnrollmentsRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const inputError = validateEnrollmentInput(req, res);
    if (inputError) return inputError;

    const orgId = academicOrganization(req).id;
    const placementError = await validateEnrollmentPlacement(req, res);
    if (placementError) return placementError;

    const result = await identity.transaction((client) => createEnrollmentInTransaction(req, client), orgId, academicUser(req).id);

    if ('error' in result) {
      return res.status(result.status).json({
        success: false,
        error: result.error,
        message: result.message,
        ...enrollmentConflictData(result),
      });
    }

    return res.status(201).json({ success: true, data: result.enrollment });
  } catch (error) {
    return sendEnrollmentError(error, res);
  }
});

academicEnrollmentsRoutes.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { classroomId, status } = req.body;
    const orgId = academicOrganization(req).id;

    if (hasInvalidEnrollmentStatus(status)) {
      return res.status(400).json({ success: false, error: 'INVALID_STATUS', message: 'حالة التسجيل غير صالحة' });
    }

    if (await hasInvalidEnrollmentClassroom(classroomId, orgId)) {
      return res.status(400).json({ success: false, error: 'INVALID_CLASSROOM', message: 'الشعبة غير صالحة' });
    }

    const result = await identity.transaction((client) => updateEnrollmentInTransaction(req, client), orgId, academicUser(req).id);

    if (result.notFound) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'تسجيل الطالب غير موجود' });
    }

    return res.json({ success: true, data: result.updated });
  } catch (error) {
    return sendEnrollmentError(error, res);
  }
});

academicEnrollmentsRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = academicOrganization(req).id;
    const result = await identity.transaction(async (client) => {
      if (client) {
        const enrRes = await client.query(
          'SELECT student_id, classroom_id, status FROM student_enrollments WHERE id = $1 AND organization_id = $2 FOR UPDATE',
          [req.params.id, orgId],
        );
        if (!enrRes.rows[0]) return false;
        const row = enrRes.rows[0];

        await client.query('DELETE FROM student_enrollments WHERE id = $1 AND organization_id = $2', [req.params.id, orgId]);

        if (row.status === 'ACTIVE' && row.classroom_id) {
          await client.query(
            'UPDATE organization_memberships SET classroom_id = NULL WHERE organization_id = $1 AND user_id = $2 AND classroom_id = $3',
            [orgId, row.student_id, row.classroom_id],
          );
        }
        return true;
      } else {
        return db.deleteStudentEnrollment(req.params.id, orgId);
      }
    }, orgId, academicUser(req).id);

    if (!result) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'تسجيل الطالب غير موجود' });
    }
    return res.json({ success: true, message: 'تم إلغاء قيد الطالب بنجاح' });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
