import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PersonalLearningProgressStore } from '../server/platform/content/personalLearningProgress.ts';

describe('Independent learning progress', () => {
  it('isolates learners with the same public lesson and supports completion transitions', async () => {
    const store = new PersonalLearningProgressStore(() => null);
    const lessonId = 'public_version_1';
    const alice = await store.save('alice', lessonId, 'IN_PROGRESS');
    assert.equal(alice.status, 'IN_PROGRESS');
    assert.equal(alice.completedAt, null);
    assert.equal(await store.get('bob', lessonId), null);
    assert.equal((await store.list('bob')).length, 0);

    const completed = await store.save('alice', lessonId, 'COMPLETED');
    assert.equal(completed.status, 'COMPLETED');
    assert.ok(completed.completedAt);
    const completedAgain = await store.save('alice', lessonId, 'COMPLETED');
    assert.equal(completedAgain.completedAt, completed.completedAt);

    const bob = await store.save('bob', lessonId, 'IN_PROGRESS');
    assert.equal(bob.status, 'IN_PROGRESS');
    assert.equal((await store.list('alice')).length, 1);
    assert.equal((await store.list('bob')).length, 1);

    const restarted = await store.save('alice', lessonId, 'IN_PROGRESS');
    assert.equal(restarted.completedAt, null);
    assert.equal((await store.get('bob', lessonId))?.status, 'IN_PROGRESS');
    store.reset();
    assert.equal((await store.list('alice')).length, 0);
  });

  it('allows a learner to remove only their own saved lesson', async () => {
    const store = new PersonalLearningProgressStore(() => null);
    await store.save('learner-a', 'lesson', 'COMPLETED');
    await store.save('learner-b', 'lesson', 'IN_PROGRESS');
    assert.equal(await store.remove('learner-a', 'lesson'), true);
    assert.equal(await store.remove('learner-a', 'lesson'), false);
    assert.equal(await store.get('learner-a', 'lesson'), null);
    assert.equal((await store.get('learner-b', 'lesson'))?.status, 'IN_PROGRESS');
  });

  it('fails closed instead of silently losing progress when production storage is unavailable', async () => {
    const previousEnvironment = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const store = new PersonalLearningProgressStore(() => null);
      await assert.rejects(store.list('learner-a'), /LEARNING_PROGRESS_DATABASE_UNAVAILABLE/);
      await assert.rejects(store.get('learner-a', 'lesson-1'), /LEARNING_PROGRESS_DATABASE_UNAVAILABLE/);
      await assert.rejects(store.save('learner-a', 'lesson-1', 'COMPLETED'), /LEARNING_PROGRESS_DATABASE_UNAVAILABLE/);
    } finally {
      if (previousEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnvironment;
    }
  });

  it('rejects invalid learner identities, version identifiers and progress states before storage', async () => {
    const store = new PersonalLearningProgressStore(() => null);
    await assert.rejects(store.list(''), /INVALID_LEARNER_ACCOUNT/);
    await assert.rejects(store.get('learner', ''), /INVALID_LEARNING_VERSION/);
    await assert.rejects(store.save('learner', 'lesson', 'INVALID' as never), /INVALID_PROGRESS_STATUS/);
    await assert.rejects(store.save('x'.repeat(65), 'lesson', 'COMPLETED'), /INVALID_LEARNER_ACCOUNT/);
  });

  it('uses account-scoped parameters for PostgreSQL reads and conflict-safe writes', async () => {
    const queries: { sql: string; values: unknown[] }[] = [];
    const query = async (sql: string, values: unknown[] = []) => {
      const normalizedSql = sql.trim().toUpperCase();
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(normalizedSql) || sql.includes('set_config(')) {
        return { rows: [] };
      }
      queries.push({ sql, values });
      return { rows: sql.includes('RETURNING') ? [{
        account_id: values[0], content_version_id: values[1], status: values[2],
        updated_at: new Date(), completed_at: values[2] === 'COMPLETED' ? new Date() : null,
      }] : [] };
    };
    const client = { query, release: () => undefined };
    const fakePool = { query, connect: async () => client };
    const store = new PersonalLearningProgressStore(() => fakePool as never);
    assert.deepEqual(await store.list('alice'), []);
    assert.equal(await store.get('alice', 'lesson'), null);
    await store.save('alice', 'lesson', 'COMPLETED');
    assert.deepEqual(queries.map(query => query.values), [['alice'], ['alice', 'lesson'], ['alice', 'lesson', 'COMPLETED']]);
    assert.match(queries[0].sql, /WHERE p\.account_id = \$1/);
    assert.match(queries[1].sql, /WHERE account_id = \$1 AND content_version_id = \$2/);
    assert.match(queries[2].sql, /ON CONFLICT \(account_id, content_version_id\) DO UPDATE/);
  });

  it('manages practice events with account isolation and input validation', async () => {
    const store = new PersonalLearningProgressStore(() => null);
    await assert.rejects(store.getPracticeEvent('', 'evt-1'), /INVALID_LEARNER_ACCOUNT/);
    await assert.rejects(store.getPracticeEvent('alice', ''), /INVALID_EVENT_ID/);
    await assert.rejects(store.savePracticeEvent('alice', 'lesson-1', '', 'opt_1', true, 'good'), /INVALID_EVENT_ID/);

    const saved = await store.savePracticeEvent('alice', 'lesson-1', 'evt-100', 'opt_1', true, 'Feedback text');
    assert.equal(saved.versionId, 'lesson-1');
    assert.equal(saved.answerId, 'opt_1');
    assert.equal(saved.correct, true);

    const retrieved = await store.getPracticeEvent('alice', 'evt-100');
    assert.deepEqual(retrieved, saved);

    // Another account cannot see alice's event
    assert.equal(await store.getPracticeEvent('bob', 'evt-100'), null);

    store.reset();
    assert.equal(await store.getPracticeEvent('alice', 'evt-100'), null);
  });

  it('atomically coordinates practice submission, idempotency and event conflicts', async () => {
    const store = new PersonalLearningProgressStore(() => null);
    const sub1 = await store.recordPracticeSubmission({
      accountId: 'alice',
      versionId: 'lesson-1',
      eventId: 'evt-sub-1',
      answerId: 'opt_1',
      isCorrect: true,
      feedback: 'Correct answer',
    });
    assert.equal(sub1.duplicate, false);
    assert.equal(sub1.record.correct, true);
    assert.equal((await store.get('alice', 'lesson-1'))?.status, 'COMPLETED');

    // Duplicate submission with same eventId and answerId
    const subDup = await store.recordPracticeSubmission({
      accountId: 'alice',
      versionId: 'lesson-1',
      eventId: 'evt-sub-1',
      answerId: 'opt_1',
      isCorrect: true,
      feedback: 'Correct answer',
    });
    assert.equal(subDup.duplicate, true);
    assert.equal(subDup.record.answerId, 'opt_1');

    // Conflicting submission with same eventId but different answerId
    await assert.rejects(
      store.recordPracticeSubmission({
        accountId: 'alice',
        versionId: 'lesson-1',
        eventId: 'evt-sub-1',
        answerId: 'opt_different',
        isCorrect: false,
        feedback: 'Wrong',
      }),
      /EVENT_CONFLICT/
    );
  });
});
