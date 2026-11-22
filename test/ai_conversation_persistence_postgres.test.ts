import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { createAIConversationRepository } from '../server/platform/ai/conversationPersistence.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing AI persistence tests outside an isolated loopback test database');
  }
}
const owner = { organizationId: 'ai_school_a', userId: 'ai_owner' };
const colleague = { ...owner, userId: 'ai_colleague' };
const otherSchool = { ...owner, organizationId: 'ai_school_b' };
const input = { title: 'Durable AI conversation', contextType: 'lesson' as const, contextId: 'lesson_context', systemPromptType: 'chat' as const };
const message = { role: 'user' as const, content: 'A durable message', inputTokens: 7, outputTokens: 0, metadata: { source: 'test' } };

// Keep production guards enabled while using real, verified TLS to the isolated database.
let productionTls: Awaited<ReturnType<typeof createPostgresTlsFixture>> | undefined;
const originalPostgresCa = process.env.POSTGRES_CA_CERT;

describe('PostgreSQL AI conversation and message persistence', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  const repository = createAIConversationRepository();
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };

  before(async () => {
    await closePostgresPool();
    assert.ok(connectionString);
    productionTls = await createPostgresTlsFixture(connectionString);
    process.env.POSTGRES_CA_CERT = productionTls.ca;

    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = productionTls.connectionString;
    pool = new pg.Pool({ connectionString, max: 3 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    // Use the unchanged baseline, including its real AI message FK cascade.
    await pool.query(fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
    for (const id of [owner.organizationId, otherSchool.organizationId]) {
      await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [id]);
    }
    for (const userId of [owner.userId, colleague.userId]) {
      await pool.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$1,'TEACHER')", [userId, owner.organizationId, `${userId}@example.test`]);
    }
  });
  after(async () => {
    await closePostgresPool();
    if (pool) await pool.end();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }

    await productionTls?.close();
    if (originalPostgresCa === undefined) Reflect.deleteProperty(process.env, "POSTGRES_CA_CERT");
    else process.env.POSTGRES_CA_CERT = originalPostgresCa;
  });

  it('creates and reads a conversation through a new repository, pool and process', async () => {
    const conversation = await repository.createConversation(owner, input);
    assert.deepEqual(await repository.getConversationById(owner, conversation.id), conversation);
    assert.equal((await pool.query('SELECT title FROM ai_conversations WHERE id=$1', [conversation.id])).rows[0].title, input.title);
    await closePostgresPool();
    assert.deepEqual(await createAIConversationRepository().getConversationById(owner, conversation.id), conversation);
    const source = `
      import { createAIConversationRepository } from './server/platform/ai/conversationPersistence.ts';
      import { closePostgresPool } from './src/db/postgres.ts';
      const result = await createAIConversationRepository().getConversationById(${JSON.stringify(owner)}, ${JSON.stringify(conversation.id)});
      console.log(JSON.stringify(result));
      await closePostgresPool();
    `;
    const child = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], { env: process.env });
    assert.deepEqual(JSON.parse(child.stdout.trim()), conversation);
    assert.equal(db.getAIConversationById(conversation.id, owner.organizationId, owner.userId), null);
  });

  it('lists only the current user and organization and protects reads, updates and deletes', async () => {
    const own = await repository.createConversation(owner, input);
    const peer = await repository.createConversation(colleague, input);
    const foreign = await repository.createConversation(otherSchool, input);
    const listed = await repository.listConversations(owner);
    assert.ok(listed.some(row => row.id === own.id));
    assert.ok(listed.every(row => row.userId === owner.userId && row.organizationId === owner.organizationId));
    assert.ok(!listed.some(row => row.id === peer.id || row.id === foreign.id));
    for (const scope of [colleague, otherSchool]) {
      assert.equal(await repository.getConversationById(scope, own.id), null);
      assert.equal(await repository.updateConversation(scope, own.id, { title: 'Forbidden' }), null);
      assert.equal(await repository.deleteConversation(scope, own.id), false);
    }
    const updated = await repository.updateConversation(owner, own.id, { title: 'Renamed', contextType: 'general', contextId: null, systemPromptType: 'student_tutor' });
    assert.equal(updated?.title, 'Renamed');
    assert.equal(updated?.contextType, 'general');
    assert.equal(updated?.contextId, undefined);
    assert.equal(updated?.systemPromptType, 'student_tutor');
    assert.equal(updated?.createdAt, own.createdAt);
    assert.equal((await repository.listConversations(owner))[0].id, own.id);
  });

  it('creates and lists owner messages, updates the parent and refuses foreign ownership or tenant mismatch', async () => {
    const conversation = await repository.createConversation(owner, input);
    const first = await repository.createMessage(owner, { ...message, conversationId: conversation.id });
    const second = await repository.createMessage(owner, { ...message, role: 'assistant', content: 'Reply', inputTokens: 0, outputTokens: 4, conversationId: conversation.id });
    assert.deepEqual(await repository.listMessages(owner, conversation.id), [first, second]);
    assert.deepEqual(await createAIConversationRepository().listMessages(owner, conversation.id), [first, second]);
    const parent = await repository.getConversationById(owner, conversation.id);
    assert.ok(Date.parse(parent!.updatedAt) >= Date.parse(conversation.updatedAt));
    for (const scope of [colleague, otherSchool]) {
      assert.deepEqual(await repository.listMessages(scope, conversation.id), []);
      await assert.rejects(repository.createMessage(scope, { ...message, conversationId: conversation.id }), /AI_CONVERSATION_NOT_FOUND/);
    }
    for (const conflictingScope of [colleague, otherSchool]) {
      await assert.rejects(repository.createMessage(owner, { ...message, conversationId: conversation.id, ...conflictingScope }), /AI_SCOPE_MISMATCH/);
    }
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [conversation.id])).rows[0].count, 2);
  });

  it('does not expose inconsistent message owner/tenant rows allowed by the baseline schema', async () => {
    const conversation = await repository.createConversation(owner, input);
    for (const [id, scope] of [['wrong_user', colleague], ['wrong_org', otherSchool]] as const) {
      await pool.query("INSERT INTO ai_messages(id,conversation_id,organization_id,user_id,role,content) VALUES($1,$2,$3,$4,'user','inconsistent')", [id, conversation.id, scope.organizationId, scope.userId]);
    }
    assert.deepEqual(await repository.listMessages(owner, conversation.id), []);
    assert.deepEqual(await repository.listMessages(colleague, conversation.id), []);
    assert.deepEqual(await repository.listMessages(otherSchool, conversation.id), []);
    await repository.deleteConversation(owner, conversation.id);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [conversation.id])).rows[0].count, 0);
  });

  it('deletes the conversation with actual PostgreSQL cascading and leaves another conversation intact', async () => {
    const conversation = await repository.createConversation(owner, input);
    const retained = await repository.createConversation(owner, input);
    await repository.createMessage(owner, { ...message, conversationId: conversation.id });
    const retainedMessage = await repository.createMessage(owner, { ...message, conversationId: retained.id });
    assert.equal(await repository.deleteConversation(colleague, conversation.id), false);
    assert.equal(await repository.deleteConversation(owner, conversation.id), true);
    assert.equal(await repository.deleteConversation(owner, conversation.id), false);
    assert.equal(await repository.getConversationById(owner, conversation.id), null);
    assert.deepEqual(await repository.listMessages(owner, conversation.id), []);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [conversation.id])).rows[0].count, 0);
    assert.deepEqual(await repository.listMessages(owner, retained.id), [retainedMessage]);
  });

  it('rolls back the message and parent touch together when a write fails', async () => {
    const conversation = await repository.createConversation(owner, input);
    await pool.query(`CREATE FUNCTION reject_ai_touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test parent update failure'; END $$`);
    await pool.query('CREATE TRIGGER reject_ai_touch BEFORE UPDATE ON ai_conversations FOR EACH ROW EXECUTE FUNCTION reject_ai_touch()');
    try {
      await assert.rejects(repository.createMessage(owner, { ...message, conversationId: conversation.id }), /test parent update failure/);
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [conversation.id])).rows[0].count, 0);
      assert.equal((await repository.getConversationById(owner, conversation.id))?.updatedAt, conversation.updatedAt);
    } finally {
      await pool.query('DROP TRIGGER reject_ai_touch ON ai_conversations; DROP FUNCTION reject_ai_touch()');
    }
  });

  it('snapshots caller scope and message before waiting for the ownership lock', async () => {
    const conversation = await repository.createConversation(owner, input);
    const foreign = await repository.createConversation(colleague, input);
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM ai_conversations WHERE id=$1 FOR UPDATE', [conversation.id]);
    const mutableScope = { ...owner };
    const mutableInput = { ...message, metadata: { source: 'original' }, conversationId: conversation.id };
    const pending = repository.createMessage(mutableScope, mutableInput);
    // Observe the actual lock wait; do not rely on a timing sleep to create the race.
    let waiting = false;
    try {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const activity = await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM ai_conversations WHERE id=%'");
        if (activity.rowCount) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.ok(waiting, 'The message must be waiting on its owner conversation lock');
      mutableScope.userId = colleague.userId;
      mutableInput.conversationId = foreign.id;
      mutableInput.metadata.source = 'mutated';
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
    const stored = await pending;
    assert.equal(stored.conversationId, conversation.id);
    assert.equal(stored.userId, owner.userId);
    assert.deepEqual(stored.metadata, { source: 'original' });
    assert.deepEqual(await repository.listMessages(owner, conversation.id), [stored]);
    assert.deepEqual(await repository.listMessages(colleague, foreign.id), []);
  });

  it('fails closed on configured pool initialization failure in development', async () => {
    const conversation = await repository.createConversation(owner, input);
    const source = `
      import assert from 'node:assert/strict';
      import { db } from './server/platform/db.ts';
      import { createAIConversationRepository } from './server/platform/ai/conversationPersistence.ts';
      db.createAIConversation(${JSON.stringify(conversation)});
      const repository = createAIConversationRepository();
      await assert.rejects(repository.getConversationById(${JSON.stringify(owner)}, ${JSON.stringify(conversation.id)}), /AI_POSTGRES_REQUIRED/);
      await assert.rejects(repository.createConversation(${JSON.stringify(owner)}, ${JSON.stringify(input)}), /AI_POSTGRES_REQUIRED/);
    `;
    await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
      env: { ...process.env, NODE_ENV: 'development', PGMAX_POOL: 'invalid' },
    });
  });

  it('fails closed for every operation on an unavailable configured PostgreSQL pool despite memory data', async () => {
    const conversation = await repository.createConversation(owner, input);
    db.createAIConversation(conversation);
    db.createAIMessage({ ...message, id: 'memory_sentinel', conversationId: conversation.id, ...owner, createdAt: new Date().toISOString() });
    await getPostgresPool()!.end();
    for (const mode of ['production', 'development', 'test']) {
      process.env.NODE_ENV = mode;
      for (const operation of [
        () => repository.createConversation(owner, input),
        () => repository.getConversationById(owner, conversation.id),
        () => repository.listConversations(owner),
        () => repository.updateConversation(owner, conversation.id, { title: 'Forbidden fallback' }),
        () => repository.deleteConversation(owner, conversation.id),
        () => repository.createMessage(owner, { ...message, conversationId: conversation.id }),
        () => repository.listMessages(owner, conversation.id),
      ]) await assert.rejects(operation);
    }
    assert.equal(db.getAIConversationById(conversation.id, owner.organizationId, owner.userId)?.title, input.title);
    assert.equal(db.getAIMessages(conversation.id, owner.organizationId).length, 1);
  });
});
