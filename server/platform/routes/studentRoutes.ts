import { teacherCourseAccessSql } from '../teacherCourseAccess.ts';
import { identity } from '../identity/index.ts';
import { credentialStatusOf } from '../credentialStatus.ts';
import { issueAccountCredentialSetup } from '../accountCredentialSetup.ts';
import * as sis from '../studentPersistence.ts';
import { applyStudentPlacement } from '../studentLifecycle.ts';
import { studentLifecycleRouter } from './studentLifecycleRoutes.ts';
import { parseStudentBehaviorInput, parseStudentBehaviorPatch } from '../studentBehaviorInput.ts';
import express from 'express';
import { db } from '../db.ts';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { organizationRoleOf, requireAuth, requireRoles } from '../auth.ts';
import {
  isParentLinkedToStudent,
  isParentLinkedToStudentInTransaction,
  listParentStudentLinks,
  listParentStudentLinksInTransaction,
} from '../parentLinkPersistence.ts';
import type {
  StudentLifecycleStatus,
  StudentGender,
  StudentBloodType,
} from '../types.ts';
import { generateInviteCode, sanitizeString, isValidEmail } from '../security.ts';

export const studentRouter = express.Router();

studentRouter.use(requireAuth);

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_GENDERS: StudentGender[] = ['MALE', 'FEMALE'];
const VALID_BLOOD_TYPES: StudentBloodType[] = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
  'UNKNOWN',
];

function sendStudentError(res: express.Response, error: unknown) {
  const expected = sis.getStudentPersistenceError(error);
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
  return res.status(expected?.status ?? 500).json({ success: false, error: expected?.code ?? 'SERVER_ERROR', message: expected ? messages[expected.code] : undefined });
}

async function studentRecord(client: sis.StudentQuery | undefined, orgId: string, studentId: string) {
  return client ? sis.getStudentRecord(client, orgId, studentId) : db.getStudentRecordByStudentId(studentId, orgId);
}

async function studentEnrollments(client: sis.StudentQuery | undefined, orgId: string, studentId?: string) {
  return client ? sis.getStudentEnrollments(client, orgId, studentId) : db.getStudentEnrollments(orgId, { studentId });
}

async function studentBehaviorRecords(
  client: sis.StudentQuery | undefined,
  orgId: string,
  filters: { studentId?: string } = {},
) {
  return client ? sis.getStudentBehaviorRecords(client, orgId, filters) : db.getStudentBehaviorRecords(orgId, filters);
}

async function placementYear(client: sis.StudentQuery | undefined, orgId: string, classroomId?: string, academicYearId?: string) {
  if (classroomId) {
    if (client) {
      const year = await sis.resolveAcademicYear(client, orgId, academicYearId);
      await sis.assertEnrollmentReferences(client, orgId, classroomId, year.id);
      return year;
    }
    if (!db.getClassroomById(classroomId, orgId)) throw new sis.StudentPersistenceError('INVALID_CLASSROOM');
    const year = academicYearId ? db.getAcademicYearById(academicYearId, orgId) : db.getCurrentAcademicYear(orgId);
    if (!year) throw new sis.StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    return year;
  }
  if (academicYearId) {
    if (client) return sis.resolveAcademicYear(client, orgId, academicYearId);
    const year = db.getAcademicYearById(academicYearId, orgId);
    if (!year) throw new sis.StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    return year;
  }
}

// Helper to check if caller is authorized to view a specific student
async function canAccessStudent(req: PlatformRequest, studentId: string, client?: sis.StudentQuery): Promise<boolean> {
  if (!req.user || !req.organization) return false;
  const role = organizationRoleOf(req);
  if (role === 'ORG_ADMIN' || role === 'SUPER_ADMIN') return true;
  if (role === 'TEACHER') {
    const student = await identity.getUserById(studentId, req.organization.id);
    if (!student || student.role !== 'STUDENT') return false;
    let scope: { classroomIds: string[] };
    let enrollments: Awaited<ReturnType<typeof studentEnrollments>>;
    if (client) {
      const membership = await client.query(
        `SELECT 1 FROM organization_memberships
         WHERE organization_id=$1 AND user_id=$2 AND role='STUDENT' AND status='ACTIVE'
         FOR SHARE`,
        [req.organization.id, studentId],
      );
      if (membership.rowCount !== 1) return false;
      const [courses, assignments, activeEnrollments] = await Promise.all([
        client.query(
          `SELECT c.classroom_id FROM courses c JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id WHERE c.organization_id=$1 AND ${teacherCourseAccessSql('$2')} FOR SHARE OF c,t`,
          [req.organization.id, req.user.id],
        ),
        client.query(
          `SELECT classroom_id FROM teacher_assignments
           WHERE organization_id=$1 AND teacher_id=$2 AND status='ACTIVE' FOR SHARE`,
          [req.organization.id, req.user.id],
        ),
        client.query(
          `SELECT classroom_id FROM student_enrollments
           WHERE organization_id=$1 AND student_id=$2 AND status='ACTIVE' FOR SHARE`,
          [req.organization.id, studentId],
        ),
      ]);
      scope = {
        classroomIds: [...new Set([
          ...courses.rows.map((row) => String(row.classroom_id)),
          ...assignments.rows.map((row) => String(row.classroom_id)),
        ])],
      };
      enrollments = await studentEnrollments(client, req.organization.id, studentId);
      if (!activeEnrollments.rowCount) return false;
    } else {
      const [teacherScope, studentScope] = await Promise.all([
        academicPersistence.getTeacherAcademicScope(req.organization.id, req.user.id),
        identity.transaction((tx) => studentEnrollments(tx, req.organization!.id, studentId), req.organization.id, req.user.id),
      ]);
      scope = teacherScope;
      enrollments = studentScope;
    }
    return enrollments.some((enrollment) =>
      enrollment.status === 'ACTIVE' &&
      scope.classroomIds.includes(enrollment.classroomId));
  }
  if (role === 'STUDENT' && req.user.id === studentId) {
    if (client) {
      const membership = await client.query(
        `SELECT 1 FROM organization_memberships
         WHERE organization_id=$1 AND user_id=$2 AND role='STUDENT' AND status='ACTIVE'
         FOR SHARE`,
        [req.organization.id, studentId],
      );
      return membership.rowCount === 1;
    }
    const membership = db.getMembership(studentId, req.organization.id);
    return membership?.role === 'STUDENT' && membership.status === 'ACTIVE';
  }
  if (role === 'PARENT') {
    return client
      ? isParentLinkedToStudentInTransaction(client, req.organization.id, req.user.id, studentId)
      : isParentLinkedToStudent(req.organization.id, req.user.id, studentId, req.user.id);
  }
  return false;
}

// 1. GET /api/v1/students (Directory & SIS Filter)
studentRouter.get(
  '/',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const orgId = req.organization!.id;
      const classroomId = req.query.classroomId as string | undefined;
      const gradeLevelId = req.query.gradeLevelId as string | undefined;
      const status = req.query.status as StudentLifecycleStatus | undefined;
      const search = (req.query.search as string | undefined)?.toLowerCase().trim();

      // Retrieve all students belonging to the organization
      const { studentUsers, allRecords, allEnrollments, allBehaviors, allParents, classrooms } = await identity.transaction(async (client) => {
        let studentUsers = await identity.getUsersByOrg(orgId, 'STUDENT');
        const allRecords = client ? await sis.getStudentRecords(client, orgId) : db.getStudentRecords(orgId);
        const allEnrollments = await studentEnrollments(client, orgId);
        const allBehaviors = await studentBehaviorRecords(client, orgId);
        const allParents = client
          ? await listParentStudentLinksInTransaction(client, orgId)
          : await listParentStudentLinks(orgId, {}, req.user!.id);
        let teacherClassroomIds: Set<string> | undefined;
        let lockedActiveEnrollments: Map<string, string> | undefined;
        if (organizationRoleOf(req) === 'TEACHER') {
          if (client) {
            const [courses, assignments, enrollments] = await Promise.all([
              client.query(
                `SELECT c.classroom_id FROM courses c JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id WHERE c.organization_id=$1 AND ${teacherCourseAccessSql('$2')} FOR SHARE OF c,t`,
                [orgId, req.user!.id],
              ),
              client.query(
                `SELECT classroom_id FROM teacher_assignments
                 WHERE organization_id=$1 AND teacher_id=$2 AND status='ACTIVE' FOR SHARE`,
                [orgId, req.user!.id],
              ),
              client.query(
                `SELECT e.student_id,e.classroom_id FROM student_enrollments e
                 JOIN organization_memberships m
                   ON m.user_id=e.student_id AND m.organization_id=e.organization_id
                  AND m.role='STUDENT' AND m.status='ACTIVE'
                 WHERE e.organization_id=$1 AND e.status='ACTIVE'
                 FOR SHARE OF e,m`,
                [orgId],
              ),
            ]);
            teacherClassroomIds = new Set([
              ...courses.rows.map((row) => String(row.classroom_id)),
              ...assignments.rows.map((row) => String(row.classroom_id)),
            ]);
            lockedActiveEnrollments = new Map(
              enrollments.rows.map((row) => [String(row.student_id), String(row.classroom_id)]),
            );
          } else {
            teacherClassroomIds = new Set((await academicPersistence.getTeacherAcademicScope(orgId, req.user!.id)).classroomIds);
          }
        }
        if (teacherClassroomIds) {
          const authorizedStudents = new Set(allEnrollments
            .filter((enrollment) => enrollment.status === 'ACTIVE' && teacherClassroomIds!.has(enrollment.classroomId)
              && (!lockedActiveEnrollments || lockedActiveEnrollments.get(enrollment.studentId) === enrollment.classroomId))
            .map((enrollment) => enrollment.studentId));
          studentUsers = studentUsers.filter((student) => authorizedStudents.has(student.id));
        }
        const classrooms = new Map<string, sis.StudentClassroomDetails>();
        const allClassroomIds = new Set<string>([
          ...studentUsers.map((s) => s.classroomId).filter((id): id is string => Boolean(id)),
          ...allEnrollments.map((e) => e.classroomId).filter((id): id is string => Boolean(id)),
        ]);
        for (const id of allClassroomIds) {
          if (client) {
            const classroom = await sis.getClassroomDetails(client, orgId, id);
            if (classroom) classrooms.set(id, classroom);
          } else {
            const classroom = db.getClassroomById(id, orgId);
            if (classroom) classrooms.set(id, { ...classroom, gradeLevelName: db.getGradeLevelById(classroom.gradeLevelId, orgId)?.name });
          }
        }
        return { studentUsers, allRecords, allEnrollments, allBehaviors, allParents, classrooms };
      }, orgId, req.user!.id);
      const recordsMap = new Map(allRecords.map((r) => [r.studentId, r]));
      const enrollmentsByStudent = new Map<string, typeof allEnrollments>();
      for (const enr of allEnrollments) {
        const list = enrollmentsByStudent.get(enr.studentId) || [];
        list.push(enr);
        enrollmentsByStudent.set(enr.studentId, list);
      }

      const parentsByStudent = new Map<string, typeof allParents>();
      for (const parent of allParents) {
        const list = parentsByStudent.get(parent.studentId) || [];
        list.push(parent);
        parentsByStudent.set(parent.studentId, list);
      }

      const pointsByStudent = new Map<string, number>();
      for (const beh of allBehaviors) {
        const cur = pointsByStudent.get(beh.studentId) || 0;
        pointsByStudent.set(beh.studentId, cur + (beh.points || 0));
      }

      // Build enriched student SIS item using student_enrollments as the source of truth
      let results = studentUsers.map((u) => {
        const rec = recordsMap.get(u.id);
        const enrollments = enrollmentsByStudent.get(u.id) || [];
        const activeEnrollment = enrollments.find((e) => e.status === 'ACTIVE');
        const suspendedEnrollment = rec?.status === 'SUSPENDED' ? enrollments.find((e) => e.status === 'SUSPENDED') : undefined;
        const effectiveClassroomId = activeEnrollment
          ? activeEnrollment.classroomId
          : suspendedEnrollment
            ? (suspendedEnrollment.classroomId ?? u.classroomId)
            : !rec && enrollments.length === 0
              ? u.classroomId
              : undefined;
        const classroom = effectiveClassroomId ? classrooms.get(effectiveClassroomId) : undefined;

        return {
          id: u.id,
          studentUserId: u.id,
          email: u.email,
          fullName: u.fullName,
          studentIdNumber: u.studentIdNumber,
          phone: u.phone,
          avatarUrl: u.avatarUrl,
          isActive: u.isActive,
          credentialStatus: credentialStatusOf(u),
          classroomId: effectiveClassroomId,
          classroomName: activeEnrollment?.classroomName || classroom?.name || suspendedEnrollment?.classroomName,
          gradeLevelId: activeEnrollment?.gradeLevelId || classroom?.gradeLevelId || suspendedEnrollment?.gradeLevelId,
          gradeLevelName: activeEnrollment?.gradeLevelName || classroom?.gradeLevelName || suspendedEnrollment?.gradeLevelName,
          academicYearId: activeEnrollment?.academicYearId,
          academicYearName: activeEnrollment?.academicYearName,
          rollNumber: activeEnrollment?.rollNumber,
          currentEnrollment: activeEnrollment,
          enrollments,
          parents: parentsByStudent.get(u.id) || [],
          record: rec,
          status: rec?.status || (u.isActive ? 'ACTIVE' : 'WITHDRAWN'),
          nationalId: rec?.nationalId,
          dateOfBirth: rec?.dateOfBirth,
          gender: rec?.gender,
          bloodType: rec?.bloodType,
          emergencyContactName: rec?.emergencyContactName,
          emergencyContactPhone: rec?.emergencyContactPhone,
          giftedProgram: rec?.giftedProgram || false,
          behaviorPoints: pointsByStudent.get(u.id) || 0,
          createdAt: u.createdAt,
        };
      });

      // Filter by classroom using ACTIVE student_enrollments as source of truth
      if (classroomId) {
        results = results.filter(
          (s) =>
            s.currentEnrollment?.classroomId === classroomId ||
            (!s.record && (!s.enrollments || s.enrollments.length === 0) && s.classroomId === classroomId),
        );
      }

      // Filter by grade level
      if (gradeLevelId) {
        results = results.filter((s) => s.gradeLevelId === gradeLevelId);
      }

      // Filter by lifecycle status
      if (status) {
        results = results.filter((s) => s.status === status);
      }

      // Filter by search term (name, email, studentIdNumber, nationalId)
      if (search) {
        results = results.filter(
          (s) =>
            s.fullName.toLowerCase().includes(search) ||
            s.email.toLowerCase().includes(search) ||
            (s.studentIdNumber && s.studentIdNumber.toLowerCase().includes(search)) ||
            (s.nationalId && s.nationalId.toLowerCase().includes(search))
        );
      }

      res.json({
        success: true,
        data: results,
      });
    } catch {
      res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
);

// 2. GET /api/v1/students/:studentId (Individual Record)
studentRouter.get('/:studentId', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { studentId } = req.params;
    const orgId = req.organization!.id;

    const result = await identity.transaction(async (client) => {
      if (!await canAccessStudent(req, studentId, client)) return { denied: true as const };
      const studentUser = await identity.getUserById(studentId, orgId);
      if (!studentUser || studentUser.role !== 'STUDENT') return { missing: true as const };
      return {
        denied: false as const,
        missing: false as const,
        studentUser,
        record: await studentRecord(client, orgId, studentId),
        enrollments: await studentEnrollments(client, orgId, studentId),
        parents: client
          ? await listParentStudentLinksInTransaction(client, orgId, { studentId })
          : await listParentStudentLinks(orgId, { studentId }, req.user!.id),
      };
    }, orgId, req.user!.id);
    if (result.denied) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بالوصول لهذا السجل' });
    if (result.missing) return res.status(404).json({ success: false, error: 'STUDENT_NOT_FOUND', message: 'الطالب غير موجود' });

    const activeEnrollment = result.enrollments.find((e) => e.status === 'ACTIVE');
    const suspendedEnrollment = result.record?.status === 'SUSPENDED'
      ? result.enrollments.find((e) => e.status === 'SUSPENDED')
      : undefined;
    const effectiveClassroomId = activeEnrollment
      ? activeEnrollment.classroomId
      : suspendedEnrollment
        ? (suspendedEnrollment.classroomId ?? result.studentUser.classroomId)
        : !result.record && result.enrollments.length === 0
          ? result.studentUser.classroomId
          : undefined;

    res.json({
      success: true,
      data: {
        student: { ...result.studentUser, classroomId: effectiveClassroomId, credentialStatus: credentialStatusOf(result.studentUser) },
        record: result.record,
        enrollments: result.enrollments,
        parents: result.parents,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// 3. GET /api/v1/students/:studentId/dossier (Complete Holistic SIS Profile)
studentRouter.get('/:studentId/dossier', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { studentId } = req.params;
    const orgId = req.organization!.id;

    const result = await identity.transaction(async (client) => {
      if (!await canAccessStudent(req, studentId, client)) return { denied: true as const };
      const student = await identity.getUserById(studentId, orgId);
      if (!student || student.role !== 'STUDENT') return { missing: true as const };
      const legacy = client ? undefined : db.getStudentDossier(studentId, orgId);
      const record = await studentRecord(client, orgId, studentId);
      const enrollments = await studentEnrollments(client, orgId, studentId);
      const activeEnrollment = enrollments.find((e) => e.status === 'ACTIVE');
      const suspendedEnrollment = record?.status === 'SUSPENDED'
        ? enrollments.find((e) => e.status === 'SUSPENDED')
        : undefined;
      const effectiveClassroomId = activeEnrollment
        ? activeEnrollment.classroomId
        : suspendedEnrollment
          ? (suspendedEnrollment.classroomId ?? student.classroomId)
          : !record && enrollments.length === 0
            ? student.classroomId
            : undefined;
      const behaviorRecords = await studentBehaviorRecords(client, orgId, { studentId });
      const parents = client
        ? await listParentStudentLinksInTransaction(client, orgId, { studentId })
        : await listParentStudentLinks(orgId, { studentId }, req.user!.id);
      const stats = client
        ? await sis.getStudentDossierStats(client, orgId, studentId, effectiveClassroomId)
        : {
            attendanceStats: legacy?.attendanceStats,
            academicStats: legacy?.academicStats,
            academicCourses: legacy?.academicCourses,
          };
      return {
        denied: false as const,
        missing: false as const,
        ...legacy,
        student: { ...student, classroomId: effectiveClassroomId },
        record,
        enrollments,
        currentEnrollment: activeEnrollment,
        parents,
        behaviorRecords,
        behaviorPointsTotal: behaviorRecords.reduce((total, behavior) => total + behavior.points, 0),
        ...stats,
        lifecycleHistory: client ? await sis.getStudentLifecycleEvents(client, orgId, studentId) : legacy?.lifecycleHistory ?? [],
        placementHistory: client ? await sis.getStudentPlacementHistory(client, orgId, studentId) : legacy?.placementHistory ?? [],
      };
    }, orgId, req.user!.id);
    if (result.denied) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بالوصول لهذا الملف' });
    if (result.missing) return res.status(404).json({ success: false, error: 'STUDENT_NOT_FOUND', message: 'الملف الشامل للطالب غير موجود' });
    res.json({
      success: true,
      data: result,
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// 4. POST /api/v1/students (Identity, membership, SIS and placement share one transaction)
studentRouter.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const { email, fullName, nationalId, dateOfBirth, gender, emergencyContactName, emergencyContactPhone,
      emergencyContactRelationship, studentIdNumber, bloodType, nationality, admissionDate, medicalConditions,
      allergies, specialDietaryNeeds, previousSchool, specialNeedsNotes, giftedProgram,
      classroomId: requestedClassroom, academicYearId: requestedYear, rollNumber } = req.body;
    // The existing student form uses empty options for placement later and the current year.
    const classroomId = requestedClassroom === '' ? undefined : requestedClassroom;
    const academicYearId = requestedYear === '' ? undefined : requestedYear;
    if (!email || !fullName || !nationalId || !dateOfBirth || !gender || !emergencyContactName || !emergencyContactPhone) {
      throw new sis.StudentPersistenceError('MISSING_FIELDS');
    }
    const normalizedEmail = sanitizeString(email).toLowerCase();
    const cleanNationalId = sanitizeString(nationalId).trim();
    if (!isValidEmail(normalizedEmail)) throw new sis.StudentPersistenceError('INVALID_EMAIL');
    if (!cleanNationalId) throw new sis.StudentPersistenceError('INVALID_NATIONAL_ID');
    if (!DATE_REGEX.test(dateOfBirth)) throw new sis.StudentPersistenceError('INVALID_DOB');
    if (!VALID_GENDERS.includes(gender)) throw new sis.StudentPersistenceError('INVALID_GENDER');
    if (bloodType && !VALID_BLOOD_TYPES.includes(bloodType)) throw new sis.StudentPersistenceError('INVALID_BLOOD_TYPE');
    if (classroomId != null && (typeof classroomId !== 'string' || !classroomId.trim())) throw new sis.StudentPersistenceError('INVALID_CLASSROOM');
    if (academicYearId !== undefined && (typeof academicYearId !== 'string' || !academicYearId.trim())) throw new sis.StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    if (academicYearId !== undefined && !classroomId) throw new sis.StudentPersistenceError('INVALID_CLASSROOM');
    if (admissionDate !== undefined && !DATE_REGEX.test(admissionDate)) throw new sis.StudentPersistenceError('INVALID_DATE');

    const admission = admissionDate ?? new Date().toISOString().slice(0, 10);
    const cleanRollNumber = rollNumber !== undefined && String(rollNumber).trim() ? sanitizeString(String(rollNumber)).trim() : undefined;
    const result = await identity.transaction(async (client) => {
      const year = await placementYear(client, orgId, classroomId || undefined, academicYearId);
      const existingRecord = client
        ? await sis.getStudentRecordByNationalId(client, orgId, cleanNationalId)
        : db.getStudentRecordByNationalId(cleanNationalId, orgId);
      if (existingRecord) throw new sis.StudentPersistenceError('NATIONAL_ID_EXISTS');
      const existingIdentity = await identity.findUserByEmail(normalizedEmail);
      if (existingIdentity && await identity.getMembership(existingIdentity.id, orgId)) {
        throw new sis.StudentPersistenceError('EMAIL_EXISTS');
      }
      // Existing universal accounts join through the established invitation/consent flow.
      if (existingIdentity) {
        const invitation = await identity.createInvitation({
          organizationId: orgId, email: normalizedEmail, role: 'STUDENT', inviteCode: generateInviteCode(),
          fullName: sanitizeString(fullName), classroomId: classroomId || undefined,
          studentIdNumber: studentIdNumber ? sanitizeString(studentIdNumber) : undefined,
          createdBy: req.user!.id, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        });
        return { invited: true as const, email: normalizedEmail, status: 'INVITED', inviteCode: invitation.inviteCode };
      }
      const student = await identity.createUser({
        organizationId: orgId, email: normalizedEmail, fullName: sanitizeString(fullName), role: 'STUDENT',
        studentIdNumber: studentIdNumber ? sanitizeString(studentIdNumber) : 'STD-' + new Date().getFullYear() + '-' + Math.floor(1000 + Math.random() * 9000),
        classroomId: classroomId || undefined, isActive: true,
      });
      const beforeAdmission = client ? await sis.captureStudentState(client, orgId, student.id) : undefined;
      const input: sis.CreateStudentRecordInput = {
        organizationId: orgId, studentId: student.id, nationalId: cleanNationalId, dateOfBirth, gender,
        bloodType: bloodType || 'UNKNOWN', nationality: nationality ? sanitizeString(nationality) : undefined,
        admissionDate: admission, emergencyContactName: sanitizeString(emergencyContactName),
        emergencyContactPhone: sanitizeString(emergencyContactPhone),
        emergencyContactRelationship: emergencyContactRelationship ? sanitizeString(emergencyContactRelationship) : 'GUARDIAN',
        medicalConditions: medicalConditions ? sanitizeString(medicalConditions) : undefined,
        allergies: allergies ? sanitizeString(allergies) : undefined,
        specialDietaryNeeds: specialDietaryNeeds ? sanitizeString(specialDietaryNeeds) : undefined,
        previousSchool: previousSchool ? sanitizeString(previousSchool) : undefined,
        specialNeedsNotes: specialNeedsNotes ? sanitizeString(specialNeedsNotes) : undefined, giftedProgram: Boolean(giftedProgram),
      };
      const record = client ? await sis.createStudentRecord(client, input) : db.createStudentRecord({ ...input, giftedProgram: input.giftedProgram ?? false, status: 'ACTIVE' });
      const enrollment = classroomId && year
        ? client
          ? await sis.createStudentEnrollment(client, { organizationId: orgId, studentId: student.id, classroomId, academicYearId: year.id, rollNumber: cleanRollNumber })
          : db.createStudentEnrollment({ organizationId: orgId, studentId: student.id, classroomId, academicYearId: year.id, rollNumber: cleanRollNumber, status: 'ACTIVE' })
        : undefined;
      if (client) await sis.writeStudentHistory(client, {
        orgId, studentId: student.id, actorId: req.user!.id, actorEmail: req.user!.email, ip: req.ip,
        action: 'CREATE_STUDENT_SIS_RECORD', reason: 'تسجيل وقبول جديد في النظام المدرسي (SIS)',
        effectiveDate: admission, before: beforeAdmission, placementIntent: classroomId ? 'PLACED' : 'UNPLACED',
      });
      return { invited: false as const, student, record, enrollment, durableHistory: Boolean(client) };
    }, orgId, req.user!.id);
    if (result.invited) {
      return res.status(202).json({ success: true, data: { email: result.email, status: result.status, inviteCode: result.inviteCode } });
    }
    if (!result.durableHistory) {
      db.createStudentLifecycleEvent({
      organizationId: orgId, studentId: result.student.id, previousStatus: 'ACTIVE', newStatus: 'ACTIVE',
      reason: 'تسجيل وقبول جديد في النظام المدرسي (SIS)', actionBy: req.user!.id, effectiveDate: admission,
    });
    db.logAction(orgId, req.user!.id, req.user!.email, 'CREATE_STUDENT_SIS_RECORD', 'StudentRecord',
      result.record.id, { studentId: result.student.id, nationalId: cleanNationalId, fullName: result.student.fullName }, req.ip);
    }
    // Identity, membership, SIS record and enrollment have committed before setup issuance.
    const setup = await issueAccountCredentialSetup({
      user: result.student,
      organization: { name: req.organization!.name, slug: req.organization!.slug },
    });
    res.status(201).json({
      success: true,
      data: { student: { ...result.student, credentialStatus: setup.credentialStatus }, record: result.record, enrollment: result.enrollment },
      setupDelivery: setup.delivery,
    });
  } catch (error) {
    sendStudentError(res, error);
  }
});

// 5. PUT /api/v1/students/:studentId/profile (Atomic SIS and classroom placement)
studentRouter.put('/:studentId/profile', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { studentId } = req.params;
    const orgId = req.organization!.id;
    const { studentIdNumber, nationalId, dateOfBirth, gender, bloodType, nationality, emergencyContactName,
      emergencyContactPhone, emergencyContactRelationship, medicalConditions, allergies, specialDietaryNeeds,
      previousSchool, specialNeedsNotes, giftedProgram, classroomId, academicYearId, rollNumber } = req.body;
    const cleanRollNumber = rollNumber !== undefined ? sanitizeString(String(rollNumber)).trim() : undefined;
    const data = await identity.transaction(async (client) => {
      const student = await identity.getUserById(studentId, orgId);
      if (!student || student.role !== 'STUDENT') throw new sis.StudentPersistenceError('STUDENT_NOT_FOUND', 404);
      if (Object.hasOwn(req.body, 'fullName') || Object.hasOwn(req.body, 'phone')) {
        throw new sis.StudentPersistenceError('IDENTITY_FIELD_REQUIRES_OWNER_VERIFICATION');
      }
      if (nationalId !== undefined && !sanitizeString(nationalId).trim()) throw new sis.StudentPersistenceError('INVALID_NATIONAL_ID');
      if (dateOfBirth !== undefined && !DATE_REGEX.test(dateOfBirth)) throw new sis.StudentPersistenceError('INVALID_DOB');
      if (gender !== undefined && !VALID_GENDERS.includes(gender)) throw new sis.StudentPersistenceError('INVALID_GENDER');
      if (bloodType !== undefined && !VALID_BLOOD_TYPES.includes(bloodType)) throw new sis.StudentPersistenceError('INVALID_BLOOD_TYPE');
      if (classroomId != null && typeof classroomId !== 'string') throw new sis.StudentPersistenceError('INVALID_CLASSROOM');
      if (academicYearId !== undefined && (typeof academicYearId !== 'string' || !academicYearId.trim())) throw new sis.StudentPersistenceError('INVALID_ACADEMIC_YEAR');
      if (academicYearId !== undefined && classroomId === undefined) throw new sis.StudentPersistenceError('INVALID_CLASSROOM');
      if (client) await sis.assertStudentMembership(client, orgId, studentId, false);
      if (nationalId !== undefined) {
        const clean = sanitizeString(nationalId).trim();
        const existing = client ? await sis.getStudentRecordByNationalId(client, orgId, clean) : db.getStudentRecordByNationalId(clean, orgId);
        if (existing && existing.studentId !== studentId) throw new sis.StudentPersistenceError('NATIONAL_ID_EXISTS');
      }
      const updates: sis.StudentRecordPatch = {};
      if (nationalId !== undefined) updates.nationalId = sanitizeString(nationalId).trim();
      if (dateOfBirth !== undefined) updates.dateOfBirth = dateOfBirth;
      if (gender !== undefined) updates.gender = gender;
      if (bloodType !== undefined) updates.bloodType = bloodType;
      const textFields = { nationality, emergencyContactName, emergencyContactPhone, emergencyContactRelationship,
        medicalConditions, allergies, specialDietaryNeeds, previousSchool, specialNeedsNotes };
      for (const [key, value] of Object.entries(textFields)) {
        if (value !== undefined) Object.assign(updates, { [key]: sanitizeString(value) });
      }
      if (giftedProgram !== undefined) updates.giftedProgram = Boolean(giftedProgram);
      let record = await studentRecord(client, orgId, studentId);
      // A previously invited account can acquire SIS data only when real required fields are supplied.
      if (!record && client && (!nationalId || !dateOfBirth || !gender || !emergencyContactName || !emergencyContactPhone)) {
        throw new sis.StudentPersistenceError('STUDENT_RECORD_REQUIRED');
      }
      if (record) {
        record = client ? await sis.updateStudentRecord(client, orgId, studentId, updates) : db.updateStudentRecord(studentId, orgId, updates);
      } else {
        const input: sis.CreateStudentRecordInput = {
          organizationId: orgId, studentId, nationalId: nationalId ? sanitizeString(nationalId).trim() : student.studentIdNumber || 'N/A',
          dateOfBirth: dateOfBirth || '2010-01-01', gender: gender || 'MALE', bloodType: bloodType || 'UNKNOWN',
          nationality: nationality ? sanitizeString(nationality) : undefined, admissionDate: new Date().toISOString().slice(0, 10),
          emergencyContactName: emergencyContactName ? sanitizeString(emergencyContactName) : 'ولي الأمر',
          emergencyContactPhone: emergencyContactPhone ? sanitizeString(emergencyContactPhone) : '',
          emergencyContactRelationship: emergencyContactRelationship ? sanitizeString(emergencyContactRelationship) : 'GUARDIAN',
          ...updates,
        };
        record = client ? await sis.createStudentRecord(client, input) : db.createStudentRecord({ ...input, giftedProgram: input.giftedProgram ?? false, status: 'ACTIVE' });
      }
      if (classroomId !== undefined) {
        const year = client ? undefined : await placementYear(client, orgId, classroomId || undefined, academicYearId);
        if (client) {
          await applyStudentPlacement(client, {
            orgId, studentId, classroomId: classroomId || null, academicYearId, rollNumber: cleanRollNumber,
            reason: req.body.reason ? sanitizeString(req.body.reason) : 'تحديث الشعبة الدراسية للطالب',
            effectiveDate: req.body.effectiveDate ?? new Date().toISOString().slice(0, 10),
            actorId: req.user!.id, actorEmail: req.user!.email, ip: req.ip,
          });
        } else {
          const enrollments = await studentEnrollments(client, orgId, studentId);
          const current = year ? enrollments.find((e) => e.academicYearId === year.id) : undefined;
          if (classroomId && year) {
            if (current) db.updateStudentEnrollment(current.id, orgId, { classroomId, status: 'ACTIVE', ...(cleanRollNumber !== undefined ? { rollNumber: cleanRollNumber } : {}) });
            else db.createStudentEnrollment({ organizationId: orgId, studentId, classroomId, academicYearId: year.id, rollNumber: cleanRollNumber, status: 'ACTIVE' });
          }
          for (const enrollment of enrollments) {
            if (enrollment.status === 'ACTIVE' && (!classroomId || enrollment.academicYearId !== year?.id)) {
              db.updateStudentEnrollment(enrollment.id, orgId, { status: 'TRANSFERRED' });
            }
          }
        }
      } else if (academicYearId !== undefined) {
        await placementYear(client, orgId, undefined, academicYearId);
      }
      const memberUpdates: Partial<typeof student> = {};
      if (studentIdNumber !== undefined) memberUpdates.studentIdNumber = sanitizeString(studentIdNumber);
      if (!client && classroomId !== undefined) memberUpdates.classroomId = classroomId || undefined;
      if (Object.keys(memberUpdates).length) await identity.updateUser(studentId, orgId, memberUpdates);
      return { student: await identity.getUserById(studentId, orgId), record };
    }, orgId, req.user!.id);
    db.logAction(orgId, req.user!.id, req.user!.email, 'UPDATE_STUDENT_PROFILE', 'StudentRecord', data.record?.id || studentId, { studentId }, req.ip);
    res.json({ success: true, data });
  } catch (error) {
    sendStudentError(res, error);
  }
});

// 5b. Student Lifecycle & Placement Router (Transfer, Status Transition, Batch Promotion)
studentRouter.use(studentLifecycleRouter);

// 7. GET /api/v1/students/:studentId/behavior (Behavior Records)
studentRouter.get('/:studentId/behavior', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { studentId } = req.params;
    const orgId = req.organization!.id;

    const result = await identity.transaction(async (client) => {
      const membership = client
        ? await client.query(
            `SELECT role,status FROM organization_memberships
             WHERE organization_id=$1 AND user_id=$2 FOR SHARE`,
            [orgId, studentId],
          )
        : undefined;
      const activeStudent = membership
        ? membership.rows[0]?.role === 'STUDENT' && membership.rows[0]?.status === 'ACTIVE'
          && (await identity.getUserById(studentId, orgId))?.isActive === true
        : (() => {
            const fallback = db.getMembership(studentId, orgId);
            return fallback?.role === 'STUDENT' && fallback.status === 'ACTIVE'
              && db.getUserById(studentId, orgId)?.isActive === true;
          })();
      if (!activeStudent) return { missing: true as const };
      if (!await canAccessStudent(req, studentId, client)) return { denied: true as const };
      return {
        denied: false as const,
        missing: false as const,
        records: await studentBehaviorRecords(client, orgId, { studentId }),
      };
    }, orgId, req.user!.id);
    if (result.missing) return res.status(404).json({ success: false, error: 'STUDENT_NOT_FOUND' });
    if (result.denied) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بالوصول لسجل السلوك' });
    res.json({
      success: true,
      data: result.records,
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// 8. POST /api/v1/students/:studentId/behavior (Add Behavior / Merit Incident)
studentRouter.post(
  '/:studentId/behavior',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { studentId } = req.params;
      const orgId = req.organization!.id;
      const actorId = req.user?.id;
      if (!actorId) return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
      const parsed = parseStudentBehaviorInput(req.body, {
        organizationId: orgId, studentId, recordedBy: actorId,
      });
      if (!parsed.ok) {
        return res.status(400).json({ success: false, error: parsed.error });
      }
      const input = parsed.value;
      const behavior = await identity.transaction(async (client) => {
        if (!await canAccessStudent(req, studentId, client)) throw new sis.StudentPersistenceError('FORBIDDEN', 403);
        if (client) return sis.createStudentBehaviorRecord(client, input);
        const studentUser = await identity.getUserById(studentId, orgId);
        if (!studentUser || studentUser.role !== 'STUDENT') throw new sis.StudentPersistenceError('STUDENT_NOT_FOUND', 404);
        return db.createStudentBehaviorRecord(input);
      }, orgId, actorId);

      db.logAction(
        orgId,
        actorId,
        req.user?.email,
        'LOG_STUDENT_BEHAVIOR',
        'StudentBehaviorRecord',
        behavior.id,
        { studentId, type: input.type, points: input.points },
        req.ip
      );

      res.status(201).json({
        success: true,
        data: behavior,
      });
    } catch (error) {
      sendStudentError(res, error);
    }
  }
);

// 9. PUT /api/v1/students/behavior/:behaviorId (Update / Resolve Behavior Record)
studentRouter.put(
  '/behavior/:behaviorId',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { behaviorId } = req.params;
      const orgId = req.organization!.id;
      const parsed = parseStudentBehaviorPatch(req.body);
      if (!parsed.ok) return res.status(400).json({ success: false, error: parsed.error });

      const { existing, updated } = await identity.transaction(async (client) => {
        const existing = client
          ? await sis.getStudentBehaviorRecordById(client, orgId, behaviorId, true)
          : db.getStudentBehaviorRecordById(behaviorId, orgId);
        if (!existing) return { existing: undefined, updated: undefined };
        if (!await canAccessStudent(req, existing.studentId, client)) {
          throw new sis.StudentPersistenceError('FORBIDDEN', 403);
        }
        const updated = client
          ? await sis.updateStudentBehaviorRecord(client, orgId, behaviorId, parsed.value)
          : db.updateStudentBehaviorRecord(behaviorId, orgId, parsed.value);
        return { existing, updated };
      }, orgId, req.user!.id);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'RECORD_NOT_FOUND', message: 'السجل السلوكي غير موجود' });
      }
      if (!updated) return res.status(404).json({ success: false, error: 'RECORD_NOT_FOUND' });
      res.json({
        success: true,
        data: updated,
      });
    } catch (error) {
      sendStudentError(res, error);
    }
  }
);

// 10. DELETE /api/v1/students/behavior/:behaviorId (Delete Behavior Record)
studentRouter.delete(
  '/behavior/:behaviorId',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { behaviorId } = req.params;
      const orgId = req.organization!.id;

      const { existing, deleted } = await identity.transaction(async (client) => {
        if (client) {
          const existing = await sis.getStudentBehaviorRecordById(client, orgId, behaviorId, true);
          return {
            existing,
            deleted: existing ? await sis.deleteStudentBehaviorRecord(client, orgId, behaviorId) : false,
          };
        }
        const existing = db.getStudentBehaviorRecordById(behaviorId, orgId);
        return {
          existing,
          deleted: existing ? db.deleteStudentBehaviorRecord(behaviorId, orgId) : false,
        };
      }, orgId, req.user!.id);
      if (!existing || !deleted) {
        return res.status(404).json({ success: false, error: 'RECORD_NOT_FOUND', message: 'السجل السلوكي غير موجود' });
      }

      res.json({
        success: true,
        message: 'تم حذف السجل السلوكي بنجاح',
      });
    } catch (error) {
      sendStudentError(res, error);
    }
  }
);
