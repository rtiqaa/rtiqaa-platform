import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import pg from 'pg';
import { PersonalLearningRepository } from '../server/platform/learning/personalLearningRepository.ts';
const url = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (url) {
 const parsed = new URL(url);
 if (!['127.0.0.1','localhost'].includes(parsed.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(parsed.pathname)) throw new Error('Refusing nonisolated database');
}
const activity = {prompt:'Question',options:[{id:'yes',text:'Yes'},{id:'no',text:'No'}],correctAnswerId:'yes',feedback:'Reason'};
const expireWhileBlocked = async (pool: pg.Pool, admin: pg.Pool, action: () => Promise<unknown>): Promise<void> => {
 await pool.query("UPDATE content_rights SET valid_until=clock_timestamp()+interval '2 seconds'");
 const blocker = await pool.connect();
 await blocker.query('BEGIN');
 await blocker.query("SELECT id FROM published_content_versions WHERE id='v' FOR UPDATE");
 const outcome = action().then(() => 'accepted', error => error instanceof Error ? error.message : 'unknown');
 try {
  let waiting = false;
  for (let iteration=0; iteration<100; iteration++) {
   const locks = await admin.query("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT v.metadata FROM published_content_versions%'");
   if (Number(locks.rows[0].count)>0) { waiting=true; break; }
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(waiting,true,'request waited while rights were valid');
  await pool.query("SELECT pg_sleep(greatest(0,extract(epoch FROM valid_until-clock_timestamp()))+0.05) FROM content_rights WHERE id='rights'");
 } finally { await blocker.query('COMMIT'); blocker.release(); }
 assert.equal(await outcome,'CONTENT_NOT_FOUND','rights must be rechecked after acquiring publication locks');
 await pool.query('UPDATE content_rights SET valid_until=NULL');
};
test('real PostgreSQL serializes replay, survives recreation/process restart, enforces RLS and revocation', {skip:!url}, async () => {
 const schema = `practice_${randomUUID().replaceAll('-','')}`;
 const role = `${schema}_role`;
 const admin = new pg.Pool({connectionString:url});
 let pool: pg.Pool | undefined;
 let restricted: pg.Pool | undefined;
 const activePool = (): pg.Pool => { if (!pool) throw new Error('Pool unavailable'); return pool; };
 const restrictedPool = (): pg.Pool => { if (!restricted) throw new Error('Pool unavailable'); return restricted; };
 try {
  await admin.query(`CREATE SCHEMA ${schema}`);
  pool = new pg.Pool({connectionString:url,options:`-c search_path=${schema}`});
  await pool.query('CREATE TABLE users(id VARCHAR(64) PRIMARY KEY)');
  await pool.query(readFileSync('src/db/migrations/011_content_publication.sql','utf8'));
  await pool.query(readFileSync('src/db/migrations/012_personal_learning_progress.sql','utf8'));
  await pool.query("INSERT INTO users VALUES('a'),('b')");
  await pool.query("INSERT INTO published_content_items(id,owner_account_id,status) VALUES('item','a','PUBLISHED')");
  await pool.query("INSERT INTO content_rights(id,content_item_id,owner_account_id,review_state,evidence_verified) VALUES('rights','item','a','VERIFIED',true)");
  await pool.query("INSERT INTO published_content_versions(id,content_item_id,rights_id,version,title,body,state,visibility,metadata) VALUES('v','item','rights',1,'Title','Body','PUBLISHED','PLATFORM_PUBLIC',$1),('v2','item','rights',2,'Next','Body','PUBLISHED','PLATFORM_PUBLIC',$1)",[JSON.stringify({personalLearningActivity:activity})]);
  const repo = new PersonalLearningRepository(activePool);
  const results = await Promise.all(Array.from({length:8},()=>repo.submit('a','v',{eventId:'once',answerId:'no'})));
  assert.equal(results.filter(result=>!result.duplicate).length,1);
  await repo.submit('a','v',{eventId:'correct',answerId:'yes'});
  const wrong = await repo.submit('a','v',{eventId:'later',answerId:'no'});
  assert.equal(wrong.progress?.completed,true);
  await assert.rejects(repo.submit('a','v2',{eventId:'once',answerId:'no'}),/EVENT_CONFLICT/);
  await assert.rejects(repo.submit('a','v',{eventId:'once',answerId:'yes'}),/EVENT_CONFLICT/);
  assert.equal((await repo.get('b','v')).progress,null);
  assert.equal((await repo.get('a','v2')).progress,null);
  await pool.end();
  pool = new pg.Pool({connectionString:url,options:`-c search_path=${schema}`});
  assert.equal((await new PersonalLearningRepository(activePool).get('a','v')).progress?.attempts,3);
  const script = `import pg from 'pg'; import { PersonalLearningRepository } from './server/platform/learning/personalLearningRepository.ts'; const p=new pg.Pool({connectionString:process.env.RTIQA_IDENTITY_TEST_DATABASE_URL,options:'-c search_path=${schema}'}); const s=await new PersonalLearningRepository(()=>p).get('a','v'); console.log(s.progress.attempts); await p.end();`;
  const child = spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',script],{encoding:'utf8',env:process.env});
  assert.equal(child.status,0,child.stderr);
  assert.equal(child.stdout.trim(),'3');
  await admin.query(`CREATE ROLE ${role}`);
  await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
  await admin.query(`GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
  restricted = new pg.Pool({connectionString:url,options:`-c search_path=${schema} -c role=${role}`});
  const scoped = new PersonalLearningRepository(restrictedPool);
  assert.equal((await scoped.get('b','v')).progress,null);
  assert.equal((await scoped.get('a','v')).progress?.attempts,3);
  assert.equal((await restricted.query('SELECT * FROM personal_learning_activity_progress')).rowCount,0);
  await restricted.query('BEGIN');
  await restricted.query("SELECT set_config('app.current_account_id','b',true)");
  await assert.rejects(restricted.query("INSERT INTO personal_learning_activity_progress VALUES('a','v2','{}')"),/row-level security/);
  await restricted.query('ROLLBACK');
  await pool.query("ALTER TABLE personal_learning_activity_progress ADD CONSTRAINT reject_fourth CHECK ((progress->>'attempts')::int < 4)");
  await assert.rejects(repo.submit('a','v',{eventId:'rollback',answerId:'yes'}), /reject_fourth/);
  assert.equal((await pool.query("SELECT count(*) FROM personal_learning_attempts WHERE event_id='rollback'")).rows[0].count,'0');
  assert.equal((await repo.get('a','v')).progress?.attempts,3);
  await pool.query('ALTER TABLE personal_learning_activity_progress DROP CONSTRAINT reject_fourth');
  await expireWhileBlocked(pool,admin,()=>repo.submit('a','v',{eventId:'expiry_race',answerId:'yes'}));
  await expireWhileBlocked(pool,admin,()=>repo.get('a','v'));
  assert.equal((await pool.query("SELECT count(*) FROM personal_learning_attempts WHERE event_id='expiry_race'")).rows[0].count,'0');
  await pool.query("UPDATE content_rights SET valid_until=clock_timestamp()-interval '1 second'");
  await assert.rejects(repo.submit('a','v',{eventId:'expired',answerId:'yes'}),/CONTENT_NOT_FOUND/);
  await pool.query('UPDATE content_rights SET valid_until=NULL');
  const revoker = await pool.connect();
  await revoker.query('BEGIN');
  await revoker.query("UPDATE published_content_versions SET state='REVOKED' WHERE id='v'");
  const blockedSubmission = repo.submit('a','v',{eventId:'racing_revoke',answerId:'yes'});
  const rejectedSubmission = assert.rejects(blockedSubmission,/CONTENT_NOT_FOUND/);
  let waiting = false;
  for (let iteration=0; iteration<100; iteration++) {
   const locks = await admin.query("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT v.metadata FROM published_content_versions%'");
   if (Number(locks.rows[0].count)>0) { waiting=true; break; }
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  await revoker.query('COMMIT');
  revoker.release();
  await rejectedSubmission;
  assert.equal(waiting,true,'submission waited for concurrent revocation row lock');
  await assert.rejects(repo.get('a','v'),/CONTENT_NOT_FOUND/);
  assert.equal((await pool.query('SELECT count(*) FROM personal_learning_attempts')).rows[0].count,'3');
 } finally {
  await restricted?.end(); await pool?.end();
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin.query(`DROP ROLE IF EXISTS ${role}`);
  await admin.end();
 }
});
