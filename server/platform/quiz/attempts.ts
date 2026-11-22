import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {withTenantClient} from '../../../src/db/postgres.ts';
import {lockQuizAssessmentContext,lockQuizStudentEvidence} from '../gradebookPersistence.ts';
import {getQuizSchemaState} from './schema.ts';
import {validateAnswers,scoreSubmission} from './domain.ts';
import {toStudentAttempt} from './serializers.ts';
import {writeQuizGrade} from './grades.ts';
import {QuizError,type QuizActor,type QuizContext,type PublishedQuiz,type AttemptRecord,type AnswerRecord,type QuizAuditAction} from './types.ts';
import type {AuthorQuestion,StudentAttemptDto} from '../../../shared/quizContracts.ts';

const iso=(v:any):string|null=>v==null?null:new Date(v).toISOString();
export async function requireQuizSchema(client:PoolClient):Promise<void> {
  if(await getQuizSchemaState(client)!=='READY') throw new QuizError('QUIZ_SCHEMA_UNAVAILABLE',503);
}
export async function quizAudit(client:PoolClient,org:string,actor:QuizActor,action:QuizAuditAction,id:string,details:object):Promise<void> {
  await client.query(`INSERT INTO audit_logs(id,organization_id,user_id,user_email,action,resource_type,resource_id,details)
    VALUES($1,$2,$3,$4,$5,'QUIZ_ATTEMPT',$6,$7::jsonb)`,
    [randomUUID(),org,actor.id,actor.email,action,id,JSON.stringify(details)]);
}
export function attemptRecord(row:any):AttemptRecord {
  return {id:row.id,organizationId:row.organization_id,assessmentId:row.assessment_id,studentId:row.student_id,
    publishedRevision:Number(row.published_revision),status:row.status,answerRevision:Number(row.answer_revision),
    reviewRevision:Number(row.review_revision),startedAt:iso(row.started_at)!,submittedAt:iso(row.submitted_at),
    gradedAt:iso(row.graded_at),score:row.score==null?null:Number(row.score),gradingSource:row.grading_source};
}
export async function readAnswers(client:PoolClient,org:string,id:string):Promise<AnswerRecord[]> {
  return (await client.query('SELECT question_id,answer_value FROM quiz_attempt_answers WHERE organization_id=$1 AND attempt_id=$2 ORDER BY question_id',[org,id])).rows
    .map(r=>({attemptId:id,questionId:r.question_id,value:r.answer_value}));
}
export async function readAttempt(client:PoolClient,org:string,id:string):Promise<AttemptRecord> {
  const row=(await client.query('SELECT * FROM quiz_attempts WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,id])).rows[0];
  if(!row) throw new QuizError('QUIZ_ATTEMPT_NOT_FOUND',404);
  return attemptRecord(row);
}
export async function readSnapshot(client:PoolClient,org:string,assessmentId:string):Promise<PublishedQuiz> {
  const row=(await client.query('SELECT * FROM assessment_quizzes WHERE organization_id=$1 AND assessment_id=$2 FOR SHARE',[org,assessmentId])).rows[0];
  if(!row?.published_revision) throw new QuizError('QUIZ_NOT_PUBLISHED',409);
  const rows=(await client.query(`SELECT question_id,position,kind,prompt,points,options,answer_key FROM quiz_questions
    WHERE organization_id=$1 AND assessment_id=$2 AND revision=$3 ORDER BY position`,[org,assessmentId,row.published_revision])).rows;
  const questions:AuthorQuestion[]=rows.map(q=>{
    const base={id:q.question_id,position:Number(q.position),prompt:q.prompt,points:Number(q.points)};
    if(q.kind==='MCQ') return {...base,kind:'MCQ',options:q.options,correctOptionId:q.answer_key};
    if(q.kind==='TRUE_FALSE') return {...base,kind:'TRUE_FALSE',correctAnswer:q.answer_key};
    if(q.kind==='SHORT_ANSWER') return {...base,kind:'SHORT_ANSWER'};
    throw new QuizError('QUIZ_SCHEMA_UNAVAILABLE',503);
  });
  return {organizationId:org,assessmentId,publishedRevision:Number(row.published_revision),maxScore:Number(row.max_score),
    deadline:iso(row.deadline),courseId:row.course_id,subjectId:row.subject_id,classroomId:row.classroom_id,
    termId:row.term_id,academicYearId:row.academic_year_id,questions};
}
function sameSnapshot(ctx:QuizContext,quiz:PublishedQuiz):void {
  const c=ctx.course;
  if(c.id!==quiz.courseId||c.subjectId!==quiz.subjectId||c.classroomId!==quiz.classroomId||
    c.termId!==quiz.termId||c.academicYearId!==quiz.academicYearId||ctx.assessment.maxScore!==quiz.maxScore)
    throw new QuizError('QUIZ_SNAPSHOT_CHANGED',409);
}
async function assertOpen(client:PoolClient,ctx:QuizContext,quiz:PublishedQuiz):Promise<void> {
  if(ctx.assessment.status!=='PUBLISHED') throw new QuizError('QUIZ_CLOSED',409);
  const row=(await client.query('SELECT ($1::timestamptz IS NULL OR $1::timestamptz > clock_timestamp()) AS open',[quiz.deadline])).rows[0];
  if(!row.open) throw new QuizError('QUIZ_DEADLINE_PASSED',409);
}
function revision(value:unknown):asserts value is number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0) throw new QuizError('INVALID_QUIZ_INPUT',400);
}
async function dto(client:PoolClient,quiz:PublishedQuiz,attempt:AttemptRecord) {
  return toStudentAttempt(quiz,attempt,await readAnswers(client,quiz.organizationId,attempt.id));
}
async function withStudent<T>(org:string,actor:QuizActor,id:string,run:(client:PoolClient,ctx:QuizContext,quiz:PublishedQuiz,attempt:AttemptRecord)=>Promise<T>):Promise<T> {
  if(actor.role!=='STUDENT') throw new QuizError('FORBIDDEN',403);
  return withTenantClient(org,async client=>{
    await requireQuizSchema(client);
    const locator=(await client.query('SELECT assessment_id,student_id FROM quiz_attempts WHERE organization_id=$1 AND id=$2',[org,id])).rows[0];
    if(!locator) throw new QuizError('QUIZ_ATTEMPT_NOT_FOUND',404);
    if(locator.student_id!==actor.id) throw new QuizError('FORBIDDEN',403);
    const ctx=await lockQuizAssessmentContext(client,org,actor,locator.assessment_id,'STUDENT');
    const evidence=await lockQuizStudentEvidence(client,org,actor.id,ctx.course);
    const quiz=await readSnapshot(client,org,locator.assessment_id);
    sameSnapshot(ctx,quiz);
    const attempt=await readAttempt(client,org,id);
    if(attempt.studentId!==actor.id||attempt.assessmentId!==ctx.assessment.id||
      attempt.publishedRevision!==quiz.publishedRevision) throw new QuizError('FORBIDDEN',403);
    if(!evidence.globalActive||!evidence.activeMembership||
      (attempt.status==='IN_PROGRESS'&&!evidence.eligible)) throw new QuizError('FORBIDDEN',403);
    return run(client,ctx,quiz,attempt);
  });
}
async function start(org:string,actor:QuizActor,assessmentId:string):Promise<StudentAttemptDto> {
  if(actor.role!=='STUDENT') throw new QuizError('FORBIDDEN',403);
  return withTenantClient(org,async client=>{
    await requireQuizSchema(client);
    const ctx=await lockQuizAssessmentContext(client,org,actor,assessmentId,'STUDENT');
    const evidence=await lockQuizStudentEvidence(client,org,actor.id,ctx.course);
    const quiz=await readSnapshot(client,org,assessmentId); sameSnapshot(ctx,quiz);
    const existing=(await client.query('SELECT * FROM quiz_attempts WHERE organization_id=$1 AND assessment_id=$2 AND student_id=$3 FOR UPDATE',[org,assessmentId,actor.id])).rows[0];
    if(!evidence.globalActive||!evidence.activeMembership||((!existing||existing.status==='IN_PROGRESS')&&!evidence.eligible))
      throw new QuizError('FORBIDDEN',403);
    if(existing) return dto(client,quiz,attemptRecord(existing));
    if(process.env.ONLINE_ASSESSMENTS_ENABLED!=='true') throw new QuizError('QUIZ_START_DISABLED',503);
    await assertOpen(client,ctx,quiz);
    const row=(await client.query(`INSERT INTO quiz_attempts(id,organization_id,assessment_id,student_id,published_revision)
      VALUES($1,$2,$3,$4,$5) RETURNING *`,[randomUUID(),org,assessmentId,actor.id,quiz.publishedRevision])).rows[0];
    const attempt=attemptRecord(row);
    await quizAudit(client,org,actor,'QUIZ_ATTEMPT_STARTED',attempt.id,{assessmentId,publishedRevision:quiz.publishedRevision});
    return dto(client,quiz,attempt);
  });
}
async function getStudentAttempt(org:string,actor:QuizActor,id:string) {
  return withStudent(org,actor,id,(client,_ctx,quiz,attempt)=>dto(client,quiz,attempt));
}
async function saveAnswers(org:string,actor:QuizActor,id:string,input:unknown) {
  return withStudent(org,actor,id,async(client,ctx,quiz,attempt)=>{
    if(attempt.status!=='IN_PROGRESS') throw new QuizError('QUIZ_FROZEN',409);
    const batch=validateAnswers(input,quiz);
    if(batch.expectedAnswerRevision!==attempt.answerRevision) throw new QuizError('QUIZ_CHANGED',409);
    await assertOpen(client,ctx,quiz);
    for(const answer of batch.answers) {
      await client.query(`INSERT INTO quiz_attempt_answers(organization_id,attempt_id,assessment_id,published_revision,question_id,answer_value)
        VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(organization_id,attempt_id,question_id)
        DO UPDATE SET answer_value=EXCLUDED.answer_value,updated_at=clock_timestamp()`,
        [org,id,attempt.assessmentId,attempt.publishedRevision,answer.questionId,JSON.stringify(answer.value)]);
    }
    await client.query('UPDATE quiz_attempts SET answer_revision=answer_revision+1 WHERE organization_id=$1 AND id=$2',[org,id]);
    await quizAudit(client,org,actor,'QUIZ_ANSWERS_SAVED',id,{answerRevision:attempt.answerRevision+1});
    return dto(client,quiz,await readAttempt(client,org,id));
  });
}
async function submit(org:string,actor:QuizActor,id:string,expectedAnswerRevision:number) {
  revision(expectedAnswerRevision);
  return withStudent(org,actor,id,async(client,ctx,quiz,attempt)=>{
    if(attempt.status!=='IN_PROGRESS') return dto(client,quiz,attempt);
    if(expectedAnswerRevision!==attempt.answerRevision) throw new QuizError('QUIZ_CHANGED',409);
    await assertOpen(client,ctx,quiz);
    const answers=await readAnswers(client,org,id);
    const scoring=scoreSubmission(quiz,new Map(answers.map(a=>[a.questionId,a.value])));
    for(const [questionId,cents] of Object.entries(scoring.automaticQuestionCents)) {
      await client.query(`INSERT INTO quiz_attempt_answers(organization_id,attempt_id,assessment_id,published_revision,question_id,answer_value,awarded_points)
        VALUES($1,$2,$3,$4,$5,'null'::jsonb,$6) ON CONFLICT(organization_id,attempt_id,question_id)
        DO UPDATE SET awarded_points=EXCLUDED.awarded_points,updated_at=clock_timestamp()`,
        [org,id,attempt.assessmentId,attempt.publishedRevision,questionId,cents/100]);
    }
    const finalized=scoring.finalCents!==undefined;
    const now=iso((await client.query('SELECT clock_timestamp() AS now')).rows[0].now)!;
    await client.query(`UPDATE quiz_attempts SET status=$3,submitted_at=$4,graded_at=$5,score=$6,grading_source=$7
      WHERE organization_id=$1 AND id=$2`,[org,id,finalized?'GRADED':'NEEDS_REVIEW',now,finalized?now:null,
      finalized?scoring.finalCents!/100:null,finalized?'QUIZ_AUTO':null]);
    await quizAudit(client,org,actor,'QUIZ_SUBMITTED',id,{answerRevision:attempt.answerRevision,status:finalized?'GRADED':'NEEDS_REVIEW'});
    if(finalized) {
      await writeQuizGrade(client,ctx,attempt,{score:scoring.finalCents!/100,maxScore:quiz.maxScore,gradingSource:'QUIZ_AUTO',gradedAt:now});
      await quizAudit(client,org,actor,'QUIZ_FINALIZED',id,{gradingSource:'QUIZ_AUTO',score:scoring.finalCents!/100});
    }
    return dto(client,quiz,await readAttempt(client,org,id));
  });
}
export const quizAttempts={start,getStudentAttempt,saveAnswers,submit};
