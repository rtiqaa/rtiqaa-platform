import type { StudentEnrollment, StudentLifecycleEvent, StudentLifecycleStatus, StudentRecord } from './types.ts';
import {
  StudentPersistenceError,
  assertEnrollmentReferences,
  captureStudentState,
  getStudentPlacementHistory,
  getStudentEnrollments,
  getStudentRecord,
  resolveAcademicYear,
  updateStudentPlacement,
  writeStudentHistory,
  type StudentPlacementIntent,
  type StudentQuery,
  type StudentStateSnapshot,
} from './studentPersistence.ts';

const activeStatuses = new Set<StudentLifecycleStatus>(['ACTIVE','PROBATION']);
const lifecycleStatuses = new Set<StudentLifecycleStatus>(['ACTIVE','PROBATION','SUSPENDED','WITHDRAWN','TRANSFERRED','GRADUATED']);

export interface StudentLifecycleInput {
  orgId: string; studentId: string; newStatus: StudentLifecycleStatus;
  reason: string; effectiveDate: string; actorId: string; actorEmail: string; ip?: string;
  classroomId?: string | null; academicYearId?: string;
  action?: string; closePreviousStatus?: 'TRANSFERRED' | 'GRADUATED';
}

export interface StudentPlacementInput extends Omit<StudentLifecycleInput, 'newStatus' | 'classroomId'> {
  classroomId: string | null;
  rollNumber?: string;
}

export interface StudentLifecycleResult {
  record: StudentRecord; event: StudentLifecycleEvent; enrollment?: StudentEnrollment;
}

interface LockedStudent {
  record: StudentRecord;
  membershipStatus: string;
  classroomId?: string;
  globalIsActive: boolean;
}

function validateInput(input: StudentLifecycleInput | StudentPlacementInput): void {
  if (typeof input.reason !== 'string' || !input.reason.trim()) throw new StudentPersistenceError('MISSING_FIELDS');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveDate) || !Number.isFinite(Date.parse(input.effectiveDate)) || new Date(input.effectiveDate).toISOString().slice(0,10) !== input.effectiveDate) {
    throw new StudentPersistenceError('INVALID_DATE');
  }
  if (input.classroomId !== undefined && input.classroomId !== null && (typeof input.classroomId !== 'string' || !input.classroomId.trim())) {
    throw new StudentPersistenceError('INVALID_CLASSROOM');
  }
  if (input.academicYearId !== undefined && (!input.classroomId || typeof input.academicYearId !== 'string' || !input.academicYearId.trim())) {
    throw new StudentPersistenceError('INVALID_CLASSROOM');
  }
}

/** Every writer takes the same universal-user/member locks before reading remembered placement. */
async function lockStudent(client: StudentQuery, orgId: string, studentId: string): Promise<LockedStudent> {
  const identity = await client.query(
    `SELECT u.is_active,m.role,m.status,m.classroom_id FROM users u
     JOIN organization_memberships m ON m.user_id=u.id
     WHERE u.id=$1 AND m.organization_id=$2 FOR UPDATE OF u,m`,
    [studentId,orgId],
  );
  const member = identity.rows[0];
  if (!member) throw new StudentPersistenceError('STUDENT_NOT_FOUND', 404);
  if (member.role !== 'STUDENT' || !['ACTIVE','SUSPENDED'].includes(member.status)) {
    throw new StudentPersistenceError('INVALID_STUDENT_MEMBERSHIP');
  }
  const recordLock = await client.query('SELECT id FROM student_records WHERE organization_id=$1 AND student_id=$2 FOR UPDATE', [orgId,studentId]);
  if (!recordLock.rows[0]) throw new StudentPersistenceError('STUDENT_RECORD_REQUIRED');
  await client.query('SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 ORDER BY id FOR UPDATE', [orgId,studentId]);
  return {
    record:(await getStudentRecord(client, orgId, studentId))!,
    membershipStatus:member.status,classroomId:member.classroom_id ?? undefined,globalIsActive:member.is_active,
  };
}

interface LifecyclePlacement {
  classroomId?: string; academicYearId?: string; preserveExisting?: boolean; enrollmentId?: string;
}

async function implicitPlacement(client: StudentQuery, input: StudentLifecycleInput, student: LockedStudent, before: StudentStateSnapshot): Promise<LifecyclePlacement> {
  const open = before.enrollments.filter((row) => row.status === 'ACTIVE' || row.status === 'SUSPENDED');
  const active = before.enrollments.filter((row) => row.status === 'ACTIVE');
  // A status-only ACTIVE/PROBATION change retains its valid annual enrollment from student_enrollments, even after a calendar rollover or if membership.classroom_id was NULL/stale.
  if (activeStatuses.has(student.record.status) && student.membershipStatus === 'ACTIVE' && active.length === 1) {
    await assertEnrollmentReferences(client, input.orgId, active[0].classroomId, active[0].academicYearId);
    return { classroomId:active[0].classroomId,academicYearId:active[0].academicYearId,preserveExisting:true,enrollmentId:active[0].id };
  }
  if (!student.classroomId) {
    if (open.length) throw new StudentPersistenceError('PLACEMENT_REQUIRED', 409);
    if (!before.enrollments.length || activeStatuses.has(student.record.status)) return {};
    if (student.record.status === 'SUSPENDED') {
      const history = await getStudentPlacementHistory(client, input.orgId, input.studentId);
      const lastIntent = history.find((entry) => entry.placementIntent && entry.placementIntent !== 'UNCHANGED')?.placementIntent;
      if (lastIntent === 'UNPLACED') return {};
    }
    throw new StudentPersistenceError('PLACEMENT_REQUIRED', 409);
  }
  let currentYears: string[];
  try {
    const years = await client.query('SELECT id FROM academic_years WHERE organization_id=$1 AND is_current=TRUE ORDER BY id FOR SHARE', [input.orgId]);
    currentYears = years.rows.map((row) => row.id);
    if (!currentYears.length) throw new StudentPersistenceError('PLACEMENT_REQUIRED', 409);
  } catch (error) {
    if (error instanceof StudentPersistenceError) throw new StudentPersistenceError('PLACEMENT_REQUIRED', 409);
    throw error;
  }
  if (!before.enrollments.length) {
    if (currentYears.length !== 1) throw new StudentPersistenceError('PLACEMENT_REQUIRED', 409);
    await assertEnrollmentReferences(client, input.orgId, student.classroomId, currentYears[0]);
    return { classroomId:student.classroomId,academicYearId:currentYears[0] };
  }
  const candidates = open.filter((row) => row.classroomId === student.classroomId && currentYears.includes(row.academicYearId));
  if (open.length !== 1 || candidates.length !== 1) {
    throw new StudentPersistenceError('PLACEMENT_REQUIRED', 409);
  }
  await assertEnrollmentReferences(client, input.orgId, student.classroomId, candidates[0].academicYearId);
  return { classroomId:student.classroomId,academicYearId:candidates[0].academicYearId };
}

/** SIS, school access, annual placement, event and snapshots share the supplied identity transaction. */
export async function applyStudentLifecycle(client: StudentQuery, input: StudentLifecycleInput): Promise<StudentLifecycleResult> {
  validateInput(input);
  if (!lifecycleStatuses.has(input.newStatus)) throw new StudentPersistenceError('INVALID_STATUS');
  const student = await lockStudent(client, input.orgId, input.studentId);
  const before = await captureStudentState(client, input.orgId, input.studentId);
  const activating = activeStatuses.has(input.newStatus);
  const explicitPlacement = input.classroomId !== undefined;
  if (activating && !student.globalIsActive) throw new StudentPersistenceError('INACTIVE_STUDENT_ACCOUNT', 409);
  if (!activating && (explicitPlacement || input.academicYearId !== undefined)) throw new StudentPersistenceError('INVALID_PLACEMENT');

  let target: LifecyclePlacement | undefined;
  if (activating) {
    target = explicitPlacement
      ? { classroomId:input.classroomId ?? undefined,academicYearId:input.academicYearId }
      : await implicitPlacement(client, input, student, before);
    if (target.classroomId) {
      const year = await resolveAcademicYear(client, input.orgId, target.academicYearId);
      await assertEnrollmentReferences(client, input.orgId, target.classroomId, year.id);
      target.academicYearId = year.id;
    }
  }

  await client.query(
    `UPDATE student_records SET status=$3,status_reason=$4,graduation_date=$5,updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND student_id=$2`,
    [input.orgId,input.studentId,input.newStatus,input.reason,input.newStatus === 'GRADUATED' ? input.effectiveDate : null],
  );
  let enrollment: StudentEnrollment | undefined;
  let placementIntent: StudentPlacementIntent = 'UNCHANGED';
  if (activating) {
    if (target?.preserveExisting && target.classroomId && student.classroomId !== target.classroomId) {
      await client.query(`UPDATE organization_memberships SET status='ACTIVE',classroom_id=$3 WHERE organization_id=$1 AND user_id=$2`, [input.orgId,input.studentId,target.classroomId]);
    } else {
      await client.query(`UPDATE organization_memberships SET status='ACTIVE' WHERE organization_id=$1 AND user_id=$2`, [input.orgId,input.studentId]);
    }
    enrollment = target?.preserveExisting
      ? (await getStudentEnrollments(client, input.orgId, input.studentId)).find((row) => row.id === target.enrollmentId)
      : await updateStudentPlacement(client, input.orgId, input.studentId, target?.classroomId, target?.academicYearId, undefined, input.closePreviousStatus);
    if (explicitPlacement) placementIntent = input.classroomId === null ? 'UNPLACED' : 'PLACED';
  } else if (input.newStatus === 'SUSPENDED') {
    await client.query(`UPDATE organization_memberships SET status='SUSPENDED' WHERE organization_id=$1 AND user_id=$2`, [input.orgId,input.studentId]);
    await client.query(`UPDATE student_enrollments SET status='SUSPENDED',updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND student_id=$2 AND status='ACTIVE'`, [input.orgId,input.studentId]);
  } else {
    await client.query(`UPDATE organization_memberships SET status='SUSPENDED',classroom_id=NULL WHERE organization_id=$1 AND user_id=$2`, [input.orgId,input.studentId]);
    await client.query(`UPDATE student_enrollments SET status=$3,updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND student_id=$2 AND status IN ('ACTIVE','SUSPENDED')`, [input.orgId,input.studentId,input.newStatus === 'GRADUATED' ? 'GRADUATED' : 'TRANSFERRED']);
    placementIntent = 'TERMINAL';
  }
  const after = await captureStudentState(client, input.orgId, input.studentId);
  const event = await writeStudentHistory(client, { ...input,before,after,previousStatus:student.record.status,newStatus:input.newStatus,placementIntent });
  return { record:(await getStudentRecord(client, input.orgId, input.studentId))!,event,enrollment };
}

/** Profile/promotion placement changes cannot reactivate a suspended or terminal student. */
export async function applyStudentPlacement(client: StudentQuery, input: StudentPlacementInput): Promise<StudentLifecycleResult> {
  validateInput(input);
  const student = await lockStudent(client, input.orgId, input.studentId);
  if (!activeStatuses.has(student.record.status) || student.membershipStatus !== 'ACTIVE') throw new StudentPersistenceError('STUDENT_NOT_ACTIVE', 409);
  if (!student.globalIsActive) throw new StudentPersistenceError('INACTIVE_STUDENT_ACCOUNT', 409);
  const before = await captureStudentState(client, input.orgId, input.studentId);
  const enrollment = await updateStudentPlacement(client, input.orgId, input.studentId, input.classroomId ?? undefined, input.academicYearId, undefined, input.closePreviousStatus, input.rollNumber);
  const after = await captureStudentState(client, input.orgId, input.studentId);
  const event = await writeStudentHistory(client, { ...input,action:input.action ?? 'UPDATE_STUDENT_PLACEMENT',before,after,previousStatus:student.record.status,newStatus:student.record.status,placementIntent:input.classroomId === null ? 'UNPLACED' : 'PLACED' });
  return { record:student.record,event,enrollment };
}
