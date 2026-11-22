import { lockedTeacherCourseAccess } from './teacherCourseAccess.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPostgresPool, withTenantClient } from '../../src/db/postgres.ts';
import { academicPersistence } from './academicPersistence.ts';
import { db } from './db.ts';
import { getTeacherCourseScope } from './rbacPersistence.ts';
import type { AttendanceRecord, AttendanceSession, AttendanceStatus, UserRole } from './types.ts';

type Query = Pick<PoolClient, 'query'>;
type Row = Record<string, any>;
export interface AttendanceActor { id: string; role: UserRole; email: string }
export class AttendanceError extends Error {
  constructor(public readonly code: string, public readonly status = 400) { super(code); }
}
export function attendanceError(error: unknown): AttendanceError | undefined {
  if (error instanceof AttendanceError) return error;
  const code = (error as { code?: string })?.code;
  if (code === '23505') return new AttendanceError('ATTENDANCE_CONFLICT', 409);
  if (code === '23503') return new AttendanceError('INVALID_REFERENCE');
  if (code === '22007' || code === '22008') return new AttendanceError('INVALID_DATE');
  if (code === '40P01' || code === '40001') return new AttendanceError('ATTENDANCE_RETRY_REQUIRED', 409);
}
const staff = new Set<UserRole>(['TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN']);
const statuses = new Set(['PRESENT', 'ABSENT', 'LATE', 'EXCUSED']);
const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
const day = (value: any) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
function durable() {
  if (getPostgresPool()) return true;
  if (process.env.NODE_ENV === 'production') throw new Error('POSTGRES_REQUIRED');
  return false;
}
function identifier(value: unknown, required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length>64) throw new AttendanceError('INVALID_REFERENCE');
  return value;
}
function date(value: unknown): string {
  if (value === undefined) return new Date().toISOString().slice(0, 10);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || day(new Date(value))!==value) throw new AttendanceError('INVALID_DATE');
  return value;
}
function text(value: unknown, max?: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value!=='string' || (max && value.length>max)) throw new AttendanceError('INVALID_TEXT');
  return value.trim();
}
function normalize(input: Row) {
  const period = input.periodNumber === undefined ? 1 : input.periodNumber;
  if (typeof period!=='number' || !Number.isSafeInteger(period) || period<1 || period>2147483647) throw new AttendanceError('INVALID_PERIOD');
  return { classroomId:identifier(input.classroomId,true)!,courseId:identifier(input.courseId),date:date(input.date),periodNumber:period,title:text(input.title,255),notes:text(input.notes) };
}
function entries(input: unknown): Array<{ studentId: string; status: AttendanceStatus; notes?: string }> {
  if (!Array.isArray(input) || !input.length) throw new AttendanceError('EMPTY_RECORDS');
  const seen = new Set<string>();
  return input.map(value => {
    if (!value || typeof value!=='object' || Array.isArray(value)) throw new AttendanceError('INVALID_RECORD');
    const studentId = identifier(value.studentId,true)!;
    if (seen.has(studentId)) throw new AttendanceError('DUPLICATE_STUDENT');
    seen.add(studentId);
    if (!statuses.has(value.status)) throw new AttendanceError('INVALID_ATTENDANCE_STATUS');
    return { studentId,status:value.status,notes:text(value.notes) };
  });
}
async function assertActor(client: Query, org: string, who: AttendanceActor) {
  const result = who.role==='SUPER_ADMIN'
    ? await client.query(`SELECT u.id FROM users u JOIN organizations o ON o.id=$2 AND o.is_active
        WHERE u.id=$1 AND u.role='SUPER_ADMIN' AND u.is_active FOR SHARE OF u,o`, [who.id,org])
    : await client.query(`SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id
        JOIN organizations o ON o.id=m.organization_id AND o.is_active
        WHERE u.id=$1 AND u.is_active AND m.organization_id=$2 AND m.role=$3 AND m.status='ACTIVE' FOR SHARE OF u,m,o`, [who.id,org,who.role]);
  if (!result.rows[0]) throw new AttendanceError('FORBIDDEN',403);
}
async function requireSessionSchema(client: Query) {
  const result=await client.query(`SELECT
    EXISTS (SELECT 1 FROM _schema_migrations WHERE version='005_attendance_session_integrity') AND
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass AND conname='uq_attendance_record_session_student' AND convalidated) AND
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='attendance_records'::regclass AND conname='fk_attendance_record_tenant_session' AND convalidated) AS ready`);
  if (!result.rows[0].ready) throw new AttendanceError('ATTENDANCE_SCHEMA_UPGRADE_REQUIRED',503);
}
async function course(client: Query, org: string, courseId: string): Promise<Row> {
  const result = await client.query(`SELECT c.*,t.academic_year_id,y.start_date,y.end_date FROM courses c
    JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
    JOIN academic_years y ON y.id=t.academic_year_id AND y.organization_id=c.organization_id
    JOIN subjects s ON s.id=c.subject_id AND s.organization_id=c.organization_id
    JOIN classrooms cl ON cl.id=c.classroom_id AND cl.organization_id=c.organization_id
    WHERE c.id=$1 AND c.organization_id=$2 FOR SHARE OF c,t,y,s,cl`, [courseId,org]);
  if (!result.rows[0]) throw new AttendanceError('INVALID_COURSE');
  return result.rows[0];
}
async function teaches(client: Query, org: string, who: AttendanceActor, c: Row): Promise<boolean> {
  if (who.role!=='TEACHER') return staff.has(who.role);
  return lockedTeacherCourseAccess(client, org, who.id, c);
}
/** Class-wide sessions use the unique year covering their date; course sessions use the course's year. */
async function context(client: Query, org: string, item: Row, who: AttendanceActor, authorize = true): Promise<Row> {
  const classroom = await client.query('SELECT id,name FROM classrooms WHERE id=$1 AND organization_id=$2 FOR SHARE', [item.classroom_id,org]);
  if (!classroom.rows[0]) throw new AttendanceError('INVALID_CLASSROOM');
  if (item.course_id) {
    const c = await course(client,org,item.course_id);
    if (c.classroom_id!==item.classroom_id) throw new AttendanceError('COURSE_CLASSROOM_MISMATCH');
    if (day(item.date)<day(c.start_date) || day(item.date)>day(c.end_date)) throw new AttendanceError('INVALID_ACADEMIC_YEAR');
    if (authorize && !await teaches(client,org,who,c)) throw new AttendanceError('FORBIDDEN',403);
    return { ...c,classroom_name:classroom.rows[0].name };
  }
  const years = await client.query('SELECT id FROM academic_years WHERE organization_id=$1 AND start_date<=$2::date AND end_date>=$2::date ORDER BY id FOR SHARE', [org,day(item.date)]);
  if (years.rows.length!==1) throw new AttendanceError('INVALID_ACADEMIC_YEAR');
  if (authorize && who.role==='TEACHER') {
    const courses = await client.query('SELECT id FROM courses WHERE organization_id=$1 AND classroom_id=$2 ORDER BY id', [org,item.classroom_id]);
    let allowed = false;
    for (const row of courses.rows) {
      let c: Row;
      try { c = await course(client,org,row.id); } catch (error) { if (!(error instanceof AttendanceError)) throw error; continue; }
      if (c.academic_year_id===years.rows[0].id && await teaches(client,org,who,c)) { allowed=true; break; }
    }
    if (!allowed) {
      const assigned = await client.query(`SELECT ta.id FROM teacher_assignments ta
        JOIN subjects s ON s.id=ta.subject_id AND s.organization_id=ta.organization_id
        WHERE ta.organization_id=$1 AND ta.teacher_id=$2 AND ta.course_id IS NULL
          AND ta.classroom_id=$3 AND ta.academic_year_id=$4 AND ta.status='ACTIVE'
        FOR SHARE OF ta,s`, [org,who.id,item.classroom_id,years.rows[0].id]);
      allowed = !!assigned.rows[0];
    }
    if (!allowed) throw new AttendanceError('FORBIDDEN',403);
  } else if (authorize && !staff.has(who.role)) throw new AttendanceError('FORBIDDEN',403);
  return { classroom_id:item.classroom_id,academic_year_id:years.rows[0].id,classroom_name:classroom.rows[0].name };
}
async function roster(client: Query, org: string, c: Row, lock = false): Promise<Row[]> {
  if (lock) {
    // Identity -> SIS -> enrollment lock order matches student lifecycle.
    const members = await client.query(`SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id
      WHERE m.organization_id=$1 AND m.classroom_id=$2 AND m.role='STUDENT' ORDER BY u.id FOR UPDATE OF u,m`, [org,c.classroom_id]);
    const ids = members.rows.map(row=>row.id);
    await client.query('SELECT id FROM student_records WHERE organization_id=$1 AND student_id=ANY($2::varchar[]) ORDER BY student_id FOR UPDATE', [org,ids]);
    await client.query('SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=ANY($2::varchar[]) ORDER BY student_id,id FOR UPDATE', [org,ids]);
  }
  const result = await client.query(`SELECT u.id,u.full_name,m.student_id_number FROM users u
    JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=$1 AND m.role='STUDENT' AND m.status='ACTIVE'
    JOIN student_records r ON r.student_id=u.id AND r.organization_id=m.organization_id AND r.status IN ('ACTIVE','PROBATION')
    JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id=m.organization_id AND e.status='ACTIVE'
      AND e.classroom_id=$2 AND e.academic_year_id=$3
    WHERE u.is_active AND m.classroom_id=$2 ORDER BY u.id${lock?' FOR UPDATE OF u,m,r,e':''}`, [org,c.classroom_id,c.academic_year_id]);
  if (new Set(result.rows.map(row=>row.id)).size!==result.rows.length) throw new AttendanceError('INVALID_ENROLLMENT',409);
  return result.rows;
}
async function audit(client: Query, org: string, who: AttendanceActor, action: string, sessionId: string, details: Row) {
  await client.query(`INSERT INTO audit_logs(id,organization_id,user_id,user_email,action,resource_type,resource_id,details)
    VALUES($1,$2,$3,$4,$5,'AttendanceSession',$6,$7::jsonb)`, [id('audit'),org,who.id,who.email,action,sessionId,JSON.stringify(details)]);
}
async function sessionRow(client: Query, org: string, sessionId: string, lock = false): Promise<Row> {
  const result = await client.query(`SELECT * FROM attendance_sessions WHERE id=$1 AND organization_id=$2${lock?' FOR UPDATE':''}`, [sessionId,org]);
  if (!result.rows[0]) throw new AttendanceError('NOT_FOUND',404);
  return result.rows[0];
}
async function recordRows(client: Query, org: string, sessionId?: string): Promise<Row[]> {
  return (await client.query(`SELECT r.*,u.full_name AS student_name,m.student_id_number,cl.name AS classroom_name
    FROM attendance_records r JOIN users u ON u.id=r.student_id
    LEFT JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=r.organization_id
    LEFT JOIN classrooms cl ON cl.id=r.classroom_id AND cl.organization_id=r.organization_id
    WHERE r.organization_id=$1 AND ($2::varchar IS NULL OR r.session_id=$2) ORDER BY r.date DESC,r.id`, [org,sessionId ?? null])).rows;
}
function record(row: Row): AttendanceRecord {
  return { id:row.id,organizationId:row.organization_id,sessionId:row.session_id ?? undefined,courseId:row.course_id ?? undefined,
    classroomId:row.classroom_id,studentId:row.student_id,studentName:row.student_name,studentIdNumber:row.student_id_number ?? undefined,
    classroomName:row.classroom_name,recordedBy:row.recorded_by,date:day(row.date),status:row.status,notes:row.notes ?? undefined,
    createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString() };
}
function stats(records: Array<{status: string}>, total = records.length) {
  return { totalStudents:total,presentCount:records.filter(r=>r.status==='PRESENT').length,absentCount:records.filter(r=>r.status==='ABSENT').length,
    lateCount:records.filter(r=>r.status==='LATE').length,excusedCount:records.filter(r=>r.status==='EXCUSED').length };
}
function session(row: Row, records: AttendanceRecord[], total: number): AttendanceSession {
  return { id:row.id,organizationId:row.organization_id,classroomId:row.classroom_id,courseId:row.course_id ?? undefined,date:day(row.date),
    periodNumber:row.period_number,title:row.title ?? undefined,notes:row.notes ?? undefined,status:row.status,openedBy:row.opened_by,
    createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),...stats(records,total) };
}
async function children(client: Query, org: string, who: AttendanceActor, includeHistory = false): Promise<Set<string>> {
  if (who.role==='STUDENT') return new Set([who.id]);
  const result = await client.query(`SELECT p.student_id FROM parent_student_links p
    JOIN organization_memberships pm ON pm.user_id=p.parent_id AND pm.organization_id=p.organization_id
      AND pm.role='PARENT' AND pm.status='ACTIVE'
    JOIN organization_memberships m ON m.user_id=p.student_id AND m.organization_id=p.organization_id
      AND m.role='STUDENT' AND m.status=ANY($3::varchar[])
    WHERE p.organization_id=$1 AND p.parent_id=$2`, [org,who.id,includeHistory ? ['ACTIVE','SUSPENDED'] : ['ACTIVE']]);
  return new Set(result.rows.map(row=>row.student_id));
}
async function scopedRecords(client: Query, org: string, who: AttendanceActor, rows: Row[]): Promise<Row[]> {
  if (who.role==='ORG_ADMIN' || who.role==='SUPER_ADMIN') return rows;
  if (who.role==='STUDENT' || who.role==='PARENT') {
    const ids = await children(client,org,who,true); return rows.filter(row=>ids.has(row.student_id));
  }
  const cache = new Map<string, boolean>(), filtered: Row[] = [];
  for (const row of rows) {
    const key = JSON.stringify([row.course_id,row.classroom_id,day(row.date)]);
    if (!cache.has(key)) {
      try { await context(client,org,row,who); cache.set(key,true); }
      catch (error) { if (!(error instanceof AttendanceError)) throw error; cache.set(key,false); }
    }
    if (cache.get(key)) filtered.push(row);
  }
  return filtered;
}
async function detail(client: Query, org: string, who: AttendanceActor, row: Row) {
  let current: Row[] = [];
  if (staff.has(who.role)) {
    if (who.role==='TEACHER' || row.status==='OPEN') {
      const c = await context(client,org,row,who); if (row.status==='OPEN') current = await roster(client,org,c);
    }
  } else if (row.status==='OPEN') current = await roster(client,org,await context(client,org,row,who,false));
  const records = (await scopedRecords(client,org,who,await recordRows(client,org,row.id))).map(record);
  if (!staff.has(who.role)) {
    const ids = await children(client,org,who); current=current.filter(student=>ids.has(student.id));
    if (!current.length && !records.length) throw new AttendanceError('FORBIDDEN',403);
  }
  // Completed rosters derive from records, preserving history after transfers.
  const students = new Map<string,Row>(current.map(student=>[student.id,{ studentId:student.id,studentName:student.full_name,studentIdNumber:student.student_id_number,status:'PENDING',notes:'' }]));
  for (const r of records) students.set(r.studentId,{ studentId:r.studentId,studentName:r.studentName,studentIdNumber:r.studentIdNumber,status:r.status,notes:r.notes ?? '',recordId:r.id });
  return { session:session(row,records,students.size),roster:[...students.values()],records };
}
async function create(client: Query, org: string, who: AttendanceActor, input: Row, reuse = false): Promise<Row> {
  const data = normalize(input);
  const row = { organization_id:org,classroom_id:data.classroomId,course_id:data.courseId,date:data.date,period_number:data.periodNumber };
  const c=await context(client,org,row,who);
  if (input.academicYearId!==undefined && input.academicYearId!==c.academic_year_id) throw new AttendanceError('INVALID_ACADEMIC_YEAR');
  if (input.termId!==undefined && input.termId!==c.term_id) throw new AttendanceError('INVALID_TERM');
  await requireSessionSchema(client);
  // The old UNIQUE constraint treats NULL course IDs as distinct. Serialize the
  // natural key so class-wide sessions get the same duplicate protection.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([org,data.classroomId,data.courseId ?? null,data.date,data.periodNumber])]);
  const existing = await client.query(`SELECT * FROM attendance_sessions WHERE organization_id=$1 AND classroom_id=$2
    AND course_id IS NOT DISTINCT FROM $3::varchar AND date=$4 AND period_number=$5 FOR UPDATE`, [org,data.classroomId,data.courseId ?? null,data.date,data.periodNumber]);
  if (existing.rows[0]) { if (reuse) return existing.rows[0]; throw new AttendanceError('SESSION_EXISTS',409); }
  const result = await client.query(`INSERT INTO attendance_sessions(id,organization_id,classroom_id,course_id,date,period_number,title,status,opened_by,notes)
    VALUES($1,$2,$3,$4,$5,$6,$7,'OPEN',$8,$9) RETURNING *`, [id('att_sess'),org,data.classroomId,data.courseId ?? null,data.date,data.periodNumber,data.title ?? `تحضير - ${data.date}`,who.id,data.notes ?? null]);
  await audit(client,org,who,'CREATE_ATTENDANCE_SESSION',result.rows[0].id,data); return result.rows[0];
}
async function complete(client: Query, org: string, who: AttendanceActor, initial: Row, submitted: ReturnType<typeof entries>) {
  const c = await context(client,org,initial,who);
  await requireSessionSchema(client);
  const row = await sessionRow(client,org,initial.id,true);
  if (row.course_id!==initial.course_id || row.classroom_id!==initial.classroom_id || day(row.date)!==day(initial.date)) throw new AttendanceError('SESSION_CHANGED',409);
  if (row.status!=='OPEN') {
    const saved = await recordRows(client,org,row.id);
    const same = row.status==='COMPLETED' &&
      saved.length===submitted.length &&
      new Set(saved.map(r=>r.student_id)).size===saved.length &&
      submitted.every(input=>saved.some(r=>r.student_id===input.studentId && r.status===input.status && (r.notes ?? '')===(input.notes ?? '')));
    if (same) return saved.map(record); // Read-only replay; no duplicate audit.
    throw new AttendanceError('SESSION_NOT_OPEN',409);
  }
  const students = await roster(client,org,c,true), eligible = new Set(students.map(student=>student.id));
  if (submitted.some(input=>!eligible.has(input.studentId))) throw new AttendanceError('INELIGIBLE_STUDENT');
  if (submitted.length!==eligible.size) throw new AttendanceError('INCOMPLETE_ROSTER');
  if ((await recordRows(client,org,row.id)).some(r=>!eligible.has(r.student_id))) throw new AttendanceError('ROSTER_CHANGED',409);
  for (const input of submitted) {
    await client.query(`INSERT INTO attendance_records(id,organization_id,session_id,course_id,classroom_id,student_id,recorded_by,date,status,notes)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(organization_id,session_id,student_id)
      DO UPDATE SET status=EXCLUDED.status,notes=EXCLUDED.notes,recorded_by=EXCLUDED.recorded_by,updated_at=clock_timestamp()`, [id('att'),org,row.id,row.course_id,row.classroom_id,input.studentId,who.id,day(row.date),input.status,input.notes ?? null]);
  }
  await client.query("UPDATE attendance_sessions SET status='COMPLETED',updated_at=clock_timestamp() WHERE id=$1 AND organization_id=$2", [row.id,org]);
  await audit(client,org,who,'RECORD_SESSION_ROLL_CALL',row.id,{ count:submitted.length,date:day(row.date),...stats(submitted) });
  return (await recordRows(client,org,row.id)).map(record);
}

// Development-only adapter retains demo fixtures. Production never falls back.
async function memoryTeacherScope(org: string, teacherId: string) {
  const scope = await getTeacherCourseScope(org,teacherId);
  const teacher = db.getUserById(teacherId,org), member = db.getMembership(teacherId,org);
  if (!teacher?.isActive || member?.status!=='ACTIVE' || member.role!=='TEACHER') return scope;
  const classroomIds = new Set(scope.classroomIds);
  for (const ta of db.getTeacherAssignments(org,{ teacherId })) {
    if (ta.status==='ACTIVE' && !ta.courseId && db.getSubjectById(ta.subjectId,org) && db.getClassroomById(ta.classroomId,org) && (!ta.academicYearId || db.getAcademicYearById(ta.academicYearId,org))) {
      classroomIds.add(ta.classroomId);
    }
  }
  return { courseIds:scope.courseIds,classroomIds };
}
async function memoryScope(org: string, who: AttendanceActor, item: {courseId?: string; classroomId: string}) {
  if (!staff.has(who.role)) throw new AttendanceError('FORBIDDEN',403);
  if (!db.getClassroomById(item.classroomId,org)) throw new AttendanceError('INVALID_CLASSROOM');
  if (item.courseId && db.getCourseById(item.courseId,org)?.classroomId!==item.classroomId) throw new AttendanceError('INVALID_COURSE');
  if (who.role==='TEACHER') {
    const scope = await memoryTeacherScope(org,who.id);
    if (item.courseId ? !scope.courseIds.has(item.courseId) : !scope.classroomIds.has(item.classroomId)) throw new AttendanceError('FORBIDDEN',403);
  }
}
function memoryChildren(org: string, who: AttendanceActor, includeHistory = false) {
  if (who.role==='STUDENT') return new Set([who.id]);
  if (who.role!=='PARENT') return new Set<string>();
  const parent = db.getMembership(who.id, org);
  if (parent?.role!=='PARENT' || parent.status!=='ACTIVE') return new Set<string>();
  return new Set(db.getParentStudentLinks(org,{ parentId:who.id })
    .filter(link => {
      const student = db.getMembership(link.studentId, org);
      return student?.role==='STUDENT' && (student.status==='ACTIVE' || (includeHistory && student.status==='SUSPENDED'));
    })
    .map(link=>link.studentId));
}
async function memoryRecords(org: string, who: AttendanceActor) {
  const all = db.getAttendanceRecords(org);
  if (who.role==='ORG_ADMIN' || who.role==='SUPER_ADMIN') return all;
  if (who.role==='TEACHER') { const scope=await memoryTeacherScope(org,who.id); return all.filter(r=>r.courseId?scope.courseIds.has(r.courseId):scope.classroomIds.has(r.classroomId)); }
  const ids=memoryChildren(org,who,true); return all.filter(r=>ids.has(r.studentId));
}
async function memoryDetail(org: string, who: AttendanceActor, item: AttendanceSession) {
  if (staff.has(who.role)) await memoryScope(org,who,item);
  const records=(await memoryRecords(org,who)).filter(r=>r.sessionId===item.id);
  let students=db.getUsersByOrg(org,'STUDENT').filter(u=>u.isActive && u.classroomId===item.classroomId);
  if (!staff.has(who.role)) { const ids=memoryChildren(org,who); students=students.filter(u=>ids.has(u.id)); if (!students.length && !records.length) throw new AttendanceError('FORBIDDEN',403); }
  const roster=item.status==='OPEN' ? students.map(u=>({ studentId:u.id,studentName:u.fullName,studentIdNumber:u.studentIdNumber,status:records.find(r=>r.studentId===u.id)?.status ?? 'PENDING',notes:records.find(r=>r.studentId===u.id)?.notes ?? '',recordId:records.find(r=>r.studentId===u.id)?.id }))
    : records.map(r=>({ studentId:r.studentId,studentName:r.studentName,studentIdNumber:r.studentIdNumber,status:r.status,notes:r.notes ?? '',recordId:r.id }));
  return { session:{ ...item,...stats(records,roster.length) },roster,records };
}
function filter<T extends Row>(items: T[], filters: Row) { return items.filter(item=>Object.entries(filters).every(([key,value])=>value===undefined || item[key]===value)); }
function filters(input: Row, sessions = false): Row {
  const result: Row = {};
  for (const key of ['classroomId','courseId',...(sessions?[]:['studentId'])]) if (input[key]!==undefined) result[key]=identifier(input[key]);
  if (input.date!==undefined) result.date=date(input.date);
  if (sessions && input.status!==undefined) { if (!['OPEN','COMPLETED','LOCKED'].includes(input.status)) throw new AttendanceError('INVALID_SESSION_STATUS'); result.status=input.status; }
  return result;
}
const isMatchingRollCallReplay = (
  saved: AttendanceRecord[],
  submitted: Array<{ studentId: string; status: AttendanceStatus; notes?: string }>,
): boolean =>
  saved.length === submitted.length &&
  new Set(submitted.map((entry) => entry.studentId)).size === submitted.length &&
  submitted.every((entry) =>
    saved.some(
      (r) =>
        r.studentId === entry.studentId &&
        r.status === entry.status &&
        (r.notes ?? '') === (entry.notes ?? ''),
    ),
  );

export const attendancePersistence = {
  async create(org: string, who: AttendanceActor, input: Row) {
    if (!staff.has(who.role)) throw new AttendanceError('FORBIDDEN',403);
    if (!durable()) {
      const data=normalize(input); await memoryScope(org,who,data);
      if (db.getAttendanceSessions(org).some(s=>s.classroomId===data.classroomId && s.courseId===data.courseId && s.date===data.date && (s.periodNumber ?? 1)===data.periodNumber)) throw new AttendanceError('SESSION_EXISTS',409);
      return academicPersistence.createAttendanceSession({ ...data,organizationId:org,status:'OPEN',openedBy:who.id });
    }
    return withTenantClient(org,async client=>{ await assertActor(client,org,who); const row=await create(client,org,who,input); return (await detail(client,org,who,row)).session; });
  },
  async detail(org: string, who: AttendanceActor, sessionId: string) {
    identifier(sessionId,true);
    if (!durable()) { const row=db.getAttendanceSessionById(sessionId,org); if (!row) throw new AttendanceError('NOT_FOUND',404); return memoryDetail(org,who,row); }
    return withTenantClient(org,async client=>{ await assertActor(client,org,who); return detail(client,org,who,await sessionRow(client,org,sessionId)); });
  },
  async sessions(org: string, who: AttendanceActor, input: Row) {
    const query=filters(input,true);
    if (!durable()) {
      const result: AttendanceSession[]=[];
      for (const row of filter(db.getAttendanceSessions(org),query)) { try { result.push((await memoryDetail(org,who,row)).session); } catch (error) { if (!(error instanceof AttendanceError)) throw error; } }
      return result;
    }
    return withTenantClient(org,async client=>{
      await assertActor(client,org,who); const rows=(await client.query('SELECT * FROM attendance_sessions WHERE organization_id=$1 ORDER BY date DESC,period_number,id',[org])).rows;
      const result: AttendanceSession[]=[];
      for (const row of rows) { if (!filter([session(row,[],0)],query).length) continue; try { result.push((await detail(client,org,who,row)).session); } catch (error) { if (!(error instanceof AttendanceError)) throw error; } }
      return result;
    });
  },
  async complete(org: string, who: AttendanceActor, sessionId: string, input: unknown) {
    identifier(sessionId,true); const submitted=entries(input);
    if (!staff.has(who.role)) throw new AttendanceError('FORBIDDEN',403);
    if (!durable()) {
      const item=db.getAttendanceSessionById(sessionId,org); if (!item) throw new AttendanceError('NOT_FOUND',404); await memoryScope(org,who,item);
      if (item.status!=='OPEN') {
        const saved = db.getAttendanceRecords(org, { sessionId });
        if (item.status === 'COMPLETED' && isMatchingRollCallReplay(saved, submitted)) return saved;
        throw new AttendanceError('SESSION_NOT_OPEN',409);
      }
      const roster=(await memoryDetail(org,who,item)).roster;
      if (submitted.some(r=>!roster.some(s=>s.studentId===r.studentId))) throw new AttendanceError('INELIGIBLE_STUDENT');
      if (submitted.length!==roster.length) throw new AttendanceError('INCOMPLETE_ROSTER');
      const saved=await academicPersistence.recordAttendanceBatch(org,submitted.map(r=>({ ...r,organizationId:org,sessionId,courseId:item.courseId,classroomId:item.classroomId,date:item.date,recordedBy:who.id })),sessionId);
      await academicPersistence.updateAttendanceSession(sessionId,org,{ status:'COMPLETED' }); return saved;
    }
    return withTenantClient(org,async client=>{ await assertActor(client,org,who); return complete(client,org,who,await sessionRow(client,org,sessionId),submitted); });
  },
  async delete(org: string, who: AttendanceActor, sessionId: string) {
    identifier(sessionId,true); if (!staff.has(who.role)) throw new AttendanceError('FORBIDDEN',403);
    if (!durable()) {
      const item=db.getAttendanceSessionById(sessionId,org); if (!item) throw new AttendanceError('NOT_FOUND',404); await memoryScope(org,who,item);
      if (item.status!=='OPEN' || db.getAttendanceRecords(org,{sessionId}).length) throw new AttendanceError('SESSION_NOT_EMPTY_OPEN',409);
      await academicPersistence.deleteAttendanceSession(sessionId,org); return;
    }
    return withTenantClient(org,async client=>{
      await assertActor(client,org,who); const initial=await sessionRow(client,org,sessionId); await context(client,org,initial,who); await requireSessionSchema(client);
      const row=await sessionRow(client,org,sessionId,true);
      if (row.status!=='OPEN' || (await recordRows(client,org,sessionId)).length) throw new AttendanceError('SESSION_NOT_EMPTY_OPEN',409);
      await client.query('DELETE FROM attendance_sessions WHERE id=$1 AND organization_id=$2',[sessionId,org]); await audit(client,org,who,'DELETE_ATTENDANCE_SESSION',sessionId,{});
    });
  },
  async records(org: string, who: AttendanceActor, input: Row = {}) {
    const query=filters(input);
    if (!durable()) return filter(await memoryRecords(org,who),query);
    return withTenantClient(org,async client=>{ await assertActor(client,org,who); return filter((await scopedRecords(client,org,who,await recordRows(client,org))).map(record),query); });
  },
  async summary(org: string, who: AttendanceActor, studentId?: string) {
    if (studentId) identifier(studentId,true);
    if (who.role==='STUDENT' && studentId && who.id!==studentId) throw new AttendanceError('FORBIDDEN',403);
    let records: AttendanceRecord[];
    if (durable()) records=await withTenantClient(org,async client=>{
      await assertActor(client,org,who);
      const visible=await scopedRecords(client,org,who,await recordRows(client,org));
      if (studentId) {
        const target=await client.query("SELECT classroom_id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2 AND role='STUDENT'",[org,studentId]);
        if (!target.rows[0]) throw new AttendanceError('NOT_FOUND',404);
        if (who.role==='PARENT' && !(await children(client,org,who,true)).has(studentId)) throw new AttendanceError('FORBIDDEN',403);
        if (who.role==='TEACHER' && !visible.some(r=>r.student_id===studentId)) {
          await context(client,org,{classroom_id:target.rows[0].classroom_id,date:date(undefined)},who);
        }
      }
      return visible.filter(r=>!studentId || r.student_id===studentId).map(record);
    });
    else {
      if (who.role==='PARENT' && studentId && !memoryChildren(org,who,true).has(studentId)) throw new AttendanceError('FORBIDDEN',403);
      records=filter(await memoryRecords(org,who),studentId?{studentId}:{});
    }
    const counts=stats(records), lateCredit=studentId?counts.lateCount:counts.lateCount*0.8;
    return { studentId,totalDays:records.length,total:records.length,presentDays:counts.presentCount,present:counts.presentCount,
      absentDays:counts.absentCount,absent:counts.absentCount,lateDays:counts.lateCount,late:counts.lateCount,excusedDays:counts.excusedCount,excused:counts.excusedCount,
      attendanceRate:records.length?Math.round((counts.presentCount+lateCredit+counts.excusedCount)/records.length*100):(studentId?null:100),records };
  },

  async direct(org: string, who: AttendanceActor, input: Row) {
    if (!staff.has(who.role)) throw new AttendanceError('FORBIDDEN',403);
    const submitted=entries(input.records);
    if (!durable()) {
      if (input.sessionId!==undefined) return this.complete(org,who,identifier(input.sessionId,true)!,submitted);
      const data=normalize(input), existing=db.getAttendanceSessions(org).find(s=>s.classroomId===data.classroomId && s.courseId===data.courseId && s.date===data.date && (s.periodNumber ?? 1)===data.periodNumber);
      const item=existing ?? await this.create(org,who,input); return this.complete(org,who,item.id,submitted);
    }
    return withTenantClient(org,async client=>{
      await assertActor(client,org,who);
      const row=input.sessionId===undefined?await create(client,org,who,input,true):await sessionRow(client,org,identifier(input.sessionId,true)!);
      for (const [key,column] of [['classroomId','classroom_id'],['courseId','course_id'],['date','date']] as const) if (input[key]!==undefined && input[key]!== (column==='date'?day(row.date):row[column])) throw new AttendanceError('SESSION_REFERENCE_MISMATCH');
      return complete(client,org,who,row,submitted);
    });
  },
};
