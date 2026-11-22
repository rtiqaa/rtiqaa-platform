import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PersonalLearningRepository } from '../server/platform/learning/personalLearningRepository.ts';
const activity = { prompt: 'Choose', options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }], correctAnswerId: 'yes', feedback: 'Explanation' };
const loader = async () => ({ activity });
test('personal practice completes monotonically, isolates versions/accounts, and replays globally scoped events', async () => {
 const repo = new PersonalLearningRepository(() => null, loader);
 assert.deepEqual(await repo.get('a','v'), { activity: {prompt: activity.prompt, options: activity.options}, progress: null });
 await repo.submit('a','v',{eventId:'one',answerId:'no'});
 const correct = await repo.submit('a','v',{eventId:'two',answerId:'yes'});
 const wrong = await repo.submit('a','v',{eventId:'three',answerId:'no'});
 assert.equal(wrong.progress?.completed,true);
 assert.equal(wrong.progress?.completedAt,correct.progress?.completedAt);
 const replay = await repo.submit('a','v',{eventId:'one',answerId:'no'});
 assert.equal(replay.duplicate,true);
 assert.equal(replay.progress?.attempts,3);
 assert.equal(replay.attempt.correct,false);
 await assert.rejects(repo.submit('a','other',{eventId:'one',answerId:'no'}), /EVENT_CONFLICT/);
 await assert.rejects(repo.submit('a','v',{eventId:'one',answerId:'yes'}), /EVENT_CONFLICT/);
 assert.equal((await repo.get('b','v')).progress,null);
 assert.equal((await repo.get('a','other')).progress,null);
});
test('concurrent duplicate requests count once; unavailable content and invalid options cannot save', async () => {
 let available = true;
 const repo = new PersonalLearningRepository(() => null, async () => available ? {activity} : null);
 const results = await Promise.all(Array.from({length:10}, () => repo.submit('a','v',{eventId:'same',answerId:'yes'})));
 assert.equal(results.filter(result => !result.duplicate).length,1);
 await assert.rejects(repo.submit('a','v',{eventId:'bad',answerId:'unknown'}), /INVALID_SUBMISSION/);
 available = false;
 await assert.rejects(repo.get('a','v'),/CONTENT_NOT_FOUND/);
 await assert.rejects(repo.submit('a','v',{eventId:'same',answerId:'yes'}),/CONTENT_NOT_FOUND/);
});
test('no activity returns an honest empty state', async () => {
 const empty = new PersonalLearningRepository(() => null, async () => ({activity:null}));
 assert.deepEqual(await empty.get('a','v'),{activity:null,progress:null});
 await assert.rejects(empty.submit('a','v',{eventId:'one',answerId:'yes'}),/ACTIVITY_NOT_FOUND/);
});
test('production without PostgreSQL refuses progress persistence', async () => {
 const saved = process.env.NODE_ENV;
 process.env.NODE_ENV='production';
 try {
  const repo = new PersonalLearningRepository(()=>null,loader);
  await assert.rejects(repo.get('a','v'),/PERSISTENCE_UNAVAILABLE/);
  await assert.rejects(repo.submit('a','v',{eventId:'one',answerId:'yes'}),/PERSISTENCE_UNAVAILABLE/);
 } finally { process.env.NODE_ENV=saved; }
});
