import { assignmentPersistence } from './assignmentPersistence.ts';
import { academicCalendarPersistence } from './academicCalendarPersistence.ts';
import { hasPostgres, dateOnly, newId } from './academicPersistenceSupport.ts';
import { memoryTeacherCourseAccess, teacherCourseAccessSql } from './teacherCourseAccess.ts';
import { assertQuizCourseDelete } from './quiz/integrity.ts';
import type { PoolClient } from 'pg';
import { db } from './db.ts';
import type { GradeLevel, Classroom, Subject, Course, AttendanceRecord, AttendanceSession, AttendanceSessionStatus, TeacherAssignment, TeacherAssignmentRole } from './types.ts';
import { withTenantClient } from '../../src/db/postgres.ts';

export class InvalidCourseTeacherError extends Error {
  constructor() {
    super('INVALID_TEACHER');
    this.name = 'InvalidCourseTeacherError';
  }
}

export class CourseDeleteRestrictedError extends Error {
  constructor() {
    super('COURSE_DELETE_RESTRICTED');
    this.name = 'CourseDeleteRestrictedError';
  }
}

export type TeacherAssignmentErrorCode =
  | 'DUPLICATE_ASSIGNMENT'
  | 'INVALID_ASSIGNMENT_ROLE'
  | 'INVALID_ASSIGNMENT_STATUS'
  | 'INVALID_WEEKLY_HOURS'
  | 'INVALID_TEACHER'
  | 'INVALID_SUBJECT'
  | 'INVALID_CLASSROOM'
  | 'INVALID_ACADEMIC_YEAR'
  | 'INVALID_COURSE'
  | 'ASSIGNMENT_COURSE_MISMATCH';

export class TeacherAssignmentError extends Error {
  constructor(public readonly code: TeacherAssignmentErrorCode, public readonly status = 400) {
    super(code);
    this.name = 'TeacherAssignmentError';
  }
}

const assignmentRoles = new Set<TeacherAssignmentRole>(['PRIMARY_TEACHER', 'ASSISTANT_TEACHER', 'SUBSTITUTE']);
const assignmentStatuses = new Set<TeacherAssignment['status']>(['ACTIVE', 'INACTIVE']);

function assertMemoryCourseTeacher(teacherId: string | undefined, organizationId: string): void {
  if (!teacherId) throw new InvalidCourseTeacherError();
  const teacher = db.getUserById(teacherId);
  const membership = db.getMembership(teacherId, organizationId);
  if (!teacher?.isActive || membership?.status !== 'ACTIVE' ||
      (membership.role !== 'TEACHER' && membership.role !== 'ORG_ADMIN')) {
    throw new InvalidCourseTeacherError();
  }
}

async function assertPostgresCourseTeacher(client: PoolClient, teacherId: string | undefined, organizationId: string): Promise<void> {
  if (!teacherId) throw new InvalidCourseTeacherError();
  // Keep eligibility valid until the assignment transaction commits, including concurrent status/role changes.
  const result = await client.query(
    `SELECT u.id FROM users u
     JOIN organization_memberships m ON m.user_id = u.id
     WHERE u.id = $1 AND u.is_active = TRUE AND m.organization_id = $2
       AND m.status = 'ACTIVE' AND m.role IN ('TEACHER', 'ORG_ADMIN')
     FOR SHARE OF u, m`,
    [teacherId, organizationId]
  );
  if (result.rowCount !== 1) throw new InvalidCourseTeacherError();
}

const attendanceSessionFromRow = (row: Record<string, unknown>): AttendanceSession => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  classroomId: String(row.classroom_id),
  classroomName: row.classroom_name == null ? undefined : String(row.classroom_name),
  courseId: row.course_id == null ? undefined : String(row.course_id),
  courseTitle: row.course_title == null ? undefined : String(row.course_title),
  date: dateOnly(row.date),
  periodNumber: row.period_number == null ? undefined : Number(row.period_number),
  title: row.title == null ? undefined : String(row.title),
  status: String(row.status) as AttendanceSessionStatus,
  openedBy: String(row.opened_by),
  openedByName: row.opened_by_name == null ? undefined : String(row.opened_by_name),
  presentCount: Number(row.present_count || 0),
  absentCount: Number(row.absent_count || 0),
  lateCount: Number(row.late_count || 0),
  excusedCount: Number(row.excused_count || 0),
  totalStudents: Number(row.total_students || 0),
  notes: row.notes == null ? undefined : String(row.notes),
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
});

const attendanceRecordFromRow = (row: Record<string, unknown>): AttendanceRecord => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  sessionId: row.session_id == null ? undefined : String(row.session_id),
  courseId: row.course_id == null ? undefined : String(row.course_id),
  classroomId: String(row.classroom_id),
  classroomName: row.classroom_name == null ? undefined : String(row.classroom_name),
  studentId: String(row.student_id),
  studentName: row.student_name == null ? undefined : String(row.student_name),
  studentIdNumber: row.student_id_number == null ? undefined : String(row.student_id_number),
  recordedBy: row.recorded_by == null ? '' : String(row.recorded_by),
  recordedByName: row.recorded_by_name == null ? undefined : String(row.recorded_by_name),
  date: dateOnly(row.date),
  status: String(row.status) as AttendanceRecord['status'],
  notes: row.notes == null ? undefined : String(row.notes),
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
});

const sessionSelect = `
  SELECT s.id, s.organization_id, s.classroom_id, c.name AS classroom_name,
    s.course_id, co.title AS course_title, s.date, s.period_number, s.title, s.status,
    s.opened_by,
    (
      SELECT opener.full_name
      FROM users opener
      WHERE opener.id = s.opened_by
        AND opener.is_active = TRUE
        AND (
          EXISTS (
            SELECT 1 FROM organization_memberships om
            WHERE om.user_id = opener.id
              AND om.organization_id = s.organization_id
              AND om.status = 'ACTIVE'
          )
          OR (opener.role = 'SUPER_ADMIN' AND (opener.organization_id IS NULL OR opener.organization_id = s.organization_id))
        )
      LIMIT 1
    ) AS opened_by_name,
    s.notes, s.created_at, s.updated_at,
    (SELECT COUNT(*) FROM attendance_records ar WHERE ar.organization_id = s.organization_id AND ar.session_id = s.id AND ar.status = 'PRESENT') AS present_count,
    (SELECT COUNT(*) FROM attendance_records ar WHERE ar.organization_id = s.organization_id AND ar.session_id = s.id AND ar.status = 'ABSENT') AS absent_count,
    (SELECT COUNT(*) FROM attendance_records ar WHERE ar.organization_id = s.organization_id AND ar.session_id = s.id AND ar.status = 'LATE') AS late_count,
    (SELECT COUNT(*) FROM attendance_records ar WHERE ar.organization_id = s.organization_id AND ar.session_id = s.id AND ar.status = 'EXCUSED') AS excused_count,
    (
      SELECT COUNT(DISTINCT sm.user_id)
      FROM organization_memberships sm
      JOIN users roster ON roster.id = sm.user_id AND roster.is_active = TRUE
      LEFT JOIN student_enrollments se
        ON se.student_id = sm.user_id
       AND se.organization_id = s.organization_id
       AND se.classroom_id = s.classroom_id
       AND se.status = 'ACTIVE'
      WHERE sm.organization_id = s.organization_id
        AND sm.role = 'STUDENT'
        AND sm.status = 'ACTIVE'
        AND (sm.classroom_id = s.classroom_id OR se.id IS NOT NULL)
    ) AS total_students
  FROM attendance_sessions s
  LEFT JOIN classrooms c ON c.id = s.classroom_id AND c.organization_id = s.organization_id
  LEFT JOIN courses co ON co.id = s.course_id AND co.organization_id = s.organization_id
`;

const attendanceRecordSelect = `
  SELECT r.id, r.organization_id, r.session_id, r.course_id, r.classroom_id, c.name AS classroom_name,
    r.student_id, student.full_name AS student_name,
    COALESCE(
      NULLIF(sm.student_id_number, ''),
      (SELECT NULLIF(sp.student_id_number, '') FROM student_profiles sp WHERE sp.claimed_by_user_id = r.student_id AND sp.organization_id = r.organization_id LIMIT 1),
      (SELECT NULLIF(se.roll_number, '') FROM student_enrollments se WHERE se.student_id = r.student_id AND se.organization_id = r.organization_id AND se.status = 'ACTIVE' ORDER BY CASE WHEN se.classroom_id = r.classroom_id THEN 0 ELSE 1 END, se.updated_at DESC, se.enrolled_at DESC LIMIT 1),
      (SELECT NULLIF(sr.national_id, '') FROM student_records sr WHERE sr.student_id = r.student_id AND sr.organization_id = r.organization_id LIMIT 1),
      CASE WHEN student.organization_id = r.organization_id THEN NULLIF(student.student_id_number, '') ELSE NULL END
    ) AS student_id_number,
    r.recorded_by,
    (
      SELECT recorder.full_name
      FROM users recorder
      WHERE recorder.id = r.recorded_by
        AND recorder.is_active = TRUE
        AND (
          EXISTS (
            SELECT 1 FROM organization_memberships rm
            WHERE rm.user_id = recorder.id
              AND rm.organization_id = r.organization_id
              AND rm.status = 'ACTIVE'
          )
          OR (recorder.role = 'SUPER_ADMIN' AND (recorder.organization_id IS NULL OR recorder.organization_id = r.organization_id))
        )
      LIMIT 1
    ) AS recorded_by_name,
    r.date, r.status, r.notes, r.created_at, r.updated_at
  FROM attendance_records r
  JOIN organization_memberships sm
    ON sm.user_id = r.student_id
   AND sm.organization_id = r.organization_id
   AND sm.role = 'STUDENT'
   AND sm.status = 'ACTIVE'
  JOIN users student
    ON student.id = sm.user_id
   AND student.is_active = TRUE
  LEFT JOIN classrooms c ON c.id = r.classroom_id AND c.organization_id = r.organization_id
`;


const courseFromRow = (row: Record<string, unknown>): Course => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  subjectId: String(row.subject_id),
  termId: String(row.term_id),
  teacherId: String(row.teacher_id),
  classroomId: String(row.classroom_id),
  title: String(row.title),
  description: row.description == null ? undefined : String(row.description),
  subjectName: row.subject_name == null ? undefined : String(row.subject_name),
  teacherName: row.teacher_name == null ? undefined : String(row.teacher_name),
  classroomName: row.classroom_name == null ? undefined : String(row.classroom_name),
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
});

const teacherAssignmentFromRow = (row: Record<string, unknown>): TeacherAssignment => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  teacherId: String(row.teacher_id),
  teacherName: row.teacher_name == null ? undefined : String(row.teacher_name),
  teacherEmail: row.teacher_email == null ? undefined : String(row.teacher_email),
  courseId: row.course_id == null ? undefined : String(row.course_id),
  courseTitle: row.course_title == null ? undefined : String(row.course_title),
  subjectId: String(row.subject_id),
  subjectName: row.subject_name == null ? undefined : String(row.subject_name),
  classroomId: String(row.classroom_id),
  classroomName: row.classroom_name == null ? undefined : String(row.classroom_name),
  academicYearId: row.academic_year_id == null ? undefined : String(row.academic_year_id),
  academicYearName: row.academic_year_name == null ? undefined : String(row.academic_year_name),
  role: String(row.role) as TeacherAssignmentRole,
  weeklyHours: Number(row.weekly_hours),
  status: String(row.status) as TeacherAssignment['status'],
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
});

const teacherAssignmentSelect = `
  SELECT ta.id, ta.organization_id, ta.teacher_id, u.full_name AS teacher_name,
    u.email AS teacher_email, ta.course_id, co.title AS course_title,
    ta.subject_id, s.name AS subject_name, ta.classroom_id, cl.name AS classroom_name,
    ta.academic_year_id, y.name AS academic_year_name, ta.role, ta.weekly_hours,
    ta.status, ta.created_at, ta.updated_at
  FROM teacher_assignments ta
  JOIN users u ON u.id = ta.teacher_id
  JOIN subjects s ON s.id = ta.subject_id AND s.organization_id = ta.organization_id
  JOIN classrooms cl ON cl.id = ta.classroom_id AND cl.organization_id = ta.organization_id
  LEFT JOIN courses co ON co.id = ta.course_id AND co.organization_id = ta.organization_id
  LEFT JOIN academic_years y ON y.id = ta.academic_year_id AND y.organization_id = ta.organization_id
`;

type TeacherAssignmentInput = Pick<TeacherAssignment, 'teacherId' | 'subjectId' | 'classroomId' | 'role' | 'weeklyHours' | 'status'> & {
  organizationId: string;
  courseId?: string;
  academicYearId?: string;
};

async function normalizeTeacherAssignment(
  client: PoolClient,
  organizationId: string,
  input: Partial<TeacherAssignmentInput>,
  current?: TeacherAssignment,
): Promise<TeacherAssignmentInput> {
  const teacherId = input.teacherId ?? current?.teacherId;
  const subjectId = input.subjectId ?? current?.subjectId;
  const classroomId = input.classroomId ?? current?.classroomId;
  const courseId = input.courseId !== undefined ? input.courseId || undefined : current?.courseId;
  const academicYearId = input.academicYearId !== undefined ? input.academicYearId || undefined : current?.academicYearId;
  const role = input.role ?? current?.role ?? 'PRIMARY_TEACHER';
  const weeklyHours = input.weeklyHours ?? current?.weeklyHours ?? 4;
  const status = input.status ?? current?.status ?? 'ACTIVE';

  if (!teacherId || !subjectId || !classroomId) throw new TeacherAssignmentError('ASSIGNMENT_COURSE_MISMATCH');
  if (!assignmentRoles.has(role)) throw new TeacherAssignmentError('INVALID_ASSIGNMENT_ROLE');
  if (!assignmentStatuses.has(status)) throw new TeacherAssignmentError('INVALID_ASSIGNMENT_STATUS');
  if (!Number.isInteger(weeklyHours) || weeklyHours < 1 || weeklyHours > 40) throw new TeacherAssignmentError('INVALID_WEEKLY_HOURS');

  const teacher = await client.query(
    `SELECT u.id FROM users u
     JOIN organization_memberships m ON m.user_id = u.id
     WHERE u.id = $1 AND u.is_active = TRUE AND m.organization_id = $2
       AND m.status = 'ACTIVE' AND m.role IN ('TEACHER', 'ORG_ADMIN')
     FOR SHARE OF u, m`,
    [teacherId, organizationId],
  );
  if (teacher.rowCount !== 1) throw new TeacherAssignmentError('INVALID_TEACHER');

  let normalizedSubjectId = subjectId;
  let normalizedClassroomId = classroomId;
  let normalizedAcademicYearId = academicYearId;
  if (courseId) {
    const course = await client.query(
      `SELECT c.subject_id, c.classroom_id, t.academic_year_id
       FROM courses c
       JOIN terms t ON t.id = c.term_id AND t.organization_id = c.organization_id
       WHERE c.id = $1 AND c.organization_id = $2
       FOR SHARE OF c, t`,
      [courseId, organizationId],
    );
    const row = course.rows[0];
    if (!row) throw new TeacherAssignmentError('INVALID_COURSE');
    if ((input.subjectId !== undefined && subjectId !== row.subject_id) ||
        (input.classroomId !== undefined && classroomId !== row.classroom_id) ||
        (input.academicYearId !== undefined && academicYearId !== row.academic_year_id)) {
      throw new TeacherAssignmentError('ASSIGNMENT_COURSE_MISMATCH');
    }
    normalizedSubjectId = String(row.subject_id);
    normalizedClassroomId = String(row.classroom_id);
    normalizedAcademicYearId = String(row.academic_year_id);
  } else {
    if (!academicYearId) throw new TeacherAssignmentError('INVALID_ACADEMIC_YEAR');
    const refs = await client.query(
      `SELECT
        EXISTS (SELECT 1 FROM subjects WHERE id = $1 AND organization_id = $4) AS subject_ok,
        EXISTS (SELECT 1 FROM classrooms WHERE id = $2 AND organization_id = $4) AS classroom_ok,
        EXISTS (SELECT 1 FROM academic_years WHERE id = $3 AND organization_id = $4) AS year_ok`,
      [subjectId, classroomId, academicYearId, organizationId],
    );
    if (!refs.rows[0]?.subject_ok) throw new TeacherAssignmentError('INVALID_SUBJECT');
    if (!refs.rows[0]?.classroom_ok) throw new TeacherAssignmentError('INVALID_CLASSROOM');
    if (!refs.rows[0]?.year_ok) throw new TeacherAssignmentError('INVALID_ACADEMIC_YEAR');
  }

  return {
    organizationId,
    teacherId,
    subjectId: normalizedSubjectId,
    classroomId: normalizedClassroomId,
    courseId,
    academicYearId: normalizedAcademicYearId,
    role,
    weeklyHours,
    status,
  };
}



type AttendanceRateCounts = {
  recordCount: number;
  eligibleCount: number;
  presentOrLateCount: number;
};

const emptyAttendanceRateCounts = (): AttendanceRateCounts => ({
  recordCount: 0,
  eligibleCount: 0,
  presentOrLateCount: 0,
});

const addAttendanceRateRecord = (
  counts: Map<string, AttendanceRateCounts>,
  record: { studentId: string; status: string },
) => {
  const count = counts.get(record.studentId) ?? emptyAttendanceRateCounts();
  count.recordCount += 1;
  if (record.status !== 'EXCUSED') {
    count.eligibleCount += 1;
    if (record.status === 'PRESENT' || record.status === 'LATE') count.presentOrLateCount += 1;
  }
  counts.set(record.studentId, count);
};

const collectMemoryAttendanceRateCounts = async (
  organizationId: string,
  requestedIds: Set<string>,
  counts: Map<string, AttendanceRateCounts>,
) => {
  const records = await db.getAttendanceRecords(organizationId);
  for (const record of records) {
    if (requestedIds.has(record.studentId)) addAttendanceRateRecord(counts, record);
  }
};

const collectPostgresAttendanceRateCounts = async (
  organizationId: string,
  studentIds: string[],
  counts: Map<string, AttendanceRateCounts>,
) => {
  const rows = await withTenantClient(organizationId, async (client) => {
    const result = await client.query(
      `SELECT student_id,
         COUNT(*) AS record_count,
         COUNT(*) FILTER (WHERE status <> 'EXCUSED') AS eligible_count,
         COUNT(*) FILTER (WHERE status IN ('PRESENT', 'LATE')) AS present_or_late_count
       FROM attendance_records
       WHERE organization_id = $1 AND student_id = ANY($2::varchar[])
       GROUP BY student_id`,
      [organizationId, studentIds],
    );
    return result.rows;
  });
  for (const row of rows) {
    counts.set(String(row.student_id), {
      recordCount: Number(row.record_count),
      eligibleCount: Number(row.eligible_count),
      presentOrLateCount: Number(row.present_or_late_count),
    });
  }
};

const summarizeAttendanceRate = (studentId: string, count?: AttendanceRateCounts) => ({
  studentId,
  attendanceRecordCount: count?.recordCount ?? 0,
  attendanceRate: count && count.eligibleCount > 0
    ? Math.round((count.presentOrLateCount / count.eligibleCount) * 100)
    : null,
});

export const academicPersistence = {
  ...academicCalendarPersistence,
  ...assignmentPersistence,

  async getGradeLevels(organizationId: string): Promise<GradeLevel[]> {
    if (!hasPostgres()) return db.getGradeLevels(organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, name, sequence_order FROM grade_levels WHERE organization_id = $1 ORDER BY sequence_order ASC, id ASC',
        [organizationId]
      );
      return result.rows.map((row) => ({
        id: String(row.id), organizationId: String(row.organization_id), name: String(row.name),
        sequenceOrder: Number(row.sequence_order),
      }));
    });
  },

  async getGradeLevelById(id: string, organizationId: string): Promise<GradeLevel | undefined> {
    if (!hasPostgres()) return db.getGradeLevelById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, name, sequence_order FROM grade_levels WHERE id = $1 AND organization_id = $2',
        [id, organizationId]
      );
      const row = result.rows[0];
      return row ? { id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), sequenceOrder: Number(row.sequence_order) } : undefined;
    });
  },

  async isGradeLevelInOrg(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.isGradeLevelInOrg(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('SELECT 1 FROM grade_levels WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async createGradeLevel(data: Omit<GradeLevel, 'id'>): Promise<GradeLevel> {
    if (!hasPostgres()) return db.createGradeLevel(data);
    const id = newId('grade');
    return withTenantClient(data.organizationId, async (client) => {
      const result = await client.query(
        'INSERT INTO grade_levels (id, organization_id, name, sequence_order) VALUES ($1, $2, $3, $4) RETURNING id, organization_id, name, sequence_order',
        [id, data.organizationId, data.name, data.sequenceOrder]
      );
      const row = result.rows[0];
      return { id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), sequenceOrder: Number(row.sequence_order) };
    });
  },

  async updateGradeLevel(id: string, organizationId: string, updates: Partial<GradeLevel>): Promise<GradeLevel | undefined> {
    if (!hasPostgres()) return db.updateGradeLevel(id, organizationId, updates);
    const fields: Array<[keyof GradeLevel, string]> = [['name', 'name'], ['sequenceOrder', 'sequence_order']];
    const changed = fields.filter(([key]) => updates[key] !== undefined);
    if (!changed.length) return this.getGradeLevelById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const values: unknown[] = [id, organizationId];
      const assignments = changed.map(([key, column]) => { values.push(updates[key]); return `${column} = $${values.length}`; });
      const result = await client.query(
        `UPDATE grade_levels SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2 RETURNING id, organization_id, name, sequence_order`,
        values
      );
      const row = result.rows[0];
      return row ? { id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), sequenceOrder: Number(row.sequence_order) } : undefined;
    });
  },

  async deleteGradeLevel(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteGradeLevel(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('DELETE FROM grade_levels WHERE id = $1 AND organization_id = $2 RETURNING id', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async getClassrooms(organizationId: string, gradeLevelId?: string): Promise<Classroom[]> {
    if (!hasPostgres()) return db.getClassrooms(organizationId, gradeLevelId);
    return withTenantClient(organizationId, async (client) => {
      const result = gradeLevelId
        ? await client.query('SELECT id, organization_id, grade_level_id, name, capacity FROM classrooms WHERE organization_id = $1 AND grade_level_id = $2 ORDER BY name ASC, id ASC', [organizationId, gradeLevelId])
        : await client.query('SELECT id, organization_id, grade_level_id, name, capacity FROM classrooms WHERE organization_id = $1 ORDER BY name ASC, id ASC', [organizationId]);
      return result.rows.map((row) => ({
        id: String(row.id), organizationId: String(row.organization_id), gradeLevelId: String(row.grade_level_id),
        name: String(row.name), capacity: row.capacity == null ? undefined : Number(row.capacity),
      }));
    });
  },

  async getClassroomById(id: string, organizationId: string): Promise<Classroom | undefined> {
    if (!hasPostgres()) return db.getClassroomById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('SELECT id, organization_id, grade_level_id, name, capacity FROM classrooms WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      const row = result.rows[0];
      return row ? { id: String(row.id), organizationId: String(row.organization_id), gradeLevelId: String(row.grade_level_id), name: String(row.name), capacity: row.capacity == null ? undefined : Number(row.capacity) } : undefined;
    });
  },

  async createClassroom(data: Omit<Classroom, 'id'>): Promise<Classroom> {
    if (!hasPostgres()) return db.createClassroom(data);
    const id = newId('class');
    return withTenantClient(data.organizationId, async (client) => {
      const grade = await client.query('SELECT 1 FROM grade_levels WHERE id = $1 AND organization_id = $2', [data.gradeLevelId, data.organizationId]);
      if (grade.rowCount !== 1) throw new Error('GRADE_LEVEL_NOT_FOUND');
      const result = await client.query(
        'INSERT INTO classrooms (id, organization_id, grade_level_id, name, capacity) VALUES ($1, $2, $3, $4, $5) RETURNING id, organization_id, grade_level_id, name, capacity',
        [id, data.organizationId, data.gradeLevelId, data.name, data.capacity ?? 30]
      );
      const row = result.rows[0];
      return { id: String(row.id), organizationId: String(row.organization_id), gradeLevelId: String(row.grade_level_id), name: String(row.name), capacity: Number(row.capacity) };
    });
  },

  async updateClassroom(id: string, organizationId: string, updates: Partial<Classroom>): Promise<Classroom | undefined> {
    if (!hasPostgres()) return db.updateClassroom(id, organizationId, updates);
    if (updates.gradeLevelId !== undefined && !(await this.isGradeLevelInOrg(updates.gradeLevelId, organizationId))) throw new Error('GRADE_LEVEL_NOT_FOUND');
    const fields: Array<[keyof Classroom, string]> = [['gradeLevelId', 'grade_level_id'], ['name', 'name'], ['capacity', 'capacity']];
    const changed = fields.filter(([key]) => updates[key] !== undefined);
    if (!changed.length) return this.getClassroomById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const values: unknown[] = [id, organizationId];
      const assignments = changed.map(([key, column]) => { values.push(updates[key]); return `${column} = $${values.length}`; });
      const result = await client.query(
        `UPDATE classrooms SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2 RETURNING id, organization_id, grade_level_id, name, capacity`,
        values
      );
      const row = result.rows[0];
      return row ? { id: String(row.id), organizationId: String(row.organization_id), gradeLevelId: String(row.grade_level_id), name: String(row.name), capacity: row.capacity == null ? undefined : Number(row.capacity) } : undefined;
    });
  },

  async deleteClassroom(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteClassroom(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('DELETE FROM classrooms WHERE id = $1 AND organization_id = $2 RETURNING id', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async getSubjects(organizationId: string): Promise<Subject[]> {
    if (!hasPostgres()) return db.getSubjects(organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('SELECT id, organization_id, name, code, color, description FROM subjects WHERE organization_id = $1 ORDER BY name ASC, id ASC', [organizationId]);
      return result.rows.map((row) => ({ id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), code: String(row.code), color: row.color == null ? undefined : String(row.color), description: row.description == null ? undefined : String(row.description) }));
    });
  },

  async getSubjectById(id: string, organizationId: string): Promise<Subject | undefined> {
    if (!hasPostgres()) return db.getSubjectById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('SELECT id, organization_id, name, code, color, description FROM subjects WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      const row = result.rows[0];
      return row ? { id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), code: String(row.code), color: row.color == null ? undefined : String(row.color), description: row.description == null ? undefined : String(row.description) } : undefined;
    });
  },

  async isSubjectInOrg(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.isSubjectInOrg(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('SELECT 1 FROM subjects WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async createSubject(data: Omit<Subject, 'id'>): Promise<Subject> {
    if (!hasPostgres()) return db.createSubject(data);
    const id = newId('subject');
    return withTenantClient(data.organizationId, async (client) => {
      const result = await client.query(
        'INSERT INTO subjects (id, organization_id, name, code, color, description) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, organization_id, name, code, color, description',
        [id, data.organizationId, data.name, data.code, data.color ?? '#10b981', data.description ?? null]
      );
      const row = result.rows[0];
      return { id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), code: String(row.code), color: row.color == null ? undefined : String(row.color), description: row.description == null ? undefined : String(row.description) };
    });
  },

  async updateSubject(id: string, organizationId: string, updates: Partial<Subject>): Promise<Subject | undefined> {
    if (!hasPostgres()) return db.updateSubject(id, organizationId, updates);
    const fields: Array<[keyof Subject, string]> = [['name', 'name'], ['code', 'code'], ['color', 'color'], ['description', 'description']];
    const changed = fields.filter(([key]) => updates[key] !== undefined);
    if (!changed.length) return this.getSubjectById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const values: unknown[] = [id, organizationId];
      const assignments = changed.map(([key, column]) => { values.push(updates[key]); return `${column} = $${values.length}`; });
      const result = await client.query(
        `UPDATE subjects SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2 RETURNING id, organization_id, name, code, color, description`,
        values
      );
      const row = result.rows[0];
      return row ? { id: String(row.id), organizationId: String(row.organization_id), name: String(row.name), code: String(row.code), color: row.color == null ? undefined : String(row.color), description: row.description == null ? undefined : String(row.description) } : undefined;
    });
  },

  async deleteSubject(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteSubject(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('DELETE FROM subjects WHERE id = $1 AND organization_id = $2 RETURNING id', [id, organizationId]);
      return result.rowCount === 1;
    });
  },
  async getCourses(organizationId: string, teacherId?: string): Promise<Course[]> {
    if (!hasPostgres()) {
      const courses = db.getCourses(organizationId);
      if (!teacherId) return courses;
      const assignments = db.getTeacherAssignments(organizationId, { teacherId });
      return courses.filter(course => memoryTeacherCourseAccess(course, db.getTermById(course.termId, organizationId)?.academicYearId, teacherId, assignments));
    }
    return withTenantClient(organizationId, async (client) => {
      const values: unknown[] = [organizationId];
      const teacherFilter = teacherId ? ` AND ${teacherCourseAccessSql('$2')}` : '';
      if (teacherId) values.push(teacherId);
      const result = await client.query(
        `SELECT c.id, c.organization_id, c.subject_id, c.term_id, c.teacher_id, c.classroom_id, c.title, c.description, c.created_at, s.name AS subject_name, u.full_name AS teacher_name, r.name AS classroom_name
         FROM courses c
         JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
         LEFT JOIN subjects s ON s.id = c.subject_id AND s.organization_id = c.organization_id
         LEFT JOIN users u ON u.id = c.teacher_id AND EXISTS (
           SELECT 1 FROM organization_memberships m WHERE m.user_id = u.id AND m.organization_id = c.organization_id
         )
         LEFT JOIN classrooms r ON r.id = c.classroom_id AND r.organization_id = c.organization_id
         WHERE c.organization_id = $1${teacherFilter}
         ORDER BY c.title ASC, c.id ASC`,
        values
      );
      return result.rows.map(courseFromRow);
    });
  },

  async getCourseById(id: string, organizationId: string): Promise<Course | undefined> {
    if (!hasPostgres()) return db.getCourseById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `SELECT c.id, c.organization_id, c.subject_id, c.term_id, c.teacher_id, c.classroom_id, c.title, c.description, c.created_at, s.name AS subject_name, u.full_name AS teacher_name, r.name AS classroom_name
         FROM courses c
         LEFT JOIN subjects s ON s.id = c.subject_id AND s.organization_id = c.organization_id
         LEFT JOIN users u ON u.id = c.teacher_id AND EXISTS (
           SELECT 1 FROM organization_memberships m WHERE m.user_id = u.id AND m.organization_id = c.organization_id
         )
         LEFT JOIN classrooms r ON r.id = c.classroom_id AND r.organization_id = c.organization_id
         WHERE c.id = $1 AND c.organization_id = $2`,
        [id, organizationId]
      );
      return result.rows[0] ? courseFromRow(result.rows[0]) : undefined;
    });
  },

  async createCourse(data: Omit<Course, 'id' | 'createdAt' | 'updatedAt' | 'subjectName' | 'teacherName' | 'classroomName'>): Promise<Course> {
    if (!hasPostgres()) {
      assertMemoryCourseTeacher(data.teacherId, data.organizationId);
      return db.createCourse(data);
    }
    const id = newId('course');
    return withTenantClient(data.organizationId, async (client) => {
      await assertPostgresCourseTeacher(client, data.teacherId, data.organizationId);
      const refs = await client.query(
        `SELECT
          EXISTS (SELECT 1 FROM subjects WHERE id = $1 AND organization_id = $4) AS subject_ok,
          EXISTS (SELECT 1 FROM terms WHERE id = $2 AND organization_id = $4) AS term_ok,
          EXISTS (SELECT 1 FROM classrooms WHERE id = $3 AND organization_id = $4) AS classroom_ok`,
        [data.subjectId, data.termId, data.classroomId, data.organizationId]
      );
      const row = refs.rows[0];
      if (!row.subject_ok || !row.term_ok || !row.classroom_ok) throw new Error('COURSE_REFERENCE_NOT_FOUND');
      await client.query(
        'INSERT INTO courses (id, organization_id, subject_id, term_id, teacher_id, classroom_id, title, description) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [id, data.organizationId, data.subjectId, data.termId, data.teacherId, data.classroomId, data.title, data.description ?? null]
      );
      const result = await client.query(
        `SELECT c.id, c.organization_id, c.subject_id, c.term_id, c.teacher_id, c.classroom_id, c.title, c.description, c.created_at, s.name AS subject_name, u.full_name AS teacher_name, r.name AS classroom_name
         FROM courses c
         LEFT JOIN subjects s ON s.id = c.subject_id AND s.organization_id = c.organization_id
         LEFT JOIN users u ON u.id = c.teacher_id AND EXISTS (
           SELECT 1 FROM organization_memberships m WHERE m.user_id = u.id AND m.organization_id = c.organization_id
         )
         LEFT JOIN classrooms r ON r.id = c.classroom_id AND r.organization_id = c.organization_id
         WHERE c.id = $1 AND c.organization_id = $2`,
        [id, data.organizationId]
      );
      return courseFromRow(result.rows[0]);
    });
  },

  async updateCourse(id: string, organizationId: string, updates: Partial<Course>): Promise<Course | undefined> {
    if (!hasPostgres()) {
      if (updates.teacherId !== undefined) assertMemoryCourseTeacher(updates.teacherId, organizationId);
      return db.updateCourse(id, organizationId, updates);
    }
    const references: Array<[keyof Course, string]> = [
      ['subjectId', 'subjects'],
      ['termId', 'terms'],
      ['classroomId', 'classrooms'],
    ];
    return withTenantClient(organizationId, async (client) => {
      if (updates.teacherId !== undefined) await assertPostgresCourseTeacher(client, updates.teacherId, organizationId);
      for (const [key, table] of references) {
        const value = updates[key];
        if (value === undefined) continue;
        const valid = await client.query(`SELECT 1 FROM ${table} WHERE id = $1 AND organization_id = $2`, [value, organizationId]);
        if (valid.rowCount !== 1) throw new Error('COURSE_REFERENCE_NOT_FOUND');
      }
      const fields: Array<[keyof Course, string]> = [
        ['subjectId', 'subject_id'], ['termId', 'term_id'], ['teacherId', 'teacher_id'],
        ['classroomId', 'classroom_id'], ['title', 'title'], ['description', 'description'],
      ];
      const changed = fields.filter(([key]) => updates[key] !== undefined);
      if (!changed.length) {
        const result = await client.query(
          `SELECT c.id, c.organization_id, c.subject_id, c.term_id, c.teacher_id, c.classroom_id, c.title, c.description, c.created_at, s.name AS subject_name, u.full_name AS teacher_name, r.name AS classroom_name FROM courses c LEFT JOIN subjects s ON s.id=c.subject_id AND s.organization_id=c.organization_id LEFT JOIN users u ON u.id=c.teacher_id AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.user_id=u.id AND m.organization_id=c.organization_id) LEFT JOIN classrooms r ON r.id=c.classroom_id AND r.organization_id=c.organization_id WHERE c.id=$1 AND c.organization_id=$2`,
          [id, organizationId]
        );
        return result.rows[0] ? courseFromRow(result.rows[0]) : undefined;
      }
      const values: unknown[] = [id, organizationId];
      const assignments = changed.map(([key, column]) => { values.push(updates[key]); return `${column} = $${values.length}`; });
      const result = await client.query(
        `UPDATE courses SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2 RETURNING id`,
        values
      );
      if (!result.rowCount) return undefined;
      const updated = await client.query(
        `SELECT c.id, c.organization_id, c.subject_id, c.term_id, c.teacher_id, c.classroom_id, c.title, c.description, c.created_at, s.name AS subject_name, u.full_name AS teacher_name, r.name AS classroom_name FROM courses c LEFT JOIN subjects s ON s.id=c.subject_id AND s.organization_id=c.organization_id LEFT JOIN users u ON u.id=c.teacher_id AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.user_id=u.id AND m.organization_id=c.organization_id) LEFT JOIN classrooms r ON r.id=c.classroom_id AND r.organization_id=c.organization_id WHERE c.id=$1 AND c.organization_id=$2`,
        [id, organizationId]
      );
      return updated.rows[0] ? courseFromRow(updated.rows[0]) : undefined;
    });
  },

  async deleteCourse(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteCourse(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      await client.query('SELECT id FROM courses WHERE id=$1 AND organization_id=$2 FOR UPDATE', [id, organizationId]);
      await assertQuizCourseDelete(client, organizationId, id);
      const dependentRecords = await client.query<{ has_records: boolean }>(
        `SELECT (
           EXISTS (
             SELECT 1
             FROM submissions s
             JOIN assignments a ON a.id = s.assignment_id AND a.organization_id = s.organization_id
             WHERE a.course_id = $1 AND a.organization_id = $2
           )
           OR EXISTS (
             SELECT 1
             FROM assessment_grades ag
             JOIN assessments asmt ON asmt.id = ag.assessment_id AND asmt.organization_id = ag.organization_id
             WHERE asmt.course_id = $1 AND asmt.organization_id = $2
           )
           OR EXISTS (
             SELECT 1
             FROM attendance_records ar
             WHERE ar.course_id = $1 AND ar.organization_id = $2
           )
         ) AS has_records`,
        [id, organizationId]
      );
      if (dependentRecords.rows[0]?.has_records) {
        throw new CourseDeleteRestrictedError();
      }
      await client.query(
        `UPDATE library_resources
         SET course_id = NULL, unit_id = NULL, lesson_id = NULL, updated_at = NOW()
         WHERE organization_id = $2 AND course_id = $1`,
        [id, organizationId]
      );
      const result = await client.query('DELETE FROM courses WHERE id = $1 AND organization_id = $2 RETURNING id', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async getCourseEnrolledStudents(
    courseId: string,
    organizationId: string,
  ): Promise<Array<{ id: string; fullName: string; studentIdNumber?: string; email: string }>> {
    if (!hasPostgres()) {
      const course = db.getCourseById(courseId, organizationId);
      if (!course) return [];
      const term = db.getTermById(course.termId, organizationId);
      const allEnrollments = db.getStudentEnrollments(organizationId);
      if (allEnrollments.length > 0) {
        const activeStudentIds = new Set(
          allEnrollments
            .filter(
              (e) =>
                e.status === 'ACTIVE' &&
                e.classroomId === course.classroomId &&
                (!term?.academicYearId || e.academicYearId === term.academicYearId),
            )
            .map((e) => e.studentId),
        );
        return db
          .getUsersByOrg(organizationId, 'STUDENT')
          .filter((s) => {
            if (!s.isActive || !activeStudentIds.has(s.id)) return false;
            const record = db.getStudentRecordByStudentId(s.id, organizationId);
            return !record || ['ACTIVE', 'PROBATION'].includes(record.status);
          })
          .map((s) => ({
            id: s.id,
            fullName: s.fullName,
            studentIdNumber: s.studentIdNumber,
            email: s.email,
          }));
      }
      return db
        .getUsersByOrg(organizationId, 'STUDENT')
        .filter((s) => s.isActive && s.classroomId === course.classroomId)
        .map((s) => ({
          id: s.id,
          fullName: s.fullName,
          studentIdNumber: s.studentIdNumber,
          email: s.email,
        }));
    }

    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `SELECT DISTINCT u.id, u.full_name, u.email,
           COALESCE(NULLIF(m.student_id_number, ''), NULLIF(se.roll_number, ''), NULLIF(u.student_id_number, '')) AS student_id_number
         FROM courses c
         JOIN terms t ON t.id = c.term_id AND t.organization_id = c.organization_id
         JOIN student_enrollments se
           ON se.organization_id = c.organization_id
          AND se.classroom_id = c.classroom_id
          AND se.academic_year_id = t.academic_year_id
          AND se.status = 'ACTIVE'
         JOIN users u ON u.id = se.student_id AND u.is_active = TRUE
         JOIN organization_memberships m
           ON m.user_id = u.id
          AND m.organization_id = c.organization_id
          AND m.role = 'STUDENT'
          AND m.status = 'ACTIVE'
         LEFT JOIN student_records sr
           ON sr.student_id = u.id
          AND sr.organization_id = c.organization_id
         WHERE c.id = $1 AND c.organization_id = $2
           AND (sr.id IS NULL OR sr.status IN ('ACTIVE', 'PROBATION'))
         ORDER BY u.full_name ASC, u.id ASC`,
        [courseId, organizationId],
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        fullName: String(row.full_name),
        studentIdNumber: row.student_id_number == null ? undefined : String(row.student_id_number),
        email: String(row.email),
      }));
    });
  },

  async isTeacherAssignedToCourse(organizationId: string, teacherId: string, courseId: string): Promise<boolean> {
    if (!hasPostgres()) {
      const course = db.getCourseById(courseId, organizationId);
      if (!course) return false;
      return memoryTeacherCourseAccess(course, db.getTermById(course.termId, organizationId)?.academicYearId, teacherId, db.getTeacherAssignments(organizationId, { teacherId }));
    }
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `SELECT 1 FROM courses c
         JOIN terms t ON t.id = c.term_id AND t.organization_id = c.organization_id
         WHERE c.id = $1 AND c.organization_id = $2 AND ${teacherCourseAccessSql('$3')}`,
        [courseId, organizationId, teacherId],
      );
      return result.rowCount === 1;
    });
  },

  async getTeacherAcademicScope(organizationId: string, teacherId: string): Promise<{ subjectIds: string[]; classroomIds: string[] }> {
    if (!hasPostgres()) {
      const courses = await academicPersistence.getCourses(organizationId, teacherId);
      const assignments = db.getTeacherAssignments(organizationId, { teacherId }).filter((assignment) => assignment.status === 'ACTIVE');
      return {
        subjectIds: [...new Set([...courses.map((course) => course.subjectId), ...assignments.map((assignment) => assignment.subjectId)])],
        classroomIds: [...new Set([...courses.map((course) => course.classroomId), ...assignments.map((assignment) => assignment.classroomId)])],
      };
    }
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `SELECT c.subject_id, c.classroom_id FROM courses c
         JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
         WHERE c.organization_id = $1 AND ${teacherCourseAccessSql('$2')}
         UNION
         SELECT subject_id, classroom_id FROM teacher_assignments
         WHERE organization_id = $1 AND teacher_id = $2 AND status = 'ACTIVE'`,
        [organizationId, teacherId],
      );
      return {
        subjectIds: [...new Set(result.rows.map((row) => String(row.subject_id)))],
        classroomIds: [...new Set(result.rows.map((row) => String(row.classroom_id)))],
      };
    });
  },

  async getTeacherAssignments(
    organizationId: string,
    filters: { teacherId?: string; courseId?: string; classroomId?: string; academicYearId?: string; subjectId?: string } = {},
  ): Promise<TeacherAssignment[]> {
    if (!hasPostgres()) return db.getTeacherAssignments(organizationId, filters);
    return withTenantClient(organizationId, async (client) => {
      const values: unknown[] = [organizationId];
      const clauses = ['ta.organization_id = $1'];
      for (const [column, value] of [
        ['teacher_id', filters.teacherId], ['course_id', filters.courseId],
        ['classroom_id', filters.classroomId], ['academic_year_id', filters.academicYearId],
        ['subject_id', filters.subjectId],
      ] as const) {
        if (!value) continue;
        values.push(value);
        clauses.push(`ta.${column} = $${values.length}`);
      }
      const result = await client.query(
        `${teacherAssignmentSelect} WHERE ${clauses.join(' AND ')} ORDER BY ta.created_at DESC, ta.id ASC`,
        values,
      );
      return result.rows.map(teacherAssignmentFromRow);
    });
  },

  async getTeacherAssignmentById(id: string, organizationId: string): Promise<TeacherAssignment | undefined> {
    if (!hasPostgres()) return db.getTeacherAssignmentById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(`${teacherAssignmentSelect} WHERE ta.id = $1 AND ta.organization_id = $2`, [id, organizationId]);
      return result.rows[0] ? teacherAssignmentFromRow(result.rows[0]) : undefined;
    });
  },

  async createTeacherAssignment(data: TeacherAssignmentInput): Promise<TeacherAssignment> {
    if (!hasPostgres()) return db.createTeacherAssignment(data);
    return withTenantClient(data.organizationId, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`teacher-assignments:${data.organizationId}`]);
      const normalized = await normalizeTeacherAssignment(client, data.organizationId, data);
      const duplicate = await client.query(
        `SELECT id FROM teacher_assignments
         WHERE organization_id = $1 AND teacher_id = $2 AND subject_id = $3 AND classroom_id = $4
           AND academic_year_id = $5 AND role = $6 AND status = 'ACTIVE'
           AND course_id IS NOT DISTINCT FROM $7`,
        [data.organizationId, normalized.teacherId, normalized.subjectId, normalized.classroomId,
          normalized.academicYearId, normalized.role, normalized.courseId ?? null],
      );
      if (normalized.status === 'ACTIVE' && duplicate.rowCount) throw new TeacherAssignmentError('DUPLICATE_ASSIGNMENT', 409);
      const id = newId('ta');
      await client.query(
        `INSERT INTO teacher_assignments
          (id, organization_id, teacher_id, course_id, subject_id, classroom_id, academic_year_id, role, weekly_hours, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, data.organizationId, normalized.teacherId, normalized.courseId ?? null, normalized.subjectId,
          normalized.classroomId, normalized.academicYearId, normalized.role, normalized.weeklyHours, normalized.status],
      );
      const result = await client.query(`${teacherAssignmentSelect} WHERE ta.id = $1 AND ta.organization_id = $2`, [id, data.organizationId]);
      return teacherAssignmentFromRow(result.rows[0]);
    });
  },

  async updateTeacherAssignment(
    id: string,
    organizationId: string,
    updates: Partial<Omit<TeacherAssignmentInput, 'organizationId'>>,
  ): Promise<TeacherAssignment | undefined> {
    if (!hasPostgres()) return db.updateTeacherAssignment(id, organizationId, updates);
    return withTenantClient(organizationId, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`teacher-assignments:${organizationId}`]);
      const currentResult = await client.query(`${teacherAssignmentSelect} WHERE ta.id = $1 AND ta.organization_id = $2 FOR UPDATE OF ta`, [id, organizationId]);
      if (!currentResult.rows[0]) return undefined;
      const current = teacherAssignmentFromRow(currentResult.rows[0]);
      const normalized = await normalizeTeacherAssignment(client, organizationId, updates, current);
      const duplicate = await client.query(
        `SELECT id FROM teacher_assignments
         WHERE organization_id = $1 AND id <> $2 AND teacher_id = $3 AND subject_id = $4 AND classroom_id = $5
           AND academic_year_id = $6 AND role = $7 AND status = 'ACTIVE'
           AND course_id IS NOT DISTINCT FROM $8`,
        [organizationId, id, normalized.teacherId, normalized.subjectId, normalized.classroomId,
          normalized.academicYearId, normalized.role, normalized.courseId ?? null],
      );
      if (normalized.status === 'ACTIVE' && duplicate.rowCount) throw new TeacherAssignmentError('DUPLICATE_ASSIGNMENT', 409);
      await client.query(
        `UPDATE teacher_assignments SET teacher_id=$3, course_id=$4, subject_id=$5, classroom_id=$6,
          academic_year_id=$7, role=$8, weekly_hours=$9, status=$10, updated_at=CURRENT_TIMESTAMP
         WHERE id=$1 AND organization_id=$2`,
        [id, organizationId, normalized.teacherId, normalized.courseId ?? null, normalized.subjectId,
          normalized.classroomId, normalized.academicYearId, normalized.role, normalized.weeklyHours, normalized.status],
      );
      const result = await client.query(`${teacherAssignmentSelect} WHERE ta.id = $1 AND ta.organization_id = $2`, [id, organizationId]);
      return teacherAssignmentFromRow(result.rows[0]);
    });
  },

  async deleteTeacherAssignment(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteTeacherAssignment(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query('DELETE FROM teacher_assignments WHERE id = $1 AND organization_id = $2 RETURNING id', [id, organizationId]);
      return result.rowCount === 1;
    });
  },

  async getAttendanceSessions(organizationId: string, filters?: { classroomId?: string; courseId?: string; date?: string; status?: AttendanceSessionStatus }): Promise<AttendanceSession[]> {
    if (!hasPostgres()) return db.getAttendanceSessions(organizationId, filters);
    return withTenantClient(organizationId, async (client) => {
      const where = ['s.organization_id = $1'];
      const params: unknown[] = [organizationId];
      for (const [column, value] of [['classroom_id', filters?.classroomId], ['course_id', filters?.courseId], ['date', filters?.date], ['status', filters?.status]] as const) {
        if (value !== undefined) { params.push(value); where.push('s.' + column + ' = $' + params.length); }
      }
      const result = await client.query(`${sessionSelect} WHERE ${where.join(' AND ')} ORDER BY s.date DESC, s.period_number ASC, s.created_at DESC`, params);
      return result.rows.map(attendanceSessionFromRow);
    });
  },

  async getAttendanceSessionById(id: string, organizationId: string): Promise<AttendanceSession | undefined> {
    if (!hasPostgres()) return db.getAttendanceSessionById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(`${sessionSelect} WHERE s.id = $1 AND s.organization_id = $2`, [id, organizationId]);
      return result.rows[0] ? attendanceSessionFromRow(result.rows[0]) : undefined;
    });
  },

  async createAttendanceSession(data: Omit<AttendanceSession, 'id' | 'createdAt' | 'updatedAt'>): Promise<AttendanceSession> {
    if (!hasPostgres()) return db.createAttendanceSession(data);
    const id = newId('att_sess');
    return withTenantClient(data.organizationId, async (client) => {
      await client.query(
        'INSERT INTO attendance_sessions (id, organization_id, classroom_id, course_id, date, period_number, title, status, opened_by, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [id, data.organizationId, data.classroomId, data.courseId ?? null, data.date, data.periodNumber ?? 1, data.title ?? null, data.status, data.openedBy, data.notes ?? null]
      );
      const result = await client.query(`${sessionSelect} WHERE s.id = $1 AND s.organization_id = $2`, [id, data.organizationId]);
      return attendanceSessionFromRow(result.rows[0]);
    });
  },

  async updateAttendanceSession(id: string, organizationId: string, updates: Partial<AttendanceSession>): Promise<AttendanceSession | undefined> {
    if (!hasPostgres()) return db.updateAttendanceSession(id, organizationId, updates);
    const columns: Record<string, string> = { status: 'status', title: 'title', periodNumber: 'period_number', notes: 'notes' };
    return withTenantClient(organizationId, async (client) => {
      for (const [key, column] of Object.entries(columns)) {
        if (updates[key as keyof AttendanceSession] !== undefined) {
          await client.query(`UPDATE attendance_sessions SET ${column} = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND organization_id = $3`, [updates[key as keyof AttendanceSession], id, organizationId]);
        }
      }
      const result = await client.query(`${sessionSelect} WHERE s.id = $1 AND s.organization_id = $2`, [id, organizationId]);
      return result.rows[0] ? attendanceSessionFromRow(result.rows[0]) : undefined;
    });
  },

  async deleteAttendanceSession(id: string, organizationId: string): Promise<boolean> {
    if (!hasPostgres()) return db.deleteAttendanceSession(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      await client.query('DELETE FROM attendance_records WHERE organization_id = $1 AND session_id = $2', [organizationId, id]);
      const result = await client.query('DELETE FROM attendance_sessions WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      return (result.rowCount || 0) > 0;
    });
  },

  async getAttendanceRecords(organizationId: string, filters?: { sessionId?: string; courseId?: string; classroomId?: string; studentId?: string; date?: string; status?: string }): Promise<AttendanceRecord[]> {
    if (!hasPostgres()) return db.getAttendanceRecords(organizationId, filters);
    return withTenantClient(organizationId, async (client) => {
      const where = ['r.organization_id = $1'];
      const params: unknown[] = [organizationId];
      for (const [column, value] of [['session_id', filters?.sessionId], ['course_id', filters?.courseId], ['classroom_id', filters?.classroomId], ['student_id', filters?.studentId], ['date', filters?.date], ['status', filters?.status]] as const) {
        if (value !== undefined) { params.push(value); where.push('r.' + column + ' = $' + params.length); }
      }
      const result = await client.query(`${attendanceRecordSelect} WHERE ${where.join(' AND ')} ORDER BY r.date DESC, r.created_at DESC`, params);
      return result.rows.map(attendanceRecordFromRow);
    });
  },

  async recordAttendanceBatch(organizationId: string, records: Omit<AttendanceRecord, 'id' | 'createdAt'>[], sessionId?: string): Promise<AttendanceRecord[]> {
    if (!hasPostgres()) return db.recordAttendanceBatch(organizationId, records, sessionId);
    return withTenantClient(organizationId, async (client) => {
      const saved: AttendanceRecord[] = [];
      for (const record of records) {
        const effectiveSessionId = sessionId || record.sessionId || null;
        const existing = await client.query(
          'SELECT id FROM attendance_records WHERE organization_id=$1 AND student_id=$3 AND (($6::varchar IS NOT NULL AND session_id=$6) OR ($6::varchar IS NULL AND session_id IS NULL AND classroom_id=$2 AND date=$4 AND course_id IS NOT DISTINCT FROM $5::varchar)) LIMIT 1',
          [organizationId, record.classroomId, record.studentId, record.date, record.courseId ?? null, effectiveSessionId]
        );
        const id = existing.rows[0]?.id ? String(existing.rows[0].id) : newId('att');
        if (existing.rows[0]) {
          await client.query(
            'UPDATE attendance_records SET session_id=$1, recorded_by=$2, status=$3, notes=$4, updated_at=CURRENT_TIMESTAMP WHERE id=$5 AND organization_id=$6',
            [effectiveSessionId, record.recordedBy || null, record.status, record.notes ?? null, id, organizationId]
          );
        } else {
          await client.query(
            'INSERT INTO attendance_records (id, organization_id, session_id, course_id, classroom_id, student_id, recorded_by, date, status, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
            [id, organizationId, effectiveSessionId, record.courseId ?? null, record.classroomId, record.studentId, record.recordedBy || null, record.date, record.status, record.notes ?? null]
          );
        }
        const result = await client.query(`${attendanceRecordSelect} WHERE r.id = $1 AND r.organization_id = $2`, [id, organizationId]);
        if (result.rows[0]) saved.push(attendanceRecordFromRow(result.rows[0]));
      }
      return saved;
    });
  },

  async getAttendanceRatesForStudents(organizationId: string, studentIds: string[]): Promise<Array<{ studentId: string; attendanceRate: number | null; attendanceRecordCount: number }>> {
    const ids = [...new Set(studentIds.filter(Boolean))];
    if (ids.length === 0) return [];

    const counts = new Map<string, AttendanceRateCounts>();
    if (!hasPostgres()) {
      await collectMemoryAttendanceRateCounts(organizationId, new Set(ids), counts);
    } else {
      await collectPostgresAttendanceRateCounts(organizationId, ids, counts);
    }

    return ids.map((studentId) => summarizeAttendanceRate(studentId, counts.get(studentId)));
  },
  async getAttendanceSummaryForStudent(studentId: string, organizationId: string) {
    if (!hasPostgres()) return db.getAttendanceSummaryForStudent(studentId, organizationId);
    const records = await academicPersistence.getAttendanceRecords(organizationId, { studentId });
    const totalDays = records.length;
    const presentDays = records.filter((r) => r.status === 'PRESENT').length;
    const absentDays = records.filter((r) => r.status === 'ABSENT').length;
    const lateDays = records.filter((r) => r.status === 'LATE').length;
    const excusedDays = records.filter((r) => r.status === 'EXCUSED').length;
    return {
      studentId, totalDays, total: totalDays, presentDays, present: presentDays,
      absentDays, absent: absentDays, lateDays, late: lateDays, excusedDays, excused: excusedDays,
      attendanceRate: totalDays > 0 ? Math.round(((presentDays + lateDays + excusedDays) / totalDays) * 100) : null,
      records,
    };
  },

};
