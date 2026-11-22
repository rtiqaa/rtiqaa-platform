import assert from 'node:assert/strict';
import fs from 'node:fs';
import {after,before,beforeEach,describe,it} from 'node:test';
import pg from 'pg';
import {quizAuthoring} from '../server/platform/quiz/authoring.ts';
import {gradebookPersistence} from '../server/platform/gradebookPersistence.ts';
import {closePostgresPool} from '../src/db/postgres.ts';
import {createQuizFixture,quizKey,quizTestUrl,type QuizFixture} from './helpers/quizFixtures.ts';

const connectionString=quizTestUrl();
describe('Durable authorized quiz authoring and immutable publication',{skip:!connectionString},()=>{
  let pool:pg.Pool,f:QuizFixture;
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
  const save=(revision=0,questions=f.questions,id=f.assessmentId)=>quizAuthoring.saveDraft(f.orgA,f.teacher,id,{expectedDraftRevision:revision,questions});
  async function publish(id=f.assessmentId){await save(0,f.questions,id);return quizAuthoring.publish(f.orgA,f.teacher,id,1);}
  const rejects=(promise:Promise<unknown>,status:number)=>assert.rejects(promise,(error:any)=>error.httpStatus===status);
  it('returns an editable revision0 without attaching and durably saves revision1 across pool restart',async()=>{
    const empty=await quizAuthoring.getDraft(f.orgA,f.teacher,f.assessmentId);
    assert.deepEqual(empty,{assessmentId:f.assessmentId,draftRevision:0,publishedRevision:null,editable:true,questions:[]});
    assert.equal((await pool.query('SELECT count(*) FROM assessment_quizzes')).rows[0].count,'0');
    const first=await save();assert.equal(first.draftRevision,1);assert.deepEqual(first.questions,f.questions);
    await closePostgresPool();assert.deepEqual(await quizAuthoring.getDraft(f.orgA,f.teacher,f.assessmentId),first);
  });
  it('rejects stale concurrent draft saves without losing the winning question set',async()=>{
    await save();const a=structuredClone(f.questions),b=structuredClone(f.questions);a[0].prompt='First';b[0].prompt='Second';
    const results=await Promise.allSettled([save(1,a),save(1,b)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal((results.find(r=>r.status==='rejected') as PromiseRejectedResult).reason.httpStatus,409);
    const winner=(results.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<any>).value;
    assert.deepEqual(await quizAuthoring.getDraft(f.orgA,f.teacher,f.assessmentId),winner);
    assert.equal(winner.draftRevision,2);
  });
  it('invalid draft batches and pre-existing manual grades cannot attach or leave partial rows/audits',async()=>{
    const invalid=structuredClone(f.questions);invalid[0].points=2.49;
    await rejects(save(0,invalid),400);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_quizzes')).rows[0].count,'0');
    assert.equal((await pool.query("SELECT count(*) FROM audit_logs WHERE action LIKE 'QUIZ_%'")).rows[0].count,'0');
    await pool.query('INSERT INTO assessment_grades(id,organization_id,assessment_id,student_id,score) VALUES($1,$2,$3,$4,7)',[quizKey('grade'),f.orgA,f.assessmentId,f.student.id]);
    await rejects(save(),409);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_quizzes')).rows[0].count,'0');
  });
  it('only current authorized staff can attach and read a draft',async()=>{
    await rejects(quizAuthoring.getDraft(f.orgA,f.student,f.assessmentId),403);
    await rejects(quizAuthoring.saveDraft(f.orgA,f.foreignStudent,f.assessmentId,{expectedDraftRevision:0,questions:f.questions}),403);
    await save();await pool.query('UPDATE courses SET teacher_id=$1 WHERE id=$2',[f.admin.id,f.courseId]);
    await rejects(quizAuthoring.getDraft(f.orgA,f.teacher,f.assessmentId),403);
    assert.equal((await quizAuthoring.getDraft(f.orgA,f.admin,f.assessmentId)).draftRevision,1);
  });
  it('requires an unpublished DRAFT parent and rejects stale publication',async()=>{
    await pool.query("UPDATE assessments SET status='PUBLISHED' WHERE id=$1",[f.assessmentId]);await rejects(save(),409);
    await pool.query("UPDATE assessments SET status='DRAFT' WHERE id=$1",[f.assessmentId]);await save();
    await rejects(quizAuthoring.publish(f.orgA,f.teacher,f.assessmentId,0),409);
    assert.equal((await pool.query('SELECT published_revision FROM assessment_quizzes')).rows[0].published_revision,null);
  });
  it('publishes a pinned snapshot and never allows content edits after admin reopen',async()=>{
    await pool.query("UPDATE assessments SET due_date=clock_timestamp()+interval '1 day' WHERE id=$1",[f.assessmentId]);
    const published=await publish();assert.equal(published.publishedRevision,1);assert.equal(published.editable,false);
    const original=(await pool.query('SELECT * FROM assessment_quizzes WHERE assessment_id=$1',[f.assessmentId])).rows[0];
    assert.equal(Number(original.max_score),10);assert.equal(original.course_id,f.courseId);assert.ok(original.deadline instanceof Date);
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.teacher,{status:'CLOSED'});
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{status:'DRAFT'});
    await rejects(save(1),409);
    await rejects(quizAuthoring.publish(f.orgA,f.admin,f.assessmentId,1),409);
    assert.deepEqual((await pool.query('SELECT * FROM assessment_quizzes WHERE assessment_id=$1',[f.assessmentId])).rows[0],original);
  });
  it('rejects an expired publication deadline after locks without publishing assessment or audit',async()=>{
    await pool.query("UPDATE assessments SET due_date=clock_timestamp()-interval '1 second' WHERE id=$1",[f.assessmentId]);await save();
    await rejects(quizAuthoring.publish(f.orgA,f.teacher,f.assessmentId,1),400);
    assert.equal((await pool.query('SELECT status FROM assessments WHERE id=$1',[f.assessmentId])).rows[0].status,'DRAFT');
    assert.equal((await pool.query("SELECT count(*) FROM audit_logs WHERE action='QUIZ_PUBLISHED'")).rows[0].count,'0');
  });
  it('rolls publication and status back if its mandatory audit fails and never audits question text',async()=>{
    await save();
    await pool.query("CREATE FUNCTION fail_quiz_publish_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='QUIZ_PUBLISHED' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_quiz_publish BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_quiz_publish_audit()");
    await assert.rejects(quizAuthoring.publish(f.orgA,f.teacher,f.assessmentId,1));
    assert.equal((await pool.query('SELECT published_revision FROM assessment_quizzes')).rows[0].published_revision,null);
    assert.equal((await pool.query('SELECT status FROM assessments WHERE id=$1',[f.assessmentId])).rows[0].status,'DRAFT');
    const audits=(await pool.query("SELECT details FROM audit_logs WHERE action LIKE 'QUIZ_%'")).rows;
    assert.doesNotMatch(JSON.stringify(audits),/correctOptionId|correctAnswer|prompt|اشرح|اختر/);
  });
  it('lists eligible own-school metadata without keys and retains submitted history after withdrawal',async()=>{
    await publish();
    const available=await quizAuthoring.listAvailable(f.orgA,f.student);assert.equal(available.items.length,1);
    assert.equal(available.items[0].assessmentId,f.assessmentId);
    assert.doesNotMatch(JSON.stringify(available),/questions|correctOptionId|correctAnswer|answer_key|rubric|اختر/);
    await rejects(quizAuthoring.listAvailable(f.orgA,f.parent),403);
    await pool.query("UPDATE student_records SET status='WITHDRAWN' WHERE organization_id=$1 AND student_id=$2",[f.orgA,f.student.id]);
    assert.equal((await quizAuthoring.listAvailable(f.orgA,f.student)).items.length,0);
    const id=quizKey('attempt');
    await pool.query("INSERT INTO quiz_attempts(id,organization_id,assessment_id,student_id,published_revision,status,submitted_at) VALUES($1,$2,$3,$4,1,'NEEDS_REVIEW',now())",[id,f.orgA,f.assessmentId,f.student.id]);
    const history=await quizAuthoring.listAvailable(f.orgA,f.student);assert.equal(history.items[0].attemptId,id);assert.equal(history.items[0].status,'NEEDS_REVIEW');
    assert.equal((await quizAuthoring.listAvailable(f.orgB,f.foreignStudent)).items.length,0);
  });
  it('uses a bounded50-item opaque cursor without duplicates and rejects malformed cursors',async()=>{
    for(let i=0;i<51;i++){
      const item=await gradebookPersistence.createAssessment(f.orgA,f.admin,{courseId:f.courseId,title:quizKey('page'),status:'DRAFT',maxScore:10});await publish(item.id);
    }
    const page1=await quizAuthoring.listAvailable(f.orgA,f.student);assert.equal(page1.items.length,50);assert.equal(typeof page1.nextCursor,'string');
    const page2=await quizAuthoring.listAvailable(f.orgA,f.student,page1.nextCursor);assert.equal(page2.items.length,1);assert.equal(page2.nextCursor,undefined);
    assert.equal(new Set([...page1.items,...page2.items].map((item:any)=>item.assessmentId)).size,51);
    await rejects(quizAuthoring.listAvailable(f.orgA,f.student,'not-json'),400);
  });
  it('defaults new authoring to disabled and fails closed for an incomplete schema',async()=>{
    for(const flag of [undefined,'false','TRUE','1']){
      if(flag===undefined)delete process.env.ONLINE_ASSESSMENTS_ENABLED;else process.env.ONLINE_ASSESSMENTS_ENABLED=flag;
      await rejects(save(),503);
    }
    process.env.ONLINE_ASSESSMENTS_ENABLED='true';await pool.query('DROP TABLE quiz_attempt_answers');await rejects(save(),503);
    assert.equal((await pool.query('SELECT count(*) FROM assessment_quizzes')).rows[0].count,'0');
  });
});
