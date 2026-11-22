import { lockedTeacherCourseAccess, teacherCourseAccessSql } from './teacherCourseAccess.ts';
import { db } from './db.ts';
import { getPostgresPool, withTenantClient } from '../../src/db/postgres.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { academicPersistence } from './academicPersistence.ts';
import { storagePersistence } from './storage/persistence.ts';
import type { Assignment, Submission, UserRole } from './types.ts';

type RbacQuery = Pick<PoolClient, 'query'>;
export interface RbacActor { id: string; role: UserRole }
export class RbacError extends Error {
  constructor(public readonly code: string, public readonly status = 400) { super(code); }
}

export function rbacError(error: unknown): RbacError | undefined {
  if (error instanceof RbacError) return error;
  const code = (error as { code?: string } | undefined)?.code;
  if (code === '23503') return new RbacError('INVALID_REFERENCE');
  if (code === '23505') return new RbacError('SUBMISSION_EXISTS', 409);
  if (code === '22007' || code === '22008') return new RbacError('INVALID_DATE');
  return undefined;
}

function postgresConfigured(): boolean {
  if (getPostgresPool()) return true;
  if (process.env.NODE_ENV === 'production') throw new Error('POSTGRES_REQUIRED');
  return false;
}

const courseReferences = `FROM courses c
  JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
  JOIN academic_years y ON y.id=t.academic_year_id AND y.organization_id=c.organization_id
  JOIN subjects s ON s.id=c.subject_id AND s.organization_id=c.organization_id
  JOIN classrooms cl ON cl.id=c.classroom_id AND cl.organization_id=c.organization_id`;

export interface TeacherCourseScope {
  courseIds: Set<string>;
  classroomIds: Set<string>;
}

export interface SubmissionGradingScope {
  submissionId: string;
  assignmentId: string;
  courseId: string;
  maxScore: number;
}

/**
 * Resolve a teacher's current course scope from durable PostgreSQL state.
 *
 * A teacher is authorized through legacy ownership without a matching explicit assignment, OR
 * an ACTIVE teacher_assignment matching the course, subject, classroom and
 * academic year. The active user + membership checks prevent stale assignments
 * from preserving authority after the account/membership is disabled.
 *
 * The in-memory path is retained only for non-PostgreSQL development/tests and
 * uses the same explicit-assignment precedence as the academic course list.
 */
export async function getTeacherCourseScope(
  organizationId: string,
  teacherId: string,
): Promise<TeacherCourseScope> {
  if (!postgresConfigured()) {
    const teacher = db.getUserById(teacherId, organizationId);
    const member = db.getMembership(teacherId, organizationId);
    if (!teacher?.isActive || member?.status !== 'ACTIVE' || member.role !== 'TEACHER') return { courseIds: new Set(), classroomIds: new Set() };
    const courses = await academicPersistence.getCourses(organizationId, teacherId);
    return {
      courseIds: new Set(courses.map((course) => course.id)),
      classroomIds: new Set(courses.map((course) => course.classroomId)),
    };
  }

  return withTenantClient(organizationId, async (client) => {
    const result = await client.query(
      `SELECT DISTINCT c.id, c.classroom_id
       ${courseReferences}
       JOIN organizations o ON o.id=c.organization_id AND o.is_active=TRUE
       JOIN users u
         ON u.id = $2
        AND u.is_active = TRUE
       JOIN organization_memberships m
         ON m.user_id = u.id
        AND m.organization_id = c.organization_id
        AND m.role = 'TEACHER'
        AND m.status = 'ACTIVE'
       WHERE c.organization_id = $1
         AND ${teacherCourseAccessSql('$2')}`,
      [organizationId, teacherId],
    );

    return {
      courseIds: new Set(result.rows.map((row) => String(row.id))),
      classroomIds: new Set(result.rows.map((row) => String(row.classroom_id))),
    };
  });
}

export async function teacherCanAccessCourse(
  organizationId: string,
  teacherId: string,
  courseId: string,
): Promise<boolean> {
  const scope = await getTeacherCourseScope(organizationId, teacherId);
  return scope.courseIds.has(courseId);
}

/** Resolve a submission to its assignment/course using one tenant-scoped lookup. */
export async function getSubmissionGradingScope(
  organizationId: string,
  submissionId: string,
  connection?: RbacQuery,
): Promise<SubmissionGradingScope | undefined> {
  if (!connection && !postgresConfigured()) {
    for (const assignment of db.getAssignmentsByOrg(organizationId)) {
      const submission = db.getSubmissionsByAssignment(assignment.id, organizationId)
        .find((candidate) => candidate.id === submissionId);
      if (submission) {
        return {
          submissionId: submission.id,
          assignmentId: assignment.id,
          courseId: assignment.courseId,
          maxScore: assignment.maxScore,
        };
      }
    }
    return undefined;
  }

  const lookup = async (client: RbacQuery) => {
    const result = await client.query(
      `SELECT s.id AS submission_id, a.id AS assignment_id, a.course_id, a.max_score
       FROM submissions s
       JOIN assignments a
         ON a.id = s.assignment_id
        AND a.organization_id = s.organization_id
       JOIN courses c
         ON c.id = a.course_id
        AND c.organization_id = a.organization_id
       WHERE s.id = $1
         AND s.organization_id = $2
       LIMIT 1`,
      [submissionId, organizationId],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      submissionId: String(row.submission_id),
      assignmentId: String(row.assignment_id),
      courseId: String(row.course_id),
      maxScore: Number(row.max_score),
    };
  };
  return connection ? lookup(connection) : withTenantClient(organizationId, lookup);
}

async function assertActor(client: RbacQuery, orgId: string, actor: RbacActor): Promise<void> {
  const result = actor.role === 'SUPER_ADMIN'
    ? await client.query(`SELECT u.id FROM users u JOIN organizations o ON o.id=$2 AND o.is_active=TRUE
        WHERE u.id=$1 AND u.role='SUPER_ADMIN' AND u.is_active=TRUE FOR SHARE OF u,o`, [actor.id, orgId])
    : await client.query(`SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id
        JOIN organizations o ON o.id=m.organization_id AND o.is_active=TRUE
        WHERE u.id=$1 AND m.organization_id=$2 AND m.role=$3 AND m.status='ACTIVE' AND u.is_active=TRUE
        FOR SHARE OF u,m,o`, [actor.id, orgId, actor.role]);
  if (!result.rows[0]) throw new RbacError('FORBIDDEN', 403);
}

async function authorizedCourse(client: RbacQuery, orgId: string, actor: RbacActor, courseId: string) {
  const result = await client.query(`SELECT c.*,t.academic_year_id ${courseReferences}
    WHERE c.organization_id=$1 AND c.id=$2 FOR SHARE OF c,t,y,s,cl`, [orgId, courseId]);
  const course = result.rows[0];
  if (!course) throw new RbacError('INVALID_COURSE');
  if (actor.role === 'TEACHER') {
    if (!await lockedTeacherCourseAccess(client, orgId, actor.id, course)) throw new RbacError('FORBIDDEN', 403);
  } else if (!['TEACHER', 'STUDENT', 'ORG_ADMIN', 'SUPER_ADMIN'].includes(actor.role)) {
    throw new RbacError('FORBIDDEN', 403);
  }
  return course;
}

function validateNumber(value: unknown, maximum: number, code: string, minimum = 0): number {
  const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e');
  const scale = (coefficient.split('.')[1]?.length ?? 0) - Number(exponent);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum ||
      scale > 2) throw new RbacError(code);
  return value;
}

async function studentEligible(client: RbacQuery, orgId: string, studentId: string, course: Record<string, any>, lock = false): Promise<boolean> {
  const member = await client.query(`SELECT u.is_active,m.role,m.status FROM users u
    JOIN organization_memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.organization_id=$2${lock ? ' FOR UPDATE OF u,m' : ''}`, [studentId, orgId]);
  const row = member.rows[0];
  if (!row?.is_active || row.role !== 'STUDENT' || row.status !== 'ACTIVE') return false;
  const record = await client.query(`SELECT status FROM student_records WHERE organization_id=$1 AND student_id=$2${lock ? ' FOR UPDATE' : ''}`, [orgId, studentId]);
  if (!['ACTIVE', 'PROBATION'].includes(record.rows[0]?.status)) return false;
  const enrollment = await client.query(`SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=$2
    AND classroom_id=$3 AND academic_year_id=$4 AND status='ACTIVE'${lock ? ' FOR UPDATE' : ''}`, [orgId, studentId, course.classroom_id, course.academic_year_id]);
  return enrollment.rows.length === 1;
}

export interface StudentLibraryAcademicScope {
  courseIds: Set<string>;
  gradeLevelIds: Set<string>;
  hasActiveEnrollment: boolean;
  courseGradePairs?: Array<[string, string]>;
}

export async function getStudentLibraryScope(orgId: string, studentId: string): Promise<StudentLibraryAcademicScope> {
  if (!postgresConfigured()) {
    const student = db.getUserById(studentId, orgId);
    if (!student?.isActive || student.role !== 'STUDENT') {
      return { courseIds: new Set(), gradeLevelIds: new Set(), hasActiveEnrollment: false };
    }
    const record = db.getStudentRecordByStudentId(studentId, orgId);
    if (record && !['ACTIVE', 'PROBATION'].includes(record.status)) {
      return { courseIds: new Set(), gradeLevelIds: new Set(), hasActiveEnrollment: false };
    }
    const studentEnrollments = db.getStudentEnrollments(orgId, { studentId });
    if (studentEnrollments.length > 0) {
      const activeEnrollments = studentEnrollments.filter((e) => e.status === 'ACTIVE');
      if (activeEnrollments.length === 0) {
        return { courseIds: new Set(), gradeLevelIds: new Set(), hasActiveEnrollment: false };
      }
      const classroomIds = new Set(activeEnrollments.map((e) => e.classroomId));
      const gradeLevelIds = new Set<string>();
      for (const cid of classroomIds) {
        const cl = db.getClassroomById(cid, orgId);
        if (cl?.gradeLevelId) gradeLevelIds.add(cl.gradeLevelId);
      }
      const courses = db.getCourses(orgId)
        .filter((course) => Boolean(course.classroomId && classroomIds.has(course.classroomId)));
      const courseIds = new Set(courses.map((course) => course.id));
      const courseGradePairs: Array<[string, string]> = courses.flatMap((course) => {
        const classroom = course.classroomId ? db.getClassroomById(course.classroomId, orgId) : undefined;
        return classroom?.gradeLevelId ? [[course.id, classroom.gradeLevelId] as [string, string]] : [];
      });
      return { courseIds, gradeLevelIds, courseGradePairs, hasActiveEnrollment: true };
    }
    if (db.getStudentEnrollments(orgId).length === 0 && student.classroomId) {
      const cl = db.getClassroomById(student.classroomId, orgId);
      const gradeLevelIds = new Set(cl?.gradeLevelId ? [cl.gradeLevelId] : []);
      const courseIds = new Set(db.getCourses(orgId)
        .filter((course) => course.classroomId === student.classroomId)
        .map((course) => course.id));
      const gradeLevelId = cl?.gradeLevelId;
      const courseGradePairs: Array<[string, string]> = gradeLevelId
        ? [...courseIds].map((courseId) => [courseId, gradeLevelId] as [string, string])
        : [];
      return { courseIds, gradeLevelIds, courseGradePairs, hasActiveEnrollment: true };
    }
    return { courseIds: new Set(), gradeLevelIds: new Set(), hasActiveEnrollment: false };
  }
  return withTenantClient(orgId, async (client) => {
    const enrollmentRes = await client.query(
      `SELECT DISTINCT e.classroom_id, cl.grade_level_id
       FROM student_enrollments e
       JOIN organizations o ON o.id = e.organization_id AND o.is_active = TRUE
       JOIN users u ON u.id = e.student_id AND u.is_active = TRUE
       JOIN organization_memberships m ON m.user_id = u.id AND m.organization_id = e.organization_id
         AND m.role = 'STUDENT' AND m.status = 'ACTIVE'
       JOIN classrooms cl ON cl.id = e.classroom_id AND cl.organization_id = e.organization_id
       LEFT JOIN student_records r ON r.student_id = u.id AND r.organization_id = e.organization_id
       WHERE e.organization_id = $1 AND e.student_id = $2 AND e.status = 'ACTIVE'
         AND (r.id IS NULL OR r.status IN ('ACTIVE', 'PROBATION'))`,
      [orgId, studentId],
    );
    if (enrollmentRes.rows.length === 0) {
      return { courseIds: new Set(), gradeLevelIds: new Set(), hasActiveEnrollment: false };
    }
    const gradeLevelIds = new Set<string>();
    for (const row of enrollmentRes.rows) {
      if (row.grade_level_id) gradeLevelIds.add(String(row.grade_level_id));
    }
    const result = await client.query(
      `SELECT c.id, cl.grade_level_id ${courseReferences}
       JOIN organizations o ON o.id=c.organization_id AND o.is_active=TRUE
       JOIN users u ON u.id=$2 AND u.is_active=TRUE
       JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=c.organization_id
         AND m.role='STUDENT' AND m.status='ACTIVE'
       LEFT JOIN student_records r ON r.student_id=u.id AND r.organization_id=c.organization_id
       JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id=c.organization_id
         AND e.classroom_id=c.classroom_id AND e.academic_year_id=t.academic_year_id AND e.status='ACTIVE'
       WHERE c.organization_id=$1 AND (r.id IS NULL OR r.status IN ('ACTIVE','PROBATION'))`,
      [orgId, studentId],
    );
    return {
      courseIds: new Set(result.rows.map((row) => String(row.id))),
      gradeLevelIds,
      courseGradePairs: result.rows
        .filter((row) => row.grade_level_id != null)
        .map((row) => [String(row.id), String(row.grade_level_id)] as [string, string]),
      hasActiveEnrollment: true,
    };
  });
}

export async function getStudentCourseIds(orgId: string, studentId: string): Promise<Set<string>> {
  const scope = await getStudentLibraryScope(orgId, studentId);
  return scope.courseIds;
}

export async function gradeAuthorizedSubmission(orgId: string, actor: RbacActor, submissionId: string, score: unknown, feedback?: string): Promise<Submission> {
  const numericScore = validateNumber(score, 999.99, 'VALID_SCORE_REQUIRED');
  if (feedback !== undefined && typeof feedback !== 'string') throw new RbacError('INVALID_FEEDBACK');
  if (!['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'].includes(actor.role)) throw new RbacError('FORBIDDEN', 403);
  if (!postgresConfigured()) {
    const scope = await getSubmissionGradingScope(orgId, submissionId);
    if (!scope) throw new RbacError('SUBMISSION_NOT_FOUND', 404);
    if (actor.role === 'TEACHER' && !await teacherCanAccessCourse(orgId, actor.id, scope.courseId)) throw new RbacError('FORBIDDEN', 403);
    validateNumber(scope.maxScore, 999.99, 'INVALID_MAX_SCORE', 0.01);
    if (numericScore > scope.maxScore) throw new RbacError('SCORE_EXCEEDS_MAX');
    const graded = await academicPersistence.gradeSubmission(submissionId, orgId, numericScore, feedback);
    if (!graded) throw new RbacError('SUBMISSION_NOT_FOUND', 404);
    return graded;
  }
  return withTenantClient(orgId, async (client) => {
    await assertActor(client, orgId, actor);
    const scope = await getSubmissionGradingScope(orgId, submissionId, client);
    if (!scope) throw new RbacError('SUBMISSION_NOT_FOUND', 404);
    await authorizedCourse(client, orgId, actor, scope.courseId);
    const assignment = await client.query('SELECT course_id,max_score FROM assignments WHERE id=$1 AND organization_id=$2 FOR SHARE', [scope.assignmentId, orgId]);
    if (assignment.rows[0]?.course_id !== scope.courseId) throw new RbacError('ASSIGNMENT_CHANGED', 409);
    const maximum = validateNumber(Number(assignment.rows[0].max_score), 999.99, 'INVALID_MAX_SCORE', 0.01);
    if (numericScore > maximum) throw new RbacError('SCORE_EXCEEDS_MAX');
    const result = await client.query(`UPDATE submissions SET score=$3,teacher_feedback=$4,graded_at=clock_timestamp()
      WHERE id=$1 AND organization_id=$2 AND assignment_id=$5 RETURNING *`, [submissionId, orgId, numericScore, feedback ?? null, scope.assignmentId]);
    const row = result.rows[0];
    if (!row) throw new RbacError('SUBMISSION_NOT_FOUND', 404);
    return { id:row.id,organizationId:row.organization_id,assignmentId:row.assignment_id,studentId:row.student_id,
      submissionText:row.submission_text ?? '',fileAttachmentUrl:row.file_attachment_url ?? undefined,score:Number(row.score),
      teacherFeedback:row.teacher_feedback ?? undefined,submittedAt:new Date(row.submitted_at).toISOString(),gradedAt:new Date(row.graded_at).toISOString() };
  });
}

export async function createAuthorizedAssignment(orgId: string, actor: RbacActor, input: Omit<Assignment, 'id' | 'createdAt'>): Promise<Assignment> {
  validateNumber(input.maxScore, 999.99, 'INVALID_MAX_SCORE', 0.01);
  if (!Number.isFinite(Date.parse(input.dueDate))) throw new RbacError('INVALID_DATE');
  if (!['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'].includes(actor.role)) throw new RbacError('FORBIDDEN', 403);
  if (!postgresConfigured()) {
    if (!db.getCourseById(input.courseId, orgId)) throw new RbacError('INVALID_COURSE');
    if (actor.role === 'TEACHER' && !await teacherCanAccessCourse(orgId, actor.id, input.courseId)) throw new RbacError('FORBIDDEN', 403);
    return academicPersistence.createAssignment({ ...input, organizationId:orgId });
  }
  return withTenantClient(orgId, async (client) => {
    await assertActor(client, orgId, actor);
    await authorizedCourse(client, orgId, actor, input.courseId);
    const result = await client.query(`INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date,attachments)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING *`, [`assignment_${randomUUID().replaceAll('-', '')}`,orgId,input.courseId,input.title,input.description,input.maxScore,input.dueDate,JSON.stringify(input.attachments ?? [])]);
    const row = result.rows[0];
    return { ...input,id:row.id,organizationId:orgId,dueDate:new Date(row.due_date).toISOString(),createdAt:new Date(row.created_at).toISOString() };
  });
}

export async function submitAuthorizedAssignment(orgId: string, actor: RbacActor, input: Omit<Submission, 'id' | 'submittedAt'>): Promise<Submission> {
  if (actor.role !== 'STUDENT') throw new RbacError('FORBIDDEN', 403);
  const fileReference = input.fileAttachmentUrl?.trim() ?? '';
  const storageObjectId = fileReference
    ? /^\/api\/v1\/storage\/download-url\/([A-Za-z0-9_-]+)$/.exec(fileReference)?.[1]
    : undefined;
  if (fileReference && !storageObjectId) throw new RbacError('INVALID_SUBMISSION_FILE');
  const submissionInput = {
    ...input,
    fileAttachmentUrl: input.fileAttachmentUrl === undefined ? undefined : fileReference,
  };
  if (!postgresConfigured()) {
    const assignment = await academicPersistence.getAssignmentById(input.assignmentId, orgId);
    if (!assignment) throw new RbacError('ASSIGNMENT_NOT_FOUND', 404);
    if (!(await getStudentCourseIds(orgId, actor.id)).has(assignment.courseId)) throw new RbacError('FORBIDDEN', 403);
    const existing = await academicPersistence.getSubmissionByStudent(input.assignmentId, actor.id, orgId);
    if (existing && existing.score !== undefined && existing.score !== null) {
      throw new RbacError('SUBMISSION_ALREADY_GRADED', 409);
    }
    if (storageObjectId) {
      const object = await storagePersistence.getById(storageObjectId, orgId);
      if (!object || object.status !== 'UPLOADED' || object.resourceType !== 'assignment_submission' ||
          object.resourceId !== input.assignmentId || object.uploadedBy !== actor.id) {
        throw new RbacError('INVALID_SUBMISSION_FILE');
      }
    }
    return academicPersistence.submitAssignment({ ...submissionInput, organizationId:orgId,studentId:actor.id });
  }
  return withTenantClient(orgId, async (client) => {
    // Acquire the student's identity locks first, matching lifecycle's order.
    await client.query('SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.organization_id=$2 FOR UPDATE OF u,m', [actor.id,orgId]);
    await assertActor(client, orgId, actor);
    const initial = await client.query('SELECT course_id FROM assignments WHERE id=$1 AND organization_id=$2', [input.assignmentId,orgId]);
    if (!initial.rows[0]) throw new RbacError('ASSIGNMENT_NOT_FOUND', 404);
    const course = await authorizedCourse(client, orgId, actor, initial.rows[0].course_id);
    const locked = await client.query('SELECT course_id FROM assignments WHERE id=$1 AND organization_id=$2 FOR SHARE', [input.assignmentId,orgId]);
    if (locked.rows[0]?.course_id !== course.id) throw new RbacError('ASSIGNMENT_CHANGED', 409);
    if (!await studentEligible(client, orgId, actor.id, course, true)) throw new RbacError('FORBIDDEN', 403);
    if (storageObjectId) {
      const storageObject = await client.query(
        `SELECT id FROM storage_objects
         WHERE id = $1 AND organization_id = $2 AND status = 'UPLOADED'
           AND resource_type = 'assignment_submission' AND resource_id = $3 AND uploaded_by = $4
         FOR SHARE`,
        [storageObjectId, orgId, input.assignmentId, actor.id],
      );
      if (!storageObject.rows[0]) throw new RbacError('INVALID_SUBMISSION_FILE');
    }
    const result = await client.query(`INSERT INTO submissions(id,organization_id,assignment_id,student_id,submission_text,file_attachment_url)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(assignment_id,student_id) DO UPDATE SET submission_text=EXCLUDED.submission_text,file_attachment_url=EXCLUDED.file_attachment_url,submitted_at=clock_timestamp()
      WHERE submissions.organization_id=EXCLUDED.organization_id AND submissions.score IS NULL RETURNING *`, [`sub_${randomUUID().replaceAll('-', '')}`,orgId,input.assignmentId,actor.id,submissionInput.submissionText,submissionInput.fileAttachmentUrl ?? null]);
    const row = result.rows[0];
    if (!row) {
      const existing = await client.query(
        'SELECT score FROM submissions WHERE assignment_id=$1 AND student_id=$2 AND organization_id=$3',
        [input.assignmentId, actor.id, orgId],
      );
      if (existing.rows[0] && existing.rows[0].score !== null && existing.rows[0].score !== undefined) {
        throw new RbacError('SUBMISSION_ALREADY_GRADED', 409);
      }
      throw new RbacError('FORBIDDEN', 403);
    }
    return { ...submissionInput,id:row.id,organizationId:orgId,studentId:actor.id,submittedAt:new Date(row.submitted_at).toISOString(),
      score:row.score == null ? undefined : Number(row.score),teacherFeedback:row.teacher_feedback ?? undefined,gradedAt:row.graded_at ? new Date(row.graded_at).toISOString() : undefined };
  });
}

const validateBroadcastPreconditions = (
  actor: RbacActor,
  classroomId: string | undefined,
  targetRole: UserRole | undefined,
): void => {
  if (!['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'].includes(actor.role)) {
    throw new RbacError('FORBIDDEN', 403);
  }
  if (actor.role !== 'TEACHER') return;
  if (!classroomId) throw new RbacError('CLASSROOM_REQUIRED');
  if (targetRole && targetRole !== 'STUDENT') throw new RbacError('INVALID_TARGET_ROLE');
};

const assertMemoryBroadcastScope = async (
  orgId: string,
  actor: RbacActor,
  classroomId: string | undefined,
): Promise<void> => {
  if (classroomId && !db.getClassroomById(classroomId, orgId)) {
    throw new RbacError('INVALID_CLASSROOM');
  }
  if (actor.role === 'TEACHER') {
    const scope = await getTeacherCourseScope(orgId, actor.id);
    if (!classroomId || !scope.classroomIds.has(classroomId)) {
      throw new RbacError('ACCESS_DENIED', 403);
    }
  }
};

const assertTeacherClassroomAccess = async (
  client: PoolClient,
  orgId: string,
  actor: RbacActor,
  classroomId: string,
): Promise<void> => {
  const courses = await client.query(
    'SELECT id FROM courses WHERE organization_id=$1 AND classroom_id=$2 ORDER BY id',
    [orgId, classroomId],
  );
  for (const row of courses.rows) {
    try {
      await authorizedCourse(client, orgId, actor, row.id);
      return;
    } catch (error) {
      if (!(error instanceof RbacError)) throw error;
    }
  }
  throw new RbacError('ACCESS_DENIED', 403);
};

const assertPostgresBroadcastScope = async (
  client: PoolClient,
  orgId: string,
  actor: RbacActor,
  classroomId: string | undefined,
): Promise<void> => {
  if (!classroomId) return;
  const target = await client.query(
    'SELECT id FROM classrooms WHERE id=$1 AND organization_id=$2 FOR SHARE',
    [classroomId, orgId],
  );
  if (!target.rows[0]) throw new RbacError('INVALID_CLASSROOM');
  if (actor.role === 'TEACHER') {
    await assertTeacherClassroomAccess(client, orgId, actor, classroomId);
  }
};

const fetchBroadcastRecipients = async (
  client: PoolClient,
  orgId: string,
  actor: RbacActor,
  classroomId: string | undefined,
  targetRole: UserRole | undefined,
): Promise<Array<{ id: string; role: UserRole }>> => {
  const effectiveRole = targetRole ?? (actor.role === 'TEACHER' ? 'STUDENT' : null);
  const result = await client.query(
    `SELECT DISTINCT u.id, m.role FROM users u
     JOIN organization_memberships m ON m.user_id = u.id
     WHERE m.organization_id = $1 AND m.status = 'ACTIVE' AND u.is_active = TRUE
       AND ($2::varchar IS NULL OR m.classroom_id = $2 OR EXISTS (
         SELECT 1 FROM student_enrollments e
         WHERE e.organization_id = $1 AND e.student_id = u.id AND e.classroom_id = $2 AND e.status = 'ACTIVE'
       )) AND ($3::varchar IS NULL OR m.role = $3)
     ORDER BY u.id`,
    [orgId, classroomId ?? null, effectiveRole],
  );
  return result.rows;
};

export const withAuthorizedBroadcast = async <T>(
  orgId: string,
  actor: RbacActor,
  classroomId: string | undefined,
  targetRole: UserRole | undefined,
  dispatch: (recipients?: Array<{ id: string; role: UserRole }>) => Promise<T>,
): Promise<T> => {
  validateBroadcastPreconditions(actor, classroomId, targetRole);

  if (!postgresConfigured()) {
    await assertMemoryBroadcastScope(orgId, actor, classroomId);
    return dispatch();
  }

  return withTenantClient(orgId, async (client) => {
    await assertActor(client, orgId, actor);
    await assertPostgresBroadcastScope(client, orgId, actor, classroomId);
    const recipients = await fetchBroadcastRecipients(client, orgId, actor, classroomId, targetRole);
    return dispatch(recipients);
  });
};
