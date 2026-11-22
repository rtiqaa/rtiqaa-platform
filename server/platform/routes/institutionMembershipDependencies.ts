import type { IdentityConnection } from '../identity/postgresRepository.ts';
import { db } from '../db.ts';

/**
 * Check academic/SIS dependencies before changing roles or revoking membership.
 * Historical relations count even if currently inactive, since reviving an
 * account could otherwise resurrect stale access.
 * PostgreSQL uses the identity transaction connection with the organization
 * row lock; the memory adapter uses the matching tenant-scoped selectors.
 */
export async function institutionMembershipDependencyError(
  organizationId: string,
  userId: string,
  connection?: IdentityConnection,
): Promise<{ error: string; message: string } | null> {
  let studentRecord = false;
  let parentLink = false;
  let teacherAssignment = false;
  if (connection) {
    const result = await connection.query(
      `SELECT
        (
          EXISTS (SELECT 1 FROM student_profiles WHERE organization_id=$1 AND claimed_by_user_id=$2)
          OR EXISTS (SELECT 1 FROM student_enrollments WHERE organization_id=$1 AND student_id=$2)
          OR EXISTS (SELECT 1 FROM student_records WHERE organization_id=$1 AND student_id=$2)
          OR EXISTS (SELECT 1 FROM parent_student_links WHERE organization_id=$1 AND student_id=$2)
        ) AS student_record,
        EXISTS (
          SELECT 1 FROM parent_student_links WHERE organization_id=$1 AND parent_id=$2
        ) AS parent_link,
        (
          EXISTS (SELECT 1 FROM teacher_assignments WHERE organization_id=$1 AND teacher_id=$2)
          OR EXISTS (SELECT 1 FROM courses WHERE organization_id=$1 AND teacher_id=$2)
        ) AS teacher_assignment`,
      [organizationId, userId],
    );
    const row = result.rows[0];
    studentRecord = row?.student_record === true;
    parentLink = row?.parent_link === true;
    teacherAssignment = row?.teacher_assignment === true;
  } else {
    studentRecord = db.getStudentProfiles(organizationId).some(profile => profile.claimedByUserId === userId)
      || db.getStudentEnrollments(organizationId, { studentId: userId }).length > 0
      || db.getStudentRecords(organizationId, { studentId: userId }).length > 0
      || db.getParentStudentLinks(organizationId, { studentId: userId }).length > 0;
    parentLink = db.getParentStudentLinks(organizationId, { parentId: userId }).length > 0;
    teacherAssignment = db.getTeacherAssignments(organizationId, { teacherId: userId }).length > 0
      || db.getCourses(organizationId, userId).length > 0;
  }

  if (studentRecord) return {
    error: 'SIS_LINK_REQUIRES_UNLINK',
    message: 'توجد سجلات أو روابط أكاديمية مرتبطة بالطالب؛ عالج العلاقة من شؤون الطلاب قبل تغيير الدور أو إزالة العضوية',
  };
  if (parentLink) return {
    error: 'PARENT_LINKS_REQUIRE_UNLINK',
    message: 'ولي الأمر مرتبط بطلاب؛ عالج روابط أولياء الأمور من شؤون الطلاب قبل تغيير الدور أو إزالة العضوية',
  };
  if (teacherAssignment) return {
    error: 'TEACHER_ASSIGNMENTS_REQUIRE_REASSIGNMENT',
    message: 'المعلم مرتبط بمقررات أو تكليفات؛ أعد توزيع التكليفات من الهيكل الأكاديمي قبل تغيير الدور أو إزالة العضوية',
  };
  return null;
}

/**
 * A student's institutional classroom is a read model of SIS placement.
 * Never change it from generic user management while any enrollment (even
 * historical) still references the student; use the SIS placement workflow.
 */
export async function hasStudentEnrollmentDependency(
  organizationId: string,
  userId: string,
  connection?: IdentityConnection,
): Promise<boolean> {
  if (!connection) return db.getStudentEnrollments(organizationId, { studentId: userId }).length > 0;
  const result = await connection.query(
    'SELECT EXISTS (SELECT 1 FROM student_enrollments WHERE organization_id=$1 AND student_id=$2) AS enrolled',
    [organizationId, userId],
  );
  return result.rows[0]?.enrolled === true;
}
