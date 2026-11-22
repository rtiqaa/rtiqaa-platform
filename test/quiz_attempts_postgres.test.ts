import assert from 'node:assert/strict';
import fs from 'node:fs';
import {after,before,beforeEach,describe,it} from 'node:test';
import pg from 'pg';
import {quizAuthoring} from '../server/platform/quiz/authoring.ts';
import {gradebookPersistence} from '../server/platform/gradebookPersistence.ts';
import {closePostgresPool} from '../src/db/postgres.ts';
import {createQuizFixture,quizKey,quizTestUrl,type QuizFixture} from './helpers/quizFixtures.ts';

const connectionString=quizTestUrl();
describe('Durable quiz attempts and atomic submissions',{skip:!connectionString},()=>{
  let pool:pg.Pool,f:QuizFixture;
  let attempts: any;
  before(async () => { const modulePath = '../server/platform/quiz/attempts.ts'; attempts = (await import(modulePath)).quizAttempts; });
  const saved={NODE_ENV:process.env.NODE_ENV,DATABASE_URL:process.env.DATABASE_URL,AUTH_SECRET:process.env.AUTH_SECRET,ONLINE_ASSESSMENTS_ENABLED:process.env.ONLINE_ASSESSMENTS_ENABLED};
  before(async()=>{
    assert.ok(connectionString);
    await closePostgresPool();process.env.NODE_ENV='test';process.env.DATABASE_URL=connectionString;process.env.AUTH_SECRET='isolated-quiz-authoring-test';
    pool=new pg.Pool({connectionString,max:8});
  });
  beforeEach(async()=>{
    process.env.ONLINE_ASSESSMENTS_ENABLED='true';
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(fs.readFileSync(new URL('../src/db/schema.sql',import.meta.url),'utf8'));
    f=await createQuizFixture(pool);
  });
  after(async()=>{
    await closePostgresPool();await pool?.end();
    for(const[key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  });

  async function published(start = true) {
    await quizAuthoring.saveDraft(f.orgA,f.teacher,f.assessmentId,{expectedDraftRevision:0,questions:f.questions});
    await quizAuthoring.publish(f.orgA,f.teacher,f.assessmentId,1);
    return start ? attempts.start(f.orgA,f.student,f.assessmentId) : undefined;
  }
  const rejected=(p:Promise<unknown>,status:number)=>assert.rejects(p,(e:any)=>e.httpStatus===status);
  it('concurrent starts return one durable attempt; flag-off resumes the existing attempt',async()=>{
    await published(false);
    const [a,b]=await Promise.all([attempts.start(f.orgA,f.student,f.assessmentId),attempts.start(f.orgA,f.student,f.assessmentId)]);
    assert.equal(a.id,b.id);
    assert.equal((await pool.query('SELECT count(*) FROM quiz_attempts')).rows[0].count,'1');
    await closePostgresPool(); process.env.ONLINE_ASSESSMENTS_ENABLED='false';
    assert.deepEqual(await attempts.start(f.orgA,f.student,f.assessmentId),a);
    assert.doesNotMatch(JSON.stringify(a),/correctAnswer|correctOptionId|answer_key/);
  });
  it('rejects stale saves and invalid batches without overwriting accepted answers',async()=>{
    const a=await published();
    const saved=await attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'mcq',value:'b'}]});
    assert.equal(saved.answerRevision,1);
    await rejected(attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'mcq',value:'a'}]}),409);
    await rejected(attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:1,answers:[{questionId:'mcq',value:'a'},{questionId:'tf',value:'not_boolean'}]}),400);
    assert.deepEqual(await attempts.getStudentAttempt(f.orgA,f.student,a.id),saved);
  });
  it('double submit freezes objective scores and creates only one final grade and audit',async()=>{
    const a=await published();
    await attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'mcq',value:'b'},{questionId:'tf',value:false}]});
    const [first,replay]=await Promise.all([attempts.submit(f.orgA,f.student,a.id,1),attempts.submit(f.orgA,f.student,a.id,1)]);
    assert.deepEqual(replay,first);assert.equal(first.status,'GRADED');assert.equal(first.result.score,3);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_grades WHERE quiz_attempt_id=$1',[a.id])).rows[0].count,'1');
    assert.equal((await pool.query("SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action='QUIZ_FINALIZED'",[a.id])).rows[0].count,'1');
    assert.equal((await pool.query('SELECT graded_by,grading_source FROM assessment_grades WHERE quiz_attempt_id=$1',[a.id])).rows[0].graded_by,null);
    await rejected(attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:1,answers:[]}),409);
  });
  it('nonblank short answers remain pending without a final-grade row',async()=>{
    const a=await published();
    await attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'short',value:'My explanation'}]});
    const result=await attempts.submit(f.orgA,f.student,a.id,1);
    assert.equal(result.status,'NEEDS_REVIEW');assert.equal(result.result,undefined);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_grades')).rows[0].count,'0');
    await pool.query("UPDATE student_records SET status='WITHDRAWN' WHERE student_id=$1",[f.student.id]);
    assert.deepEqual(await attempts.getStudentAttempt(f.orgA,f.student,a.id),result);
    assert.deepEqual(await attempts.submit(f.orgA,f.student,a.id,1),result);
  });
  it('checks owner, school, membership and current eligibility',async()=>{
    const a=await published();
    await rejected(attempts.getStudentAttempt(f.orgA,f.parent,a.id),403);
    await rejected(attempts.getStudentAttempt(f.orgB,f.foreignStudent,a.id),404);
    await pool.query("UPDATE student_records SET status='WITHDRAWN' WHERE student_id=$1",[f.student.id]);
    await rejected(attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[]}),403);
    await rejected(attempts.getStudentAttempt(f.orgA,f.student,a.id),403);
    await pool.query("UPDATE organization_memberships SET status='REVOKED' WHERE id=$1",[f.student.membershipId]);
    await rejected(attempts.submit(f.orgA,f.student,a.id,0),403);
  });
  it('closing blocks unsent work and failed finalization audit rolls all writes back',async()=>{
    const a=await published();
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.teacher,{status:'CLOSED'});
    await rejected(attempts.submit(f.orgA,f.student,a.id,0),409);
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{status:'PUBLISHED'});
    await pool.query("CREATE FUNCTION fail_quiz_final_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='QUIZ_FINALIZED' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_quiz_final BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_quiz_final_audit()");
    await assert.rejects(attempts.submit(f.orgA,f.student,a.id,0));
    assert.equal((await attempts.getStudentAttempt(f.orgA,f.student,a.id)).status,'IN_PROGRESS');
    assert.equal((await pool.query('SELECT count(*) FROM assessment_grades')).rows[0].count,'0');
  });

  async function queuedOperations(first:()=>Promise<any>,second:()=>Promise<any>) {
    const blocker=await pool.connect();
    const pending:Promise<PromiseSettledResult<any>[]>[]=[];
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM assessments WHERE id=$1 FOR UPDATE',[f.assessmentId]);
      const waitForBlocked=async(count:number)=>{
        const deadline=Date.now()+10000;
        while(Date.now()<deadline) {
          const row=(await pool.query("SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM assessments%'")).rows[0];
          if(row.count>=count)return;
          await new Promise<void>(resolve=>setImmediate(resolve));
        }
        throw new Error('Expected operations to wait on the assessment lock');
      };
      pending.push(Promise.allSettled([first()])); await waitForBlocked(1);
      pending.push(Promise.allSettled([second()])); await waitForBlocked(2);
      await blocker.query('COMMIT');
      return (await Promise.all(pending)).flat();
    } finally { await blocker.query('ROLLBACK');blocker.release();await Promise.all(pending); }
  }
  it('queued save then stale submit preserves the accepted answer without finalizing',async()=>{
    const a=await published();
    const [save,submit]=await queuedOperations(
      ()=>attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'mcq',value:'b'}]}),
      ()=>attempts.submit(f.orgA,f.student,a.id,0));
    assert.equal(save.status,'fulfilled');assert.equal(submit.status,'rejected');
    const current=await attempts.getStudentAttempt(f.orgA,f.student,a.id);
    assert.equal(current.status,'IN_PROGRESS');assert.equal(current.answerRevision,1);
    assert.equal(current.answers[0].value,'b');
  });
  it('queued submit then save freezes the submitted answers and rejects late writes',async()=>{
    const a=await published();
    const [submit,save]=await queuedOperations(
      ()=>attempts.submit(f.orgA,f.student,a.id,0),
      ()=>attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'mcq',value:'b'}]}));
    assert.equal(submit.status,'fulfilled');assert.equal(save.status,'rejected');
    const current=await attempts.getStudentAttempt(f.orgA,f.student,a.id);
    assert.equal(current.status,'GRADED');assert.equal(current.result.score,0);
  });
});
