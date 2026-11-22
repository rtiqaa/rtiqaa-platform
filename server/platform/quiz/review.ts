import { Buffer } from 'node:buffer';
import type { PoolClient } from 'pg';
import { withTenantClient } from '../../../src/db/postgres.ts';
import { lockQuizAssessmentContext } from '../gradebookPersistence.ts';
import { scoreCents, validateReview, scoreSubmission } from './domain.ts';
import { toStaffReview } from './serializers.ts';
import { writeQuizGrade } from './grades.ts';
import {
  attemptRecord,
  quizAudit,
  readAnswers,
  readAttempt,
  readSnapshot,
  requireQuizSchema,
} from './attempts.ts';
import {
  QuizError,
  type QuizActor,
  type PublishedQuiz,
  type AttemptRecord,
} from './types.ts';
import type {
  QuizPage,
  ReviewMark,
  StaffReviewDto,
} from '../../../shared/quizContracts.ts';

const staffRoles = new Set(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']);
function requireStaff(actor: QuizActor): void {
  if (!staffRoles.has(actor.role)) throw new QuizError('FORBIDDEN', 403);
}

function decodeCursor(cursor: string | undefined, orgId: string, actorId: string): string {
  if (cursor === undefined) return '';
  try {
    if (typeof cursor !== 'string' || cursor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error();
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!value || value.organizationId !== orgId || value.actorId !== actorId ||
        typeof value.after !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value.after) ||
        Object.keys(value).sort().join(',') !== 'actorId,after,organizationId') throw new Error();
    return value.after;
  } catch {
    throw new QuizError('INVALID_QUIZ_CURSOR', 400);
  }
}

async function readMarks(client: PoolClient, orgId: string, attemptId: string): Promise<ReviewMark[]> {
  const result = await client.query(
    `SELECT question_id, awarded_points FROM quiz_attempt_answers
     WHERE organization_id = $1 AND attempt_id = $2 AND awarded_points IS NOT NULL AND reviewed_by IS NOT NULL
     ORDER BY question_id`,
    [orgId, attemptId],
  );
  return result.rows.map(r => ({
    questionId: String(r.question_id),
    score: Number(r.awarded_points),
  }));
}

async function readStudentName(client: PoolClient, orgId: string, studentId: string): Promise<string> {
  const result = await client.query(
    `SELECT u.full_name FROM users u
     WHERE u.id = $2
       AND (u.organization_id = $1 OR EXISTS (
         SELECT 1 FROM organization_memberships m
         WHERE m.user_id = u.id AND m.organization_id = $1
       ))`,
    [orgId, studentId],
  );
  return result.rows[0]?.full_name ?? 'Student';
}

async function loadReviewDto(
  client: PoolClient,
  quiz: PublishedQuiz,
  attempt: AttemptRecord,
): Promise<StaffReviewDto> {
  const answers = await readAnswers(client, quiz.organizationId, attempt.id);
  const marks = await readMarks(client, quiz.organizationId, attempt.id);
  const studentName = await readStudentName(client, quiz.organizationId, attempt.studentId);
  const scoring = scoreSubmission(quiz, new Map(answers.map(a => [a.questionId, a.value])));
  return toStaffReview(quiz, attempt, answers, studentName, scoring.requiredManualIds, marks);
}

async function get(orgId: string, actor: QuizActor, attemptId: string): Promise<StaffReviewDto> {
  requireStaff(actor);
  return withTenantClient(orgId, async (client) => {
    await requireQuizSchema(client);
    const locator = (await client.query(
      'SELECT assessment_id FROM quiz_attempts WHERE organization_id = $1 AND id = $2',
      [orgId, attemptId],
    )).rows[0];
    if (!locator) throw new QuizError('QUIZ_ATTEMPT_NOT_FOUND', 404);
    const ctx = await lockQuizAssessmentContext(client, orgId, actor, locator.assessment_id, 'STAFF');
    if (ctx.assessment.status === 'ARCHIVED') throw new QuizError('QUIZ_ARCHIVED', 409);
    const quiz = await readSnapshot(client, orgId, locator.assessment_id);
    const attempt = await readAttempt(client, orgId, attemptId);
    return loadReviewDto(client, quiz, attempt);
  });
}

async function list(orgId: string, actor: QuizActor, assessmentId: string, cursor?: string): Promise<QuizPage<StaffReviewDto>> {
  requireStaff(actor);
  const after = decodeCursor(cursor, orgId, actor.id);
  return withTenantClient(orgId, async (client) => {
    await requireQuizSchema(client);
    const ctx = await lockQuizAssessmentContext(client, orgId, actor, assessmentId, 'STAFF');
    if (ctx.assessment.status === 'ARCHIVED') throw new QuizError('QUIZ_ARCHIVED', 409);
    const quiz = await readSnapshot(client, orgId, assessmentId);
    const result = await client.query(
      `SELECT * FROM quiz_attempts
       WHERE organization_id = $1 AND assessment_id = $2 AND status IN ('NEEDS_REVIEW', 'GRADED') AND id > $3
       ORDER BY id LIMIT 51`,
      [orgId, assessmentId, after],
    );
    const rows = result.rows.slice(0, 50);
    const items: StaffReviewDto[] = [];
    for (const row of rows) {
      items.push(await loadReviewDto(client, quiz, attemptRecord(row)));
    }
    const nextCursor = result.rows.length > 50
      ? Buffer.from(JSON.stringify({ organizationId: orgId, actorId: actor.id, after: rows[49].id })).toString('base64url')
      : undefined;
    return { items, ...(nextCursor ? { nextCursor } : {}) };
  });
}

async function save(orgId: string, actor: QuizActor, attemptId: string, rawInput: unknown): Promise<StaffReviewDto> {
  requireStaff(actor);
  return withTenantClient(orgId, async (client) => {
    await requireQuizSchema(client);
    const locator = (await client.query(
      'SELECT assessment_id FROM quiz_attempts WHERE organization_id = $1 AND id = $2 FOR SHARE',
      [orgId, attemptId],
    )).rows[0];
    if (!locator) throw new QuizError('QUIZ_ATTEMPT_NOT_FOUND', 404);
    const ctx = await lockQuizAssessmentContext(client, orgId, actor, locator.assessment_id, 'STAFF');
    if (ctx.assessment.status === 'ARCHIVED') throw new QuizError('QUIZ_ARCHIVED', 409);
    const quiz = await readSnapshot(client, orgId, locator.assessment_id);
    const attempt = await readAttempt(client, orgId, attemptId);
    if (attempt.status === 'IN_PROGRESS') throw new QuizError('QUIZ_NOT_SUBMITTED', 409);

    const answers = await readAnswers(client, orgId, attemptId);
    const scoring = scoreSubmission(quiz, new Map(answers.map(a => [a.questionId, a.value])));
    const input = validateReview(rawInput, quiz, scoring.requiredManualIds);

    // If already GRADED, check for idempotent replay
    if (attempt.status === 'GRADED') {
      const existingMarks = await readMarks(client, orgId, attemptId);
      const marksMatch = input.marks.length === existingMarks.length &&
        input.marks.every(m => {
          const found = existingMarks.find(e => e.questionId === m.questionId);
          return found && scoreCents(found.score) === scoreCents(m.score);
        });
      if (input.finalize && marksMatch && (input.expectedReviewRevision === attempt.reviewRevision || input.expectedReviewRevision === attempt.reviewRevision - 1)) {
        return loadReviewDto(client, quiz, attempt);
      }
      throw new QuizError('QUIZ_ALREADY_GRADED', 409);
    }

    if (input.expectedReviewRevision !== attempt.reviewRevision) {
      throw new QuizError('QUIZ_CHANGED', 409);
    }

    if (!input.finalize) {
      for (const mark of input.marks) {
        await client.query(
          `UPDATE quiz_attempt_answers
           SET awarded_points = $1, reviewed_by = $2, updated_at = clock_timestamp()
           WHERE organization_id = $3 AND attempt_id = $4 AND question_id = $5`,
          [mark.score, actor.id, orgId, attemptId, mark.questionId],
        );
      }
      await client.query(
        'UPDATE quiz_attempts SET review_revision = review_revision + 1 WHERE organization_id = $1 AND id = $2',
        [orgId, attemptId],
      );
      await quizAudit(client, orgId, actor, 'QUIZ_REVIEW_SAVED', attemptId, {
        reviewRevision: attempt.reviewRevision + 1,
        markCount: input.marks.length,
      });
      const updated = await readAttempt(client, orgId, attemptId);
      return loadReviewDto(client, quiz, updated);
    }

    // Finalize: calculate final grade
    const manualCents = input.marks.reduce((sum, m) => sum + scoreCents(m.score), 0);
    const totalCents = scoring.objectiveCents + manualCents;
    const finalScore = totalCents / 100;

    for (const mark of input.marks) {
      await client.query(
        `UPDATE quiz_attempt_answers
         SET awarded_points = $1, reviewed_by = $2, updated_at = clock_timestamp()
         WHERE organization_id = $3 AND attempt_id = $4 AND question_id = $5`,
        [mark.score, actor.id, orgId, attemptId, mark.questionId],
      );
    }

    const clockResult = await client.query('SELECT clock_timestamp() AS now');
    const now = clockResult.rows[0].now as Date;
    const nowIso = now.toISOString();

    await client.query(
      `UPDATE quiz_attempts
       SET status = 'GRADED', graded_at = $3, score = $4, grading_source = 'QUIZ_REVIEW',
           review_revision = review_revision + 1
       WHERE organization_id = $1 AND id = $2`,
      [orgId, attemptId, nowIso, finalScore],
    );

    const updated = await readAttempt(client, orgId, attemptId);

    await writeQuizGrade(client, ctx, attempt, {
      score: finalScore,
      maxScore: quiz.maxScore,
      gradingSource: 'QUIZ_REVIEW',
      gradedAt: nowIso,
    }, actor);

    await quizAudit(client, orgId, actor, 'QUIZ_FINALIZED', attemptId, {
      gradingSource: 'QUIZ_REVIEW',
      score: finalScore,
    });

    return loadReviewDto(client, quiz, updated);
  });
}

export const quizReview = { list, get, save };
