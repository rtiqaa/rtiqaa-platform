import assert from 'node:assert/strict';
import fs from 'node:fs';
import {after,before,beforeEach,describe,it} from 'node:test';
import pg from 'pg';
import {quizAuthoring} from '../server/platform/quiz/authoring.ts';
import {gradebookPersistence} from '../server/platform/gradebookPersistence.ts';
import {closePostgresPool} from '../src/db/postgres.ts';
import {createQuizFixture,quizKey,quizTestUrl,type QuizFixture} from './helpers/quizFixtures.ts';

const connectionString=quizTestUrl();
describe('Revisioned quiz review and atomic finalization',{skip:!connectionString},()=>{
  let pool:pg.Pool,f:QuizFixture;
  let attempts:any,review:any;
  before(async()=>{ const a='../server/platform/quiz/attempts.ts',r='../server/platform/quiz/review.ts'; attempts=(await import(a)).quizAttempts;review=(await import(r)).quizReview; });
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

  async function submitted() {
    await quizAuthoring.saveDraft(f.orgA,f.teacher,f.assessmentId,{expectedDraftRevision:0,questions:f.questions});
    await quizAuthoring.publish(f.orgA,f.teacher,f.assessmentId,1);
    const a=await attempts.start(f.orgA,f.student,f.assessmentId);
    await attempts.saveAnswers(f.orgA,f.student,a.id,{expectedAnswerRevision:0,answers:[{questionId:'mcq',value:'b'},{questionId:'short',value:'My explanation'}]});
    await attempts.submit(f.orgA,f.student,a.id,1);return a.id;
  }
  const reject=(p:Promise<unknown>,status:number)=>assert.rejects(p,(e:any)=>e.httpStatus===status);
  it('lists submitted work and saves only required short-answer marks with review revisions',async()=>{
    const id=await submitted();
    const queue=await review.list(f.orgA,f.teacher,f.assessmentId);assert.equal(queue.items.length,1);
    const initial=await review.get(f.orgA,f.teacher,id);assert.deepEqual(initial.requiredManualIds,['short']);
    await reject(review.save(f.orgA,f.teacher,id,{expectedReviewRevision:0,finalize:false,marks:[{questionId:'mcq',score:1}]}),400);
    await reject(review.save(f.orgA,f.teacher,id,{expectedReviewRevision:0,finalize:false,marks:[{questionId:'short',score:7.01}]}),400);
    const marked=await review.save(f.orgA,f.teacher,id,{expectedReviewRevision:0,finalize:false,marks:[{questionId:'short',score:4}]});
    assert.equal(marked.reviewRevision,1);assert.equal(marked.result,undefined);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_grades')).rows[0].count,'0');
    assert.equal((await attempts.getStudentAttempt(f.orgA,f.student,id)).answerRevision,1);
  });
  it('conflicting reviewers cannot overwrite accepted marks and identical finalization is idempotent',async()=>{
    const id=await submitted();
    const outcomes=await Promise.allSettled([4,5].map(score=>review.save(f.orgA,f.teacher,id,{expectedReviewRevision:0,finalize:false,marks:[{questionId:'short',score}]})));
    assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
    assert.equal((outcomes.find(r=>r.status==='rejected') as PromiseRejectedResult).reason.httpStatus,409);
    const input={expectedReviewRevision:1,finalize:true,marks:[{questionId:'short',score:6}]};
    const final=await review.save(f.orgA,f.teacher,id,input);
    assert.equal(final.result.score,8.5);assert.equal(final.result.gradingSource,'QUIZ_REVIEW');
    assert.deepEqual(await review.save(f.orgA,f.admin,id,input),final);
    await reject(review.save(f.orgA,f.teacher,id,{...input,marks:[{questionId:'short',score:5}]}),409);
    await reject(review.save(f.orgA,f.teacher,id,{...input,finalize:false}),409);
    const grades=(await pool.query('SELECT score,graded_by FROM assessment_grades WHERE quiz_attempt_id=$1',[id])).rows;
    assert.equal(grades.length,1);assert.equal(grades[0].graded_by,f.teacher.id);
    assert.equal((await pool.query("SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action='QUIZ_FINALIZED'",[id])).rows[0].count,'1');
  });
  it('current staff can review historical submitted work after withdrawal while CLOSED',async()=>{
    const id=await submitted();
    await pool.query("UPDATE student_records SET status='WITHDRAWN' WHERE student_id=$1",[f.student.id]);
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.teacher,{status:'CLOSED'});
    await reject(gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{status:'ARCHIVED'}),409);
    const final=await review.save(f.orgA,f.teacher,id,{expectedReviewRevision:0,finalize:true,marks:[{questionId:'short',score:7}]});
    assert.equal(final.result.score,9.5);
    await closePostgresPool();assert.deepEqual(await review.get(f.orgA,f.teacher,id),final);
  });
  it('rejects parents, foreign schools and reassigned teachers',async()=>{
    const id=await submitted();
    await reject(review.get(f.orgA,f.parent,id),403);
    await reject(review.get(f.orgB,f.foreignStudent,id),403);
    await pool.query('UPDATE courses SET teacher_id=$1 WHERE id=$2',[f.admin.id,f.courseId]);
    await reject(review.get(f.orgA,f.teacher,id),403);
    assert.equal((await review.get(f.orgA,f.admin,id)).attemptId,id);
  });
  it('rolls marks grade and revision back if finalization audit fails',async()=>{
    const id=await submitted();
    await pool.query("CREATE FUNCTION fail_quiz_review_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='QUIZ_FINALIZED' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_quiz_review BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_quiz_review_audit()");
    await assert.rejects(review.save(f.orgA,f.teacher,id,{expectedReviewRevision:0,finalize:true,marks:[{questionId:'short',score:5}]}));
    const current=await review.get(f.orgA,f.teacher,id);assert.equal(current.status,'NEEDS_REVIEW');assert.equal(current.reviewRevision,0);assert.deepEqual(current.marks,[]);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_grades')).rows[0].count,'0');
  });
});
