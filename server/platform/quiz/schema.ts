import type { PoolClient } from 'pg';
export type QuizSchemaState = 'ABSENT' | 'READY' | 'INCOMPLETE';
const required: Record<string, readonly string[]> = {
  assessment_quizzes: ['organization_id','assessment_id','draft_revision','published_revision','published_at','max_score','deadline','course_id','subject_id','classroom_id','term_id','academic_year_id','created_at','updated_at'],
  quiz_questions: ['organization_id','assessment_id','revision','question_id','position','kind','prompt','points','options','answer_key'],
  quiz_attempts: ['id','organization_id','assessment_id','student_id','published_revision','status','answer_revision','review_revision','started_at','submitted_at','graded_at','score','grading_source'],
  quiz_attempt_answers: ['organization_id','attempt_id','assessment_id','published_revision','question_id','answer_value','awarded_points','reviewed_by','updated_at'],
  assessment_grades: ['quiz_attempt_id','grading_source'],
};
/** No negative cache: a live migration must become visible to the next request. */
export async function getQuizSchemaState(client: PoolClient): Promise<QuizSchemaState> {
  const {rows} = await client.query<{table_name:string;column_name:string}>(`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name=ANY($1::text[])`,[Object.keys(required)]);
  const present = new Set(rows.map(row => `${row.table_name}.${row.column_name}`));
  const all = Object.entries(required).flatMap(([table, columns]) => columns.map(column => `${table}.${column}`));
  if (!all.some(column => present.has(column))) return 'ABSENT';
  if (!all.every(column => present.has(column))) return 'INCOMPLETE';
  const policies = await client.query<{tablename:string}>(`SELECT c.relname AS tablename FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND c.relname=ANY($1::text[]) AND c.relrowsecurity
      AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='tenant_isolation_' || c.relname)`,[Object.keys(required).filter(table => table !== 'assessment_grades')]);
  return policies.rows.length === 4 ? 'READY' : 'INCOMPLETE';
}
