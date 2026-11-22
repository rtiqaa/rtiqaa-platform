import type { PoolClient } from 'pg';
import type { Assignment, Submission } from './types.ts';
import { db } from './db.ts';
import { hasPostgres, newId } from './academicPersistenceSupport.ts';
import { withTenantClient } from '../../src/db/postgres.ts';

const optionalString = (value: unknown): string | undefined => value == null ? undefined : String(value);
const optionalNumber = (value: unknown): number | undefined => value == null ? undefined : Number(value);
const timestampString = (value: unknown): string => value instanceof Date ? value.toISOString() : String(value);
const optionalTimestamp = (value: unknown): string | undefined => value == null ? undefined : timestampString(value);

const submissionFromRow = (row: Record<string, unknown>): Submission => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  assignmentId: String(row.assignment_id),
  studentId: String(row.student_id),
  studentName: optionalString(row.student_name),
  submissionText: String(row.submission_text ?? ''),
  fileAttachmentUrl: optionalString(row.file_attachment_url),
  score: optionalNumber(row.score),
  teacherFeedback: optionalString(row.teacher_feedback),
  submittedAt: timestampString(row.submitted_at),
  gradedAt: optionalTimestamp(row.graded_at),
});

const submissionSelect = `
  SELECT s.id, s.organization_id, s.assignment_id, s.student_id, s.submission_text,
    s.file_attachment_url, s.score, s.teacher_feedback, s.submitted_at, s.graded_at,
    student.full_name AS student_name
  FROM submissions s
  JOIN organization_memberships sm
    ON sm.user_id = s.student_id
   AND sm.organization_id = s.organization_id
   AND sm.role = 'STUDENT'
   AND sm.status = 'ACTIVE'
  JOIN users student
    ON student.id = sm.user_id
   AND student.is_active = TRUE
`;

const assignmentFromRow = (row: Record<string, unknown>): Assignment => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  courseId: String(row.course_id),
  title: String(row.title),
  description: String(row.description ?? ''),
  maxScore: Number(row.max_score),
  dueDate: row.due_date instanceof Date ? row.due_date.toISOString() : String(row.due_date),
  attachments: Array.isArray(row.attachments) ? row.attachments as Assignment['attachments'] : [],
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
});

const assertSubmissionReferences = async (client: PoolClient, data: Pick<Submission, 'assignmentId' | 'studentId' | 'organizationId'>): Promise<void> => {
  const refs = await client.query(
    `SELECT
      EXISTS (SELECT 1 FROM assignments WHERE id = $1 AND organization_id = $3) AS assignment_ok,
      EXISTS (
        SELECT 1 FROM organization_memberships sm
        JOIN users student ON student.id = sm.user_id AND student.is_active = TRUE
        WHERE sm.user_id = $2
          AND sm.organization_id = $3
          AND sm.role = 'STUDENT'
          AND sm.status = 'ACTIVE'
      ) AS student_ok`,
    [data.assignmentId, data.studentId, data.organizationId]
  );
  if (!refs.rows[0].assignment_ok || !refs.rows[0].student_ok) throw new Error('SUBMISSION_REFERENCE_NOT_FOUND');
};

const rejectUnchangedSubmission = async (client: PoolClient, data: Pick<Submission, 'assignmentId' | 'studentId' | 'organizationId'>): Promise<never> => {
  const existing = await client.query(
    'SELECT score FROM submissions WHERE assignment_id = $1 AND student_id = $2 AND organization_id = $3',
    [data.assignmentId, data.studentId, data.organizationId]
  );
  if (existing.rows[0] && existing.rows[0].score !== null && existing.rows[0].score !== undefined) {
    throw new Error('SUBMISSION_ALREADY_GRADED');
  }
  throw new Error('SUBMISSION_REFERENCE_NOT_FOUND');
};

export const assignmentPersistence = {
  async getAssignmentsByOrg(organizationId: string): Promise<Assignment[]> {
    if (!hasPostgres()) return db.getAssignmentsByOrg(organizationId);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, course_id, title, description, max_score, due_date, attachments, created_at FROM assignments WHERE organization_id = $1 ORDER BY due_date ASC, id ASC',
        [organizationId]
      );
      return result.rows.map(assignmentFromRow);
    });
  },

  async getAssignmentsByCourse(courseId: string, organizationId: string): Promise<Assignment[]> {
    if (!hasPostgres()) return db.getAssignmentsByCourse(courseId, organizationId);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, course_id, title, description, max_score, due_date, attachments, created_at FROM assignments WHERE organization_id = $1 AND course_id = $2 ORDER BY due_date ASC, id ASC',
        [organizationId, courseId]
      );
      return result.rows.map(assignmentFromRow);
    });
  },

  async getAssignmentById(id: string, organizationId: string): Promise<Assignment | undefined> {
    if (!hasPostgres()) return db.getAssignmentById(id, organizationId);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT id, organization_id, course_id, title, description, max_score, due_date, attachments, created_at FROM assignments WHERE id = $1 AND organization_id = $2',
        [id, organizationId]
      );
      return result.rows[0] ? assignmentFromRow(result.rows[0]) : undefined;
    });
  },

  async createAssignment(data: Omit<Assignment, 'id' | 'createdAt'> & { attachments?: Assignment['attachments'] }): Promise<Assignment> {
    if (!hasPostgres()) return db.createAssignment(data);
    const id = newId('assignment');
    return await withTenantClient(data.organizationId, async (client) => {
      const course = await client.query('SELECT 1 FROM courses WHERE id = $1 AND organization_id = $2', [data.courseId, data.organizationId]);
      if (course.rowCount !== 1) throw new Error('COURSE_NOT_FOUND');
      const result = await client.query(
        'INSERT INTO assignments (id, organization_id, course_id, title, description, max_score, due_date, attachments) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, organization_id, course_id, title, description, max_score, due_date, attachments, created_at',
        [id, data.organizationId, data.courseId, data.title, data.description, data.maxScore, data.dueDate, JSON.stringify(data.attachments ?? [])]
      );
      return assignmentFromRow(result.rows[0]);
    });
  },
  async getSubmissionByStudent(assignmentId: string, studentId: string, organizationId: string): Promise<Submission | undefined> {
    if (!hasPostgres()) return db.getSubmissionByStudent(assignmentId, studentId, organizationId);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `${submissionSelect} WHERE s.assignment_id = $1 AND s.student_id = $2 AND s.organization_id = $3`,
        [assignmentId, studentId, organizationId]
      );
      return result.rows[0] ? submissionFromRow(result.rows[0]) : undefined;
    });
  },

  async getSubmissionsByStudent(studentId: string, organizationId: string): Promise<Submission[]> {
    if (!hasPostgres()) return db.getSubmissionsByStudent(studentId, organizationId);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `${submissionSelect} WHERE s.organization_id = $1 AND s.student_id = $2 ORDER BY s.submitted_at DESC, s.id ASC`,
        [organizationId, studentId]
      );
      return result.rows.map(submissionFromRow);
    });
  },

  async getSubmissionsByAssignment(assignmentId: string, organizationId: string): Promise<Submission[]> {
    if (!hasPostgres()) return db.getSubmissionsByAssignment(assignmentId, organizationId);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `${submissionSelect} WHERE s.organization_id = $1 AND s.assignment_id = $2 ORDER BY s.submitted_at ASC, s.id ASC`,
        [organizationId, assignmentId]
      );
      return result.rows.map(submissionFromRow);
    });
  },

  async submitAssignment(data: Omit<Submission, 'id' | 'submittedAt'>): Promise<Submission> {
    if (!hasPostgres()) return db.submitAssignment(data);
    const id = newId('sub');
    return await withTenantClient(data.organizationId, async (client) => {
      await assertSubmissionReferences(client, data);
      const result = await client.query(
        'INSERT INTO submissions (id, organization_id, assignment_id, student_id, submission_text, file_attachment_url) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (assignment_id, student_id) DO UPDATE SET submission_text = EXCLUDED.submission_text, file_attachment_url = EXCLUDED.file_attachment_url, submitted_at = CURRENT_TIMESTAMP WHERE submissions.organization_id = EXCLUDED.organization_id AND submissions.score IS NULL RETURNING id, organization_id, assignment_id, student_id, submission_text, file_attachment_url, score, teacher_feedback, submitted_at, graded_at',
        [id, data.organizationId, data.assignmentId, data.studentId, data.submissionText ?? '', data.fileAttachmentUrl ?? null]
      );
      if (!result.rows[0]) await rejectUnchangedSubmission(client, data);
      const withName = await client.query(
        `${submissionSelect} WHERE s.id = $1 AND s.organization_id = $2`,
        [result.rows[0].id, data.organizationId]
      );
      return submissionFromRow(withName.rows[0]);
    });
  },

  async gradeSubmission(submissionId: string, organizationId: string, score: number, teacherFeedback?: string): Promise<Submission | undefined> {
    if (!hasPostgres()) return db.gradeSubmission(submissionId, organizationId, score, teacherFeedback);
    return await withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `UPDATE submissions s
         SET score = $3, teacher_feedback = $4, graded_at = CURRENT_TIMESTAMP
         WHERE s.id = $1
           AND s.organization_id = $2
           AND EXISTS (
             SELECT 1 FROM organization_memberships sm
             JOIN users student ON student.id = sm.user_id AND student.is_active = TRUE
             WHERE sm.user_id = s.student_id
               AND sm.organization_id = s.organization_id
               AND sm.role = 'STUDENT'
               AND sm.status = 'ACTIVE'
           )
         RETURNING s.id`,
        [submissionId, organizationId, score, teacherFeedback ?? null]
      );
      if (!result.rows[0]) return undefined;
      const withName = await client.query(
        `${submissionSelect} WHERE s.id = $1 AND s.organization_id = $2`,
        [submissionId, organizationId]
      );
      return withName.rows[0] ? submissionFromRow(withName.rows[0]) : undefined;
    });
  },
};
