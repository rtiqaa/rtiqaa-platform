import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {QuizResultDto} from '../../../shared/quizContracts.ts';
import {QuizError,type AttemptRecord,type QuizActor,type QuizContext} from './types.ts';
import {scoreCents} from './domain.ts';

export async function writeQuizGrade(client:PoolClient,ctx:QuizContext,attempt:AttemptRecord,result:QuizResultDto,reviewer?:QuizActor):Promise<void> {
  if (ctx.organizationId!==attempt.organizationId || ctx.assessment.id!==attempt.assessmentId ||
      scoreCents(result.score)>scoreCents(result.maxScore) ||
      (result.gradingSource==='QUIZ_REVIEW')!==!!reviewer) throw new QuizError('QUIZ_GRADE_CONFLICT',409);
  const inserted=await client.query(`INSERT INTO assessment_grades
    (id,organization_id,assessment_id,student_id,score,graded_by,graded_at,updated_at,quiz_attempt_id,grading_source)
    VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)
    ON CONFLICT (organization_id,assessment_id,student_id) DO NOTHING RETURNING id`,
    [randomUUID(),ctx.organizationId,attempt.assessmentId,attempt.studentId,result.score,reviewer?.id??null,
      result.gradedAt,attempt.id,result.gradingSource]);
  if(!inserted.rows.length) throw new QuizError('QUIZ_GRADE_CONFLICT',409);
}
