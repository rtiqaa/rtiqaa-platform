import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTenantClient } from '../../src/db/postgres.ts';
import type {
  Assessment, AssessmentGrade, AssessmentStatus, Course, GradebookMatrix,
  GradebookMatrixRow, GradebookMatrixStudentScore, StudentAcademicPerformanceSummary,
  StudentAssessmentItem, StudentCoursePerformance,
} from './types.ts';

import { assertQuizAssessmentMutation, getQuizMetadata } from './quiz/integrity.ts';
import { getQuizSchemaState } from './quiz/schema.ts';
import type { QuizContext, QuizCourseContext } from './quiz/types.ts';

type Query = PoolClient;
type Row = Record<string, any>;
export interface GradebookActor { id: string; email: string; role: string }
export interface AssessmentFilters { courseId?: string; classroomId?: string; termId?: string; category?: string; status?: string }

export class GradebookPersistenceError extends Error {
  constructor(public readonly code: string, public readonly httpStatus = 400) {
    super(code);
    this.name = 'GradebookPersistenceError';
  }
}

export function getGradebookPersistenceError(error: unknown): GradebookPersistenceError | undefined {
  if (error instanceof GradebookPersistenceError) return error;
  const pg = error as { code?: string; constraint?: string } | undefined;
  if (pg?.code === '23505' && pg.constraint === 'uq_assessments_course_title') return new GradebookPersistenceError('ASSESSMENT_EXISTS', 409);
  if (pg?.code === '23503') return new GradebookPersistenceError('INVALID_ASSESSMENT_REFERENCE');
  if (['22007', '22008'].includes(pg?.code ?? '')) return new GradebookPersistenceError('INVALID_DATE');
  if (pg?.code === '22003') return new GradebookPersistenceError('INVALID_SCORE');
  if (pg?.code === '40001') return new GradebookPersistenceError('GRADEBOOK_CHANGED', 409);
  return undefined;
}

const staff = new Set(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']);
const admins = new Set(['ORG_ADMIN', 'SUPER_ADMIN']);
const visible = new Set(['PUBLISHED', 'CLOSED']);
const statuses = new Set(['DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED']);
const fields = new Set(['title', 'courseId', 'subjectId', 'classroomId', 'termId', 'academicYearId', 'description', 'category', 'maxScore', 'weightPercentage', 'dueDate', 'assessmentDate', 'status']);
const iso = (value: any): string | undefined => value == null ? undefined : value instanceof Date ? value.toISOString() : String(value);
const date = (value: any): string | undefined => iso(value)?.slice(0, 10);
const round = (value: number, precision = 1) => Number(value.toFixed(precision));
const percent = (earned: number, max: number, precision = 1) => max > 0 ? round(earned / max * 100, precision) : 0;

function letter(value: number): string {
  if (value >= 95) return 'A+';
  if (value >= 90) return 'A';
  if (value >= 85) return 'B+';
  if (value >= 80) return 'B';
  if (value >= 75) return 'C+';
  if (value >= 70) return 'C';
  if (value >= 60) return 'D';
  return value > 0 ? 'F' : 'N/A';
}

function object(input: unknown): Row {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new GradebookPersistenceError('INVALID_ASSESSMENT');
  const result = input as Row;
  if (Object.keys(result).some((key) => !fields.has(key))) throw new GradebookPersistenceError('INVALID_ASSESSMENT_FIELD');
  return result;
}

function numeric(value: unknown, min: number, max: number, code: string): number {
  const decimals = (number: number) => {
    const [coefficient, exponent = '0'] = String(number).toLowerCase().split('e');
    return Math.max(0, (coefficient.split('.')[1]?.length ?? 0) - Number(exponent));
  };
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || decimals(value) > 2) {
    throw new GradebookPersistenceError(code);
  }
  return value;
}

function text(value: unknown, required: boolean, max?: number): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) throw new GradebookPersistenceError('MISSING_FIELDS');
    return undefined;
  }
  if (typeof value !== 'string' || (max && value.trim().length > max) || (required && !value.trim())) throw new GradebookPersistenceError('INVALID_ASSESSMENT');
  return value.trim() || undefined;
}

function validDate(value: unknown, dateOnly = false): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new GradebookPersistenceError('INVALID_DATE');
  if (dateOnly && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value)) throw new GradebookPersistenceError('INVALID_DATE');
  return dateOnly ? value : new Date(value).toISOString();
}

function assessment(row: Row): Assessment {
  return {
    id: row.id, organizationId: row.organization_id, courseId: row.course_id,
    courseTitle: row.course_title, subjectId: row.subject_id ?? undefined, subjectName: row.subject_name,
    classroomId: row.classroom_id ?? undefined, classroomName: row.classroom_name,
    termId: row.term_id ?? undefined, termName: row.term_name, academicYearId: row.academic_year_id ?? undefined,
    title: row.title, description: row.description ?? undefined, category: row.category,
    maxScore: Number(row.max_score), weightPercentage: Number(row.weight_percentage),
    dueDate: iso(row.due_date), assessmentDate: date(row.assessment_date), status: row.status,
    createdBy: row.created_by ?? undefined, createdByName: row.created_by_name,
    createdAt: iso(row.created_at)!, updatedAt: iso(row.updated_at)!,
  };
}

function course(row: Row): Course {
  return {
    id: row.id, organizationId: row.organization_id, title: row.title, description: row.description ?? undefined,
    subjectId: row.subject_id, subjectName: row.subject_name, classroomId: row.classroom_id,
    classroomName: row.classroom_name, termId: row.term_id, teacherId: row.teacher_id,
    teacherName: row.teacher_name, createdAt: iso(row.created_at),
  };
}

function grade(row: Row, item: Assessment): AssessmentGrade {
  const score = Number(row.score);
  return {
    id: row.id, organizationId: row.organization_id, assessmentId: row.assessment_id,
    assessmentTitle: item.title, assessmentCategory: item.category, studentId: row.student_id,
    studentName: row.student_name, studentIdNumber: row.student_id_number ?? undefined,
    score, maxScore: item.maxScore, percentage: percent(score, item.maxScore, 2),
    feedback: row.feedback ?? undefined, gradedBy: row.graded_by ?? undefined,
    gradedByName: row.graded_by_name, gradedAt: iso(row.graded_at)!, updatedAt: iso(row.updated_at)!,
  };
}

/** Durable contextual membership, never users.organization_id/role/classroom_id, is authoritative. */
async function assertActor(client: Query, orgId: string, actor: GradebookActor, lock = true): Promise<void> {
  if (![...staff, 'STUDENT', 'PARENT'].includes(actor.role)) throw new GradebookPersistenceError('FORBIDDEN', 403);
  // The identity schema stores the platform admin role in users.role; auth permits it to select any active school.
  if (actor.role === 'SUPER_ADMIN') {
    const global = await client.query(`SELECT u.id FROM users u JOIN organizations o ON o.id=$2
      WHERE u.id=$1 AND u.role='SUPER_ADMIN' AND u.is_active=TRUE AND o.is_active=TRUE${lock ? ' FOR SHARE OF u,o' : ''}`, [actor.id, orgId]);
    if (!global.rows[0]) throw new GradebookPersistenceError('FORBIDDEN', 403);
    return;
  }
  const result = await client.query(`SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id
    JOIN organizations o ON o.id=m.organization_id AND o.is_active=TRUE
    WHERE u.id=$1 AND m.organization_id=$2 AND m.role=$3 AND m.status='ACTIVE' AND u.is_active=TRUE${lock ? ' FOR SHARE OF u,m,o' : ''}`, [actor.id, orgId, actor.role]);
  if (!result.rows[0]) throw new GradebookPersistenceError('FORBIDDEN', 403);
}

async function getCourse(client: Query, id: string, orgId: string): Promise<Row> {
  const result = await client.query(`SELECT c.*,t.academic_year_id,t.name AS term_name,s.name AS subject_name,s.code AS subject_code,
    cl.name AS classroom_name,u.full_name AS teacher_name
    FROM courses c JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
    JOIN academic_years y ON y.id=t.academic_year_id AND y.organization_id=c.organization_id
    JOIN subjects s ON s.id=c.subject_id AND s.organization_id=c.organization_id
    JOIN classrooms cl ON cl.id=c.classroom_id AND cl.organization_id=c.organization_id
    LEFT JOIN users u ON u.id=c.teacher_id
    WHERE c.id=$1 AND c.organization_id=$2 FOR SHARE OF c,t,y,s,cl`, [id, orgId]);
  if (!result.rows[0]) throw new GradebookPersistenceError('COURSE_NOT_FOUND', 404);
  return result.rows[0];
}

async function teaches(client: Query, orgId: string, actor: GradebookActor, c: Row): Promise<boolean> {
  if (admins.has(actor.role)) return true;
  if (actor.role !== 'TEACHER') return false;
  if (c.teacher_id === actor.id) return true;
  const result = await client.query(`SELECT id FROM teacher_assignments WHERE organization_id=$1 AND teacher_id=$2
    AND (course_id=$3 OR course_id IS NULL) AND subject_id=$4 AND classroom_id=$5 AND academic_year_id=$6 AND status='ACTIVE' FOR SHARE`,
  [orgId, actor.id, c.id, c.subject_id, c.classroom_id, c.academic_year_id]);
  return result.rows.length > 0;
}

async function assertTeacher(client: Query, orgId: string, actor: GradebookActor, c: Row): Promise<void> {
  if (!await teaches(client, orgId, actor, c)) throw new GradebookPersistenceError('FORBIDDEN', 403);
}

/** Same user/member -> SIS -> enrollment order used by lifecycle, held until batch and audit commit. */
async function studentEvidence(client: Query, orgId: string, studentId: string, c: Row, lock = false): Promise<{exists:boolean;globalActive:boolean;activeMembership:boolean;eligible:boolean}> {
  const identity = await client.query(`SELECT u.is_active,m.status,m.role FROM users u
    JOIN organization_memberships m ON m.user_id=u.id WHERE u.id=$1 AND m.organization_id=$2${lock ? ' FOR UPDATE OF u,m' : ''}`, [studentId, orgId]);
  const member = identity.rows[0];
  const result = {exists:!!member,globalActive:!!member?.is_active,activeMembership:member?.role==='STUDENT' && member?.status==='ACTIVE',eligible:false};
  if (!result.globalActive || !result.activeMembership) return result;
  const records = await client.query(`SELECT status FROM student_records WHERE organization_id=$1 AND student_id=$2${lock ? ' FOR UPDATE' : ''}`, [orgId, studentId]);
  if (!['ACTIVE', 'PROBATION'].includes(records.rows[0]?.status)) return result;
  const enrollments = await client.query(`SELECT id FROM student_enrollments WHERE organization_id=$1 AND student_id=$2
    AND classroom_id=$3 AND academic_year_id=$4 AND status='ACTIVE'${lock ? ' FOR UPDATE' : ''}`, [orgId, studentId, c.classroom_id, c.academic_year_id]);
  result.eligible = enrollments.rows.length === 1;
  return result;
}
async function eligible(client: Query, orgId: string, studentId: string, c: Row, lock = false): Promise<boolean> {
  return (await studentEvidence(client,orgId,studentId,c,lock)).eligible;
}

async function parentStudents(client: Query, orgId: string, parentId: string, includeHistory = false): Promise<string[]> {
  const links = await client.query(`SELECT p.student_id FROM parent_student_links p
    JOIN organization_memberships pm ON pm.user_id=p.parent_id AND pm.organization_id=p.organization_id
      AND pm.role='PARENT' AND pm.status='ACTIVE'
    JOIN organization_memberships m ON m.user_id=p.student_id AND m.organization_id=p.organization_id
      AND m.role='STUDENT' AND m.status=ANY($3::varchar[])
    WHERE p.organization_id=$1 AND p.parent_id=$2`, [orgId, parentId, includeHistory ? ['ACTIVE', 'SUSPENDED'] : ['ACTIVE']]);
  return links.rows.map((row) => row.student_id);
}

async function canRead(client: Query, orgId: string, actor: GradebookActor, item: Assessment, c: Row): Promise<boolean> {
  if (staff.has(actor.role)) return teaches(client, orgId, actor, c);
  if (!visible.has(item.status) || !matchesStoredReferences(item,c)) return false;
  if (actor.role === 'STUDENT') return eligible(client, orgId, actor.id, c);
  if (actor.role === 'PARENT') {
    for (const id of await parentStudents(client, orgId, actor.id)) if (await eligible(client, orgId, id, c)) return true;
  }
  return false;
}

async function getAssessmentRow(client: Query, id: string, orgId: string, lock: false | 'UPDATE' | 'SHARE' = false): Promise<Assessment> {
  const result = await client.query(`SELECT a.*,c.title AS course_title,s.name AS subject_name,cl.name AS classroom_name,
    t.name AS term_name,u.full_name AS created_by_name FROM assessments a
    JOIN courses c ON c.id=a.course_id AND c.organization_id=a.organization_id
    LEFT JOIN subjects s ON s.id=a.subject_id AND s.organization_id=a.organization_id
    LEFT JOIN classrooms cl ON cl.id=a.classroom_id AND cl.organization_id=a.organization_id
    LEFT JOIN terms t ON t.id=a.term_id AND t.organization_id=a.organization_id
    LEFT JOIN users u ON u.id=a.created_by WHERE a.id=$1 AND a.organization_id=$2${lock ? ` FOR ${lock} OF a` : ''}`, [id, orgId]);
  if (!result.rows[0]) throw new GradebookPersistenceError('ASSESSMENT_NOT_FOUND', 404);
  return assessment(result.rows[0]);
}

function assertReferences(input: Row, c: Row): void {
  const expected: Record<string, string> = { courseId: c.id, subjectId: c.subject_id, classroomId: c.classroom_id, termId: c.term_id, academicYearId: c.academic_year_id };
  for (const [key, value] of Object.entries(expected)) {
    if (input[key] !== undefined && input[key] !== value) throw new GradebookPersistenceError('INVALID_ASSESSMENT_REFERENCE');
  }
}

function assertStoredReferences(item: Pick<Assessment, 'courseId' | 'subjectId' | 'classroomId' | 'termId' | 'academicYearId'>, c: Row): void {
  try { assertReferences(item, c); }
  catch { throw new GradebookPersistenceError('ASSESSMENT_REFERENCE_CHANGED', 409); }
}

function matchesStoredReferences(item: Pick<Assessment, 'courseId' | 'subjectId' | 'classroomId' | 'termId' | 'academicYearId'>, c: Row): boolean {
  try { assertReferences(item,c); return true; }
  catch { return false; }
}

/** Course deletes cascade assessments, so every assessment writer follows course -> assessment lock order. */
async function lockAssessment(client: Query, id: string, orgId: string, mode: 'UPDATE' | 'SHARE' = 'UPDATE'): Promise<{ item: Assessment; c: Row }> {
  const initial = await getAssessmentRow(client, id, orgId);
  const c = await getCourse(client, initial.courseId, orgId);
  const item = await getAssessmentRow(client, id, orgId, mode);
  if (item.courseId !== c.id) throw new GradebookPersistenceError('ASSESSMENT_CHANGED', 409);
  return { item, c };
}

/** Quiz operations share the existing policy and one active transaction/client. */
export async function lockQuizAssessmentContext(client:PoolClient,orgId:string,actor:GradebookActor,assessmentId:string,access:'STAFF'|'STUDENT'):Promise<QuizContext> {
  if(access==='STAFF' && !staff.has(actor.role) || access==='STUDENT' && actor.role!=='STUDENT') throw new GradebookPersistenceError('FORBIDDEN',403);
  // Student identity is checked without locks until academic parents/assessment are acquired.
  await assertActor(client,orgId,actor,access==='STAFF');
  const {item,c}=await lockAssessment(client,assessmentId,orgId);
  if(access==='STAFF') await assertTeacher(client,orgId,actor,c);
  else await assertActor(client,orgId,actor,false);
  assertStoredReferences(item,c);
  return {organizationId:orgId,assessment:item,actor,course:{id:c.id,organizationId:orgId,subjectId:c.subject_id,classroomId:c.classroom_id,termId:c.term_id,academicYearId:c.academic_year_id,teacherId:c.teacher_id}};
}
export async function lockQuizStudentEvidence(client:PoolClient,orgId:string,studentId:string,c:QuizCourseContext):Promise<{exists:boolean;globalActive:boolean;activeMembership:boolean;eligible:boolean}> {
  if(c.organizationId!==orgId) throw new GradebookPersistenceError('FORBIDDEN',403);
  return studentEvidence(client,orgId,studentId,{classroom_id:c.classroomId,academic_year_id:c.academicYearId},true);
}
async function quizViews(client:PoolClient,orgId:string,items:Assessment[]):Promise<Assessment[]> {
  const metadata=await getQuizMetadata(client,orgId,items.map(item=>item.id));
  for(const item of items) {const entry=metadata.get(item.id);if(entry) item.onlineQuiz=entry;}
  return items;
}

async function withTenantRead<T>(orgId: string, callback: (client: Query) => Promise<T>): Promise<T> {
  return withTenantClient(orgId, callback);
}

function normalized(input: Row, c: Row, previous?: Assessment): Assessment {
  assertReferences(input, c);
  const choose = (key: string, fallback: unknown) => input[key] === undefined ? fallback : input[key];
  const status = choose('status', previous?.status ?? 'PUBLISHED');
  if (typeof status !== 'string' || !statuses.has(status)) throw new GradebookPersistenceError('INVALID_ASSESSMENT_STATUS');
  const maxScore = numeric(choose('maxScore', previous?.maxScore ?? 100), 0, 9999.99, 'INVALID_MAX_SCORE');
  if (maxScore === 0) throw new GradebookPersistenceError('INVALID_MAX_SCORE');
  return {
    id: previous?.id ?? `assessment_${randomUUID().replaceAll('-', '')}`, organizationId: c.organization_id,
    courseId: c.id, subjectId: c.subject_id, classroomId: c.classroom_id, termId: c.term_id, academicYearId: c.academic_year_id,
    title: text(choose('title', previous?.title), true, 255)!, description: text(choose('description', previous?.description), false),
    category: text(choose('category', previous?.category ?? 'HOMEWORK'), true, 64)!, maxScore,
    weightPercentage: numeric(choose('weightPercentage', previous?.weightPercentage ?? 100), 0, 100, 'INVALID_WEIGHT'),
    dueDate: validDate(choose('dueDate', previous?.dueDate)), assessmentDate: validDate(choose('assessmentDate', previous?.assessmentDate), true),
    status: status as AssessmentStatus, createdBy: previous?.createdBy, createdAt: previous?.createdAt ?? '', updatedAt: '',
  };
}

async function audit(client: Query, orgId: string, actor: GradebookActor, action: string, id: string, details: Row): Promise<void> {
  await client.query(`INSERT INTO audit_logs(id,organization_id,user_id,user_email,action,resource_type,resource_id,details,timestamp)
    VALUES($1,$2,$3,$4,$5,'Assessment',$6,$7::jsonb,clock_timestamp())`, [`audit_${randomUUID().replaceAll('-', '')}`, orgId, actor.id, actor.email, action, id, JSON.stringify(details)]);
}

async function roster(client: Query, orgId: string, c: Row): Promise<Row[]> {
  const result = await client.query(`SELECT u.id,u.full_name,m.student_id_number FROM users u
    JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=$1 AND m.role='STUDENT' AND m.status='ACTIVE'
    JOIN student_records r ON r.student_id=u.id AND r.organization_id=m.organization_id AND r.status IN ('ACTIVE','PROBATION')
    JOIN student_enrollments e ON e.student_id=u.id AND e.organization_id=m.organization_id AND e.status='ACTIVE'
      AND e.classroom_id=$2 AND e.academic_year_id=$3
    WHERE u.is_active=TRUE ORDER BY u.full_name,u.id`, [orgId, c.classroom_id, c.academic_year_id]);
  return result.rows;
}

async function allGrades(client: Query, orgId: string, item: Assessment): Promise<AssessmentGrade[]> {
  const result = await client.query(`SELECT g.*,u.full_name AS student_name,m.student_id_number,grader.full_name AS graded_by_name
    FROM assessment_grades g JOIN users u ON u.id=g.student_id
    JOIN organization_memberships m ON m.user_id=g.student_id AND m.organization_id=g.organization_id AND m.role='STUDENT'
    LEFT JOIN users grader ON grader.id=g.graded_by WHERE g.organization_id=$1 AND g.assessment_id=$2 ORDER BY g.student_id`, [orgId, item.id]);
  return result.rows.map((row) => grade(row, item));
}

interface EvaluationItem { id: string; title: string; category: string; maxScore: number; weightPercentage: number; dueDate?: string; isAssignment: boolean; matchesCourse: boolean }
async function evaluations(client: Query, orgId: string, c: Row): Promise<EvaluationItem[]> {
  // Grade writers lock the assessment first. Holding these item locks keeps maxScore/status stable until scores are read.
  const assessments = await client.query(`SELECT id,title,category,max_score,weight_percentage,due_date,
    course_id,subject_id,classroom_id,term_id,academic_year_id,FALSE AS is_assignment
    FROM assessments WHERE organization_id=$1 AND course_id=$2 AND status IN ('PUBLISHED','CLOSED') ORDER BY id FOR SHARE`, [orgId, c.id]);
  const assignments = await client.query(`SELECT id,title,'ASSIGNMENT' AS category,max_score,0 AS weight_percentage,due_date,TRUE AS is_assignment
    FROM assignments WHERE organization_id=$1 AND course_id=$2 ORDER BY id FOR SHARE`, [orgId, c.id]);
  return [...assessments.rows,...assignments.rows].map((row) => ({ id: row.id, title: row.title, category: row.category,
    maxScore: Number(row.max_score), weightPercentage: Number(row.weight_percentage), dueDate: iso(row.due_date), isAssignment: row.is_assignment,
    matchesCourse:row.is_assignment || matchesStoredReferences({ courseId:row.course_id,subjectId:row.subject_id ?? undefined,
      classroomId:row.classroom_id ?? undefined,termId:row.term_id ?? undefined,academicYearId:row.academic_year_id ?? undefined },c) }))
    .sort((a,b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.id.localeCompare(b.id));
}

async function evaluationScores(client: Query, orgId: string, courseId: string): Promise<Map<string, Row>> {
  const result = await client.query(`SELECT g.assessment_id AS item_id,g.student_id,g.score,g.feedback,g.graded_at FROM assessment_grades g
    JOIN assessments a ON a.id=g.assessment_id AND a.organization_id=g.organization_id
    WHERE g.organization_id=$1 AND a.course_id=$2 AND a.status IN ('PUBLISHED','CLOSED')
    UNION ALL SELECT s.assignment_id AS item_id,s.student_id,s.score,s.teacher_feedback AS feedback,COALESCE(s.graded_at,s.submitted_at) AS graded_at
    FROM submissions s JOIN assignments a ON a.id=s.assignment_id AND a.organization_id=s.organization_id
    WHERE s.organization_id=$1 AND a.course_id=$2 AND s.score IS NOT NULL`, [orgId, courseId]);
  return new Map(result.rows.map((row) => [`${row.student_id}:${row.item_id}`, row]));
}

export const gradebookPersistence = {
  async getAssessments(orgId: string, actor: GradebookActor, filters: AssessmentFilters = {}): Promise<Assessment[]> {
    return withTenantRead(orgId, async (client) => {
      await assertActor(client, orgId, actor, false);
      const values: string[] = [orgId];
      let where = 'organization_id=$1';
      for (const [key, column] of Object.entries({ courseId: 'course_id', classroomId: 'classroom_id', termId: 'term_id', category: 'category', status: 'status' })) {
        const value = filters[key as keyof AssessmentFilters];
        if (value) { values.push(value); where += ` AND ${column}=$${values.length}`; }
      }
      const result = await client.query(`SELECT id FROM assessments WHERE ${where} ORDER BY created_at DESC,id`, values);
      const output: Assessment[] = [];
      for (const row of result.rows) {
        const item = await getAssessmentRow(client, row.id, orgId);
        const c = await getCourse(client, item.courseId, orgId);
        if (await canRead(client, orgId, actor, item, c)) output.push(item);
      }
      return quizViews(client,orgId,output);
    });
  },

  async getAssessment(id: string, orgId: string, actor: GradebookActor): Promise<Assessment> {
    return withTenantRead(orgId, async (client) => {
      await assertActor(client, orgId, actor, false);
      const item = await getAssessmentRow(client, id, orgId);
      const c = await getCourse(client, item.courseId, orgId);
      assertStoredReferences(item,c);
      if (!await canRead(client, orgId, actor, item, c)) throw new GradebookPersistenceError('FORBIDDEN', 403);
      return (await quizViews(client,orgId,[item]))[0];
    });
  },

  async createAssessment(orgId: string, actor: GradebookActor, input: unknown): Promise<Assessment> {
    return withTenantClient(orgId, async (client) => {
      await assertActor(client, orgId, actor);
      const patch = object(input);
      const c = await getCourse(client, text(patch.courseId, true, 64)!, orgId);
      await assertTeacher(client, orgId, actor, c);
      const item = normalized(patch, c);
      await client.query(`INSERT INTO assessments(id,organization_id,course_id,subject_id,classroom_id,term_id,academic_year_id,
        title,description,category,max_score,weight_percentage,due_date,assessment_date,status,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [item.id,orgId,item.courseId,item.subjectId,item.classroomId,item.termId,item.academicYearId,item.title,item.description ?? null,item.category,item.maxScore,item.weightPercentage,item.dueDate ?? null,item.assessmentDate ?? null,item.status,actor.id]);
      const saved = await getAssessmentRow(client, item.id, orgId);
      await audit(client, orgId, actor, 'CREATE_ASSESSMENT', item.id, { after: saved });
      return saved;
    });
  },

  async updateAssessment(id: string, orgId: string, actor: GradebookActor, input: unknown): Promise<Assessment> {
    return withTenantClient(orgId, async (client) => {
      await assertActor(client, orgId, actor);
      const patch = object(input);
      if (!Object.keys(patch).length) throw new GradebookPersistenceError('NO_UPDATES');
      const { item: previous, c: oldCourse } = await lockAssessment(client, id, orgId);
      await assertTeacher(client, orgId, actor, oldCourse);
      await assertQuizAssessmentMutation(client,orgId,id,{kind:'PATCH',patch});
      if (previous.status === 'CLOSED' || previous.status === 'ARCHIVED') {
        if (!['DRAFT','PUBLISHED'].includes(patch.status)) throw new GradebookPersistenceError('ASSESSMENT_CLOSED', 409);
        if (!admins.has(actor.role)) throw new GradebookPersistenceError('FORBIDDEN', 403);
        if (Object.keys(patch).some((key) => key !== 'status')) throw new GradebookPersistenceError('ASSESSMENT_CLOSED', 409);
      }
      // Retargeting an existing assessment is not part of the grading workflow; recreate an ungraded item instead.
      if (patch.courseId !== undefined && patch.courseId !== previous.courseId) throw new GradebookPersistenceError('ASSESSMENT_COURSE_IMMUTABLE', 409);
      const c = oldCourse;
      const item = normalized(patch, c, previous);
      const grades = await client.query('SELECT id FROM assessment_grades WHERE organization_id=$1 AND assessment_id=$2 LIMIT 1', [orgId, id]);
      const effectivePrevious = { ...previous,subjectId:previous.subjectId ?? c.subject_id,classroomId:previous.classroomId ?? c.classroom_id,
        termId:previous.termId ?? c.term_id,academicYearId:previous.academicYearId ?? c.academic_year_id };
      if (grades.rows.length && ['courseId','subjectId','classroomId','termId','academicYearId','maxScore'].some((key) => item[key as keyof Assessment] !== effectivePrevious[key as keyof Assessment])) {
        throw new GradebookPersistenceError('ASSESSMENT_HAS_GRADES', 409);
      }
      await client.query(`UPDATE assessments SET course_id=$3,subject_id=$4,classroom_id=$5,term_id=$6,academic_year_id=$7,
        title=$8,description=$9,category=$10,max_score=$11,weight_percentage=$12,due_date=$13,assessment_date=$14,status=$15,
        updated_at=clock_timestamp() WHERE id=$1 AND organization_id=$2`,
      [id,orgId,item.courseId,item.subjectId,item.classroomId,item.termId,item.academicYearId,item.title,item.description ?? null,item.category,item.maxScore,item.weightPercentage,item.dueDate ?? null,item.assessmentDate ?? null,item.status]);
      const saved = await getAssessmentRow(client, id, orgId);
      await audit(client, orgId, actor, 'UPDATE_ASSESSMENT', id, { before: previous, after: saved });
      return saved;
    });
  },

  async deleteAssessment(id: string, orgId: string, actor: GradebookActor): Promise<void> {
    return withTenantClient(orgId, async (client) => {
      await assertActor(client, orgId, actor);
      const { item: previous, c } = await lockAssessment(client, id, orgId);
      await assertTeacher(client, orgId, actor, c);
      await assertQuizAssessmentMutation(client,orgId,id,{kind:'DELETE'});
      if (previous.status === 'CLOSED' || previous.status === 'ARCHIVED') throw new GradebookPersistenceError('ASSESSMENT_CLOSED', 409);
      const grades = await client.query('SELECT 1 FROM assessment_grades WHERE organization_id=$1 AND assessment_id=$2 LIMIT 1', [orgId, id]);
      if (grades.rows.length) throw new GradebookPersistenceError('ASSESSMENT_HAS_GRADES', 409);
      await client.query('DELETE FROM assessments WHERE id=$1 AND organization_id=$2', [id, orgId]);
      await audit(client, orgId, actor, 'DELETE_ASSESSMENT', id, { before: previous });
    });
  },

  async getAssessmentGrades(id: string, orgId: string, actor: GradebookActor) {
    return withTenantRead(orgId, async (client) => {
      await assertActor(client, orgId, actor, false);
      const { item, c } = await lockAssessment(client, id, orgId, 'SHARE');
      await assertTeacher(client, orgId, actor, c);
      assertStoredReferences(item, c);
      const students = await roster(client, orgId, c);
      const grades = new Map((await allGrades(client, orgId, item)).map((g) => [g.studentId, g]));
      await quizViews(client,orgId,[item]);
      return { assessment: item, roster: students.map((student) => {
        const g = grades.get(student.id);
        return { studentId: student.id, studentName: student.full_name, studentIdNumber: student.student_id_number ?? undefined,
          score: g?.score, percentage: g?.percentage, feedback: g?.feedback, gradedAt: g?.gradedAt, gradedByName: g?.gradedByName,
          status: g ? 'GRADED' : 'UNGRADED' };
      }) };
    });
  },

  async recordGrades(id: string, orgId: string, actor: GradebookActor, input: unknown): Promise<AssessmentGrade[]> {
    return withTenantClient(orgId, async (client) => {
      await assertActor(client, orgId, actor);
      const { item, c } = await lockAssessment(client, id, orgId);
      await assertTeacher(client, orgId, actor, c);
      assertStoredReferences(item, c);
      await assertQuizAssessmentMutation(client,orgId,id,{kind:'MANUAL_GRADES'});
      if (item.status === 'CLOSED') throw new GradebookPersistenceError('ASSESSMENT_CLOSED', 409);
      if (item.status !== 'PUBLISHED') throw new GradebookPersistenceError('ASSESSMENT_NOT_PUBLISHED', 409);
      // The legacy schema has no max_score CHECK; an invalid stored maximum cannot authorize a new score.
      numeric(item.maxScore, 0.01, 9999.99, 'INVALID_MAX_SCORE');
      if (!Array.isArray(input) || input.length === 0) throw new GradebookPersistenceError('NO_GRADES');
      const ids = new Set<string>();
      const prepared = input.map((entry: unknown) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new GradebookPersistenceError('INVALID_GRADE');
        const row = entry as Row;
        if (Object.keys(row).some((key) => !['studentId','score','feedback'].includes(key))) throw new GradebookPersistenceError('INVALID_GRADE');
        const studentId = text(row.studentId, true, 64)!;
        if (ids.has(studentId)) throw new GradebookPersistenceError('DUPLICATE_STUDENT');
        ids.add(studentId);
        return { studentId, score: numeric(row.score, 0, item.maxScore, 'INVALID_SCORE'), feedback: text(row.feedback, false), feedbackProvided: Object.hasOwn(row, 'feedback') };
      });
      for (const row of [...prepared].sort((a, b) => a.studentId < b.studentId ? -1 : a.studentId > b.studentId ? 1 : 0)) {
        if (!await eligible(client, orgId, row.studentId, c, true)) throw new GradebookPersistenceError('INELIGIBLE_STUDENT');
      }
      const before = (await allGrades(client, orgId, item)).filter((g) => ids.has(g.studentId));
      for (const row of prepared) {
        await client.query(`INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,feedback,graded_by,graded_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp(),clock_timestamp())
          ON CONFLICT (organization_id,assessment_id,student_id) DO UPDATE SET score=EXCLUDED.score,
          feedback=CASE WHEN $8::boolean THEN EXCLUDED.feedback ELSE assessment_grades.feedback END,
          graded_by=EXCLUDED.graded_by,graded_at=EXCLUDED.graded_at,updated_at=EXCLUDED.updated_at`,
        [`grade_${randomUUID().replaceAll('-', '')}`,orgId,id,row.studentId,row.score,row.feedback ?? null,actor.id,row.feedbackProvided]);
      }
      const saved = new Map((await allGrades(client, orgId, item)).map((g) => [g.studentId, g]));
      const after = prepared.map((row) => saved.get(row.studentId)!);
      await audit(client, orgId, actor, 'RECORD_ASSESSMENT_GRADES', id, { count: prepared.length, studentIds: prepared.map((row) => row.studentId),
        before:before.map(({ studentId,score,feedback,gradedBy,gradedAt }) => ({ studentId,score,feedback,gradedBy,gradedAt })),
        after:after.map(({ studentId,score,feedback,gradedBy,gradedAt }) => ({ studentId,score,feedback,gradedBy,gradedAt })) });
      return after;
    });
  },

  async getMatrix(courseId: string, orgId: string, actor: GradebookActor): Promise<GradebookMatrix & { matrix: Array<GradebookMatrixRow & { averagePercent: number }> }> {
    return withTenantRead(orgId, async (client) => {
      await assertActor(client, orgId, actor, false);
      const c = await getCourse(client, courseId, orgId);
      await assertTeacher(client, orgId, actor, c);
      const items = await evaluations(client, orgId, c);
      if (items.some((item) => !item.matchesCourse)) throw new GradebookPersistenceError('ASSESSMENT_REFERENCE_CHANGED',409);
      const scores = await evaluationScores(client, orgId, courseId);
      const students = await roster(client, orgId, c);
      let classEarned = 0, classMax = 0;
      const rows = students.map((student) => {
        let earned = 0, max = 0;
        const studentScores: Record<string, GradebookMatrixStudentScore> = {};
        for (const item of items) {
          const saved = scores.get(`${student.id}:${item.id}`);
          if (saved) {
            const score = Number(saved.score);
            earned += score; max += item.maxScore;
            studentScores[item.id] = { score, maxScore: item.maxScore, percentage: percent(score,item.maxScore,2), feedback: saved.feedback ?? undefined, gradedAt: iso(saved.graded_at), status: 'GRADED' };
          } else studentScores[item.id] = { maxScore: item.maxScore, status: 'PENDING' };
        }
        classEarned += earned; classMax += max;
        const percentage = percent(earned,max);
        return { studentId: student.id, studentName: student.full_name, studentIdNumber: student.student_id_number ?? undefined,
          classroomName: c.classroom_name, scores: studentScores, totalEarned: round(earned), totalMax: max,
          percentage, averagePercent: percentage, letterGrade: letter(percentage) };
      });
      return { course: course(c), assessments: items.map(({ matchesCourse: _matchesCourse, ...item }) => item), students: rows, matrix: rows, classAveragePercentage: percent(classEarned,classMax) };
    });
  },

  async getStudentPerformance(studentId: string, orgId: string, actor: GradebookActor): Promise<StudentAcademicPerformanceSummary & { breakdown: Array<StudentCoursePerformance & { earned: number; max: number; average: number }> }> {
    return withTenantRead(orgId, async (client) => {
      await assertActor(client, orgId, actor, false);
      if (actor.role === 'STUDENT' && actor.id !== studentId) throw new GradebookPersistenceError('FORBIDDEN', 403);
      // Suspended students retain recorded grades; current-work reads still require ACTIVE membership.
      if (actor.role === 'PARENT') {
        const linked = await parentStudents(client, orgId, actor.id, true);
        if (!studentId) {
          if (!linked.length) throw new GradebookPersistenceError('FORBIDDEN', 403);
          studentId = linked[0];
        } else if (studentId === actor.id || !linked.includes(studentId)) {
          throw new GradebookPersistenceError('FORBIDDEN', 403);
        }
      }
      const found = await client.query(`SELECT u.id,u.full_name,m.student_id_number,
        COALESCE((SELECT cl_e.name FROM student_enrollments e JOIN classrooms cl_e ON cl_e.id=e.classroom_id AND cl_e.organization_id=e.organization_id
          LEFT JOIN academic_years ay ON ay.id=e.academic_year_id AND ay.organization_id=e.organization_id
          WHERE e.organization_id=m.organization_id AND e.student_id=u.id AND e.status='ACTIVE'
          ORDER BY ay.is_current DESC NULLS LAST,e.id DESC LIMIT 1),cl.name) AS classroom_name FROM users u
        JOIN organization_memberships m ON m.user_id=u.id AND m.organization_id=$2 AND m.role='STUDENT' AND m.status IN ('ACTIVE','SUSPENDED')
        JOIN student_records r ON r.student_id=u.id AND r.organization_id=m.organization_id
        LEFT JOIN classrooms cl ON cl.id=m.classroom_id AND cl.organization_id=m.organization_id WHERE u.id=$1`, [studentId,orgId]);
      const student = found.rows[0];
      if (!student) throw new GradebookPersistenceError('STUDENT_NOT_FOUND', 404);
      const quizSchemaReady = (await getQuizSchemaState(client)) === 'READY';
      // Current enrolled courses plus tenant-bound recorded history; never all school courses for an unplaced student.
      const result = await client.query(`SELECT DISTINCT c.id FROM courses c JOIN terms t ON t.id=c.term_id AND t.organization_id=c.organization_id
        WHERE c.organization_id=$1 AND (
          EXISTS(SELECT 1 FROM student_enrollments e JOIN organization_memberships m ON m.user_id=e.student_id AND m.organization_id=e.organization_id
            JOIN student_records r ON r.student_id=e.student_id AND r.organization_id=e.organization_id JOIN users u ON u.id=e.student_id
            WHERE e.organization_id=c.organization_id AND e.student_id=$2 AND e.classroom_id=c.classroom_id AND e.academic_year_id=t.academic_year_id
            AND e.status='ACTIVE' AND m.role='STUDENT' AND m.status='ACTIVE' AND u.is_active=TRUE AND r.status IN ('ACTIVE','PROBATION'))
          OR EXISTS(SELECT 1 FROM assessments a JOIN assessment_grades g ON g.assessment_id=a.id AND g.organization_id=a.organization_id
            WHERE a.organization_id=c.organization_id AND a.course_id=c.id AND a.status IN ('PUBLISHED','CLOSED') AND g.student_id=$2)
          OR EXISTS(SELECT 1 FROM assignments a JOIN submissions s ON s.assignment_id=a.id AND s.organization_id=a.organization_id
            WHERE a.organization_id=c.organization_id AND a.course_id=c.id AND s.student_id=$2 AND s.score IS NOT NULL)
          ${quizSchemaReady ? `OR EXISTS(SELECT 1 FROM assessments a JOIN quiz_attempts qa ON qa.assessment_id=a.id AND qa.organization_id=a.organization_id
            WHERE a.organization_id=c.organization_id AND a.course_id=c.id AND a.status IN ('PUBLISHED','CLOSED') AND qa.student_id=$2 AND qa.status IN ('NEEDS_REVIEW','GRADED'))` : ''}
        ) ORDER BY c.id`, [orgId,studentId]);
      let total = 0, completed = 0, pending = 0, overallEarned = 0, overallMax = 0;
      const performances: Array<StudentCoursePerformance & { earned: number; max: number; average: number }> = [];
      for (const row of result.rows) {
        const c = await getCourse(client,row.id,orgId);
        if (actor.role === 'TEACHER' && !await teaches(client,orgId,actor,c)) continue;
        const current = await eligible(client,orgId,studentId,c);
        const allItems = await evaluations(client,orgId,c);
        const scores = await evaluationScores(client,orgId,c.id);
        const ungradedSubsRes = await client.query(
          `SELECT s.assignment_id,s.submitted_at,s.teacher_feedback FROM submissions s
           JOIN assignments a ON a.id=s.assignment_id AND a.organization_id=s.organization_id
           WHERE s.organization_id=$1 AND a.course_id=$2 AND s.student_id=$3 AND s.score IS NULL`,
          [orgId,c.id,studentId],
        );
        const ungradedSubs = new Map(ungradedSubsRes.rows.map((r) => [r.assignment_id, r]));
        const ungradedQuizAttempts = new Map<string, { submitted_at: unknown }>();
        if (quizSchemaReady) {
          const quizAttRes = await client.query(
            `SELECT qa.assessment_id,qa.submitted_at FROM quiz_attempts qa
             JOIN assessments a ON a.id=qa.assessment_id AND a.organization_id=qa.organization_id
             WHERE qa.organization_id=$1 AND a.course_id=$2 AND qa.student_id=$3 AND qa.status='NEEDS_REVIEW'`,
            [orgId,c.id,studentId],
          );
          for (const r of quizAttRes.rows) {
            ungradedQuizAttempts.set(String(r.assessment_id), r);
          }
        }
        // Historical courses expose recorded work only, not pending assessments for a former placement.
        const items = allItems.filter((item) => (current && item.matchesCourse) || scores.has(`${studentId}:${item.id}`) || ungradedQuizAttempts.has(item.id));
        let earned = 0, max = 0, graded = 0, waiting = 0;
        const details: StudentAssessmentItem[] = items.map((item) => {
          const saved = scores.get(`${studentId}:${item.id}`);
          total++;
          if (saved) {
            const score = Number(saved.score);
            earned += score; max += item.maxScore; graded++; completed++;
            return { assessmentId:item.id,title:item.title,category:item.category,isAssignment:item.isAssignment,maxScore:item.maxScore,weightPercentage:item.weightPercentage,
              score,percentage:percent(score,item.maxScore,2),feedback:saved.feedback ?? undefined,gradedAt:iso(saved.graded_at),dueDate:item.dueDate,status:'GRADED' };
          }
          waiting++; pending++;
          if (item.isAssignment && ungradedSubs.has(item.id)) {
            const sub = ungradedSubs.get(item.id)!;
            return { assessmentId:item.id,title:item.title,category:item.category,isAssignment:true,maxScore:item.maxScore,weightPercentage:item.weightPercentage,
              feedback:sub.teacher_feedback ?? undefined,submittedAt:iso(sub.submitted_at),dueDate:item.dueDate,status:'SUBMITTED' };
          }
          if (!item.isAssignment && ungradedQuizAttempts.has(item.id)) {
            const qa = ungradedQuizAttempts.get(item.id)!;
            return { assessmentId:item.id,title:item.title,category:item.category,isAssignment:false,maxScore:item.maxScore,weightPercentage:item.weightPercentage,
              submittedAt:iso(qa.submitted_at),dueDate:item.dueDate,status:'SUBMITTED' };
          }
          return { assessmentId:item.id,title:item.title,category:item.category,isAssignment:item.isAssignment,maxScore:item.maxScore,weightPercentage:item.weightPercentage,
            dueDate:item.dueDate,status:item.dueDate && Date.parse(item.dueDate)<Date.now() ? 'MISSED' : 'PENDING' };
        });
        overallEarned += earned; overallMax += max;
        const percentage = percent(earned,max);
        performances.push({ courseId:c.id,courseTitle:c.title,subjectId:c.subject_id,subjectName:c.subject_name,subjectCode:c.subject_code,
          teacherName:c.teacher_name,classroomName:c.classroom_name,totalAssessments:items.length,gradedAssessments:graded,pendingAssessments:waiting,
          earnedPoints:round(earned),earned:round(earned),maxPossiblePoints:max,max,percentage,average:percentage,letterGrade:letter(percentage),assessments:details });
      }
      if (actor.role === 'TEACHER' && !performances.length) throw new GradebookPersistenceError('FORBIDDEN', 403);
      const overall = percent(overallEarned,overallMax);
      return { studentId,studentName:student.full_name,studentIdNumber:student.student_id_number ?? undefined,classroomName:student.classroom_name,
        enrolledCoursesCount:performances.length,totalAssessmentsCount:total,completedAssessmentsCount:completed,pendingAssessmentsCount:pending,
        overallGpaPercent:overall,letterGrade:letter(overall),courses:performances,breakdown:performances };
    });
  },

  async getAnalyticsSummaryData(orgId: string, actor: GradebookActor): Promise<{
    students: Array<{
      id: string;
      fullName: string;
      hasGradedAssessments: boolean;
      overallGpaPercent: number;
      letterGrade: string;
    }>;
    coursePerformance: Array<{
      courseId: string;
      courseTitle: string;
      subjectName?: string;
      averageScore: number | null;
      gradedItemsCount: number;
    }>;
  }> {
    return withTenantRead(orgId, async (client) => {
      await assertActor(client, orgId, actor, false);
      if (!staff.has(actor.role)) throw new GradebookPersistenceError('FORBIDDEN', 403);
      const coursesRes = await client.query('SELECT id FROM courses WHERE organization_id=$1 ORDER BY id', [orgId]);
      const scopedCourses: Row[] = [];
      for (const row of coursesRes.rows) {
        const c = await getCourse(client, row.id, orgId);
        if (await teaches(client, orgId, actor, c)) {
          scopedCourses.push(c);
        }
      }
      const courseEvaluations = new Map<string, EvaluationItem[]>();
      const courseScores = new Map<string, Map<string, Row>>();
      const coursePerformance: Array<{
        courseId: string;
        courseTitle: string;
        subjectName?: string;
        averageScore: number | null;
        gradedItemsCount: number;
      }> = [];

      for (const c of scopedCourses) {
        const items = await evaluations(client, orgId, c);
        const scores = await evaluationScores(client, orgId, c.id);
        courseEvaluations.set(c.id, items);
        courseScores.set(c.id, scores);

        const itemMap = new Map(items.map((item) => [item.id, item]));
        const percentages: number[] = [];
        for (const [, scoreRow] of scores.entries()) {
          const item = itemMap.get(scoreRow.item_id);
          if (!item) continue;
          if (item.maxScore <= 0) throw new GradebookPersistenceError('INVALID_MAX_SCORE');
          percentages.push((Number(scoreRow.score) / item.maxScore) * 100);
        }
        const avgScore = percentages.length > 0
          ? Math.round(percentages.reduce((sum, p) => sum + p, 0) / percentages.length)
          : null;
        coursePerformance.push({
          courseId: c.id,
          courseTitle: c.title,
          subjectName: c.subject_name,
          averageScore: avgScore,
          gradedItemsCount: percentages.length,
        });
      }

      const studentsRes = await client.query(
        `SELECT u.id, u.full_name
         FROM users u
         JOIN organization_memberships m ON m.user_id = u.id
         WHERE m.organization_id = $1 AND m.role = 'STUDENT' AND m.status = 'ACTIVE' AND u.is_active = TRUE
         ORDER BY u.full_name, u.id`,
        [orgId],
      );

      let teacherClassrooms: Set<string> | undefined;
      if (actor.role === 'TEACHER') {
        const assignRes = await client.query(
          `SELECT classroom_id FROM teacher_assignments
           WHERE organization_id = $1 AND teacher_id = $2 AND status = 'ACTIVE'`,
          [orgId, actor.id],
        );
        teacherClassrooms = new Set([
          ...scopedCourses.map((c) => String(c.classroom_id)),
          ...assignRes.rows.map((r) => String(r.classroom_id)),
        ]);
      }

      const students: Array<{
        id: string;
        fullName: string;
        hasGradedAssessments: boolean;
        overallGpaPercent: number;
        letterGrade: string;
      }> = [];

      for (const stu of studentsRes.rows) {
        let inTeacherScope = admins.has(actor.role);
        let overallEarned = 0;
        let overallMax = 0;
        let gradedCount = 0;

        for (const c of scopedCourses) {
          const current = await eligible(client, orgId, stu.id, c);
          const items = courseEvaluations.get(c.id) ?? [];
          const scores = courseScores.get(c.id) ?? new Map<string, Row>();
          const hasCourseScore = items.some((item) => scores.has(`${stu.id}:${item.id}`));
          if (!current && !hasCourseScore) continue;
          inTeacherScope = true;
          const activeItems = items.filter((item) => (current && item.matchesCourse) || scores.has(`${stu.id}:${item.id}`));
          for (const item of activeItems) {
            const saved = scores.get(`${stu.id}:${item.id}`);
            if (saved) {
              overallEarned += Number(saved.score);
              overallMax += item.maxScore;
              gradedCount++;
            }
          }
        }

        if (!inTeacherScope && teacherClassrooms && teacherClassrooms.size > 0) {
          const enrRes = await client.query(
            `SELECT e.classroom_id
             FROM student_enrollments e
             JOIN student_records r ON r.student_id = e.student_id AND r.organization_id = e.organization_id
             WHERE e.organization_id = $1 AND e.student_id = $2 AND e.status = 'ACTIVE'
               AND r.status IN ('ACTIVE', 'PROBATION')`,
            [orgId, stu.id],
          );
          if (enrRes.rows.some((r) => teacherClassrooms!.has(String(r.classroom_id)))) {
            inTeacherScope = true;
          }
        }

        if (!inTeacherScope) continue;

        const overallGpaPercent = percent(overallEarned, overallMax);
        students.push({
          id: stu.id,
          fullName: stu.full_name,
          hasGradedAssessments: gradedCount > 0,
          overallGpaPercent,
          letterGrade: letter(overallGpaPercent),
        });
      }

      return { students, coursePerformance };
    });
  },
};
