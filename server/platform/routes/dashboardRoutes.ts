import { identity } from '../identity/index.ts';
import * as sis from '../studentPersistence.ts';
import express from 'express';
import type { Organization, StudentAcademicPerformanceSummary } from '../../../src/platform/types.ts';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import { db } from '../db.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { getAcademicDashboardAnalytics } from '../academicDashboardAnalytics.ts';
import { GradebookPersistenceError, gradebookPersistence } from '../gradebookPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { organizationRoleOf, requireAuth, requireRoles } from '../auth.ts';
import { listParentStudentLinks } from '../parentLinkPersistence.ts';
import { listAuditLogs, recordAuditLog } from '../auditLogPersistence.ts';
import { validateOrganizationSettingsLocation } from '../organizationSettingsValidation.ts';

export const dashboardRouter = express.Router();

dashboardRouter.use(requireAuth);

export const summarizeDashboardAttendance = (attendance: Array<{ status: string }>) => {
  const eligibleAttendance = attendance.filter((record) => record.status !== 'EXCUSED');
  const presentOrLateRecords = eligibleAttendance.filter(
    (record) => record.status === 'PRESENT' || record.status === 'LATE'
  ).length;
  return {
    attendanceRate: eligibleAttendance.length > 0
      ? Math.round((presentOrLateRecords / eligibleAttendance.length) * 100)
      : null,
    attendanceRecordCount: attendance.length,
    attendanceEligibleRecordCount: eligibleAttendance.length,
    presentOrLateRecords,
  };
};

export const dateInTimeZone = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: 'year' | 'month' | 'day') => parts.find((value) => value.type === type)?.value;
  const year = part('year');
  const month = part('month');
  const day = part('day');
  if (!year || !month || !day) throw new Error('ORGANIZATION_DATE_UNAVAILABLE');
  return `${year}-${month}-${day}`;
};

export const summarizeActiveMemberships = (members: Array<{ isActive: boolean; membershipStatus?: string }>) => {
  const currentMemberships = members.filter((member) => member.membershipStatus !== 'REVOKED');
  return {
    activeCount: currentMemberships.filter((member) => member.isActive).length,
    membershipCount: currentMemberships.length,
  };
};

// GET /api/v1/dashboard/stats (Role-adaptive aggregated metrics)
dashboardRouter.get('/stats', async (req: PlatformRequest, res: express.Response) => {
  try {
    const organization = req.organization;
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
    const orgId = organization.id;
    const role = organizationRoleOf(req);

    if (role === 'ORG_ADMIN' || role === 'SUPER_ADMIN') {
      const studentCounts = summarizeActiveMemberships(await identity.getUsersByOrg(orgId, 'STUDENT'));
      const teacherCounts = summarizeActiveMemberships(await identity.getUsersByOrg(orgId, 'TEACHER'));
      const classrooms = await academicPersistence.getClassrooms(orgId);
      const courses = await academicPersistence.getCourses(orgId);
      const assignments = await academicPersistence.getAssignmentsByOrg(orgId);
      const attendanceDate = dateInTimeZone(new Date(), organization.timezone);
      const attendance = await academicPersistence.getAttendanceRecords(orgId, { date: attendanceDate });
      const attendanceSummary = summarizeDashboardAttendance(attendance);

      return res.json({
        success: true,
        data: {
          role: 'ORG_ADMIN',
          totalStudents: studentCounts.activeCount,
          studentMembershipCount: studentCounts.membershipCount,
          totalTeachers: teacherCounts.activeCount,
          teacherMembershipCount: teacherCounts.membershipCount,
          totalClassrooms: classrooms.length,
          totalCourses: courses.length,
          totalAssignments: assignments.length,
          ...attendanceSummary,
          attendanceDate,
          timezone: organization.timezone,
          generatedAt: new Date().toISOString(),
          recentLogs: await listAuditLogs(orgId, 5, user.id),
        },
      });
    }

    if (role === 'TEACHER') {
      const myCourses = await academicPersistence.getCourses(orgId, user.id);
      const courseIds = myCourses.map((c) => c.id);
      const classroomIds = new Set(myCourses.map((course) => course.classroomId));
      const activeStudents = (await identity.getUsersByOrg(orgId, 'STUDENT')).filter(
        (student) => student.isActive && student.membershipStatus !== 'REVOKED'
          && student.classroomId && classroomIds.has(student.classroomId),
      );
      const totalStudents = new Set(activeStudents.map((student) => student.id)).size;

      const myAssignments = (await academicPersistence.getAssignmentsByOrg(orgId)).filter((a) => courseIds.includes(a.courseId));
      let pendingGrading = 0;

      for (const a of myAssignments) {
        const subs = await academicPersistence.getSubmissionsByAssignment(a.id, orgId);
        pendingGrading += subs.filter((s) => s.score === undefined).length;
      }

      return res.json({
        success: true,
        data: {
          role: 'TEACHER',
          activeCoursesCount: myCourses.length,
          totalEnrolledStudents: totalStudents,
          totalAssignmentsCount: myAssignments.length,
          pendingGradingCount: pendingGrading,
          myCourses,
        },
      });
    }

    if (role === 'PARENT') {
      const postgres = getPostgresPool();
      if (!postgres && process.env.NODE_ENV === 'production') {
        throw new Error('PostgreSQL is required for parent dashboard data in production.');
      }
      const links = await listParentStudentLinks(orgId, { parentId: user.id }, user.id);
      const childrenSummaries = await Promise.all(links.map(async (link) => {
        const studentUser = (await identity.getUserById(link.studentId, orgId));
        let performance: StudentAcademicPerformanceSummary;
        if (postgres) {
          try {
            performance = await gradebookPersistence.getStudentPerformance(link.studentId, orgId, {
              id: user.id,
              email: user.email,
              role: 'PARENT',
            });
          } catch (error) {
            if (!(error instanceof GradebookPersistenceError) || error.code !== 'STUDENT_NOT_FOUND') throw error;
            performance = {
              studentId: link.studentId,
              studentName: studentUser?.fullName || link.studentName || 'طالب',
              enrolledCoursesCount: 0,
              totalAssessmentsCount: 0,
              completedAssessmentsCount: 0,
              pendingAssessmentsCount: 0,
              overallGpaPercent: 0,
              letterGrade: 'N/A',
              courses: [],
            };
          }
        } else {
          performance = db.getStudentAcademicPerformance(link.studentId, orgId);
        }
        const attendance = await academicPersistence.getAttendanceSummaryForStudent(link.studentId, orgId);
        const behaviorRecords = await identity.transaction(
          async (client) => client
            ? sis.getStudentBehaviorRecords(client, orgId, { studentId: link.studentId })
            : db.getStudentBehaviorRecords(orgId, { studentId: link.studentId }),
          orgId,
          user.id,
        );
        const behaviorPoints = behaviorRecords.reduce((sum, b) => sum + (b.points || 0), 0);

        return {
          linkId: link.id,
          studentId: link.studentId,
          studentName: studentUser?.fullName || link.studentName || 'طالب',
          relationship: link.relationship,
          isEmergencyContact: link.isEmergencyContact,
          classroomId: studentUser?.classroomId,
          gpaPercent: performance.overallGpaPercent,
          letterGrade: performance.letterGrade,
          attendanceRate: attendance.attendanceRate,
          behaviorPoints,
          activeCoursesCount: performance.courses.length,
        };
      }));

      return res.json({
        success: true,
        data: {
          role: 'PARENT',
          linkedChildrenCount: links.length,
          children: childrenSummaries,
          childrenSummaries,
        },
      });
    }

    // Student
    const postgres = getPostgresPool();
    if (!postgres && process.env.NODE_ENV === 'production') {
      throw new Error('PostgreSQL is required for student dashboard data in production.');
    }

    let academicPerformance: StudentAcademicPerformanceSummary;
    if (postgres) {
      try {
        academicPerformance = await gradebookPersistence.getStudentPerformance(user.id, orgId, {
          id: user.id,
          email: user.email,
          role: 'STUDENT',
        });
      } catch (error) {
        // Gradebook validates the active tenant membership before looking up the academic record.
        // A newly accepted student can open their dashboard before the school completes that record.
        if (!(error instanceof GradebookPersistenceError) || error.code !== 'STUDENT_NOT_FOUND') throw error;
        academicPerformance = {
          studentId: user.id,
          studentName: user.fullName,
          enrolledCoursesCount: 0,
          totalAssessmentsCount: 0,
          completedAssessmentsCount: 0,
          pendingAssessmentsCount: 0,
          overallGpaPercent: 0,
          letterGrade: 'N/A',
          courses: [],
        };
      }
    } else {
      academicPerformance = db.getStudentAcademicPerformance(user.id, orgId);
    }
    const attendanceSummary = await academicPersistence.getAttendanceSummaryForStudent(user.id, orgId);
    const mySubmissions = await academicPersistence.getSubmissionsByStudent(user.id, orgId);
    const submittedAssignmentIds = new Set(mySubmissions.map((submission) => submission.assignmentId));

    const myCourses = await Promise.all(academicPerformance.courses.map(async (coursePerformance) => {
      const fullCourse = await academicPersistence.getCourseById(coursePerformance.courseId, orgId);
      return fullCourse || {
        id: coursePerformance.courseId,
        title: coursePerformance.courseTitle,
        subjectId: coursePerformance.subjectId,
        subjectName: coursePerformance.subjectName,
        teacherName: coursePerformance.teacherName,
        classroomName: coursePerformance.classroomName,
      };
    }));

    const evaluationItems = academicPerformance.courses.flatMap((coursePerformance) =>
      coursePerformance.assessments.map((item) => ({
        id: item.assessmentId,
        title: item.title,
        type: item.category,
        dueDate: item.dueDate,
        maxScore: item.maxScore,
        status: item.status,
      }))
    );
    const isSubmittedAssignment = (item: (typeof evaluationItems)[number]) =>
      item.type === 'ASSIGNMENT' && submittedAssignmentIds.has(item.id);
    const pendingEvaluations = evaluationItems
      .filter((item) => item.status !== 'GRADED' && !isSubmittedAssignment(item))
      .sort((a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31'));
    const gradedEvaluationsCount = evaluationItems.filter((item) => item.status === 'GRADED').length;
    const completedEvaluationsCount = evaluationItems.filter(
      (item) => item.status === 'GRADED' || isSubmittedAssignment(item)
    ).length;

    return res.json({
      success: true,
      data: {
        role: 'STUDENT',
        enrolledCoursesCount: myCourses.length,
        pendingAssignmentsCount: pendingEvaluations.length,
        completedAssignmentsCount: completedEvaluationsCount,
        gradedEvaluationsCount,
        gpaPercent: academicPerformance.overallGpaPercent,
        letterGrade: academicPerformance.letterGrade,
        attendanceRate: attendanceSummary.attendanceRate,
        attendanceSummary,
        academicPerformance,
        myCourses,
        upcomingAssignments: pendingEvaluations.slice(0, 6).map(({ status: _status, ...item }) => item),
      },
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/dashboard/organization
dashboardRouter.get('/organization', async (req: PlatformRequest, res: express.Response) => {
  const membership = req.organization;
  if (!membership) {
    return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
  }

  try {
    const org = (await identity.getOrganizationById(membership.id)) || membership;
    return res.json({ success: true, data: org });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

type PreparedOrganizationSettings = {
  valid: true;
  updates: Partial<Organization>;
} | {
  valid: false;
  error: string;
};

type PreparedOrganizationName = {
  valid: true;
  update?: Pick<Organization, 'name'>;
} | {
  valid: false;
  error: string;
};

const prepareOrganizationName = (value: unknown): PreparedOrganizationName => {
  if (typeof value !== 'string') return { valid: true };
  const name = value.trim();
  return name ? { valid: true, update: { name } } : { valid: false, error: 'INVALID_ORGANIZATION_NAME' };
};

const getOptionalOrganizationSettingsUpdates = (
  settings: Record<string, unknown>,
): Partial<Organization> => ({
  ...(typeof settings.legalName === 'string' ? { legalName: settings.legalName.trim() } : {}),
  ...(settings.locale === 'ar' || settings.locale === 'en' ? { locale: settings.locale } : {}),
  ...(settings.logoUrl !== undefined ? { logoUrl: String(settings.logoUrl).trim() } : {}),
});

const getOrganizationLocationUpdates = (
  location: Extract<ReturnType<typeof validateOrganizationSettingsLocation>, { valid: true }>,
): Partial<Organization> => ({
  ...(location.timezone !== undefined ? { timezone: location.timezone } : {}),
  ...(location.countryCode !== undefined ? { countryCode: location.countryCode } : {}),
});

const prepareOrganizationSettings = (
  input: unknown,
  organization: Organization,
): PreparedOrganizationSettings => {
  const body = input || {};
  const location = validateOrganizationSettingsLocation(body, organization);
  if (!location.valid) return { valid: false, error: location.error };

  const settings = body as Record<string, unknown>;
  const name = prepareOrganizationName(settings.name);
  if (!name.valid) return name;

  return {
    valid: true,
    updates: {
      ...name.update,
      ...getOptionalOrganizationSettingsUpdates(settings),
      ...getOrganizationLocationUpdates(location),
      updatedAt: new Date().toISOString(),
    },
  };
};

const persistOrganizationSettings = (
  req: PlatformRequest,
  organization: Organization,
  updates: Partial<Organization>,
) => identity.transaction(async () => {
  const saved = await identity.updateOrganization(organization.id, updates);
  if (!saved) throw new Error('ORGANIZATION_UPDATE_FAILED');
  await recordAuditLog({
    organizationId: organization.id,
    userId: req.user?.id,
    userEmail: req.user?.email,
    action: 'UPDATE_ORG_SETTINGS',
    resourceType: 'Organization',
    resourceId: organization.id,
    ipAddress: req.ip,
  });
  return saved;
}, organization.id, req.user?.id);

// PUT /api/v1/dashboard/organization (Admin only)
dashboardRouter.put('/organization', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  const org = req.organization;
  if (!org) {
    return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
  }

  const prepared = prepareOrganizationSettings(req.body, org);
  if (!prepared.valid) {
    return res.status(400).json({ success: false, error: prepared.error });
  }

  try {
    const updated = await persistOrganizationSettings(req, org, prepared.updates);
    return res.json({ success: true, data: updated || org });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/dashboard/audit-logs
dashboardRouter.get('/audit-logs', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const organization = req.organization;
    if (!organization) return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP' });
    const logs = await listAuditLogs(organization.id, 50, req.user?.id);
    return res.json({ success: true, data: logs });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

/**
 * GET /api/v1/dashboard/analytics
 * Comprehensive academic analytics, risk detection, and intervention intelligence
 */
const getDashboardAnalyticsContext = (req: PlatformRequest) => {
  if (!req.organization) {
    return { organization: null, actor: null, status: 403, error: 'NO_ORGANIZATION_MEMBERSHIP' };
  }
  if (!req.user) {
    return { organization: null, actor: null, status: 401, error: 'UNAUTHORIZED' };
  }
  return {
    organization: req.organization,
    actor: req.user,
    role: organizationRoleOf(req) ?? req.user.role,
  };
};

const sendDashboardAnalyticsError = (res: express.Response) =>
  res.status(500).json({
    success: false,
    error: 'ANALYTICS_ERROR',
  });

dashboardRouter.get(
  '/analytics',
  requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    const context = getDashboardAnalyticsContext(req);
    if (!context.organization) {
      return res.status(context.status).json({ success: false, error: context.error });
    }

    try {
      const data = await getAcademicDashboardAnalytics(
        context.organization.id,
        context.actor,
        context.role,
      );
      return res.json({ success: true, data });
    } catch {
      return sendDashboardAnalyticsError(res);
    }
  }
);