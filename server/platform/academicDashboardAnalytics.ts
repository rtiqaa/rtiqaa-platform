import type { AcademicAnalyticsSummary, StudentAcademicPerformanceSummary, User, UserRole } from '../../src/platform/types.ts';
import { ACADEMIC_ANALYTICS_THRESHOLDS } from '../../src/platform/academicAnalyticsPolicy.ts';
import { getPostgresPool } from '../../src/db/postgres.ts';
import { db } from './db.ts';
import { academicPersistence } from './academicPersistence.ts';
import { gradebookPersistence } from './gradebookPersistence.ts';
import { identity } from './identity/index.ts';

type AnalyticsActor = Pick<User, 'id' | 'email'>;

type StudentMetric = {
  studentId: string;
  studentName: string;
  gpaPercent: number | null;
  letterGrade: string;
  attendanceRate: number | null;
};

type StudentCoursePerformance = StudentAcademicPerformanceSummary['courses'][number];

type StudentAnalytics = Pick<
  AcademicAnalyticsSummary,
  'evaluatedStudentsCount' | 'attendanceStudentsCount' | 'atRiskCount' | 'topPerformersCount' | 'atRiskStudents' | 'topPerformers'
> & { totalGpa: number };

const getAttendanceRates = async (organizationId: string, studentIds: string[]) => {
  const rates = new Map<string, number | null>();
  let attendanceStudentsCount = 0;
  const attendance = await academicPersistence.getAttendanceRatesForStudents(organizationId, studentIds);
  for (const item of attendance) {
    rates.set(item.studentId, item.attendanceRate);
    if (item.attendanceRate !== null) attendanceStudentsCount += 1;
  }
  return { rates, attendanceStudentsCount };
};

const getRiskReason = (achievementConcern: boolean, attendanceConcern: boolean) => {
  if (achievementConcern && attendanceConcern) return 'انخفاض في التحصيل الأكاديمي ونسبة الحضور';
  if (achievementConcern) return 'انخفاض المعدل التراكمي عن الحد الأدنى';
  return 'انخفاض نسبة الحضور عن الحد المحدد';
};

const isAchievementConcern = (gpaPercent: number | null) =>
  gpaPercent !== null
  && gpaPercent < ACADEMIC_ANALYTICS_THRESHOLDS.followUpAchievementBelowPercent;

const isAttendanceConcern = (attendanceRate: number | null) =>
  attendanceRate !== null
  && attendanceRate < ACADEMIC_ANALYTICS_THRESHOLDS.followUpAttendanceBelowPercent;

const isTopPerformer = (gpaPercent: number | null) =>
  gpaPercent !== null
  && gpaPercent >= ACADEMIC_ANALYTICS_THRESHOLDS.topPerformerAtOrAbovePercent;

const getTopPerformer = (student: StudentMetric) => {
  if (student.gpaPercent === null || !isTopPerformer(student.gpaPercent)) return null;
  return {
    studentId: student.studentId,
    studentName: student.studentName,
    gpaPercent: student.gpaPercent,
    letterGrade: student.letterGrade,
  };
};

const analyzeStudent = (student: StudentMetric) => {
  const { gpaPercent, attendanceRate } = student;
  const achievementConcern = isAchievementConcern(gpaPercent);
  const attendanceConcern = isAttendanceConcern(attendanceRate);
  const topPerformer = getTopPerformer(student);
  const atRiskStudent = achievementConcern || attendanceConcern
    ? {
      studentId: student.studentId,
      studentName: student.studentName,
      gpaPercent,
      attendanceRate,
      reason: getRiskReason(achievementConcern, attendanceConcern),
    }
    : null;

  return {
    totalGpa: gpaPercent ?? 0,
    hasGrades: gpaPercent !== null,
    topPerformer,
    atRiskStudent,
  };
};

const analyzeStudents = (students: StudentMetric[]): StudentAnalytics => {
  let totalGpa = 0;
  let evaluatedStudentsCount = 0;
  const atRiskStudents: AcademicAnalyticsSummary['atRiskStudents'] = [];
  const topPerformers: AcademicAnalyticsSummary['topPerformers'] = [];

  for (const student of students) {
    const result = analyzeStudent(student);
    totalGpa += result.totalGpa;
    if (result.hasGrades) evaluatedStudentsCount += 1;
    if (result.topPerformer) topPerformers.push(result.topPerformer);
    if (result.atRiskStudent) atRiskStudents.push(result.atRiskStudent);
  }

  return {
    totalGpa,
    evaluatedStudentsCount,
    attendanceStudentsCount: 0,
    atRiskCount: atRiskStudents.length,
    topPerformersCount: topPerformers.length,
    atRiskStudents,
    topPerformers,
  };
};

const getPostgresStudentMetrics = async (
  organizationId: string,
  actor: AnalyticsActor,
  role: UserRole,
) => {
  const data = await gradebookPersistence.getAnalyticsSummaryData(organizationId, {
    id: actor.id,
    email: actor.email,
    role,
  });
  const attendance = await getAttendanceRates(organizationId, data.students.map((student) => student.id));
  const students: StudentMetric[] = data.students.map((student) => ({
    studentId: student.id,
    studentName: student.fullName,
    gpaPercent: student.hasGradedAssessments ? student.overallGpaPercent : null,
    letterGrade: student.letterGrade,
    attendanceRate: attendance.rates.get(student.id) ?? null,
  }));
  return {
    studentAnalytics: { ...analyzeStudents(students), attendanceStudentsCount: attendance.attendanceStudentsCount },
    totalStudentsCount: data.students.length,
    coursePerformance: data.coursePerformance,
  };
};

const getScopedMemoryCourses = (
  courses: StudentCoursePerformance[],
  allowedCourses: Awaited<ReturnType<typeof academicPersistence.getCourses>>,
  role: UserRole,
) => role === 'TEACHER'
  ? courses.filter((course) => allowedCourses.some((allowed) => allowed.id === course.courseId))
  : courses;

const getMemoryGpaPercent = (
  courses: ReturnType<typeof getScopedMemoryCourses>,
): number | null => {
  if (!courses.some((course) => course.gradedAssessments > 0)) return null;
  const earned = courses.reduce((sum, course) => sum + course.earnedPoints, 0);
  const maximum = courses.reduce((sum, course) => sum + course.maxPossiblePoints, 0);
  return maximum > 0 ? Number(((earned / maximum) * 100).toFixed(1)) : 0;
};

const getMemoryStudentMetric = (
  student: User,
  organizationId: string,
  role: UserRole,
  allowedCourses: Awaited<ReturnType<typeof academicPersistence.getCourses>>,
  attendanceRates: Map<string, number | null>,
): StudentMetric => {
  const performance = db.getStudentAcademicPerformance(student.id, organizationId);
  const scopedCourses = getScopedMemoryCourses(performance.courses, allowedCourses, role);
  const gpaPercent = getMemoryGpaPercent(scopedCourses);
  return {
    studentId: student.id,
    studentName: student.fullName,
    gpaPercent,
    letterGrade: gpaPercent === null ? 'N/A' : db.computeLetterGrade(gpaPercent),
    attendanceRate: attendanceRates.get(student.id) ?? null,
  };
};

type AssessmentRecord = NonNullable<ReturnType<typeof db.getAssessmentById>>;
type AssessmentGrade = ReturnType<typeof db.getAssessmentGrades>[number];

const isRelevantPublishedAssessment = (
  assessment: AssessmentRecord | undefined,
  courseIds: Set<string>,
): assessment is AssessmentRecord => Boolean(
  assessment
  && courseIds.has(assessment.courseId)
  && (assessment.status === 'PUBLISHED' || assessment.status === 'CLOSED')
);

const addAssessmentGradePercentage = (
  percentagesByCourse: Map<string, number[]>,
  assessment: AssessmentRecord,
  grade: AssessmentGrade,
) => {
  if (assessment.maxScore <= 0) throw new Error('INVALID_ASSESSMENT_MAX_SCORE');
  const percentages = percentagesByCourse.get(assessment.courseId) ?? [];
  percentages.push(grade.percentage ?? (grade.score / assessment.maxScore) * 100);
  percentagesByCourse.set(assessment.courseId, percentages);
};

const getGradedAssessmentPercentages = (
  courses: Awaited<ReturnType<typeof academicPersistence.getCourses>>,
  organizationId: string,
) => {
  const courseIds = new Set(courses.map((course) => course.id));
  const percentagesByCourse = new Map<string, number[]>();
  for (const grade of db.getAssessmentGrades(organizationId)) {
    const assessment = db.getAssessmentById(grade.assessmentId, organizationId);
    if (isRelevantPublishedAssessment(assessment, courseIds)) {
      addAssessmentGradePercentage(percentagesByCourse, assessment, grade);
    }
  }
  return percentagesByCourse;
};

const getAssignmentPercentages = (courseId: string, organizationId: string) =>
  db.getAssignmentsByCourse(courseId, organizationId).flatMap((assignment) => {
    if (!assignment.maxScore || assignment.maxScore <= 0) return [];
    return db.getSubmissionsByAssignment(assignment.id, organizationId)
      .filter((submission) => submission.score !== undefined && submission.score !== null)
      .map((submission) => (Number(submission.score) / assignment.maxScore) * 100);
  });

const getMemoryCoursePerformance = (
  courses: Awaited<ReturnType<typeof academicPersistence.getCourses>>,
  organizationId: string,
): AcademicAnalyticsSummary['coursePerformance'] => {
  const assessmentPercentages = getGradedAssessmentPercentages(courses, organizationId);
  return courses.map((course) => {
    const percentages = [
      ...(assessmentPercentages.get(course.id) ?? []),
      ...getAssignmentPercentages(course.id, organizationId),
    ];
    const averageScore = percentages.length > 0
      ? Math.round(percentages.reduce((sum, value) => sum + value, 0) / percentages.length)
      : null;
    return {
      courseId: course.id,
      courseTitle: course.title,
      subjectName: course.subjectName,
      averageScore,
      gradedItemsCount: percentages.length,
    };
  });
};

const getMemoryStudentScope = async (organizationId: string, actorId: string, role: UserRole) => {
  let students = (await identity.getUsersByOrg(organizationId, 'STUDENT')).filter(
    (student) => student.isActive && student.membershipStatus !== 'REVOKED',
  );
  let courses = await academicPersistence.getCourses(organizationId);
  if (role !== 'TEACHER') return { students, courses };

  const scope = await academicPersistence.getTeacherAcademicScope(organizationId, actorId);
  const subjectIds = new Set(scope.subjectIds);
  const classroomIds = new Set(scope.classroomIds);
  courses = courses.filter((course) =>
    course.teacherId === actorId
    || (subjectIds.has(course.subjectId) && classroomIds.has(course.classroomId)),
  );
  students = students.filter((student) => student.classroomId && classroomIds.has(student.classroomId));
  return { students, courses };
};

const getMemoryStudentAnalytics = async (
  organizationId: string,
  actorId: string,
  role: UserRole,
) => {
  const { students, courses } = await getMemoryStudentScope(organizationId, actorId, role);
  const attendance = await getAttendanceRates(organizationId, students.map((student) => student.id));
  const metrics = students.map((student) =>
    getMemoryStudentMetric(student, organizationId, role, courses, attendance.rates),
  );
  return {
    studentAnalytics: { ...analyzeStudents(metrics), attendanceStudentsCount: attendance.attendanceStudentsCount },
    totalStudentsCount: students.length,
    coursePerformance: getMemoryCoursePerformance(courses, organizationId),
  };
};

export const getAcademicDashboardAnalytics = async (
  organizationId: string,
  actor: AnalyticsActor,
  role: UserRole,
): Promise<AcademicAnalyticsSummary> => {
  const analytics = getPostgresPool()
    ? await getPostgresStudentMetrics(organizationId, actor, role)
    : await getMemoryStudentAnalytics(organizationId, actor.id, role);
  const { studentAnalytics, totalStudentsCount, coursePerformance } = analytics;
  const averageGpa = studentAnalytics.evaluatedStudentsCount > 0
    ? Math.round(studentAnalytics.totalGpa / studentAnalytics.evaluatedStudentsCount)
    : null;

  return {
    averageGpa,
    totalStudentsCount,
    evaluatedStudentsCount: studentAnalytics.evaluatedStudentsCount,
    attendanceStudentsCount: studentAnalytics.attendanceStudentsCount,
    atRiskCount: studentAnalytics.atRiskCount,
    topPerformersCount: studentAnalytics.topPerformersCount,
    atRiskStudents: studentAnalytics.atRiskStudents,
    topPerformers: [...studentAnalytics.topPerformers]
      .sort((left, right) => right.gpaPercent - left.gpaPercent || left.studentId.localeCompare(right.studentId))
      .slice(0, 10),
    coursePerformance,
  };
};
