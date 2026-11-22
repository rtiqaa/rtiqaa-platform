import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { before, after, describe, it } from 'node:test';
import pg from 'pg';
import { PersonalLearningProgressStore } from '../server/platform/content/personalLearningProgress.ts';
import { quizTestUrl } from './helpers/quizFixtures.ts';

const connectionString = quizTestUrl();

describe('Personal learning progress: isolated PostgreSQL integration', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let store: PersonalLearningProgressStore;
  const schema = `learning_progress_${randomBytes(6).toString('hex')}`;

  before(async () => {
    assert.ok(connectionString);
    const setupPool = new pg.Pool({ connectionString, max: 1 });
    try {
      await setupPool.query(`CREATE SCHEMA ${schema}`);
    } finally {
      await setupPool.end();
    }
    // A startup search_path applies to every pooled connection, including
    // replacements after query errors and concurrent progress writes.
    pool = new pg.Pool({ connectionString, max: 3, options: `-c search_path=${schema}` });
    const namespace = await pool.query('SELECT current_schema() AS name');
    assert.equal(namespace.rows[0].name, schema);
    await pool.query("CREATE TABLE users (id VARCHAR(64) PRIMARY KEY)");
    await pool.query("INSERT INTO users (id) VALUES ('learner-a'), ('learner-b'), ('learner-c'), ('learner-d')");
    await pool.query(fs.readFileSync(new URL('../src/db/migrations/011_content_publication.sql', import.meta.url), 'utf8'));
    await pool.query(fs.readFileSync(new URL('../src/db/migrations/090_personal_learning_progress.sql', import.meta.url), 'utf8'));
    await pool.query(fs.readFileSync(new URL('../src/db/migrations/091_personal_learning_events.sql', import.meta.url), 'utf8'));
    await pool.query(
      `INSERT INTO published_content_items(id, owner_account_id) VALUES ('item1', 'author1');
       INSERT INTO content_rights(id, content_item_id, owner_account_id, review_state, evidence_verified) VALUES ('rights1', 'item1', 'author1', 'VERIFIED', true);
       INSERT INTO published_content_versions(id, content_item_id, rights_id, version, title, body, visibility, state)
       VALUES ('lesson1', 'item1', 'rights1', 1, 'Public lesson', 'Lesson body', 'PLATFORM_PUBLIC', 'PUBLISHED');`
    );
    store = new PersonalLearningProgressStore(() => pool);
  });

  after(async () => {
    if (pool) await pool.end();
    if (connectionString) {
      const cleanupPool = new pg.Pool({ connectionString, max: 1 });
      try {
        await cleanupPool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await cleanupPool.end();
      }
    }
  });

  it('persists account-specific progress, completion and restart', async () => {
    await store.save('learner-a', 'lesson1', 'IN_PROGRESS');
    await store.save('learner-b', 'lesson1', 'COMPLETED');
    assert.equal((await store.get('learner-a', 'lesson1'))?.status, 'IN_PROGRESS');
    assert.equal((await store.get('learner-b', 'lesson1'))?.status, 'COMPLETED');
    assert.equal((await store.list('learner-a')).length, 1);
    assert.equal((await store.list('learner-b')).length, 1);

    const completed = await store.save('learner-a', 'lesson1', 'COMPLETED');
    assert.ok(completed.completedAt);
    const repeat = await store.save('learner-a', 'lesson1', 'COMPLETED');
    assert.equal(repeat.completedAt, completed.completedAt);
    const restarted = await store.save('learner-a', 'lesson1', 'IN_PROGRESS');
    assert.equal(restarted.completedAt, null);
    assert.equal((await store.get('learner-b', 'lesson1'))?.status, 'COMPLETED');
  });

  it('rejects progress for missing content and invalid status at the database boundary', async () => {
    await assert.rejects(store.save('learner-a', 'nonexistent', 'IN_PROGRESS'), /foreign key|violates/i);
    await assert.rejects(
      pool.query("INSERT INTO personal_learning_progress(account_id,content_version_id,status) VALUES ('learner-a','lesson1','INVALID')"),
      /check constraint|violates/i
    );
  });

  it('does not duplicate progress under concurrent updates for the same account and lesson', async () => {
    await Promise.all(Array.from({ length: 5 }, () => store.save('learner-c', 'lesson1', 'COMPLETED')));
    const result = await pool.query(
      'SELECT count(*)::int AS count FROM personal_learning_progress WHERE account_id = $1 AND content_version_id = $2',
      ['learner-c', 'lesson1']
    );
    assert.equal(result.rows[0].count, 1);
  });

  it('persists practice events in PostgreSQL with durable idempotency across server restarts', async () => {
    const event = await store.savePracticeEvent('learner-a', 'lesson1', 'evt-durable-1', 'opt_1', true, 'Good job!');
    assert.equal(event.versionId, 'lesson1');
    assert.equal(event.answerId, 'opt_1');
    assert.equal(event.correct, true);

    // Simulate server restart with a brand-new store instance (clean memory)
    const restartedStore = new PersonalLearningProgressStore(() => pool);
    const loadedEvent = await restartedStore.getPracticeEvent('learner-a', 'evt-durable-1');
    assert.ok(loadedEvent);
    assert.equal(loadedEvent.versionId, 'lesson1');
    assert.equal(loadedEvent.answerId, 'opt_1');
    assert.equal(loadedEvent.correct, true);
    assert.equal(loadedEvent.feedback, 'Good job!');

    // Different account should not see this event
    assert.equal(await restartedStore.getPracticeEvent('learner-b', 'evt-durable-1'), null);
  });

  it('atomically deduplicates concurrent identical practice event inserts in PostgreSQL', async () => {
    const concurrentStores = Array.from({ length: 5 }, () => new PersonalLearningProgressStore(() => pool));
    const results = await Promise.all(
      concurrentStores.map(s => s.recordPracticeSubmission({
        accountId: 'learner-c',
        versionId: 'lesson1',
        eventId: 'evt-concurrent-1',
        answerId: 'opt_2',
        isCorrect: true,
        feedback: 'Good work',
      }))
    );

    const countRes = await pool.query(
      'SELECT count(*)::int AS count FROM personal_learning_events WHERE account_id = $1 AND event_id = $2',
      ['learner-c', 'evt-concurrent-1']
    );
    assert.equal(countRes.rows[0].count, 1);

    // Exactly one call should be initial insert (duplicate: false), and four should be duplicate replays (duplicate: true)
    const initialInserts = results.filter(r => !r.duplicate);
    const duplicateReplays = results.filter(r => r.duplicate);
    assert.equal(initialInserts.length, 1);
    assert.equal(duplicateReplays.length, 4);

    // Progress should be COMPLETED exactly once
    const progressRes = await pool.query(
      'SELECT count(*)::int AS count, status FROM personal_learning_progress WHERE account_id = $1 AND content_version_id = $2 GROUP BY status',
      ['learner-c', 'lesson1']
    );
    assert.equal(progressRes.rows[0].count, 1);
    assert.equal(progressRes.rows[0].status, 'COMPLETED');
  });

  it('rejects conflicting practice submission with same eventId and different answerId with EVENT_CONFLICT in PostgreSQL', async () => {
    // 1. Initial submission succeeds
    await store.recordPracticeSubmission({
      accountId: 'learner-d',
      versionId: 'lesson1',
      eventId: 'evt-conflict-pg',
      answerId: 'opt_a',
      isCorrect: false,
      feedback: 'Try again',
    });

    // 2. Conflicting submission with same eventId and different answerId must throw EVENT_CONFLICT
    await assert.rejects(
      store.recordPracticeSubmission({
        accountId: 'learner-d',
        versionId: 'lesson1',
        eventId: 'evt-conflict-pg',
        answerId: 'opt_b', // Conflicting answer!
        isCorrect: true,
        feedback: 'Different feedback',
      }),
      /EVENT_CONFLICT/
    );

    // Verify event in DB was NOT corrupted
    const eventRes = await pool.query(
      'SELECT answer_id, correct FROM personal_learning_events WHERE account_id = $1 AND event_id = $2',
      ['learner-d', 'evt-conflict-pg']
    );
    assert.equal(eventRes.rows[0].answer_id, 'opt_a');
    assert.equal(eventRes.rows[0].correct, false);
  });

  it('enforces RLS account isolation under a non-owner PostgreSQL application role', async () => {
    // 1. Create a non-owner test role without BYPASSRLS
    const appRoleName = `test_learner_role_${randomBytes(4).toString('hex')}`;
    await pool.query(`
      CREATE ROLE ${appRoleName} WITH LOGIN PASSWORD 'TestAppRolePass2026!' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      GRANT USAGE ON SCHEMA ${schema} TO ${appRoleName};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${appRoleName};
    `);

    try {
      assert.ok(connectionString);
      const nonOwnerUrl = new URL(connectionString);
      nonOwnerUrl.username = appRoleName;
      nonOwnerUrl.password = 'TestAppRolePass2026!';
      const nonOwnerPool = new pg.Pool({
        connectionString: nonOwnerUrl.toString(),
        max: 2,
        options: `-c search_path=${schema}`,
      });

      try {
        const nonOwnerStore = new PersonalLearningProgressStore(() => nonOwnerPool);

        // A. Submission under non-owner role succeeds for learner-a
        const sub = await nonOwnerStore.recordPracticeSubmission({
          accountId: 'learner-a',
          versionId: 'lesson1',
          eventId: 'evt-rls-1',
          answerId: 'opt_1',
          isCorrect: true,
          feedback: 'Great job!',
        });
        assert.equal(sub.duplicate, false);
        assert.equal(sub.record.correct, true);

        // B. Idempotent duplicate read succeeds under non-owner role
        const dup = await nonOwnerStore.recordPracticeSubmission({
          accountId: 'learner-a',
          versionId: 'lesson1',
          eventId: 'evt-rls-1',
          answerId: 'opt_1',
          isCorrect: true,
          feedback: 'Great job!',
        });
        assert.equal(dup.duplicate, true);

        // C. getPracticeEvent succeeds for learner-a
        const retrieved = await nonOwnerStore.getPracticeEvent('learner-a', 'evt-rls-1');
        assert.ok(retrieved);
        assert.equal(retrieved.answerId, 'opt_1');

        // D. Cross-account access: learner-b CANNOT see learner-a's event
        const crossAccountEvent = await nonOwnerStore.getPracticeEvent('learner-b', 'evt-rls-1');
        assert.equal(crossAccountEvent, null);

        // E. Account-scoped progress uses a transaction-local identity.
        await nonOwnerStore.save('learner-a', 'lesson1', 'IN_PROGRESS');
        assert.equal((await nonOwnerStore.get('learner-a', 'lesson1'))?.status, 'IN_PROGRESS');
        assert.equal((await nonOwnerStore.get('learner-b', 'lesson1'))?.status, 'COMPLETED');

        // A learner-b context must not read learner-a rows, even with a broad query.
        const scopedClient = await nonOwnerPool.connect();
        try {
          await scopedClient.query('BEGIN');
          await scopedClient.query("SELECT set_config('app.current_account_id', $1, true)", ['learner-b']);
          const crossAccountProgress = await scopedClient.query(
            'SELECT * FROM personal_learning_progress WHERE account_id = $1',
            ['learner-a']
          );
          assert.equal(crossAccountProgress.rows.length, 0);
          await scopedClient.query('ROLLBACK');
        } finally {
          scopedClient.release();
        }

        // F. Direct queries without account context cannot see either account's rows.
        const rawBlockedProgress = await nonOwnerPool.query('SELECT * FROM personal_learning_progress');
        assert.equal(rawBlockedProgress.rows.length, 0);
        const rawBlockedEvents = await nonOwnerPool.query('SELECT * FROM personal_learning_events');
        assert.equal(rawBlockedEvents.rows.length, 0);

      } finally {
        await nonOwnerPool.end();
      }
    } finally {
      await pool.query(`DROP OWNED BY ${appRoleName}; DROP ROLE IF EXISTS ${appRoleName};`).catch(() => undefined);
    }
  });
});
