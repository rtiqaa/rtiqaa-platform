import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  AcademicYear,
  StudentAcademicCourseSummary,
  StudentBehaviorRecord,
  StudentBehaviorType,
  StudentEnrollment,
  StudentLifecycleEvent,
  StudentRecord,
} from './types.ts';

/** The identity transaction owns this capability and invalidates it when the transaction ends. */
export type StudentQuery = Pick<PoolClient, 'query'>;

export class StudentPersistenceError extends Error {
  constructor(public readonly code: string, public readonly status = 400) {
    super(code);
    this.name = 'StudentPersistenceError';
  }
}

/** Translate only expected constraint/input failures; infrastructure errors remain server errors. */
export function getStudentPersistenceError(error: unknown): StudentPersistenceError | undefined {
  if (error instanceof StudentPersistenceError) return error;
  if (!error || typeof error !== 'object') return undefined;
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code === '23505') {
    if (constraint === 'uq_student_records_org_national_id') return new StudentPersistenceError('NATIONAL_ID_EXISTS');
    if (constraint === 'uq_student_records_org_student') return new StudentPersistenceError('STUDENT_RECORD_EXISTS', 409);
    if (constraint === 'uq_enrollments_student_year') return new StudentPersistenceError('ENROLLMENT_EXISTS', 409);
    if (constraint === 'uq_users_normalized_email' || constraint === 'uq_users_org_email') return new StudentPersistenceError('EMAIL_EXISTS');
  }
  if (code === '23503') {
    if (constraint === 'student_enrollments_classroom_id_fkey') return new StudentPersistenceError('INVALID_CLASSROOM');
    if (constraint === 'student_enrollments_academic_year_id_fkey') return new StudentPersistenceError('INVALID_ACADEMIC_YEAR');
    if (constraint === 'student_records_student_id_fkey' || constraint === 'student_enrollments_student_id_fkey') return new StudentPersistenceError('INVALID_STUDENT_MEMBERSHIP');
  }
  if (code === '22007' || code === '22008') return new StudentPersistenceError('INVALID_DATE');
  if (code === '22P02' || code === '22001' || code === '23502' || code === '23514') {
    return new StudentPersistenceError('INVALID_STUDENT_RECORD');
  }
  return undefined;
}

const makeId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;

function mapRow<T>(row: Record<string, unknown> | undefined): T | undefined {
  if (!row) return undefined;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
    value instanceof Date
      ? ['date_of_birth', 'admission_date', 'graduation_date', 'start_date', 'end_date', 'effective_date', 'incident_date'].includes(key)
        ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
        : value.toISOString()
      : value === null ? undefined : value,
  ])) as T;
}

export interface CreateStudentRecordInput {
  organizationId: string; studentId: string; nationalId: string; dateOfBirth: string;
  gender: StudentRecord['gender']; bloodType?: StudentRecord['bloodType']; nationality?: string;
  admissionDate: string; medicalConditions?: string; allergies?: string; specialDietaryNeeds?: string;
  emergencyContactName: string; emergencyContactPhone: string; emergencyContactRelationship: string;
  previousSchool?: string; specialNeedsNotes?: string; giftedProgram?: boolean;
}

export interface CreateStudentEnrollmentInput {
  organizationId: string; studentId: string; classroomId: string; academicYearId: string; rollNumber?: string;
}

export interface CreateStudentBehaviorInput {
  organizationId: string;
  studentId: string;
  type: StudentBehaviorType;
  title: string;
  description: string;
  points: number;
  actionTaken?: string;
  incidentDate: string;
  recordedBy: string;
  status: StudentBehaviorRecord['status'];
}

export type StudentBehaviorPatch = Partial<Pick<StudentBehaviorRecord, 'status' | 'actionTaken'>>;

/** Serialize student mutations; record maintenance also supports suspended, non-revoked members. */
export async function assertStudentMembership(client: StudentQuery, organizationId: string, studentId: string, requireActive = true): Promise<void> {
  const result = await client.query(
    `SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id
     WHERE u.id=$1 AND m.organization_id=$2 AND m.role='STUDENT'
       AND ${requireActive ? "u.is_active=TRUE AND m.status='ACTIVE'" : "m.status<>'REVOKED'"}
     FOR UPDATE OF u,m`,
    [studentId, organizationId],
  );
  if (!result.rows[0]) throw new StudentPersistenceError('INVALID_STUDENT_MEMBERSHIP');
}

/** PostgreSQL SIS primitives. Caller owns the transaction and shares its query-only identity connection. */
export async function createStudentRecord(client: StudentQuery, input: CreateStudentRecordInput): Promise<StudentRecord> {
  await assertStudentMembership(client, input.organizationId, input.studentId);
  const result = await client.query(
    `INSERT INTO student_records (id,organization_id,student_id,national_id,date_of_birth,gender,blood_type,nationality,admission_date,status,medical_conditions,allergies,special_dietary_needs,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,previous_school,special_needs_notes,gifted_program)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE',$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [makeId('srec'),input.organizationId,input.studentId,input.nationalId,input.dateOfBirth,input.gender,input.bloodType||'UNKNOWN',input.nationality??null,input.admissionDate,input.medicalConditions||null,input.allergies||null,input.specialDietaryNeeds||null,input.emergencyContactName,input.emergencyContactPhone,input.emergencyContactRelationship,input.previousSchool||null,input.specialNeedsNotes||null,input.giftedProgram??false]
  );
  return mapRow<StudentRecord>(result.rows[0])!;
}

export async function createStudentEnrollment(client: StudentQuery, input: CreateStudentEnrollmentInput): Promise<StudentEnrollment> {
  await assertStudentMembership(client, input.organizationId, input.studentId);
  await assertActiveStudentRecord(client, input.organizationId, input.studentId);
  await assertEnrollmentReferences(client, input.organizationId, input.classroomId, input.academicYearId);
  const active = await client.query(
    `SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 AND status='ACTIVE' AND academic_year_id<>$3`,
    [input.organizationId,input.studentId,input.academicYearId],
  );
  if (active.rows.length) throw new StudentPersistenceError('ACTIVE_PLACEMENT_EXISTS', 409);
  const result = await client.query(
    `INSERT INTO student_enrollments (id,organization_id,student_id,classroom_id,academic_year_id,roll_number,status)
     VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE') RETURNING *`,
    [makeId('senr'),input.organizationId,input.studentId,input.classroomId,input.academicYearId,input.rollNumber||null]
  );
  await client.query('UPDATE organization_memberships SET classroom_id=$3 WHERE organization_id=$1 AND user_id=$2', [input.organizationId,input.studentId,input.classroomId]);
  return mapRow<StudentEnrollment>(result.rows[0])!;
}

export async function getStudentRecord(client: StudentQuery, organizationId: string, studentId: string): Promise<StudentRecord|undefined> {
  const result=await client.query('SELECT * FROM student_records WHERE organization_id=$1 AND student_id=$2',[organizationId,studentId]);
  return mapRow<StudentRecord>(result.rows[0]);
}

export async function getStudentRecordByNationalId(client: StudentQuery, organizationId: string, nationalId: string): Promise<StudentRecord|undefined> {
  const result=await client.query('SELECT * FROM student_records WHERE organization_id=$1 AND national_id=$2',[organizationId,nationalId]);
  return mapRow<StudentRecord>(result.rows[0]);
}

export async function getStudentRecords(client: StudentQuery, organizationId: string): Promise<StudentRecord[]> {
  const result = await client.query('SELECT * FROM student_records WHERE organization_id=$1 ORDER BY created_at,id', [organizationId]);
  return result.rows.map((row) => mapRow<StudentRecord>(row)!);
}

export async function getStudentBehaviorRecords(
  client: StudentQuery,
  organizationId: string,
  filters: { studentId?: string; type?: StudentBehaviorType; status?: StudentBehaviorRecord['status'] } = {},
): Promise<StudentBehaviorRecord[]> {
  const values: string[] = [organizationId];
  const conditions = ['b.organization_id=$1'];
  for (const [field, column] of [
    ['studentId', 'b.student_id'],
    ['type', 'b.type'],
    ['status', 'b.status'],
  ] as const) {
    const value = filters[field];
    if (value) {
      values.push(value);
      conditions.push(`${column}=$${values.length}`);
    }
  }
  const result = await client.query(
    `SELECT b.*,s.full_name AS student_name,r.full_name AS recorded_by_name
     FROM student_behavior_records b
     JOIN users s ON s.id=b.student_id
     LEFT JOIN users r ON r.id=b.recorded_by
     WHERE ${conditions.join(' AND ')}
     ORDER BY b.incident_date DESC,b.created_at DESC,b.id`,
    values,
  );
  return result.rows.map((row) => mapRow<StudentBehaviorRecord>(row)!);
}

export const getStudentBehaviorRecordById = async (
  client: StudentQuery,
  organizationId: string,
  behaviorId: string,
  lockForMutation = false,
): Promise<StudentBehaviorRecord | undefined> => {
  const result = await client.query(
    `SELECT b.*,s.full_name AS student_name,r.full_name AS recorded_by_name
     FROM student_behavior_records b
     JOIN users s ON s.id=b.student_id
     LEFT JOIN users r ON r.id=b.recorded_by
     WHERE b.organization_id=$1 AND b.id=$2
     ${lockForMutation ? 'FOR UPDATE OF b' : ''}`,
    [organizationId, behaviorId],
  );
  return mapRow<StudentBehaviorRecord>(result.rows[0]);
};

export const createStudentBehaviorRecord = async (
  client: StudentQuery,
  input: CreateStudentBehaviorInput,
): Promise<StudentBehaviorRecord> => {
  await assertStudentMembership(client, input.organizationId, input.studentId);
  const memberActor = await client.query(
    `SELECT m.user_id FROM organization_memberships m
     WHERE m.organization_id=$1 AND m.user_id=$2 AND m.status='ACTIVE'
       AND m.role IN ('ORG_ADMIN','TEACHER','SUPER_ADMIN')
     FOR SHARE OF m`,
    [input.organizationId, input.recordedBy],
  );
  if (!memberActor.rows[0]) {
    const globalActor = await client.query(
      "SELECT id FROM users WHERE id=$1 AND role='SUPER_ADMIN' FOR SHARE",
      [input.recordedBy],
    );
    if (!globalActor.rows[0]) throw new StudentPersistenceError('INVALID_BEHAVIOR_ACTOR', 403);
  }

  // Serialize identical submissions without conflating distinct incidents that share a title/date.
  const lockKey = JSON.stringify([input.organizationId, input.studentId, input.type, input.title, input.incidentDate, input.recordedBy]);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);

  const existing = await client.query(
    `SELECT b.*, s.full_name AS student_name, r.full_name AS recorded_by_name
     FROM student_behavior_records b
     JOIN users s ON s.id=b.student_id
     LEFT JOIN users r ON r.id=b.recorded_by
     WHERE b.organization_id=$1 AND b.student_id=$2 AND b.type=$3 AND b.title=$4
       AND b.incident_date=$5 AND b.recorded_by=$6
       AND b.description=$7 AND b.points=$8
       AND b.action_taken IS NOT DISTINCT FROM $9
       AND b.status=$10
       AND b.created_at >= (clock_timestamp() - interval '30 seconds')
     ORDER BY b.created_at DESC LIMIT 1`,
    [input.organizationId, input.studentId, input.type, input.title, input.incidentDate, input.recordedBy, input.description, input.points, input.actionTaken ?? null, input.status],
  );
  if (existing.rows[0]) {
    const existingRecord = mapRow<StudentBehaviorRecord>(existing.rows[0]);
    if (!existingRecord) {
      throw new Error('FAILED_TO_MAP_EXISTING_BEHAVIOR_RECORD');
    }
    return existingRecord;
  }

  const result = await client.query(
    `INSERT INTO student_behavior_records
       (id,organization_id,student_id,type,title,description,points,action_taken,incident_date,recorded_by,status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      makeId('beh'),
      input.organizationId,
      input.studentId,
      input.type,
      input.title,
      input.description,
      input.points,
      input.actionTaken ?? null,
      input.incidentDate,
      input.recordedBy,
      input.status,
    ],
  );
  const persisted = await getStudentBehaviorRecordById(client, input.organizationId, result.rows[0].id);
  if (!persisted) {
    throw new Error('FAILED_TO_PERSIST_BEHAVIOR_RECORD');
  }
  return persisted;
};

export async function updateStudentBehaviorRecord(
  client: StudentQuery,
  organizationId: string,
  behaviorId: string,
  updates: StudentBehaviorPatch,
): Promise<StudentBehaviorRecord | undefined> {
  const current = await getStudentBehaviorRecordById(client, organizationId, behaviorId, true);
  if (!current) return undefined;
  const values: string[] = [organizationId, behaviorId];
  const assignments: string[] = [];
  if (updates.status !== undefined) {
    values.push(updates.status);
    assignments.push(`status=$${values.length}`);
  }
  if (updates.actionTaken !== undefined) {
    values.push(updates.actionTaken);
    assignments.push(`action_taken=$${values.length}`);
  }
  if (assignments.length === 0) return current;
  const result = await client.query(
    `UPDATE student_behavior_records SET ${assignments.join(',')}
     WHERE organization_id=$1 AND id=$2
     RETURNING id`,
    values,
  );
  if (!result.rows[0]) return undefined;
  return getStudentBehaviorRecordById(client, organizationId, behaviorId);
}

export async function deleteStudentBehaviorRecord(
  client: StudentQuery,
  organizationId: string,
  behaviorId: string,
): Promise<boolean> {
  const result = await client.query(
    'DELETE FROM student_behavior_records WHERE organization_id=$1 AND id=$2',
    [organizationId, behaviorId],
  );
  return result.rowCount === 1;
}

export async function getStudentEnrollments(
  client: StudentQuery,
  organizationId: string,
  filters?: string | { studentId?: string; studentIds?: string[]; classroomId?: string; academicYearId?: string; status?: StudentEnrollment['status'] },
): Promise<StudentEnrollment[]> {
  const normalized = typeof filters === 'string' ? { studentId: filters } : filters ?? {};
  const values: unknown[] = [organizationId];
  const conditions = ['e.organization_id=$1'];
  if (normalized.studentIds) {
    values.push(normalized.studentIds);
    conditions.push(`e.student_id=ANY($${values.length}::varchar[])`);
  }
  for (const [field, column] of [
    ['studentId', 'e.student_id'],
    ['classroomId', 'e.classroom_id'],
    ['academicYearId', 'e.academic_year_id'],
    ['status', 'e.status'],
  ] as const) {
    const value = normalized[field];
    if (value) {
      values.push(value);
      conditions.push(`${column}=$${values.length}`);
    }
  }
  const result=await client.query(`SELECT e.*,c.name AS classroom_name,c.grade_level_id,g.name AS grade_level_name,y.name AS academic_year_name FROM student_enrollments e JOIN classrooms c ON c.id=e.classroom_id AND c.organization_id=e.organization_id JOIN grade_levels g ON g.id=c.grade_level_id AND g.organization_id=e.organization_id JOIN academic_years y ON y.id=e.academic_year_id AND y.organization_id=e.organization_id WHERE ${conditions.join(' AND ')} ORDER BY e.enrolled_at DESC,e.id`, values);
  return result.rows.map((row)=>mapRow<StudentEnrollment>(row)!);
}

export async function assertEnrollmentReferences(client: StudentQuery, organizationId: string, classroomId: string, academicYearId: string): Promise<void> {
  const result=await client.query(`SELECT EXISTS(SELECT 1 FROM classrooms WHERE id=$1 AND organization_id=$3 FOR SHARE) AS classroom_ok, EXISTS(SELECT 1 FROM academic_years WHERE id=$2 AND organization_id=$3 FOR SHARE) AS year_ok`,[classroomId,academicYearId,organizationId]);
  if(!result.rows[0]?.classroom_ok) throw new StudentPersistenceError('INVALID_CLASSROOM');
  if(!result.rows[0]?.year_ok) throw new StudentPersistenceError('INVALID_ACADEMIC_YEAR');
}

export async function resolveAcademicYear(client: StudentQuery, organizationId: string, academicYearId?: string): Promise<AcademicYear> {
  const result = await client.query(
    `SELECT * FROM academic_years WHERE organization_id=$1 AND ${academicYearId ? 'id=$2' : 'is_current=TRUE'} ORDER BY start_date DESC,id LIMIT 1 FOR SHARE`,
    academicYearId ? [organizationId,academicYearId] : [organizationId],
  );
  if (!result.rows[0]) throw new StudentPersistenceError('INVALID_ACADEMIC_YEAR');
  return mapRow<AcademicYear>(result.rows[0])!;
}

export interface StudentClassroomDetails {
  id: string; name: string; gradeLevelId: string; gradeLevelName?: string;
}

export async function getClassroomDetails(client: StudentQuery, organizationId: string, classroomId: string): Promise<StudentClassroomDetails | undefined> {
  const result = await client.query(
    `SELECT c.id,c.name,c.grade_level_id,g.name AS grade_level_name FROM classrooms c
     JOIN grade_levels g ON g.id=c.grade_level_id AND g.organization_id=c.organization_id
     WHERE c.id=$1 AND c.organization_id=$2`,
    [classroomId,organizationId],
  );
  return mapRow<StudentClassroomDetails>(result.rows[0]);
}

export type StudentRecordPatch = Partial<Omit<StudentRecord, 'id' | 'organizationId' | 'studentId' | 'createdAt' | 'updatedAt'>>;

export async function updateStudentRecord(client: StudentQuery, organizationId: string, studentId: string, updates: StudentRecordPatch): Promise<StudentRecord | undefined> {
  await assertStudentMembership(client, organizationId, studentId, false);
  const fields = ['nationalId','dateOfBirth','gender','bloodType','nationality','admissionDate','graduationDate','status','statusReason','medicalConditions','allergies','specialDietaryNeeds','emergencyContactName','emergencyContactPhone','emergencyContactRelationship','previousSchool','specialNeedsNotes','giftedProgram'] as const;
  const keys = fields.filter((key) => updates[key] !== undefined);
  if (!keys.length) return getStudentRecord(client, organizationId, studentId);
  const values = keys.map((key) => updates[key]);
  const assignments = keys.map((key,index) => `${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}=$${index+3}`);
  const result = await client.query(
    `UPDATE student_records SET ${assignments.join(',')},updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND student_id=$2 RETURNING *`,
    [organizationId,studentId,...values],
  );
  return mapRow<StudentRecord>(result.rows[0]);
}

export type StudentEnrollmentPatch = Partial<Pick<StudentEnrollment, 'classroomId' | 'academicYearId' | 'rollNumber' | 'status'>>;

/** Internal annual-row primitive. API writers use studentLifecycle orchestration to sync membership and history. */
export async function updateStudentEnrollment(client: StudentQuery, id: string, organizationId: string, updates: StudentEnrollmentPatch): Promise<StudentEnrollment | undefined> {
  const current = await client.query('SELECT * FROM student_enrollments WHERE id=$1 AND organization_id=$2 FOR UPDATE', [id,organizationId]);
  if (!current.rows[0]) return undefined;
  const targetStatus = updates.status ?? current.rows[0].status;
  if (targetStatus === 'ACTIVE') {
    const studentId = current.rows[0].student_id;
    await assertStudentMembership(client, organizationId, studentId);
    await assertActiveStudentRecord(client, organizationId, studentId);
    const active = await client.query(`SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 AND status='ACTIVE' AND id<>$3`, [organizationId,studentId,id]);
    if (active.rows.length) throw new StudentPersistenceError('ACTIVE_PLACEMENT_EXISTS', 409);
  }
  if (updates.classroomId !== undefined || updates.academicYearId !== undefined) {
    await assertEnrollmentReferences(client, organizationId, updates.classroomId ?? current.rows[0].classroom_id, updates.academicYearId ?? current.rows[0].academic_year_id);
  }
  const fields = ['classroomId','academicYearId','rollNumber','status'] as const;
  const keys = fields.filter((key) => updates[key] !== undefined);
  if (!keys.length) return mapRow<StudentEnrollment>(current.rows[0]);
  const values = keys.map((key) => updates[key]);
  const assignments = keys.map((key,index) => `${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}=$${index+3}`);
  const result = await client.query(
    `UPDATE student_enrollments SET ${assignments.join(',')},updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND organization_id=$2 RETURNING *`,
    [id,organizationId,...values],
  );
  return mapRow<StudentEnrollment>(result.rows[0]);
}

export async function assertActiveStudentRecord(client: StudentQuery, organizationId: string, studentId: string): Promise<void> {
  const record = await client.query('SELECT status FROM student_records WHERE organization_id=$1 AND student_id=$2 FOR UPDATE', [organizationId,studentId]);
  if (!record.rows[0]) throw new StudentPersistenceError('STUDENT_RECORD_REQUIRED');
  if (!['ACTIVE','PROBATION'].includes(record.rows[0].status)) throw new StudentPersistenceError('STUDENT_NOT_ACTIVE', 409);
}

/** Annual rows hold current placement; optional audit context preserves every replaced placement. */
export async function updateStudentPlacement(client: StudentQuery, organizationId: string, studentId: string, classroomId?: string, academicYearId?: string, context?: StudentHistoryContext, closePreviousStatus: 'TRANSFERRED' | 'GRADUATED' = 'TRANSFERRED', rollNumber?: string): Promise<StudentEnrollment | undefined> {
  await assertStudentMembership(client, organizationId, studentId);
  await assertActiveStudentRecord(client, organizationId, studentId);
  const before = context ? context.before ?? await captureStudentState(client, organizationId, studentId) : undefined;
  if (!classroomId) {
    await client.query(`UPDATE student_enrollments SET status='TRANSFERRED',updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND student_id=$2 AND status IN ('ACTIVE','SUSPENDED')`, [organizationId,studentId]);
    await client.query('UPDATE organization_memberships SET classroom_id=NULL WHERE organization_id=$1 AND user_id=$2', [organizationId,studentId]);
    if (context) await writeStudentHistory(client, { ...context,orgId:organizationId,studentId,before,placementIntent:'UNPLACED' });
    return undefined;
  }
  const year = await resolveAcademicYear(client, organizationId, academicYearId);
  await assertEnrollmentReferences(client, organizationId, classroomId, year.id);
  const current = await client.query(
    'SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 AND academic_year_id=$3 FOR UPDATE',
    [organizationId,studentId,year.id],
  );
  await client.query(
    `UPDATE student_enrollments SET status=$4,updated_at=CURRENT_TIMESTAMP
     WHERE organization_id=$1 AND student_id=$2 AND status IN ('ACTIVE','SUSPENDED') AND academic_year_id<>$3`,
    [organizationId,studentId,year.id,context?.closePreviousStatus ?? closePreviousStatus],
  );
  const enrollment = current.rows[0]
    ? (await updateStudentEnrollment(client, current.rows[0].id, organizationId, { classroomId, status: 'ACTIVE', ...(rollNumber !== undefined ? { rollNumber } : {}) }))!
    : await createStudentEnrollment(client, { organizationId,studentId,classroomId,academicYearId: year.id, ...(rollNumber !== undefined ? { rollNumber } : {}) });
  await client.query('UPDATE organization_memberships SET classroom_id=$3 WHERE organization_id=$1 AND user_id=$2', [organizationId,studentId,classroomId]);
  if (context) await writeStudentHistory(client, { ...context,orgId:organizationId,studentId,before,placementIntent:'PLACED' });
  return enrollment;
}

export async function setStudentEnrollmentStatusForActive(client: StudentQuery, organizationId: string, studentId: string, status: StudentEnrollment['status']): Promise<void> {
  await client.query(
    `UPDATE student_enrollments SET status=$3,updated_at=CURRENT_TIMESTAMP WHERE organization_id=$1 AND student_id=$2 AND status='ACTIVE'`,
    [organizationId,studentId,status],
  );
}

export interface StudentStateSnapshot {
  record?: { id: string; status: StudentRecord['status']; graduationDate?: string };
  membership: { status: string; classroomId: string | null };
  globalIsActive: boolean;
  enrollments: Array<Pick<StudentEnrollment, 'id' | 'classroomId' | 'academicYearId' | 'status' | 'rollNumber'>>;
}

export type StudentPlacementIntent = 'PLACED' | 'UNPLACED' | 'UNCHANGED' | 'TERMINAL';

export interface StudentHistoryContext {
  actorId: string; actorEmail: string; reason: string; effectiveDate: string;
  action?: string; ip?: string; before?: StudentStateSnapshot; after?: StudentStateSnapshot;
  previousStatus?: StudentRecord['status']; newStatus?: StudentRecord['status'];
  placementIntent?: StudentPlacementIntent; closePreviousStatus?: 'TRANSFERRED' | 'GRADUATED';
}

export interface StudentPlacementHistory {
  id: string; action: string; reason: string; effectiveDate: string; actorId: string; actorEmail: string;
  timestamp: string; lifecycleEventId: string; before: StudentStateSnapshot; after: StudentStateSnapshot;
  placementIntent?: StudentPlacementIntent;
}

/** Capture all annual rows, including rows replaced within the same year. Caller owns student locks. */
export async function captureStudentState(client: StudentQuery, organizationId: string, studentId: string): Promise<StudentStateSnapshot> {
  const member = await client.query(
    `SELECT m.status,m.classroom_id,u.is_active FROM organization_memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.user_id=$2`,
    [organizationId,studentId],
  );
  if (!member.rows[0]) throw new StudentPersistenceError('INVALID_STUDENT_MEMBERSHIP');
  const record = await getStudentRecord(client, organizationId, studentId);
  const enrollment = await client.query('SELECT id,classroom_id,academic_year_id,status,roll_number FROM student_enrollments WHERE organization_id=$1 AND student_id=$2 ORDER BY academic_year_id,id', [organizationId,studentId]);
  return {
    record: record ? { id:record.id,status:record.status,graduationDate:record.graduationDate } : undefined,
    membership: { status:member.rows[0].status,classroomId:member.rows[0].classroom_id ?? null },
    globalIsActive: member.rows[0].is_active,
    enrollments: enrollment.rows.map((row) => mapRow<StudentStateSnapshot['enrollments'][number]>(row)!),
  };
}

/** Both the event and complete before/after placement snapshots participate in the caller's transaction. */
export async function writeStudentHistory(client: StudentQuery, input: StudentHistoryContext & { orgId: string; studentId: string }): Promise<StudentLifecycleEvent> {
  const after = input.after ?? await captureStudentState(client, input.orgId, input.studentId);
  const before = input.before ?? after;
  const event = await client.query(
    `INSERT INTO student_lifecycle_events (id,organization_id,student_id,previous_status,new_status,reason,action_by,effective_date,timestamp)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()) RETURNING *`,
    [makeId('slev'),input.orgId,input.studentId,input.previousStatus ?? before.record?.status ?? 'ACTIVE',input.newStatus ?? after.record?.status ?? 'ACTIVE',input.reason,input.actorId,input.effectiveDate],
  );
  const lifecycleEvent = mapRow<StudentLifecycleEvent>(event.rows[0])!;
  await client.query(
    `INSERT INTO audit_logs (id,organization_id,user_id,user_email,action,resource_type,resource_id,details,ip_address,timestamp)
     VALUES ($1,$2,$3,$4,$5,'StudentRecord',$6,$7,$8,clock_timestamp())`,
    [makeId('aud'),input.orgId,input.actorId,input.actorEmail,input.action ?? 'STUDENT_LIFECYCLE_TRANSITION',input.studentId,
      JSON.stringify({ studentId:input.studentId,lifecycleEventId:lifecycleEvent.id,reason:input.reason,effectiveDate:input.effectiveDate,before,after,placementIntent:input.placementIntent ?? 'UNCHANGED' }),input.ip ?? null],
  );
  return lifecycleEvent;
}

export async function getStudentLifecycleEvents(client: StudentQuery, organizationId: string, studentId: string): Promise<StudentLifecycleEvent[]> {
  const result = await client.query(
    `SELECT e.*,u.full_name AS action_by_name FROM student_lifecycle_events e LEFT JOIN users u ON u.id=e.action_by
     WHERE e.organization_id=$1 AND e.student_id=$2 ORDER BY e.timestamp DESC,e.id DESC`,
    [organizationId,studentId],
  );
  return result.rows.map((row) => mapRow<StudentLifecycleEvent>(row)!);
}

export async function getStudentPlacementHistory(client: StudentQuery, organizationId: string, studentId: string): Promise<StudentPlacementHistory[]> {
  const result = await client.query(
    `SELECT id,action,user_id,user_email,timestamp,details FROM audit_logs
     WHERE organization_id=$1 AND resource_type='StudentRecord' AND resource_id=$2
       AND details->>'studentId'=$2 AND details ? 'lifecycleEventId'
     ORDER BY timestamp DESC,id DESC`,
    [organizationId,studentId],
  );
  return result.rows.map((row) => ({
    id:row.id,action:row.action,actorId:row.user_id,actorEmail:row.user_email,
    timestamp:row.timestamp instanceof Date ? row.timestamp.toISOString() : row.timestamp,
    reason:row.details.reason,effectiveDate:row.details.effectiveDate,lifecycleEventId:row.details.lifecycleEventId,
    before:row.details.before,after:row.details.after,placementIntent:row.details.placementIntent,
  }));
}

export async function getStudentDossierStats(
  client: StudentQuery,
  organizationId: string,
  studentId: string,
  _classroomId?: string,
): Promise<{
  attendanceStats: { totalDays: number; presentDays: number; absentDays: number; lateDays: number; excusedDays: number; attendanceRate: number };
  academicStats: { enrolledCoursesCount: number; submissionsCount: number; averageScore: number };
  academicCourses: StudentAcademicCourseSummary[];
}> {
  const [attendance, academic, coursesRes] = await Promise.all([
    client.query(
      `SELECT COUNT(*)::int AS total_days,
              COUNT(*) FILTER (WHERE status='PRESENT')::int AS present_days,
              COUNT(*) FILTER (WHERE status='ABSENT')::int AS absent_days,
              COUNT(*) FILTER (WHERE status='LATE')::int AS late_days,
              COUNT(*) FILTER (WHERE status='EXCUSED')::int AS excused_days
       FROM attendance_records WHERE organization_id=$1 AND student_id=$2`,
      [organizationId, studentId],
    ),
    client.query(
      `WITH student_courses AS (
         SELECT DISTINCT c.id
         FROM courses c
         JOIN terms t ON t.id = c.term_id AND t.organization_id = c.organization_id
         WHERE c.organization_id = $1 AND (
           EXISTS (
             SELECT 1 FROM student_enrollments e
             JOIN organization_memberships m ON m.user_id = e.student_id AND m.organization_id = e.organization_id
             JOIN student_records r ON r.student_id = e.student_id AND r.organization_id = e.organization_id
             JOIN users u ON u.id = e.student_id
             WHERE e.organization_id = c.organization_id
               AND e.student_id = $2
               AND e.classroom_id = c.classroom_id
               AND e.academic_year_id = t.academic_year_id
               AND e.status = 'ACTIVE'
               AND m.role = 'STUDENT' AND m.status = 'ACTIVE'
               AND u.is_active = TRUE
               AND r.status IN ('ACTIVE', 'PROBATION')
           )
           OR EXISTS (
             SELECT 1 FROM assessments a
             JOIN assessment_grades g ON g.assessment_id = a.id AND g.organization_id = a.organization_id
             WHERE a.organization_id = c.organization_id AND a.course_id = c.id
               AND a.status IN ('PUBLISHED', 'CLOSED') AND g.student_id = $2
           )
           OR EXISTS (
             SELECT 1 FROM assignments a
             JOIN submissions s ON s.assignment_id = a.id AND s.organization_id = a.organization_id
             WHERE a.organization_id = c.organization_id AND a.course_id = c.id
               AND s.student_id = $2 AND s.score IS NOT NULL
           )
         )
       ),
       graded_items AS (
         SELECT g.score::numeric AS earned, a.max_score::numeric AS max_score
         FROM assessment_grades g
         JOIN assessments a ON a.id = g.assessment_id AND a.organization_id = g.organization_id
         JOIN student_courses sc ON sc.id = a.course_id
         WHERE g.organization_id = $1 AND g.student_id = $2 AND a.status IN ('PUBLISHED', 'CLOSED')
         UNION ALL
         SELECT s.score::numeric AS earned, a.max_score::numeric AS max_score
         FROM submissions s
         JOIN assignments a ON a.id = s.assignment_id AND a.organization_id = s.organization_id
         JOIN student_courses sc ON sc.id = a.course_id
         WHERE s.organization_id = $1 AND s.student_id = $2 AND s.score IS NOT NULL
       ),
       ungraded_submissions AS (
         SELECT s.id
         FROM submissions s
         JOIN assignments a ON a.id = s.assignment_id AND a.organization_id = s.organization_id
         JOIN student_courses sc ON sc.id = a.course_id
         WHERE s.organization_id = $1 AND s.student_id = $2 AND s.score IS NULL
       )
       SELECT
         (SELECT COUNT(*)::int FROM student_courses) AS enrolled_courses_count,
         ((SELECT COUNT(*)::int FROM graded_items) + (SELECT COUNT(*)::int FROM ungraded_submissions)) AS submissions_count,
         CASE
           WHEN COALESCE((SELECT SUM(max_score) FROM graded_items), 0) > 0
           THEN ROUND(((SELECT SUM(earned) FROM graded_items) / (SELECT SUM(max_score) FROM graded_items)) * 100, 1)
           ELSE NULL
         END AS average_score`,
      [organizationId, studentId],
    ),
    client.query(
      `SELECT c.id,
              c.title,
              c.subject_id,
              s.name AS subject_name,
              c.classroom_id,
              r.name AS classroom_name,
              c.term_id,
              t.name AS term_name,
              t.academic_year_id,
              y.name AS academic_year_name,
              c.teacher_id,
              u.full_name AS teacher_name
       FROM courses c
       JOIN terms t ON t.id = c.term_id AND t.organization_id = c.organization_id
       LEFT JOIN academic_years y ON y.id = t.academic_year_id AND y.organization_id = c.organization_id
       LEFT JOIN subjects s ON s.id = c.subject_id AND s.organization_id = c.organization_id
       LEFT JOIN classrooms r ON r.id = c.classroom_id AND r.organization_id = c.organization_id
       LEFT JOIN users u ON u.id = c.teacher_id
       WHERE c.organization_id = $1
         AND (
           EXISTS (
             SELECT 1 FROM student_enrollments e
             JOIN organization_memberships m ON m.user_id = e.student_id AND m.organization_id = e.organization_id
             JOIN student_records sr ON sr.student_id = e.student_id AND sr.organization_id = e.organization_id
             JOIN users stu ON stu.id = e.student_id
             WHERE e.organization_id = c.organization_id
               AND e.student_id = $2
               AND e.classroom_id = c.classroom_id
               AND e.academic_year_id = t.academic_year_id
               AND e.status = 'ACTIVE'
               AND m.role = 'STUDENT' AND m.status = 'ACTIVE'
               AND stu.is_active = TRUE
               AND sr.status IN ('ACTIVE', 'PROBATION')
           )
           OR EXISTS (
             SELECT 1 FROM assessments a
             JOIN assessment_grades g ON g.assessment_id = a.id AND g.organization_id = a.organization_id
             WHERE a.organization_id = c.organization_id AND a.course_id = c.id
               AND a.status IN ('PUBLISHED', 'CLOSED') AND g.student_id = $2
           )
           OR EXISTS (
             SELECT 1 FROM assignments a
             JOIN submissions sub ON sub.assignment_id = a.id AND sub.organization_id = a.organization_id
             WHERE a.organization_id = c.organization_id AND a.course_id = c.id
               AND sub.student_id = $2 AND sub.score IS NOT NULL
           )
         )
       ORDER BY c.title ASC, c.id ASC`,
      [organizationId, studentId],
    ),
  ]);
  const a = attendance.rows[0];
  const totalDays = Number(a.total_days);
  const presentDays = Number(a.present_days);
  const lateDays = Number(a.late_days);
  const excusedDays = Number(a.excused_days);
  const score = academic.rows[0].average_score;
  return {
    attendanceStats: {
      totalDays,
      presentDays,
      absentDays: Number(a.absent_days),
      lateDays,
      excusedDays,
      attendanceRate: totalDays > 0 ? Math.round(((presentDays + lateDays + excusedDays) / totalDays) * 100) : 100,
    },
    academicStats: {
      enrolledCoursesCount: Number(academic.rows[0].enrolled_courses_count),
      submissionsCount: Number(academic.rows[0].submissions_count),
      averageScore: score === null ? 0 : Number(Number(score).toFixed(1)),
    },
    academicCourses: coursesRes.rows.map((row) => mapRow<StudentAcademicCourseSummary>(row)!),
  };
}
