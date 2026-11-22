import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, after, beforeEach, describe, it } from 'node:test';
import type { Server } from 'node:http';
import pg from 'pg';
import { createApp } from '../server.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { gradebookPersistence } from '../server/platform/gradebookPersistence.ts';
import * as gradebookModule from '../server/platform/gradebookPersistence.ts';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import { closePostgresPool, withTenantClient } from '../src/db/postgres.ts';
import { quizKey, quizTestUrl, createQuizFixture, type QuizFixture } from './helpers/quizFixtures.ts';

const connectionString=quizTestUrl();
const helpers=gradebookModule as unknown as {
  lockQuizAssessmentContext(client:pg.PoolClient,org:string,actor:{id:string;email:string;role:string},assessmentId:string,access:'STAFF'|'STUDENT'):Promise<any>;
  lockQuizStudentEvidence(client:pg.PoolClient,org:string,studentId:string,course:any):Promise<{exists:boolean;globalActive:boolean;activeMembership:boolean;eligible:boolean}>;
};
describe('Existing academic paths preserve quiz ownership', {skip:!connectionString}, () => {
  let pool:pg.Pool, f:QuizFixture, server:Server, base:string;
  const saved={NODE_ENV:process.env.NODE_ENV,DATABASE_URL:process.env.DATABASE_URL,AUTH_SECRET:process.env.AUTH_SECRET,ONLINE_ASSESSMENTS_ENABLED:process.env.ONLINE_ASSESSMENTS_ENABLED};
  before(async () => {
    assert.ok(connectionString);
    await closePostgresPool();
    process.env.NODE_ENV='test'; process.env.DATABASE_URL=connectionString; process.env.AUTH_SECRET='isolated-quiz-guards-test'; process.env.ONLINE_ASSESSMENTS_ENABLED='false';
    pool=new pg.Pool({connectionString,max:8});
    const app=await createApp({identityRepository:new PostgresIdentityRepository(()=>pool)});
    server=await new Promise<Server>(resolve=>{const listening=app.listen(0,'127.0.0.1',()=>resolve(listening));});
    base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/v1`;
  });
  beforeEach(async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(fs.readFileSync(new URL('../src/db/schema.sql',import.meta.url),'utf8'));
    f=await createQuizFixture(pool);
  });
  after(async () => {
    server?.closeAllConnections(); if(server) await new Promise<void>(resolve=>server.close(()=>resolve()));
    await closePostgresPool(); await pool?.end();
    for(const [key,value] of Object.entries(saved)){if(value===undefined) delete process.env[key];else process.env[key]=value;}
  });
  async function attach(published=false) {
    if(published){
      await pool.query('INSERT INTO assessment_quizzes(organization_id,assessment_id,draft_revision,published_revision,published_at,max_score,course_id,subject_id,classroom_id,term_id,academic_year_id) SELECT organization_id,id,1,1,now(),max_score,course_id,subject_id,classroom_id,term_id,academic_year_id FROM assessments WHERE id=$1',[f.assessmentId]);
      await pool.query("UPDATE assessments SET status='PUBLISHED' WHERE id=$1",[f.assessmentId]);
    } else await pool.query('INSERT INTO assessment_quizzes(organization_id,assessment_id) VALUES($1,$2)',[f.orgA,f.assessmentId]);
  }
  async function attempt(status='IN_PROGRESS') {
    const id=quizKey('attempt');
    await pool.query("INSERT INTO quiz_attempts(id,organization_id,assessment_id,student_id,published_revision,status,submitted_at) VALUES($1,$2,$3,$4,1,$5::varchar,CASE WHEN $5::varchar='NEEDS_REVIEW' THEN now() ELSE NULL END)",[id,f.orgA,f.assessmentId,f.student.id,status]);
    return id;
  }
  const rejects=(promise:Promise<unknown>,code:string,status=409)=>assert.rejects(promise,(error:any)=>error.code===code&&error.httpStatus===status);
  async function waitForCourseBlock() {
    const until=Date.now()+5000;
    do {
      const result=await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query ILIKE '%courses%' LIMIT 1");
      if(result.rowCount) return;
      await new Promise(resolve=>setTimeout(resolve,10));
    } while(Date.now()<until);
    assert.fail('Expected concurrent course operation to wait on the academic parent lock');
  }
  it('blocks ordinary grade batches and initial direct publication even with new starts disabled', async () => {
    await attach();
    await rejects(gradebookPersistence.recordGrades(f.assessmentId,f.orgA,f.teacher,[{studentId:f.student.id,score:8}]),'QUIZ_MANAGED_ASSESSMENT');
    await rejects(gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.teacher,{status:'PUBLISHED'}),'QUIZ_PUBLISH_REQUIRED');
    assert.equal((await pool.query('SELECT count(*) FROM assessment_grades')).rows[0].count,'0');
    assert.equal((await pool.query('SELECT status FROM assessments WHERE id=$1',[f.assessmentId])).rows[0].status,'DRAFT');
  });
  it('freezes every published content/reference/deadline edit after close and admin reopen', async () => {
    await attach(true);
    for(const patch of [{maxScore:20},{dueDate:'2030-01-01T00:00:00Z'},{title:'changed'},{description:'changed'},{weightPercentage:50},{courseId:f.courseId}]) {
      await rejects(gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,patch),'QUIZ_PUBLISHED_IMMUTABLE');
    }
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.teacher,{status:'CLOSED'});
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{status:'DRAFT'});
    await rejects(gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{maxScore:11}),'QUIZ_PUBLISHED_IMMUTABLE');
  });
  it('does not archive submitted work that still needs manual review',async()=>{
    await attach(true);await attempt('NEEDS_REVIEW');
    await rejects(gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{status:'ARCHIVED'}),'QUIZ_REVIEW_PENDING');
  });
  it('retains started work and maps assessment/course deletion to safe HTTP409',async()=>{
    await attach(true);const id=await attempt();
    await rejects(gradebookPersistence.deleteAssessment(f.assessmentId,f.orgA,f.admin),'QUIZ_RECORD_RETAINED');
    await rejects(academicPersistence.deleteCourse(f.courseId,f.orgA),'QUIZ_RECORD_RETAINED');
    for(const path of [`/gradebook/assessments/${f.assessmentId}`,`/courses/${f.courseId}`]){
      const response=await fetch(base+path,{method:'DELETE',headers:{Authorization:`Bearer ${f.admin.token}`}});
      const body=await response.text();assert.equal(response.status,409,body);assert.doesNotMatch(body,/constraint|SELECT|DELETE FROM|postgres/i);
    }
    assert.equal((await pool.query('SELECT count(*) FROM quiz_attempts WHERE id=$1',[id])).rows[0].count,'1');
  });
  it('fails relevant writes closed on incomplete schema instead of silently treating quiz as manual',async()=>{
    await attach();await pool.query('DROP TABLE quiz_attempt_answers');
    await rejects(gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.admin,{status:'PUBLISHED'}),'QUIZ_SCHEMA_UNAVAILABLE',503);
    await rejects(academicPersistence.deleteCourse(f.courseId,f.orgA),'QUIZ_SCHEMA_UNAVAILABLE',503);
  });
  it('leaves ordinary manual assessments, grades and unstarted deletion unchanged',async()=>{
    await gradebookPersistence.updateAssessment(f.assessmentId,f.orgA,f.teacher,{status:'PUBLISHED'});
    await gradebookPersistence.recordGrades(f.assessmentId,f.orgA,f.teacher,[{studentId:f.student.id,score:8}]);
    assert.equal((await pool.query('SELECT score,grading_source FROM assessment_grades WHERE assessment_id=$1',[f.assessmentId])).rows[0].score,'8.00');
    assert.equal((await gradebookPersistence.getAssessment(f.assessmentId,f.orgA,f.teacher) as {onlineQuiz?:unknown}).onlineQuiz,undefined);
    const manual=await gradebookPersistence.createAssessment(f.orgA,f.admin,{courseId:f.courseId,title:quizKey('manual'),status:'DRAFT',maxScore:10});
    await gradebookPersistence.deleteAssessment(manual.id,f.orgA,f.admin);
  });
  it('returns quiz metadata only on attachments and preserves historical student identity evidence',async()=>{
    await attach(true);
    assert.deepEqual((await gradebookPersistence.getAssessment(f.assessmentId,f.orgA,f.teacher) as {onlineQuiz?:unknown}).onlineQuiz,{publishedRevision:1});
    await withTenantClient(f.orgA,async client=>{
      const ctx=await helpers.lockQuizAssessmentContext(client,f.orgA,f.student,f.assessmentId,'STUDENT');
      assert.equal(ctx.course.organizationId,f.orgA);
      assert.equal((await helpers.lockQuizStudentEvidence(client,f.orgA,f.student.id,ctx.course)).eligible,true);
    });
    await pool.query("UPDATE student_records SET status='WITHDRAWN' WHERE organization_id=$1 AND student_id=$2",[f.orgA,f.student.id]);
    await withTenantClient(f.orgA,async client=>{
      const ctx=await helpers.lockQuizAssessmentContext(client,f.orgA,f.student,f.assessmentId,'STUDENT');
      assert.deepEqual(await helpers.lockQuizStudentEvidence(client,f.orgA,f.student.id,ctx.course),{exists:true,globalActive:true,activeMembership:true,eligible:false});
    });
  });
  it('course deletion waits for a starting attempt then preserves its committed record',async()=>{
    await attach(true);const client=await pool.connect();let deletion:Promise<boolean>|undefined;
    try {
      await client.query('BEGIN');
      await helpers.lockQuizAssessmentContext(client,f.orgA,f.student,f.assessmentId,'STUDENT');
      const id=quizKey('attempt');
      await client.query('INSERT INTO quiz_attempts(id,organization_id,assessment_id,student_id,published_revision) VALUES($1,$2,$3,$4,1)',[id,f.orgA,f.assessmentId,f.student.id]);
      deletion=academicPersistence.deleteCourse(f.courseId,f.orgA);deletion.catch(()=>{});
      await waitForCourseBlock();await client.query('COMMIT');
      await rejects(deletion,'QUIZ_RECORD_RETAINED');
      assert.equal((await pool.query('SELECT count(*) FROM quiz_attempts WHERE id=$1',[id])).rows[0].count,'1');
    } finally {await client.query('ROLLBACK');client.release();if(deletion) await deletion.catch(()=>{});}
  });
  it('a start waiting behind a course deletion rechecks and cannot create an orphan',async()=>{
    await attach(true);const client=await pool.connect();let start:Promise<unknown>|undefined;
    try {
      await client.query('BEGIN');await client.query('SELECT id FROM courses WHERE organization_id=$1 AND id=$2 FOR UPDATE',[f.orgA,f.courseId]);
      start=withTenantClient(f.orgA,c=>helpers.lockQuizAssessmentContext(c,f.orgA,f.student,f.assessmentId,'STUDENT'));start.catch(()=>{});
      await waitForCourseBlock();
      await client.query('DELETE FROM courses WHERE organization_id=$1 AND id=$2',[f.orgA,f.courseId]);await client.query('COMMIT');
      await assert.rejects(start,(error:any)=>error.httpStatus===404);
    } finally {await client.query('ROLLBACK');client.release();if(start) await start.catch(()=>{});}
  });
  it('teacher reassignment waits for policy locking and revokes the former owner in the next transaction',async()=>{
    const client=await pool.connect();let update:Promise<unknown>|undefined;
    try {
      await client.query('BEGIN');await helpers.lockQuizAssessmentContext(client,f.orgA,f.teacher,f.assessmentId,'STAFF');
      update=pool.query('UPDATE courses SET teacher_id=$1 WHERE id=$2',[f.admin.id,f.courseId]);update.catch(()=>{});
      await waitForCourseBlock();await client.query('COMMIT');await update;
      await assert.rejects(withTenantClient(f.orgA,c=>helpers.lockQuizAssessmentContext(c,f.orgA,f.teacher,f.assessmentId,'STAFF')),(error:any)=>error.httpStatus===403);
    } finally {await client.query('ROLLBACK');client.release();if(update) await update.catch(()=>{});}
  });
});
