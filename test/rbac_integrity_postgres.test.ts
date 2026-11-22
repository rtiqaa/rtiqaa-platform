import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { getTeacherCourseScope, getSubmissionGradingScope, gradeAuthorizedSubmission } from '../server/platform/rbacPersistence.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import type { UserRole } from '../server/platform/types.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('RBAC tests require an isolated loopback test database');
  }
}

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL RBAC integrity for assignments and notifications', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let repo: PostgresIdentityRepository;
  let server: Server;
  let base = '';
  const key = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const orgA = key('rbac_a'), orgB = key('rbac_b');
  const classA = key('class'), classOther = key('class'), classB = key('class');
  const yearA = key('year'), yearOther = key('year'), yearB = key('year');
  const termA = key('term'), termB = key('term');
  const subjectA = key('subject'), subjectOther = key('subject'), subjectB = key('subject');
  const saved = { NODE_ENV:process.env.NODE_ENV, DATABASE_URL:process.env.DATABASE_URL, AUTH_SECRET:process.env.AUTH_SECRET };
  type Actor = { id:string; membershipId:string; token:string; role:UserRole };
  let adminA: Actor, adminB: Actor, teacherA: Actor, teacherB: Actor, peer: Actor;

  async function actor(role: UserRole, org = orgA, classroom?: string): Promise<Actor> {
    const id = key('user'), membershipId = key('member');
    await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$4,$5)', [id,org,`${id}@example.test`,id,role]);
    if (role !== 'SUPER_ADMIN') await pool.query('INSERT INTO organization_memberships(id,user_id,organization_id,role,status,classroom_id) VALUES($1,$2,$3,$4,\'ACTIVE\',$5)', [membershipId,id,org,role,classroom ?? null]);
    const user = await repo.getUserById(id);
    assert.ok(user);
    return { id,membershipId,role,token:generateToken(user,org,role,role === 'SUPER_ADMIN' ? undefined : membershipId,'ORGANIZATION') };
  }
  async function course(org = orgA, owner = org === orgA ? teacherA : teacherB) {
    const id = key('course');
    await pool.query('INSERT INTO courses(id,organization_id,subject_id,term_id,teacher_id,classroom_id,title) VALUES($1,$2,$3,$4,$5,$6,$7)', [id,org,org === orgA ? subjectA : subjectB,org === orgA ? termA : termB,owner.id,org === orgA ? classA : classB,id]);
    return id;
  }
  async function grant(teacher: Actor, courseId: string, values: { status?:string; subject?:string; classroom?:string; year?:string } = {}) {
    const id = key('grant');
    await pool.query('INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [id,orgA,teacher.id,courseId,values.subject ?? subjectA,values.classroom ?? classA,values.year ?? yearA,values.status ?? 'ACTIVE']);
    return id;
  }
  async function student(org = orgA, classroom = org === orgA ? classA : classB) {
    const result = await actor('STUDENT',org,classroom);
    await pool.query(`INSERT INTO student_records(id,organization_id,student_id,national_id,date_of_birth,gender,admission_date,emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,nationality)
      VALUES($1,$2,$3,$4,'2012-01-01','FEMALE','2026-09-01','Guardian','+967777000001','GUARDIAN',NULL)`, [key('sis'),org,result.id,result.id]);
    await pool.query('INSERT INTO student_enrollments(id,organization_id,student_id,classroom_id,academic_year_id) VALUES($1,$2,$3,$4,$5)', [key('enroll'),org,result.id,classroom,org === orgA ? yearA : yearB]);
    return result;
  }
  async function fixture(org = orgA) {
    const courseId = await course(org), assignmentId = key('assignment'), submissionId = key('submission');
    const learner = await student(org);
    await pool.query('INSERT INTO assignments(id,organization_id,course_id,title,description,max_score,due_date) VALUES($1,$2,$3,$4,\'Fixture\',20,\'2026-12-01\')', [assignmentId,org,courseId,assignmentId]);
    await pool.query('INSERT INTO submissions(id,organization_id,assignment_id,student_id,submission_text) VALUES($1,$2,$3,$4,\'Answer\')', [submissionId,org,assignmentId,learner.id]);
    return { courseId,assignmentId,submissionId,learner };
  }
  async function request(method: string, route: string, body?: unknown, who = adminA) {
    const response = await fetch(`${base}${route}`, { method,headers:{ 'Content-Type':'application/json',Authorization:`Bearer ${who.token}` },...(body === undefined ? {} : { body:JSON.stringify(body) }) });
    return { status:response.status,body:await response.json() };
  }
  const grade = (id: string, who: Actor, score: unknown = 17) => request('PUT',`/assignments/submissions/${id}/grade`,{ score,teacherFeedback:'Reviewed' },who);
  const broadcast = (who: Actor, classroomId: unknown, extra: object = {}) => request('POST','/notifications/broadcast',{ title:'RBAC fixture',body:'Scoped announcement',channels:['IN_APP'],...(classroomId === undefined ? {} : { classroomId }),...extra },who);
  function denied(response: { status:number; body:unknown }) { assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(response)); }
  async function snapshot(id: string) { return (await pool.query('SELECT * FROM submissions WHERE id=$1', [id])).rows; }
  async function notices() { const result = await pool.query('SELECT id, organization_id AS "organizationId", recipient_id AS "recipientId" FROM notifications WHERE organization_id = ANY($1::varchar[]) ORDER BY created_at, id', [[orgA, orgB]]); return result.rows; }

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production'; process.env.DATABASE_URL = productionTls.connectionString; process.env.AUTH_SECRET = 'isolated-rbac-test-signing-secret';
    pool = new pg.Pool({ connectionString,max:8 }); repo = new PostgresIdentityRepository(() => pool);
    // Existing integration-test fixtures only; the deployment migration runner is not called here.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const file of ['../src/db/schema.sql','../src/db/migrations/002_universal_identity_and_sis.sql','../src/db/migrations/003_durable_identity.sql','../src/db/migrations/009_durable_notifications.sql']) await pool.query(fs.readFileSync(new URL(file,import.meta.url),'utf8'));
    await pool.query("INSERT INTO _schema_migrations(version) VALUES('001_initial_schema'),('002_universal_identity_and_sis'),('003_durable_identity')");
    for (const [org,year,term,classroom,subject] of [[orgA,yearA,termA,classA,subjectA],[orgB,yearB,termB,classB,subjectB]]) {
      await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [org]);
      await pool.query("INSERT INTO academic_years(id,organization_id,name,start_date,end_date,is_current) VALUES($1,$2,'Current','2026-09-01','2027-06-01',TRUE)", [year,org]);
      await pool.query("INSERT INTO terms(id,organization_id,academic_year_id,name,start_date,end_date) VALUES($1,$2,$3,'Term','2026-09-01','2026-12-31')", [term,org,year]);
      const level = key('level'); await pool.query("INSERT INTO grade_levels(id,organization_id,name) VALUES($1,$2,'Grade')", [level,org]);
      await pool.query("INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,'Class')", [classroom,org,level]);
      await pool.query("INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,'Subject',$1)", [subject,org]);
      if (org === orgA) await pool.query("INSERT INTO classrooms(id,organization_id,grade_level_id,name) VALUES($1,$2,$3,'Other')", [classOther,org,level]);
    }
    await pool.query("INSERT INTO academic_years(id,organization_id,name,start_date,end_date) VALUES($1,$2,'Other','2027-09-01','2028-06-01')", [yearOther,orgA]);
    await pool.query("INSERT INTO subjects(id,organization_id,name,code) VALUES($1,$2,'Other',$1)", [subjectOther,orgA]);
    adminA = await actor('ORG_ADMIN'); adminB = await actor('ORG_ADMIN',orgB); teacherA = await actor('TEACHER'); teacherB = await actor('TEACHER',orgB); peer = await actor('TEACHER');
    const app = await createApp({ identityRepository:repo });
    server = await new Promise<Server>(resolve => { const listening = app.listen(0,'127.0.0.1',() => resolve(listening)); });
    base = `http://127.0.0.1:${(server.address() as { port:number }).port}/api/v1`;
  });
  after(async () => {
    server?.closeAllConnections(); if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await closePostgresPool(); await pool?.end();
    for (const [name,value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('primary and active exact secondary teachers can read, create and grade in the durable course scope', async () => {
    const item = await fixture();
    assert.ok((await getTeacherCourseScope(orgA,teacherA.id)).courseIds.has(item.courseId));
    assert.equal((await grade(item.submissionId,teacherA)).status,200);
    const secondary = await actor('TEACHER'); await grant(secondary,item.courseId);
    assert.equal((await request('GET',`/assignments/${item.assignmentId}`,undefined,secondary)).status,200);
    assert.equal((await grade(item.submissionId,secondary,18)).status,200);
    assert.equal(Number((await snapshot(item.submissionId))[0].score),18);
    assert.equal((await request('POST','/assignments',{ courseId:item.courseId,title:'Scoped homework',maxScore:20,dueDate:'2026-12-01' },secondary)).status,200);
  });
  it('inactive and mismatched secondary assignments deny reads and mutations without writing', async t => {
    const item = await fixture();
    for (const [name,values] of [['inactive',{ status:'INACTIVE' }],['subject',{ subject:subjectOther }],['classroom',{ classroom:classOther }],['year',{ year:yearOther }],['foreign references',{ subject:subjectB,classroom:classB,year:yearB }]] as const) {
      await t.test(name,async () => {
        const secondary = await actor('TEACHER'); await grant(secondary,item.courseId,values);
        assert.ok(!(await getTeacherCourseScope(orgA,secondary.id)).courseIds.has(item.courseId));
        const before = await snapshot(item.submissionId);
        const assignmentsBefore = (await pool.query('SELECT count(*)::int AS n FROM assignments WHERE organization_id=$1',[orgA])).rows[0].n;
        denied(await grade(item.submissionId,secondary));
        denied(await request('GET',`/assignments/${item.assignmentId}`,undefined,secondary));
        denied(await request('POST','/assignments',{ courseId:item.courseId,title:key('rejected'),maxScore:20,dueDate:'2026-12-01' },secondary));
        assert.deepEqual(await snapshot(item.submissionId),before);
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM assignments WHERE organization_id=$1',[orgA])).rows[0].n,assignmentsBefore);
      });
    }
  });
  it('inactive users and non-active/non-teaching memberships cannot retain assignment privileges', async t => {
    const item = await fixture();
    for (const condition of ['SUSPENDED','PENDING','REVOKED','INACTIVE_USER','OTHER_ROLE']) await t.test(condition,async () => {
      const secondary = await actor('TEACHER'); await grant(secondary,item.courseId);
      if (condition === 'INACTIVE_USER') await pool.query('UPDATE users SET is_active=FALSE WHERE id=$1',[secondary.id]);
      else if (condition === 'OTHER_ROLE') await pool.query("UPDATE organization_memberships SET role='PARENT' WHERE id=$1",[secondary.membershipId]);
      else await pool.query('UPDATE organization_memberships SET status=$2 WHERE id=$1',[secondary.membershipId,condition]);
      const before = await snapshot(item.submissionId);
      assert.equal((await getTeacherCourseScope(orgA,secondary.id)).courseIds.size,0);
      denied(await grade(item.submissionId,secondary)); assert.deepEqual(await snapshot(item.submissionId),before);
    });
  });
  it('tenant-scoped direct submission lookup and mutation cannot reveal another school submission or course', async () => {
    const item = await fixture(), foreign = await fixture(orgB);
    assert.equal(await getSubmissionGradingScope(orgA,foreign.submissionId),undefined);
    assert.equal((await getSubmissionGradingScope(orgA,item.submissionId))?.courseId,item.courseId);
    const before = await snapshot(foreign.submissionId);
    assert.equal((await grade(foreign.submissionId,teacherA)).status,404);
    denied(await request('GET',`/assignments/${foreign.assignmentId}`,undefined,teacherA));
    denied(await request('POST','/assignments',{ courseId:foreign.courseId,title:'Foreign',maxScore:20,dueDate:'2026-12-01' },teacherA));
    denied(await broadcast(teacherA,classB)); denied(await broadcast(adminA,classB));
    assert.deepEqual(await snapshot(foreign.submissionId),before);
    const list = await request('GET',`/assignments?courseId=${foreign.courseId}`,undefined,teacherA);
    assert.deepEqual(list.body.data,[]);
  });
  it('unassigned teachers cannot grade or read peer submissions; admins and global SUPER_ADMIN retain allowed grading', async () => {
    const item = await fixture(), before = await snapshot(item.submissionId);
    assert.equal((await grade(item.submissionId,peer)).status,403);
    assert.deepEqual(await snapshot(item.submissionId),before);
    assert.equal((await grade(item.submissionId,adminA,19)).status,200);
    const platformAdmin = await actor('SUPER_ADMIN');
    assert.equal((await grade(item.submissionId,platformAdmin,20)).status,200);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM organization_memberships WHERE user_id=$1',[platformAdmin.id])).rows[0].n,0);
  });
  it('a primary teacher with another primary organization remains authorized by the current school membership', async () => {
    const owner = await actor('TEACHER');
    const courseId = await course(orgA,owner);
    await pool.query('UPDATE users SET organization_id=$2 WHERE id=$1',[owner.id,orgB]);
    assert.ok((await getTeacherCourseScope(orgA,owner.id)).courseIds.has(courseId));
    const response = await request('POST','/assignments',{ courseId,title:'Membership-scoped assignment',maxScore:20,dueDate:'2026-12-01' },owner);
    assert.equal(response.status,200,JSON.stringify(response.body));
  });
  it('primary ownership cannot authorize corrupted cross-tenant course references', async t => {
    for (const [column,value] of [['subject_id',subjectB],['classroom_id',classB],['term_id',termB]] as const) await t.test(column,async () => {
      const item = await fixture();
      const previous = (await pool.query(`SELECT ${column} AS value FROM courses WHERE id=$1`,[item.courseId])).rows[0].value;
      try {
        await pool.query(`UPDATE courses SET ${column}=$2 WHERE id=$1`,[item.courseId,value]);
        assert.ok(!(await getTeacherCourseScope(orgA,teacherA.id)).courseIds.has(item.courseId));
        const before = await snapshot(item.submissionId); denied(await grade(item.submissionId,teacherA)); assert.deepEqual(await snapshot(item.submissionId),before);
      } finally { await pool.query(`UPDATE courses SET ${column}=$2 WHERE id=$1`,[item.courseId,previous]); }
    });
  });
  it('out-of-range, non-finite and coerced scores produce deterministic 4xx and preserve the full stored submission', async t => {
    const item = await fixture(); await grade(item.submissionId,teacherA,10);
    for (const [name,score] of [['above maximum',21],['negative',-1],['string','17'],['null',null],['boolean',true],['NaN',NaN],['Infinity',Infinity],['precision',10.001]] as const) await t.test(name,async () => {
      const before = await snapshot(item.submissionId); const response = await grade(item.submissionId,teacherA,score);
      denied(response); assert.deepEqual(await snapshot(item.submissionId),before);
    });
    await assert.rejects(gradeAuthorizedSubmission(orgA,teacherA,item.submissionId,Infinity),/VALID_SCORE_REQUIRED/);
  });
  it('reassignment and withdrawal of an active grant remove mutation authority on the very next request', async () => {
    const item = await fixture(); const secondary = await actor('TEACHER'); const allocation = await grant(secondary,item.courseId);
    assert.equal((await grade(item.submissionId,secondary)).status,200);
    await pool.query("UPDATE teacher_assignments SET status='INACTIVE' WHERE id=$1",[allocation]);
    const before = await snapshot(item.submissionId); denied(await grade(item.submissionId,secondary)); assert.deepEqual(await snapshot(item.submissionId),before);
    await pool.query('UPDATE courses SET teacher_id=$2 WHERE id=$1',[item.courseId,peer.id]);
    denied(await grade(item.submissionId,teacherA)); assert.deepEqual(await snapshot(item.submissionId),before);
    assert.equal((await grade(item.submissionId,peer,16)).status,200);
  });
  it('concurrent grant revocation waits for the authorized grading transaction and blocks subsequent writes', async () => {
    const item = await fixture(), secondary = await actor('TEACHER');
    const allocation = await grant(secondary,item.courseId);
    const appPool = getPostgresPool()!;
    const originalConnect = appPool.connect;
    const connections: Array<{ client:pg.PoolClient; query:pg.PoolClient['query'] }> = [];
    let reachedWrite!: () => void, resumeWrite!: () => void;
    const atWrite = new Promise<void>(resolve => { reachedWrite = resolve; });
    const mayWrite = new Promise<void>(resolve => { resumeWrite = resolve; });
    let intercepted = false, gradingPid = 0;
    (appPool as any).connect = async () => {
      const client = await (originalConnect as () => Promise<pg.PoolClient>).call(appPool);
      const query = client.query;
      connections.push({ client,query });
      (client as any).query = async (...args:any[]) => {
        if (!intercepted && /^\s*UPDATE submissions SET score\b/.test(String(args[0]))) {
          intercepted = true;
          gradingPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          reachedWrite();
          await mayWrite;
        }
        return query.apply(client,args as any);
      };
      return client;
    };
    const revoker = await pool.connect();
    let grading: ReturnType<typeof grade> | undefined;
    let revocation: Promise<pg.QueryResult> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await revoker.query('BEGIN');
      await revoker.query("SET LOCAL statement_timeout='10000'");
      const revokerPid = (await revoker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      grading = grade(item.submissionId,secondary);
      await Promise.race([atWrite,new Promise<never>((_,reject) => { timer = setTimeout(() => reject(new Error('Grading never reached its write boundary')),5000); })]);
      clearTimeout(timer);
      revocation = revoker.query("UPDATE teacher_assignments SET status='INACTIVE' WHERE id=$1",[allocation]);
      const deadline = Date.now()+5000;
      let blocked = false;
      while (Date.now()<deadline) {
        const blockers = (await pool.query('SELECT pg_blocking_pids($1) AS ids',[revokerPid])).rows[0].ids as number[];
        if (blockers.includes(gradingPid)) { blocked = true; break; }
        await new Promise(resolve => setTimeout(resolve,10));
      }
      assert.equal(blocked,true,'The grant lock must survive until the grade write commits');
      resumeWrite();
      assert.equal((await grading).status,200);
      await revocation;
      await revoker.query('COMMIT');
      const before = await snapshot(item.submissionId);
      assert.equal((await grade(item.submissionId,secondary,19)).status,403);
      assert.deepEqual(await snapshot(item.submissionId),before);
    } finally {
      clearTimeout(timer); resumeWrite();
      await grading?.catch(() => {}); await revocation?.catch(() => {});
      await revoker.query('ROLLBACK').catch(() => {}); revoker.release();
      appPool.connect = originalConnect;
      for (const connection of connections) connection.client.query = connection.query;
    }
  });
  it('teacher broadcasts require an assigned classroom and cannot widen role, tenant or classroom scope', async t => {
    await fixture();
    for (const [name,classroom,extra] of [['missing',undefined,{}],['unassigned',classOther,{}],['foreign',classB,{}],['other audience',classA,{ targetRole:'TEACHER' }],['invalid classroom',[],{}],['invalid channel',classA,{ channels:['UNKNOWN'] }]] as const) await t.test(name,async () => {
      const before = await notices(); denied(await broadcast(teacherA,classroom,extra)); assert.deepEqual(await notices(),before);
    });
    const before = (await notices()).length; const sent = await broadcast(teacherA,classA);
    assert.equal(sent.status,200,JSON.stringify(sent.body)); assert.ok(sent.body.data.recipientsCount > 0);
    assert.equal((await notices()).length-before,sent.body.data.recipientsCount);
    for (const notice of (await notices()).slice(before)) {
      const membership = (await pool.query('SELECT role,status,classroom_id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2',[orgA,notice.recipientId])).rows[0];
      assert.equal(membership.role,'STUDENT'); assert.equal(membership.status,'ACTIVE'); assert.equal(membership.classroom_id,classA);
    }
    const secondary = await actor('TEACHER'); const c = await course(orgA,peer); const allocation = await grant(secondary,c);
    assert.equal((await broadcast(secondary,classA)).status,200);
    await pool.query("UPDATE teacher_assignments SET status='INACTIVE' WHERE id=$1",[allocation]);
    const frozen = await notices(); denied(await broadcast(secondary,classA)); assert.deepEqual(await notices(),frozen);
  });
  it('admin school-wide broadcast stays tenant-scoped and excludes disabled recipients', async () => {
    const disabled = await student(); await pool.query("UPDATE organization_memberships SET status='SUSPENDED' WHERE id=$1",[disabled.membershipId]);
    const foreign = await student(orgB); const before = (await notices()).length;
    const sent = await broadcast(adminA,undefined,{ targetRole:'STUDENT' });
    assert.equal(sent.status,200,JSON.stringify(sent.body));
    const created = (await notices()).slice(before);
    assert.equal(created.length,sent.body.data.recipientsCount);
    assert.ok(!created.some((n:any) => n.recipientId === disabled.id || n.recipientId === foreign.id));
  });
  it('parents cannot enumerate assignment submissions and students require durable active enrollment/lifecycle eligibility', async () => {
    const item = await fixture(); const parent = await actor('PARENT');
    denied(await request('GET','/assignments',undefined,parent)); denied(await request('GET',`/assignments/${item.assignmentId}`,undefined,parent));
    assert.equal((await request('GET',`/assignments/${item.assignmentId}`,undefined,item.learner)).status,200);
    await pool.query("UPDATE student_enrollments SET status='TRANSFERRED' WHERE student_id=$1",[item.learner.id]);
    denied(await request('GET',`/assignments/${item.assignmentId}`,undefined,item.learner));
    const before = await snapshot(item.submissionId);
    denied(await request('POST',`/assignments/${item.assignmentId}/submit`,{ submissionText:'Not eligible' },item.learner));
    assert.deepEqual(await snapshot(item.submissionId),before);
  });
  it('a valid student submission uses school membership and persists without creating duplicate submissions', async () => {
    const item = await fixture();
    await pool.query('UPDATE users SET organization_id=$2 WHERE id=$1',[item.learner.id,orgB]);
    const response = await request('POST',`/assignments/${item.assignmentId}/submit`,{ submissionText:'Revised answer' },item.learner);
    assert.equal(response.status,200,JSON.stringify(response.body));
    assert.equal(response.body.data.id,item.submissionId);
    assert.equal(response.body.data.organizationId,orgA);
    assert.equal(response.body.data.fileAttachmentUrl,'');
    const stored = await snapshot(item.submissionId);
    assert.equal(stored.length,1); assert.equal(stored[0].submission_text,'Revised answer');
    assert.equal(stored[0].file_attachment_url,'');
    const read = await request('GET',`/assignments/${item.assignmentId}`,undefined,item.learner);
    assert.equal(read.status,200);
    assert.equal(read.body.data.mySubmission.submissionText,'Revised answer');
    assert.equal(read.body.data.mySubmission.fileAttachmentUrl,'');
  });
});
