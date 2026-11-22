import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTenantClient } from '../../../src/db/postgres.ts';
import type { AuthorQuestion, DraftInput, AvailableQuizDto, QuizPage } from '../../../shared/quizContracts.ts';
import { validateDraft } from './domain.ts';
import { getQuizSchemaState } from './schema.ts';
import { toStaffDraft } from './serializers.ts';
import { QuizError, type QuizActor } from './types.ts';

type Row = Record<string, any>;

const staffRoles = new Set(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']);
const adminRoles = new Set(['ORG_ADMIN', 'SUPER_ADMIN']);

function assertAuthoringEnabled(): void {
  if (process.env.ONLINE_ASSESSMENTS_ENABLED !== 'true') {
    throw new QuizError('QUIZ_AUTHORING_DISABLED', 503);
  }
}

async function assertSchemaReady(client: PoolClient): Promise<void> {
  if (await getQuizSchemaState(client) !== 'READY') {
    throw new QuizError('QUIZ_SCHEMA_UNAVAILABLE', 503);
  }
}

async function assertActor(client: PoolClient, orgId: string, actor: QuizActor): Promise<void> {
  if (!staffRoles.has(actor.role)) throw new QuizError('FORBIDDEN', 403);

  if (actor.role === 'SUPER_ADMIN') {
    const result = await client.query(`SELECT u.id FROM users u JOIN organizations o ON o.id=$2
      WHERE u.id=$1 AND u.role='SUPER_ADMIN' AND u.is_active=TRUE AND o.is_active=TRUE FOR SHARE OF u,o`, [actor.id, orgId]);
    if (!result.rows[0]) throw new QuizError('FORBIDDEN', 403);
    return;
  }

  const result = await client.query(`SELECT u.id FROM users u
    JOIN organization_memberships m ON m.user_id=u.id
    JOIN organizations o ON o.id=m.organization_id AND o.is_active=TRUE
    WHERE u.id=$1 AND m.organization_id=$2 AND m.role=$3 AND m.status='ACTIVE' AND u.is_active=TRUE
    FOR SHARE OF u,m,o`, [actor.id, orgId, actor.role]);
  if (!result.rows[0]) throw new QuizError('FORBIDDEN', 403);
}

async function loadContext(client: PoolClient, orgId: string, actor: QuizActor, assessmentId: string, lock: 'SHARE' | 'UPDATE'):
Promise<{assessment: Row; course: Row}> {
  const initial = await client.query('SELECT course_id FROM assessments WHERE organization_id=$1 AND id=$2', [orgId, assessmentId]);
  if (!initial.rows[0]) throw new QuizError('ASSESSMENT_NOT_FOUND', 404);

  const courseResult = await client.query(`SELECT c.id,c.teacher_id,c.subject_id,c.classroom_id,c.term_id,t.academic_year_id
    FROM courses c JOIN terms t ON t.organization_id=c.organization_id AND t.id=c.term_id
    WHERE c.organization_id=$1 AND c.id=$2 FOR SHARE OF c,t`, [orgId, initial.rows[0].course_id]);
  const course = courseResult.rows[0];
  if (!course) throw new QuizError('ASSESSMENT_REFERENCE_CHANGED', 409);

  const assessmentResult = await client.query(`SELECT id,organization_id,course_id,subject_id,classroom_id,term_id,academic_year_id,
      max_score,status,due_date
    FROM assessments WHERE organization_id=$1 AND id=$2 FOR ${lock}`, [orgId, assessmentId]);
  const assessment = assessmentResult.rows[0];
  if (!assessment) throw new QuizError('ASSESSMENT_NOT_FOUND', 404);

  if (assessment.course_id !== course.id || assessment.subject_id !== course.subject_id ||
      assessment.classroom_id !== course.classroom_id || assessment.term_id !== course.term_id ||
      assessment.academic_year_id !== course.academic_year_id) {
    throw new QuizError('ASSESSMENT_REFERENCE_CHANGED', 409);
  }

  await assertActor(client, orgId, actor);
  if (actor.role === 'TEACHER' && course.teacher_id !== actor.id) {
    const assignment = await client.query(`SELECT id FROM teacher_assignments WHERE organization_id=$1 AND teacher_id=$2
      AND (course_id=$3 OR course_id IS NULL) AND subject_id=$4 AND classroom_id=$5 AND academic_year_id=$6
      AND status='ACTIVE' FOR SHARE`, [orgId, actor.id, course.id, course.subject_id, course.classroom_id, course.academic_year_id]);
    if (!assignment.rows[0]) throw new QuizError('FORBIDDEN', 403);
  }

  return {assessment, course};
}

function questionFromRow(row: Row): AuthorQuestion {
  const common = {
    id: String(row.question_id),
    position: Number(row.position),
    prompt: String(row.prompt),
    points: Number(row.points),
  };
  if (row.kind === 'MCQ') {
    return {...common, kind: 'MCQ', options: row.options, correctOptionId: String(row.answer_key)};
  }
  if (row.kind === 'TRUE_FALSE') {
    return {...common, kind: 'TRUE_FALSE', correctAnswer: row.answer_key === true};
  }
  if (row.kind === 'SHORT_ANSWER') return {...common, kind: 'SHORT_ANSWER'};
  throw new QuizError('QUIZ_SCHEMA_UNAVAILABLE', 503);
}

async function loadQuestions(client: PoolClient, orgId: string, assessmentId: string, revision: number): Promise<AuthorQuestion[]> {
  if (revision === 0) return [];
  const result = await client.query(`SELECT question_id,position,kind,prompt,points,options,answer_key
    FROM quiz_questions WHERE organization_id=$1 AND assessment_id=$2 AND revision=$3 ORDER BY position`,
  [orgId, assessmentId, revision]);
  return result.rows.map(questionFromRow);
}

async function insertQuestions(client: PoolClient, orgId: string, assessmentId: string, revision: number, questions: readonly AuthorQuestion[]): Promise<void> {
  for (const question of questions) {
    const options = question.kind === 'MCQ' ? JSON.stringify(question.options) : null;
    const answerKey = question.kind === 'MCQ' ? JSON.stringify(question.correctOptionId)
      : question.kind === 'TRUE_FALSE' ? JSON.stringify(question.correctAnswer) : null;
    await client.query(`INSERT INTO quiz_questions(
      organization_id,assessment_id,revision,question_id,position,kind,prompt,points,options,answer_key
    ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)`, [
      orgId, assessmentId, revision, question.id, question.position, question.kind, question.prompt, question.points, options, answerKey,
    ]);
  }
}

async function auditDraft(client: PoolClient, orgId: string, actor: QuizActor, assessmentId: string, revision: number, questionCount: number): Promise<void> {
  await client.query(`INSERT INTO audit_logs(id,organization_id,user_id,user_email,action,resource_type,resource_id,details)
    VALUES($1,$2,$3,$4,'QUIZ_DRAFT_SAVED','ASSESSMENT',$5,$6::jsonb)`, [
      randomUUID(), orgId, actor.id, actor.email, assessmentId, JSON.stringify({draftRevision: revision, questionCount}),
    ]);
}

async function getDraft(orgId: string, actor: QuizActor, assessmentId: string) {
  assertAuthoringEnabled();
  return withTenantClient(orgId, async (client) => {
    await assertSchemaReady(client);
    const {assessment} = await loadContext(client, orgId, actor, assessmentId, 'SHARE');
    const result = await client.query(`SELECT draft_revision,published_revision FROM assessment_quizzes
      WHERE organization_id=$1 AND assessment_id=$2 FOR SHARE`, [orgId, assessmentId]);
    const row = result.rows[0];
    const draftRevision = row ? Number(row.draft_revision) : 0;
    const publishedRevision = row?.published_revision == null ? null : Number(row.published_revision);
    const questions = await loadQuestions(client, orgId, assessmentId, draftRevision);
    return toStaffDraft(assessmentId, draftRevision, publishedRevision,
      assessment.status === 'DRAFT' && publishedRevision === null, questions);
  });
}

async function saveDraft(orgId: string, actor: QuizActor, assessmentId: string, rawInput: unknown) {
  assertAuthoringEnabled();
  return withTenantClient(orgId, async (client) => {
    await assertSchemaReady(client);
    const {assessment} = await loadContext(client, orgId, actor, assessmentId, 'UPDATE');
    if (assessment.status !== 'DRAFT') throw new QuizError('QUIZ_PARENT_NOT_DRAFT', 409);

    const input: DraftInput = validateDraft(rawInput, Number(assessment.max_score));
    const quizResult = await client.query(`SELECT draft_revision,published_revision FROM assessment_quizzes
      WHERE organization_id=$1 AND assessment_id=$2 FOR UPDATE`, [orgId, assessmentId]);
    const quiz = quizResult.rows[0];
    const currentRevision = quiz ? Number(quiz.draft_revision) : 0;
    if (quiz?.published_revision != null) throw new QuizError('QUIZ_PUBLISHED_IMMUTABLE', 409);
    if (input.expectedDraftRevision !== currentRevision) throw new QuizError('QUIZ_CHANGED', 409);

    if (!quiz) {
      const manualGrades = await client.query(`SELECT id FROM assessment_grades
        WHERE organization_id=$1 AND assessment_id=$2 AND grading_source='MANUAL' FOR SHARE`, [orgId, assessmentId]);
      if (manualGrades.rows.length) throw new QuizError('QUIZ_MANUAL_GRADES_EXIST', 409);
      await client.query(`INSERT INTO assessment_quizzes(organization_id,assessment_id,draft_revision)
        VALUES($1,$2,0)`, [orgId, assessmentId]);
    }

    const nextRevision = currentRevision + 1;
    await insertQuestions(client, orgId, assessmentId, nextRevision, input.questions);
    await client.query(`UPDATE assessment_quizzes SET draft_revision=$3,updated_at=clock_timestamp()
      WHERE organization_id=$1 AND assessment_id=$2`, [orgId, assessmentId, nextRevision]);
    await auditDraft(client, orgId, actor, assessmentId, nextRevision, input.questions.length);
    return toStaffDraft(assessmentId, nextRevision, null, true, input.questions);
  });
}


async function publish(orgId: string, actor: QuizActor, assessmentId: string, expectedDraftRevision: number) {
  assertAuthoringEnabled();
  if (!Number.isSafeInteger(expectedDraftRevision) || expectedDraftRevision < 0) {
    throw new QuizError('INVALID_DRAFT_REVISION', 400);
  }
  return withTenantClient(orgId, async (client) => {
    await assertSchemaReady(client);
    const {assessment} = await loadContext(client, orgId, actor, assessmentId, 'UPDATE');
    if (assessment.status !== 'DRAFT') throw new QuizError('QUIZ_PARENT_NOT_DRAFT', 409);
    const quiz = (await client.query(
      'SELECT draft_revision,published_revision FROM assessment_quizzes WHERE organization_id=$1 AND assessment_id=$2 FOR UPDATE',
      [orgId, assessmentId],
    )).rows[0];
    if (!quiz) throw new QuizError('QUIZ_DRAFT_NOT_FOUND', 409);
    if (quiz.published_revision != null) throw new QuizError('QUIZ_PUBLISHED_IMMUTABLE', 409);
    if (Number(quiz.draft_revision) !== expectedDraftRevision) throw new QuizError('QUIZ_CHANGED', 409);
    const questions = await loadQuestions(client, orgId, assessmentId, expectedDraftRevision);
    validateDraft({expectedDraftRevision, questions}, Number(assessment.max_score));
    const clock = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
    if (assessment.due_date != null && (!Number.isFinite(new Date(assessment.due_date).getTime()) ||
        new Date(assessment.due_date).getTime() <= clock.getTime())) {
      throw new QuizError('INVALID_QUIZ_DEADLINE', 400);
    }
    const grades = await client.query('SELECT id FROM assessment_grades WHERE organization_id=$1 AND assessment_id=$2 FOR SHARE', [orgId, assessmentId]);
    if (grades.rows.length) throw new QuizError('QUIZ_MANUAL_GRADES_EXIST', 409);
    await client.query(`UPDATE assessment_quizzes SET published_revision=draft_revision,published_at=$3,
      max_score=$4,deadline=$5,course_id=$6,subject_id=$7,classroom_id=$8,term_id=$9,academic_year_id=$10,
      updated_at=$3 WHERE organization_id=$1 AND assessment_id=$2`, [
      orgId, assessmentId, clock, assessment.max_score, assessment.due_date, assessment.course_id,
      assessment.subject_id, assessment.classroom_id, assessment.term_id, assessment.academic_year_id,
    ]);
    await client.query("UPDATE assessments SET status='PUBLISHED',updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2",
      [orgId, assessmentId]);
    await client.query(`INSERT INTO audit_logs(id,organization_id,user_id,user_email,action,resource_type,resource_id,details)
      VALUES($1,$2,$3,$4,'QUIZ_PUBLISHED','ASSESSMENT',$5,$6::jsonb)`, [
      randomUUID(), orgId, actor.id, actor.email, assessmentId,
      JSON.stringify({publishedRevision: expectedDraftRevision, questionCount: questions.length}),
    ]);
    return toStaffDraft(assessmentId, expectedDraftRevision, expectedDraftRevision, false, questions);
  });
}

function decodeCursor(cursor: string | undefined, orgId: string, studentId: string): string {
  if (cursor === undefined) return '';
  try {
    if (typeof cursor !== 'string' || cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error();
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!value || value.organizationId !== orgId || value.studentId !== studentId ||
        typeof value.after !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value.after) ||
        Object.keys(value).sort().join(',') !== 'after,organizationId,studentId') throw new Error();
    return value.after;
  } catch {
    throw new QuizError('INVALID_QUIZ_CURSOR', 400);
  }
}

async function listAvailable(orgId: string, actor: QuizActor, cursor?: string): Promise<QuizPage<AvailableQuizDto>> {
  if (actor.role !== 'STUDENT') throw new QuizError('FORBIDDEN', 403);
  const after = decodeCursor(cursor, orgId, actor.id);
  return withTenantClient(orgId, async (client) => {
    await assertSchemaReady(client);
    // Listing is a read snapshot; mutation paths recheck eligibility under locks.
    const member = await client.query(`SELECT m.id FROM users u
      JOIN organization_memberships m ON m.user_id=u.id
      JOIN organizations o ON o.id=m.organization_id
      WHERE u.id=$1 AND m.organization_id=$2 AND u.is_active=TRUE AND o.is_active=TRUE
        AND m.role='STUDENT' AND m.status='ACTIVE'`, [actor.id, orgId]);
    if (!member.rows[0]) throw new QuizError('FORBIDDEN', 403);
    const result = await client.query(`SELECT q.assessment_id,a.title,q.deadline,q.published_revision,q.max_score,
        attempt.id AS attempt_id,attempt.status,attempt.score
      FROM assessment_quizzes q
      JOIN assessments a ON a.organization_id=q.organization_id AND a.id=q.assessment_id
      JOIN courses c ON c.organization_id=q.organization_id AND c.id=q.course_id
      JOIN terms t ON t.organization_id=c.organization_id AND t.id=c.term_id
      LEFT JOIN quiz_attempts attempt ON attempt.organization_id=q.organization_id
        AND attempt.assessment_id=q.assessment_id AND attempt.student_id=$2
      WHERE q.organization_id=$1 AND q.published_revision IS NOT NULL AND q.assessment_id > $3
        AND (
          attempt.status IN ('NEEDS_REVIEW','GRADED')
          OR (
            c.classroom_id=q.classroom_id AND c.subject_id=q.subject_id
            AND c.term_id=q.term_id AND t.academic_year_id=q.academic_year_id
            AND a.course_id=q.course_id AND a.classroom_id=q.classroom_id AND a.subject_id=q.subject_id
            AND a.term_id=q.term_id AND a.academic_year_id=q.academic_year_id
            AND EXISTS (SELECT 1 FROM student_records s WHERE s.organization_id=q.organization_id
              AND s.student_id=$2 AND s.status IN ('ACTIVE','PROBATION'))
            AND (SELECT count(*) FROM student_enrollments e WHERE e.organization_id=q.organization_id
              AND e.student_id=$2 AND e.classroom_id=q.classroom_id AND e.academic_year_id=q.academic_year_id
              AND e.status='ACTIVE')=1
            AND (attempt.id IS NOT NULL OR ($4 AND a.status='PUBLISHED'
              AND (q.deadline IS NULL OR q.deadline > clock_timestamp())))
          )
        )
      ORDER BY q.assessment_id LIMIT 51`, [orgId, actor.id, after,
      process.env.ONLINE_ASSESSMENTS_ENABLED === 'true']);
    const rows = result.rows.slice(0, 50);
    const items: AvailableQuizDto[] = rows.map(row => ({
      assessmentId: String(row.assessment_id), title: String(row.title),
      deadline: row.deadline == null ? null : new Date(row.deadline).toISOString(),
      publishedRevision: Number(row.published_revision),
      ...(row.attempt_id == null ? {} : {
        attemptId: String(row.attempt_id),
        status: row.status,
        ...(row.status === 'GRADED' && row.score != null ? {
          score: Number(row.score),
          ...(row.max_score != null ? { maxScore: Number(row.max_score) } : {}),
        } : {}),
      }),
    }));
    const nextCursor = result.rows.length > 50
      ? Buffer.from(JSON.stringify({organizationId: orgId, studentId: actor.id, after: rows[49].assessment_id})).toString('base64url')
      : undefined;
    return {items, ...(nextCursor ? {nextCursor} : {})};
  });
}

export const quizAuthoring = { getDraft, saveDraft, publish, listAvailable };
