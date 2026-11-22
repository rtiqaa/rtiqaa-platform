import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import { before, beforeEach, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import { academicPersistence } from '../server/platform/academicPersistence.ts';
import type { UserRole } from '../server/platform/types.ts';
import { attendanceTestUrl, resetAttendanceSchema, attendanceFixtures } from './helpers/attendanceFixtures.ts';

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL attendance integrity', {skip:!attendanceTestUrl},()=>{
  let pool: pg.Pool,repo:PostgresIdentityRepository,server:Server,base:string;
  const saved={NODE_ENV:process.env.NODE_ENV,DATABASE_URL:process.env.DATABASE_URL,AUTH_SECRET:process.env.AUTH_SECRET};
  const tokens=new Map<string,string>();
  before(async()=>{
    await closePostgresPool();
    assert.ok(attendanceTestUrl);
    productionTls = await createPostgresTlsFixture(attendanceTestUrl);
    process.env.POSTGRES_CA_CERT = productionTls.ca;
    process.env.NODE_ENV='production';process.env.DATABASE_URL=productionTls.connectionString;process.env.AUTH_SECRET='isolated-attendance-test-secret';
    pool=new pg.Pool({connectionString:attendanceTestUrl,max:10});repo=new PostgresIdentityRepository(()=>pool);
    await resetAttendanceSchema(pool);await attendanceFixtures(pool);
    const app=await createApp({identityRepository:repo});server=await new Promise<Server>(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/v1/attendance`;
  });
  beforeEach(async()=>{await resetAttendanceSchema(pool);await attendanceFixtures(pool);tokens.clear();});
  after(async()=>{
    server?.closeAllConnections();if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));await closePostgresPool();await pool?.end();
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });
  async function token(user:string) {
    if(!tokens.has(user)){const u=await repo.getUserById(user);assert.ok(u);const org=user.endsWith('_b')?'b':'a';tokens.set(user,generateToken(u,org,u.role as UserRole,u.role==='SUPER_ADMIN'?undefined:`member_${user}`,'ORGANIZATION'));}
    return tokens.get(user)!;
  }
  async function request(method:string,path:string,body?:unknown,user='teacher_a'){
    const response=await fetch(`${base}${path}`,{method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${await token(user)}`},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,body:await response.json()};
  }
  const input={classroomId:'class_a',courseId:'course_a',date:'2026-10-15',periodNumber:1};
  async function create(extra:object={},user='teacher_a') {const r=await request('POST','/sessions',{...input,...extra},user);assert.equal(r.status,201,JSON.stringify(r));return r.body.data.id as string;}
  const records=(status='PRESENT')=>[{studentId:'student_a',status},{studentId:'probation_a',status:'EXCUSED'}];
  const roll=(session:string,rows:unknown=records(),user='teacher_a')=>request('POST',`/sessions/${session}/roll-call`,{records:rows},user);
  async function snapshot(){return{records:(await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows,sessions:(await pool.query('SELECT * FROM attendance_sessions ORDER BY id')).rows,audit:(await pool.query("SELECT * FROM audit_logs WHERE resource_type='AttendanceSession' ORDER BY id")).rows};}
  function denied(r:{status:number;body:unknown}){assert.ok(r.status>=400&&r.status<500,JSON.stringify(r));}
  async function rejectUnchanged(action:()=>Promise<{status:number;body:unknown}>){const old=await snapshot();denied(await action());assert.deepEqual(await snapshot(),old);}

  it('primary teacher creates and completes a durable roster including ACTIVE and PROBATION',async()=>{
    const s=await create();const d=await request('GET',`/sessions/${s}`);assert.equal(d.status,200);assert.deepEqual(d.body.data.roster.map((r:any)=>r.studentId).sort(),['probation_a','student_a']);
    assert.equal(d.body.data.session.totalStudents,2);assert.equal((await roll(s)).status,200);
    const after=await request('GET',`/sessions/${s}`);assert.equal(after.body.data.session.status,'COMPLETED');assert.equal(after.body.data.session.presentCount,1);assert.equal(after.body.data.session.excusedCount,1);
    assert.equal((await pool.query('SELECT * FROM attendance_records WHERE session_id=$1',[s])).rowCount,2);
    assert.equal((await pool.query("SELECT * FROM audit_logs WHERE resource_id=$1 AND action='RECORD_SESSION_ROLL_CALL'",[s])).rowCount,1);
  });
  it('active exact secondary teacher may create, read and complete',async()=>{const s=await create({},'secondary_a');assert.equal((await request('GET',`/sessions/${s}`,undefined,'secondary_a')).status,200);assert.equal((await roll(s,records(),'secondary_a')).status,200);});
  for(const[name,sql]of [
    ['inactive',"UPDATE teacher_assignments SET status='INACTIVE' WHERE id='grant_a'"],
    ['mismatched subject',"UPDATE teacher_assignments SET subject_id='subject_b' WHERE id='grant_a'"],
    ['mismatched classroom',"UPDATE teacher_assignments SET classroom_id='class_a2' WHERE id='grant_a'"],
    ['mismatched year',"UPDATE teacher_assignments SET academic_year_id='year_b' WHERE id='grant_a'"],
  ]) it(`${name} secondary assignment loses create/read/roll-call/delete authority`,async()=>{
    const s=await create({},'secondary_a');await pool.query(sql);await rejectUnchanged(()=>request('POST','/sessions',{...input,periodNumber:4},'secondary_a'));
    denied(await request('GET',`/sessions/${s}`,undefined,'secondary_a'));assert.deepEqual((await request('GET','/sessions',undefined,'secondary_a')).body.data,[]);
    await rejectUnchanged(()=>roll(s,records(),'secondary_a'));await rejectUnchanged(()=>request('DELETE',`/sessions/${s}`,undefined,'secondary_a'));
  });
  for(const[name,sql]of [
    ['inactive account',"UPDATE users SET is_active=FALSE WHERE id='teacher_a'"],
    ['suspended membership',"UPDATE organization_memberships SET status='SUSPENDED' WHERE user_id='teacher_a'"],
    ['revoked membership',"UPDATE organization_memberships SET status='REVOKED' WHERE user_id='teacher_a'"],
  ]) it(`rejects teacher ${name} on existing sessions`,async()=>{const s=await create();await pool.query(sql);await rejectUnchanged(()=>roll(s));denied(await request('GET',`/sessions/${s}`));});
  it('reassigned primary teacher loses authority although it created the session',async()=>{const s=await create();await pool.query("UPDATE courses SET teacher_id='peer_a' WHERE id='course_a'");await rejectUnchanged(()=>roll(s));await rejectUnchanged(()=>request('DELETE',`/sessions/${s}`));});
  it('rejects foreign course, classroom, session and teacher without leaking or writing',async()=>{
    await rejectUnchanged(()=>request('POST','/sessions',{...input,courseId:'course_b'}));await rejectUnchanged(()=>request('POST','/sessions',{...input,classroomId:'class_b'}));
    const s=await create();denied(await request('GET',`/sessions/${s}`,undefined,'teacher_b'));await rejectUnchanged(()=>roll(s,records(),'teacher_b'));
    await rejectUnchanged(()=>request('DELETE',`/sessions/${s}`,undefined,'teacher_b'));denied(await request('GET',`/sessions/${s}`,undefined,'admin_b'));
  });
  it('rejects course/classroom and course/year/subject tenant inconsistencies',async()=>{
    await rejectUnchanged(()=>request('POST','/sessions',{...input,classroomId:'class_a2'}));
    for(const sql of ["UPDATE courses SET subject_id='subject_b' WHERE id='course_a'","UPDATE courses SET term_id='term_b' WHERE id='course_a'"]){await pool.query(sql);await rejectUnchanged(()=>request('POST','/sessions',input));await pool.query("UPDATE courses SET subject_id='subject_a',term_id='term_a' WHERE id='course_a'");}
    await rejectUnchanged(()=>request('POST','/sessions',{...input,date:'2028-10-15'}));
  });
  for(const state of ['SUSPENDED','WITHDRAWN','TRANSFERRED','GRADUATED']) it(`${state} student is absent from eligible roster and cannot be recorded`,async()=>{
    const s=await create();await pool.query('UPDATE student_records SET status=$1 WHERE student_id=$2',[state,'student_a']);
    const d=await request('GET',`/sessions/${s}`);assert.deepEqual(d.body.data.roster.map((r:any)=>r.studentId),['probation_a']);await rejectUnchanged(()=>roll(s));
  });
  for(const[name,sql]of [
    ['inactive student account',"UPDATE users SET is_active=FALSE WHERE id='student_a'"],
    ['inactive student membership',"UPDATE organization_memberships SET status='SUSPENDED' WHERE user_id='student_a'"],
    ['wrong classroom',"UPDATE organization_memberships SET classroom_id='class_a2' WHERE user_id='student_a'"],
    ['inactive enrollment',"UPDATE student_enrollments SET status='TRANSFERRED' WHERE student_id='student_a'"],
    ['wrong enrollment year',"UPDATE student_enrollments SET academic_year_id='year_b' WHERE student_id='student_a'"],
  ]) it(`rejects ${name} before any partial write`,async()=>{const s=await create();await pool.query(sql);await rejectUnchanged(()=>roll(s));});
  it('rejects cross-tenant student and incomplete roster',async()=>{const s=await create();await rejectUnchanged(()=>roll(s,[...records(),{studentId:'student_b',status:'PRESENT'}]));await rejectUnchanged(()=>roll(s,[records()[0]]));});
  it('rejects duplicate IDs, invalid status and malformed record input',async()=>{
    const s=await create();for(const input of [[records()[0],records()[0]], [{studentId:'student_a',status:'UNKNOWN'}], [null],[],[{studentId:'student_a',status:'PRESENT',notes:{}}]]) await rejectUnchanged(()=>roll(s,input));
  });
  it('two periods retain independent records; replay cannot mutate the first or duplicate the second',async()=>{
    const first=await create();assert.equal((await roll(first)).status,200);const before=(await pool.query('SELECT * FROM attendance_records WHERE session_id=$1 ORDER BY id',[first])).rows;
    const second=await create({periodNumber:4});assert.equal((await roll(second,records('LATE'))).status,200);
    const rows=(await pool.query("SELECT session_id,status FROM attendance_records WHERE student_id='student_a' ORDER BY session_id")).rows;
    assert.equal(rows.length,2);assert.equal(rows.find(r=>r.session_id===first)?.status,'PRESENT');assert.equal(rows.find(r=>r.session_id===second)?.status,'LATE');
    const snapshotBefore=await snapshot();assert.equal((await roll(second,records('LATE'))).status,200);assert.deepEqual(await snapshot(),snapshotBefore);
    await rejectUnchanged(()=>roll(second,records('ABSENT')));assert.deepEqual((await pool.query('SELECT * FROM attendance_records WHERE session_id=$1 ORDER BY id',[first])).rows,before);
    const detail=await request('GET',`/sessions/${second}`);assert.equal(detail.body.data.session.lateCount,1);assert.equal(detail.body.data.session.totalStudents,2);
  });
  it('low-level durable persistence also keys formal writes by session/student',async()=>{
    const first=await create(),second=await create({periodNumber:4});
    const base={organizationId:'a',courseId:'course_a',classroomId:'class_a',studentId:'student_a',recordedBy:'teacher_a',date:'2026-10-15'};
    await academicPersistence.recordAttendanceBatch('a',[{...base,status:'PRESENT'}],first);await academicPersistence.recordAttendanceBatch('a',[{...base,status:'LATE'}],second);
    assert.equal((await academicPersistence.getAttendanceRecords('a',{sessionId:first}))[0].status,'PRESENT');assert.equal((await academicPersistence.getAttendanceRecords('a',{sessionId:second}))[0].status,'LATE');
  });
  it('completed and locked sessions cannot be changed or deleted; empty OPEN can be deleted with audit',async()=>{
    const s=await create();await roll(s);await rejectUnchanged(()=>request('DELETE',`/sessions/${s}`));await rejectUnchanged(()=>roll(s,records('ABSENT')));
    const open=await create({periodNumber:2});assert.equal((await request('DELETE',`/sessions/${open}`)).status,200);assert.equal((await pool.query('SELECT * FROM attendance_sessions WHERE id=$1',[open])).rowCount,0);
    const locked=await create({periodNumber:3});await pool.query("UPDATE attendance_sessions SET status='LOCKED' WHERE id=$1",[locked]);await rejectUnchanged(()=>roll(locked));await rejectUnchanged(()=>request('DELETE',`/sessions/${locked}`));
  });
  for(const stage of ['records','completion','audit']) it(`failure in ${stage} rolls back records, completion and audit while earlier periods survive`,async()=>{
    const first=await create();await roll(first);const second=await create({periodNumber:4});await roll(second,records('LATE'));const failing=await create({periodNumber:5});const old=await snapshot();
    const table=stage==='records'?'attendance_records':stage==='completion'?'attendance_sessions':'audit_logs';
    const operation=stage==='completion'?'UPDATE':'INSERT';
    const condition=stage==='records'?"NEW.student_id='probation_a'":stage==='completion'?"NEW.status='COMPLETED'":"NEW.action='RECORD_SESSION_ROLL_CALL'";
    await pool.query(`CREATE FUNCTION reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${condition} THEN RAISE EXCEPTION 'Fixture write failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_fixture BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION reject_fixture()`);
    const failure=await roll(failing,records('LATE'));assert.equal(failure.status,500);assert.deepEqual(await snapshot(),old);
  });
  it('concurrent identical completion is idempotent with one audit, and a different replay is rejected',async()=>{
    const s=await create();const results=await Promise.all([roll(s),roll(s)]);assert.deepEqual(results.map(r=>r.status),[200,200]);
    assert.equal((await pool.query('SELECT * FROM attendance_records WHERE session_id=$1',[s])).rowCount,2);assert.equal((await pool.query("SELECT * FROM audit_logs WHERE resource_id=$1 AND action='RECORD_SESSION_ROLL_CALL'",[s])).rowCount,1);
    await rejectUnchanged(()=>roll(s,records('LATE')));
  });
  it('concurrent differing completions have exactly one winner',async()=>{const s=await create();const results=await Promise.all([roll(s),roll(s,records('LATE'))]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal((await pool.query('SELECT * FROM attendance_records WHERE session_id=$1',[s])).rowCount,2);});
  it('duplicate session creation, including NULL course, has one winner under concurrency',async()=>{
    for(const courseId of ['course_a',undefined]) {const body={...input,courseId,periodNumber:courseId?1:4};const results=await Promise.all([request('POST','/sessions',body),request('POST','/sessions',body)]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);}
  });
  it('authority locks serialize grant revocation through roll-call commit',async()=>{
    const s=await create({},'secondary_a');const appPool=getPostgresPool()!;const originalConnect=appPool.connect;
    let release!:()=>void,locked!:()=>void;const gate=new Promise<void>(r=>release=r),seen=new Promise<void>(r=>locked=r);let gradingPid=0,hooked=false;
    (appPool as any).connect=async()=>{
      const client=await (originalConnect as unknown as ()=>Promise<pg.PoolClient>).call(appPool);const query=client.query.bind(client);
      if(!hooked){hooked=true;gradingPid=Number((await query('SELECT pg_backend_pid() AS pid')).rows[0].pid);(client as any).query=async(...args:any[])=>{const result=await(query as any)(...args);if(typeof args[0]==='string'&&args[0].startsWith('INSERT INTO attendance_records')){locked();await gate;}return result;};const originalRelease=client.release.bind(client);client.release=(...args:any[])=>{client.query=query;originalRelease(...args);};}
      return client;
    };
    const revoke=await pool.connect();let requestPromise:ReturnType<typeof roll>|undefined,revocation:Promise<pg.QueryResult>|undefined;
    try {
      requestPromise=roll(s,records(),'secondary_a');await Promise.race([seen,new Promise((_,reject)=>setTimeout(()=>reject(new Error('roll-call lock timeout')),5000))]);
      const revokePid=Number((await revoke.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      revocation=revoke.query("UPDATE teacher_assignments SET status='INACTIVE' WHERE id='grant_a'");
      let blocked=false;for(let i=0;i<100;i++){const b=await pool.query('SELECT pg_blocking_pids($1) AS pids',[revokePid]);if(b.rows[0].pids.includes(gradingPid)){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}
      assert.equal(blocked,true);release();assert.equal((await requestPromise).status,200);await revocation;
    }finally{release();await requestPromise?.catch(()=>{});await revocation?.catch(()=>{});revoke.release();appPool.connect=originalConnect;}
    await rejectUnchanged(()=>roll(s,records(),'secondary_a'));denied(await request('GET',`/sessions/${s}`,undefined,'secondary_a'));
  });
  it('student/parent session detail and summaries expose only self/durably linked child',async()=>{
    const s=await create();await roll(s);
    for(const user of ['student_a','parent_a']){const d=await request('GET',`/sessions/${s}`,undefined,user);assert.equal(d.status,200);assert.deepEqual(d.body.data.records.map((r:any)=>r.studentId),['student_a']);assert.equal(d.body.data.session.totalStudents,1);const all=await request('GET','/summary',undefined,user);assert.equal(all.body.data.totalDays,1);}
    denied(await request('GET','/student/probation_a',undefined,'student_a'));denied(await request('GET','/summary?studentId=probation_a',undefined,'parent_a'));
    await pool.query("DELETE FROM parent_student_links WHERE id='link_a'");denied(await request('GET',`/sessions/${s}`,undefined,'parent_a'));assert.deepEqual((await request('GET','/',undefined,'parent_a')).body.data,[]);
  });
  it('teacher and admin read scopes deny unrelated school/class and ignore historical creator rights',async()=>{
    const s=await create();await roll(s);assert.deepEqual((await request('GET','/',undefined,'peer_a')).body.data,[]);denied(await request('GET',`/sessions/${s}`,undefined,'peer_a'));
    denied(await request('GET','/student/student_a',undefined,'peer_a'));assert.deepEqual((await request('GET','/',undefined,'admin_b')).body.data,[]);denied(await request('GET','/student/student_a',undefined,'admin_b'));
    assert.equal((await request('GET','/',undefined,'admin_a')).body.data.length,2);
    await pool.query("UPDATE courses SET teacher_id='peer_a' WHERE id='course_a'");assert.deepEqual((await request('GET','/',undefined,'teacher_a')).body.data,[]);
  });
  it('history and completed roster survive later classroom, lifecycle and enrollment changes',async()=>{
    const s=await create();await roll(s);const open=await create({periodNumber:4});const old=(await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows;
    await pool.query("UPDATE organization_memberships SET classroom_id=NULL,status='SUSPENDED' WHERE user_id='student_a'; UPDATE student_records SET status='WITHDRAWN' WHERE student_id='student_a'; UPDATE student_enrollments SET status='TRANSFERRED' WHERE student_id='student_a'");
    const d=await request('GET',`/sessions/${s}`,undefined,'admin_a');assert.equal(d.body.data.session.totalStudents,2);assert.equal(d.body.data.roster.length,2);assert.equal((await request('GET','/student/student_a',undefined,'parent_a')).body.data.records.length,1);assert.deepEqual((await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows,old);
    denied(await request('GET',`/sessions/${open}`,undefined,'parent_a'));
    for(const status of ['PENDING','REVOKED']) {
      await pool.query('UPDATE organization_memberships SET status=$1 WHERE user_id=$2',[status,'student_a']);
      denied(await request('GET','/student/student_a',undefined,'parent_a'));
    }
    await pool.query("UPDATE organization_memberships SET status='SUSPENDED' WHERE user_id='student_a'");
    await pool.query("DELETE FROM parent_student_links WHERE id='link_a'");
    denied(await request('GET','/student/student_a',undefined,'parent_a'));
  });
  it('legacy/direct route uses formal completion atomically and cannot bypass eligibility or completed state',async()=>{
    const r=await request('POST','/',{...input,records:records()});assert.equal(r.status,200);const sid=r.body.data[0].sessionId;assert.ok(sid);assert.equal((await request('GET',`/sessions/${sid}`)).body.data.session.status,'COMPLETED');
    await rejectUnchanged(()=>request('POST','/',{...input,records:records('LATE')}));
    await rejectUnchanged(()=>request('POST','/',{...input,periodNumber:4,records:[...records(),{studentId:'student_b',status:'PRESENT'}]}));
    await rejectUnchanged(()=>request('POST','/',{sessionId:sid,classroomId:'class_b',records:records()}));
    await rejectUnchanged(()=>request('POST','/',{...input,periodNumber:4,records:records()},'peer_a'));
  });
  it('rejects explicit foreign year/term references and malformed date/period without writing',async()=>{
    for(const values of [{academicYearId:'year_b'},{termId:'term_b'},{periodNumber:0},{periodNumber:null},{periodNumber:1.5},{date:'2026-02-30'}]) await rejectUnchanged(()=>request('POST','/sessions',{...input,...values}));
  });
  it('PostgreSQL RLS hides another tenant attendance from a non-owner role',async()=>{
    const s=await create();await roll(s);await pool.query('CREATE ROLE attendance_test_reader NOSUPERUSER; GRANT USAGE ON SCHEMA public TO attendance_test_reader; GRANT SELECT ON attendance_records TO attendance_test_reader');
    const client=await pool.connect();
    try {await client.query('BEGIN');await client.query('SET LOCAL ROLE attendance_test_reader');await client.query("SELECT set_config('app.current_tenant_id','b',true)");assert.equal((await client.query('SELECT * FROM attendance_records')).rowCount,0);await client.query("SELECT set_config('app.current_tenant_id','a',true)");assert.equal((await client.query('SELECT * FROM attendance_records')).rowCount,2);await client.query('ROLLBACK');}
    finally{await client.query('ROLLBACK');client.release();await pool.query('DROP OWNED BY attendance_test_reader; DROP ROLE attendance_test_reader');}
  });
  it('unmigrated 004 rejects API writes with an explicit 503 and no partial changes',async()=>{
    await resetAttendanceSchema(pool,false);await attendanceFixtures(pool);
    const before=await snapshot();const r=await request('POST','/sessions',input);assert.equal(r.status,503);assert.equal(r.body.error,'ATTENDANCE_SCHEMA_UPGRADE_REQUIRED');assert.deepEqual(await snapshot(),before);
    const legacy=await request('POST','/',{...input,records:records()});assert.equal(legacy.status,503);assert.deepEqual(await snapshot(),before);
  });
  it('ORG_ADMIN and platform SUPER_ADMIN retain allowed completion behavior',async()=>{
    const s=await create({},'admin_a');assert.equal((await roll(s,records(),'admin_a')).status,200);
    await pool.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES('root_a',NULL,'root_a@example.test','Root','SUPER_ADMIN')");
    const second=await create({periodNumber:4},'root_a');assert.equal((await roll(second,records('LATE'),'root_a')).status,200);
  });
});
