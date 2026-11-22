import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, after, beforeEach, describe, it } from 'node:test';
import pg from 'pg';
import { getQuizSchemaState } from '../server/platform/quiz/schema.ts';
import { createQuizFixture, quizKey, quizTestUrl, type QuizFixture } from './helpers/quizFixtures.ts';

const connectionString = quizTestUrl();
const marker = '-- BEGIN ONLINE ASSESSMENTS 007';
const schema = fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
const migrationPath = new URL('../src/db/migrations/007_online_assessments.sql', import.meta.url);
describe('Quiz additive schema and tenant integrity', {skip: !connectionString}, () => {
  let pool: pg.Pool, f: QuizFixture;
  async function migrate() {
    assert.ok(fs.existsSync(migrationPath), '007 quiz migration must exist');
    await pool.query(fs.readFileSync(migrationPath,'utf8'));
  }
  async function state() {
    const client = await pool.connect();
    try { return await getQuizSchemaState(client); } finally {client.release();}
  }
  async function seedPublished() {
    await pool.query('INSERT INTO assessment_quizzes(organization_id,assessment_id,draft_revision,published_revision,published_at,max_score,course_id,subject_id,classroom_id,term_id,academic_year_id) SELECT organization_id,id,1,1,now(),max_score,course_id,subject_id,classroom_id,term_id,academic_year_id FROM assessments WHERE id=$1',[f.assessmentId]);
    await pool.query("INSERT INTO quiz_questions(organization_id,assessment_id,revision,question_id,position,kind,prompt,points,options,answer_key) VALUES($1,$2,1,'mcq',0,'MCQ','x',10,'[{\"id\":\"a\",\"text\":\"A\"},{\"id\":\"b\",\"text\":\"B\"}]','\"a\"')",[f.orgA,f.assessmentId]);
  }
  async function attempt(studentId = f.student.id, org = f.orgA, revision = 1) {
    const id=quizKey('attempt');
    await pool.query('INSERT INTO quiz_attempts(id,organization_id,assessment_id,student_id,published_revision) VALUES($1,$2,$3,$4,$5)',[id,org,f.assessmentId,studentId,revision]);
    return id;
  }
  before(() => {pool=new pg.Pool({connectionString,max:5});});
  beforeEach(async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(schema.split(marker)[0]);
    f=await createQuizFixture(pool);
  });
  after(async () => {await pool?.end();});
  it('detects ABSENT, migration READY, and repeat migration without losing legacy scores', async () => {
    assert.equal(await state(),'ABSENT');
    const gradeId=quizKey('grade');
    await pool.query('INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,graded_by) VALUES($1,$2,$3,$4,3.25,$5)',[gradeId,f.orgA,f.assessmentId,f.student.id,f.teacher.id]);
    await migrate(); assert.equal(await state(),'READY'); await migrate();
    const row=(await pool.query('SELECT score,grading_source,quiz_attempt_id FROM assessment_grades WHERE id=$1',[gradeId])).rows[0];
    assert.deepEqual(row,{score:'3.25',grading_source:'MANUAL',quiz_attempt_id:null});
  });
  it('fresh installation already includes the same schema and accepts additive migration', async () => {
    await pool.query(schema); assert.equal(await state(),'READY'); await migrate(); assert.equal(await state(),'READY');
  });
  it('reports partial installation and does not cache absence across migrations', async () => {
    assert.equal(await state(),'ABSENT'); await migrate();
    await pool.query('ALTER TABLE assessment_grades DROP COLUMN quiz_attempt_id CASCADE'); assert.equal(await state(),'INCOMPLETE');
  });
  it('rejects foreign tenant/student references, wrong revision and duplicate attempt', async () => {
    await migrate(); await seedPublished();
    await assert.rejects(attempt(f.foreignStudent.id),{code:'23503'});
    await assert.rejects(attempt(f.student.id,f.orgB),{code:'23503'});
    await assert.rejects(attempt(f.student.id,f.orgA,2),{code:'23503'});
    await attempt(); await assert.rejects(attempt(),{code:'23505'});
  });
  it('pins answers and linked grades to matching tenant assessment student and published revision', async () => {
    await migrate(); await seedPublished(); const id=await attempt();
    const answer=(org:string, revision:number, questionId:string)=>pool.query('INSERT INTO quiz_attempt_answers(organization_id,attempt_id,assessment_id,published_revision,question_id,answer_value) VALUES($1,$2,$3,$4,$5,$6)',[org,id,f.assessmentId,revision,questionId,JSON.stringify('a')]);
    await assert.rejects(answer(f.orgB,1,'mcq'),{code:'23503'});
    await assert.rejects(answer(f.orgA,2,'mcq'),{code:'23503'});
    await assert.rejects(answer(f.orgA,1,'foreign'),{code:'23503'});
    await answer(f.orgA,1,'mcq');
    await assert.rejects(pool.query("INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,grading_source,quiz_attempt_id) VALUES($1,$2,$3,$4,10,'QUIZ_AUTO',$5)",[quizKey('grade'),f.orgA,f.assessmentId,f.foreignStudent.id,id]),{code:'23503'});
    await assert.rejects(pool.query("INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score,grading_source,quiz_attempt_id,graded_by) VALUES($1,$2,$3,$4,10,'QUIZ_AUTO',$5,$6)",[quizKey('grade'),f.orgA,f.assessmentId,f.student.id,id,f.teacher.id]),{code:'23514'});
  });
  it('protects started academic records from assessment/course cascade and rejects negative revisions', async () => {
    await migrate(); await seedPublished(); const id=await attempt();
    await assert.rejects(pool.query('DELETE FROM assessments WHERE id=$1',[f.assessmentId]),{code:'23503'});
    await assert.rejects(pool.query('DELETE FROM courses WHERE id=$1',[f.courseId]),{code:'23503'});
    for (const column of ['answer_revision','review_revision']) await assert.rejects(pool.query(`UPDATE quiz_attempts SET ${column}=-1 WHERE id=$1`,[id]),{code:'23514'});
    assert.equal((await pool.query('SELECT count(*) FROM quiz_attempts WHERE id=$1',[id])).rows[0].count,'1');
  });
  it('enforces quiz RLS for a non-owner non-bypass role including missing tenant and writes', async () => {
    await migrate(); await seedPublished(); await attempt();
    const role=quizKey('quiz_rls');
    await pool.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await pool.query(`GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT,INSERT,UPDATE,DELETE ON assessment_quizzes,quiz_questions,quiz_attempts,quiz_attempt_answers TO ${role}`);
    const client=await pool.connect();
    try {
      await client.query('BEGIN'); await client.query(`SET LOCAL ROLE ${role}`);
      for (const tenant of ['',f.orgB,f.orgA]) {
        await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenant]);
        for (const table of ['assessment_quizzes','quiz_questions','quiz_attempts']) assert.equal((await client.query(`SELECT count(*) FROM ${table}`)).rows[0].count,tenant===f.orgA?'1':'0');
      }
      await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[f.orgB]);
      await assert.rejects(client.query('INSERT INTO quiz_attempt_answers(organization_id,attempt_id,assessment_id,published_revision,question_id) SELECT $1,$2,$3,1,$4',[f.orgA,quizKey('attempt'),f.assessmentId,'mcq']),{code:'42501'});
    } finally {await client.query('ROLLBACK');client.release();await pool.query(`DROP OWNED BY ${role}; DROP ROLE ${role}`);}
  });
});
