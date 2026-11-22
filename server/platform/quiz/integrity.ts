import type { PoolClient } from 'pg';
import { getQuizSchemaState } from './schema.ts';
import { QuizError, type QuizAssessmentMutation } from './types.ts';

async function available(client:PoolClient):Promise<boolean> {
  const state=await getQuizSchemaState(client);
  if(state==='INCOMPLETE') throw new QuizError('QUIZ_SCHEMA_UNAVAILABLE',503);
  return state==='READY';
}
/** Caller holds the academic parent and assessment lock in its existing transaction. */
export async function assertQuizAssessmentMutation(client:PoolClient,orgId:string,assessmentId:string,action:QuizAssessmentMutation):Promise<void> {
  if(!await available(client)) return;
  const row=(await client.query('SELECT published_revision FROM assessment_quizzes WHERE organization_id=$1 AND assessment_id=$2 FOR SHARE',[orgId,assessmentId])).rows[0];
  if(!row) return;
  if(action.kind==='MANUAL_GRADES') throw new QuizError('QUIZ_MANAGED_ASSESSMENT',409);
  if(action.kind==='DELETE') {
    if((await client.query('SELECT 1 FROM quiz_attempts WHERE organization_id=$1 AND assessment_id=$2 LIMIT 1',[orgId,assessmentId])).rowCount) throw new QuizError('QUIZ_RECORD_RETAINED',409);
    return;
  }
  const patch=action.patch as Record<string,unknown>;
  if(row.published_revision===null && patch.status==='PUBLISHED') throw new QuizError('QUIZ_PUBLISH_REQUIRED',409);
  if(row.published_revision!==null && Object.keys(patch).some(key=>key!=='status')) throw new QuizError('QUIZ_PUBLISHED_IMMUTABLE',409);
  if(patch.status==='ARCHIVED' && (await client.query("SELECT 1 FROM quiz_attempts WHERE organization_id=$1 AND assessment_id=$2 AND status='NEEDS_REVIEW' LIMIT 1",[orgId,assessmentId])).rowCount) throw new QuizError('QUIZ_REVIEW_PENDING',409);
}
/** Caller holds FOR UPDATE on the course, before checking/deleting dependent assessments. */
export async function assertQuizCourseDelete(client:PoolClient,orgId:string,courseId:string):Promise<void> {
  if(!await available(client)) return;
  const result=await client.query(`SELECT 1 FROM quiz_attempts q JOIN assessments a ON a.organization_id=q.organization_id AND a.id=q.assessment_id
    WHERE q.organization_id=$1 AND a.course_id=$2 LIMIT 1`,[orgId,courseId]);
  if(result.rowCount) throw new QuizError('QUIZ_RECORD_RETAINED',409);
}
export async function getQuizMetadata(client:PoolClient,orgId:string,assessmentIds:readonly string[]):Promise<Map<string,{publishedRevision:number|null}>> {
  const output=new Map<string,{publishedRevision:number|null}>();
  if(!assessmentIds.length || await getQuizSchemaState(client)!=='READY') return output;
  const result=await client.query('SELECT assessment_id,published_revision FROM assessment_quizzes WHERE organization_id=$1 AND assessment_id=ANY($2::varchar[])',[orgId,assessmentIds]);
  for(const row of result.rows) output.set(row.assessment_id,{publishedRevision:row.published_revision===null?null:Number(row.published_revision)});
  return output;
}
