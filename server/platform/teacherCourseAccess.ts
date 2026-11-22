import type { PoolClient } from 'pg';
import type { Course, TeacherAssignment } from './types.ts';

/** Explicit assignments govern access; ownership is a fallback for legacy courses only. */
export function memoryTeacherCourseAccess(course: Course, academicYearId: string | undefined, teacherId: string, assignments: TeacherAssignment[]): boolean {
  const matching = assignments.filter(assignment =>
    assignment.organizationId === course.organizationId && assignment.teacherId === teacherId &&
    assignment.subjectId === course.subjectId && assignment.classroomId === course.classroomId &&
    assignment.academicYearId === academicYearId && (!assignment.courseId || assignment.courseId === course.id));
  return matching.some(assignment => assignment.status === 'ACTIVE') ||
    (course.teacherId === teacherId && matching.length === 0);
}

/** c and t are course/term aliases. Only fixed positional SQL parameters are accepted. */
export function teacherCourseAccessSql(teacherParameter: '$2' | '$3'): string {
  const matching = `ta.organization_id=c.organization_id AND ta.teacher_id=${teacherParameter}
    AND ta.subject_id=c.subject_id AND ta.classroom_id=c.classroom_id
    AND ta.academic_year_id=t.academic_year_id AND (ta.course_id=c.id OR ta.course_id IS NULL)`;
  return `(EXISTS (SELECT 1 FROM teacher_assignments ta WHERE ${matching} AND ta.status='ACTIVE')
    OR (c.teacher_id=${teacherParameter} AND NOT EXISTS (SELECT 1 FROM teacher_assignments ta WHERE ${matching})))`;
}

/** Mutation paths lock both active and inactive grants until their transaction completes. */
export async function lockedTeacherCourseAccess(client: Pick<PoolClient, 'query'>, organizationId: string, teacherId: string, course: Record<string, any>): Promise<boolean> {
  const result = await client.query(`SELECT status FROM teacher_assignments WHERE organization_id=$1 AND teacher_id=$2
    AND (course_id=$3 OR course_id IS NULL) AND subject_id=$4 AND classroom_id=$5 AND academic_year_id=$6 FOR SHARE`,
  [organizationId, teacherId, course.id, course.subject_id, course.classroom_id, course.academic_year_id]);
  return result.rows.some(row => row.status === 'ACTIVE') || (course.teacher_id === teacherId && result.rows.length === 0);
}
