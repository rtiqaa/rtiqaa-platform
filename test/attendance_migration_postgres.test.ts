import { before, beforeEach, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFile } from 'node:child_process';
import { runMigrations } from '../src/db/migrate.ts';
import { attendanceIntegrityPreflight, attendanceIntegrityVerification } from '../src/db/attendanceIntegrityPreflight.ts';
import { attendanceTestUrl, migration005, resetAttendanceSchema, attendanceFixtures, seedSession } from './helpers/attendanceFixtures.ts';
import { certificateFixture, postgresTlsFixture } from './helpers/attendanceTlsFixture.ts';

describe('PostgreSQL attendance migration 005 safety', {skip:!attendanceTestUrl},()=>{
  let pool: pg.Pool;
  before(()=>{pool=new pg.Pool({connectionString:attendanceTestUrl});});
  beforeEach(async()=>{await resetAttendanceSchema(pool,false); await attendanceFixtures(pool);});
  after(async()=>{await pool?.end();});
  async function row(id: string, sessionId: string|null, org='a', student='student_a', course: string|null=`course_${org}`) {
    await pool.query(`INSERT INTO attendance_records(id,organization_id,session_id,course_id,classroom_id,student_id,recorded_by,date,status,notes)
      VALUES($1,$2,$3,$4,$5,$6,$7,'2026-10-15','PRESENT','Historical note')`,[id,org,sessionId,course,`class_${org}`,student,`teacher_${org}`]);
  }
  async function apply() {
    const client=await pool.connect();
    try { await client.query('BEGIN'); await client.query(migration005); await client.query("INSERT INTO _schema_migrations(version) VALUES('005_attendance_session_integrity') ON CONFLICT DO NOTHING"); await client.query('COMMIT'); }
    catch(error){await client.query('ROLLBACK');throw error;} finally{client.release();}
  }
  async function unchangedFailure(pattern: RegExp) {
    const before=(await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows;
    await assert.rejects(apply,pattern);
    assert.deepEqual((await pool.query('SELECT * FROM attendance_records ORDER BY id')).rows,before);
    assert.equal((await pool.query("SELECT 1 FROM pg_constraint WHERE conname='uq_attendance_records_unique'")).rowCount,1);
    assert.equal((await pool.query("SELECT 1 FROM _schema_migrations WHERE version='005_attendance_session_integrity'")).rowCount,0);
  }
  it('fresh database reaches 005 through the official runner; repeat runner is a no-op',async()=>{
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    const old={DIRECT_DATABASE_URL:process.env.DIRECT_DATABASE_URL,RUN_MIGRATIONS:process.env.RUN_MIGRATIONS};
    process.env.DIRECT_DATABASE_URL=attendanceTestUrl!;process.env.RUN_MIGRATIONS='true';
    try {
      const first=await runMigrations();assert.equal(first.success,true);assert.equal(first.appliedMigrations?.includes('005_attendance_session_integrity'),true);
      assert.equal((await attendanceIntegrityVerification(pool)).ok,true);
      const second=await runMigrations();assert.equal(second.success,true);assert.deepEqual(second.appliedMigrations,[]);
    }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  });
  it('upgrades 004 with zero data loss and supports replay of the same SQL',async()=>{
    await seedSession(pool);await row('linked','session_a');const old=(await pool.query('SELECT * FROM attendance_records')).rows;
    await apply();await apply();assert.deepEqual((await pool.query('SELECT * FROM attendance_records')).rows,old);
    assert.equal((await attendanceIntegrityVerification(pool)).ok,true);
  });
  it('uniquely backfills legacy records and retains unmatched records as NULL',async()=>{
    await seedSession(pool);await row('unique',null);await row('unmatched',null,'b','student_b');
    const report=await attendanceIntegrityPreflight(pool);
    assert.equal(report.total_records,2);assert.equal(report.unlinked_records,2);assert.equal(report.unique_backfill_records,1);assert.equal(report.unmatched_legacy_records,1);assert.equal(report.ok,true);
    await apply();const rows=(await pool.query('SELECT id,session_id,notes FROM attendance_records ORDER BY id')).rows;
    assert.deepEqual(rows,[{id:'unique',session_id:'session_a',notes:'Historical note'},{id:'unmatched',session_id:null,notes:'Historical note'}]);
  });
  it('ambiguous legacy records abort before backfill or dropping constraints',async()=>{
    await seedSession(pool);await seedSession(pool,'session_second','a',4);await row('ambiguous',null);
    assert.equal((await attendanceIntegrityPreflight(pool)).ambiguous_records,1);
    await unchangedFailure(/ATTENDANCE_005_AMBIGUOUS_LEGACY/);
  });
  it('duplicates that unique backfill would introduce abort atomically',async()=>{
    await seedSession(pool,'class_session','a',1,null);
    await row('linked','class_session','a','student_a',null);await row('unlinked',null,'a','student_a',null);
    assert.equal((await attendanceIntegrityPreflight(pool)).duplicate_session_students,1);
    await unchangedFailure(/ATTENDANCE_005_DUPLICATE_STUDENT_SESSION/);
  });
  it('invalid linked tenant/context history aborts without repair',async()=>{
    await seedSession(pool,'foreign','b');await row('bad','foreign');
    assert.equal((await attendanceIntegrityPreflight(pool)).invalid_session_references,1);
    await unchangedFailure(/ATTENDANCE_005_INVALID_SESSION_REFERENCE/);
  });
  it('two periods permit separate student records while duplicate session/student is rejected',async()=>{
    await apply();await seedSession(pool);await seedSession(pool,'session_second','a',4);
    await row('first','session_a');await row('second','session_second');
    await assert.rejects(()=>row('duplicate','session_a'),(e:any)=>e.code==='23505');
    assert.equal((await pool.query('SELECT * FROM attendance_records')).rowCount,2);
  });
  it('read-only CLI reports 004 legacy counts and verifies 005 without changing data',async()=>{
    await seedSession(pool);await row('legacy',null);
    const before=(await pool.query('SELECT * FROM attendance_records')).rows;
    const certificates=certificateFixture();
    let proxy: Awaited<ReturnType<typeof postgresTlsFixture>>|undefined;
    try {
      const direct=new URL(attendanceTestUrl!);
      proxy=await postgresTlsFixture(certificates.directory,{host:direct.hostname,port:Number(direct.port||5432)});
      direct.hostname='localhost';direct.port=String(proxy.port);
      const env={...process.env,DIRECT_DATABASE_URL:direct.toString(),NODE_EXTRA_CA_CERTS:`${certificates.directory}/root.pem`,PGSSLMODE:'verify-full'};
      // Async child execution lets this process service the local TLS proxy.
      const run=async(args:string[]=[])=>{
        return new Promise<{stdout:string;stderr:string}>((resolve,reject)=>{
          execFile(process.execPath,['node_modules/tsx/dist/cli.mjs','scripts/preflight-attendance-integrity.ts',...args],{env,timeout:15000},(error,stdout,stderr)=>{
            if(error) reject(new Error('Isolated verified-TLS preflight CLI failed.'));
            else resolve({stdout,stderr});
          });
        });
      };
      const preflight=await run();assert.equal(JSON.parse(preflight.stdout).unique_backfill_records,1);
      assert.deepEqual((await pool.query('SELECT * FROM attendance_records')).rows,before);
      await apply();const verify=await run(['--verify']);assert.equal(JSON.parse(verify.stdout).checks.tenant_fk,true);
    } finally {await proxy?.dispose();certificates.dispose();}
  });
  it('unrecognized schema shape is detected before data backfill',async()=>{
    await seedSession(pool);await row('legacy',null);await pool.query('ALTER TABLE attendance_records RENAME CONSTRAINT uq_attendance_records_unique TO unexpected_unique');
    assert.equal((await attendanceIntegrityPreflight(pool)).ok,false);await assert.rejects(apply,/ATTENDANCE_005_UNSUPPORTED_SCHEMA/);
    assert.equal((await pool.query("SELECT session_id FROM attendance_records WHERE id='legacy'")).rows[0].session_id,null);
  });
  it('composite FK rejects a session in another tenant and preserves linked history on delete',async()=>{
    await apply();await seedSession(pool);await seedSession(pool,'foreign','b');
    await assert.rejects(()=>row('bad','foreign'),(e:any)=>e.code==='23503');
    await row('valid','session_a');await assert.rejects(()=>pool.query("DELETE FROM attendance_sessions WHERE id='session_a'"),(e:any)=>e.code==='23503');
  });
});
