import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAIConversationRepository } from '../server/platform/ai/conversationPersistence.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const environmentKeys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE'] as const;
const saved = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]));
const owner = { organizationId: 'memory_ai_school', userId: 'owner' };
const colleague = { ...owner, userId: 'colleague' };
const otherSchool = { ...owner, organizationId: 'memory_other_school' };
const input = { title: 'Memory conversation', contextType: 'general' as const, systemPromptType: 'chat' as const };
const message = { role: 'user' as const, content: 'Hello', inputTokens: 3, outputTokens: 0 };

describe('AI conversation persistence in intentional memory development/test mode', () => {
  before(async () => {
    await closePostgresPool();
    for (const key of environmentKeys) delete process.env[key];
    process.env.NODE_ENV = 'test';
  });
  after(async () => {
    await closePostgresPool();
    for (const key of environmentKeys) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  });

  it('preserves scoped conversation, message, metadata update and deletion behavior without PostgreSQL', async () => {
    const repository = createAIConversationRepository();
    const conversation = await repository.createConversation(owner, input);
    assert.equal(conversation.organizationId, owner.organizationId);
    assert.equal(conversation.userId, owner.userId);
    assert.deepEqual(await repository.getConversationById(owner, conversation.id), conversation);
    assert.ok((await repository.listConversations(owner)).some(row => row.id === conversation.id));
    for (const scope of [colleague, otherSchool]) {
      assert.equal(await repository.getConversationById(scope, conversation.id), null);
      assert.deepEqual(await repository.listMessages(scope, conversation.id), []);
      assert.equal(await repository.updateConversation(scope, conversation.id, { title: 'Forbidden' }), null);
      assert.equal(await repository.deleteConversation(scope, conversation.id), false);
      await assert.rejects(repository.createMessage(scope, { ...message, conversationId: conversation.id }), /AI_CONVERSATION_NOT_FOUND/);
    }
    const metadata = { source: { label: 'original' } };
    const stored = await repository.createMessage(owner, { ...message, conversationId: conversation.id, metadata });
    metadata.source.label = 'changed outside repository';
    stored.userId = 'changed outside repository';
    assert.equal((await repository.listMessages(owner, conversation.id))[0].userId, owner.userId);
    assert.deepEqual((await repository.listMessages(owner, conversation.id))[0].metadata, { source: { label: 'original' } });
    assert.equal((await repository.updateConversation(owner, conversation.id, { title: 'Renamed', contextId: 'lesson' }))?.title, 'Renamed');
    assert.equal((await repository.updateConversation(owner, conversation.id, { contextId: null }))?.contextId, undefined);
    assert.equal(await repository.deleteConversation(owner, conversation.id), true);
    assert.equal(await repository.getConversationById(owner, conversation.id), null);
    assert.deepEqual(await repository.listMessages(owner, conversation.id), []);
    await assert.rejects(repository.createMessage(owner, { ...message, conversationId: conversation.id }), /AI_CONVERSATION_NOT_FOUND/);
  });

  it('requires both scope fields instead of permitting an unscoped memory read', async () => {
    const repository = createAIConversationRepository();
    for (const scope of [{ ...owner, userId: '' }, { ...owner, organizationId: '' }]) {
      await assert.rejects(repository.listConversations(scope), /AI_SCOPE_REQUIRED/);
      await assert.rejects(repository.listMessages(scope, 'unknown'), /AI_SCOPE_REQUIRED/);
    }
  });

  it('refuses conflicting scope fields in create payloads', async () => {
    const repository = createAIConversationRepository();
    const conversation = await repository.createConversation(owner, input);
    await assert.rejects(repository.createConversation(owner, { ...input, ...otherSchool }), /AI_SCOPE_MISMATCH/);
    await assert.rejects(repository.createMessage(owner, { ...message, conversationId: conversation.id, ...colleague }), /AI_SCOPE_MISMATCH/);
    await assert.rejects(repository.createMessage(owner, { ...message, conversationId: conversation.id, ...otherSchool }), /AI_SCOPE_MISMATCH/);
  });

  it('does not allow metadata updates to transfer conversation identity or ownership', async () => {
    const repository = createAIConversationRepository();
    const conversation = await repository.createConversation(owner, input);
    const updates = {
      title: 'Safe title', ...otherSchool, id: 'replacement', createdAt: '2000-01-01T00:00:00.000Z',
    };
    const updated = await repository.updateConversation(owner, conversation.id, updates);
    assert.equal(updated?.organizationId, owner.organizationId);
    assert.equal(updated?.userId, owner.userId);
    assert.equal(updated?.id, conversation.id);
    assert.equal(updated?.createdAt, conversation.createdAt);
    assert.equal(updated?.title, 'Safe title');
  });

  it('ignores extra scope IDs instead of overwriting another user conversation or message', async () => {
    const repository = createAIConversationRepository();
    const original = await repository.createConversation(owner, input);
    const foreignScope = { ...colleague, id: original.id };
    const foreign = await repository.createConversation(foreignScope, input);
    assert.notEqual(foreign.id, original.id);
    assert.deepEqual(await repository.getConversationById(owner, original.id), original);
    const originalMessage = await repository.createMessage(owner, { ...message, conversationId: original.id });
    const hostileMessageScope = { ...colleague, id: originalMessage.id };
    const foreignMessage = await repository.createMessage(hostileMessageScope, { ...message, conversationId: foreign.id });
    assert.notEqual(foreignMessage.id, originalMessage.id);
    assert.deepEqual(await repository.listMessages(owner, original.id), [originalMessage]);
  });

  it('fails closed in production without a configured database despite existing memory data', async () => {
    const repository = createAIConversationRepository();
    const conversation = await repository.createConversation(owner, input);
    process.env.NODE_ENV = 'production';
    try {
      await assert.rejects(repository.getConversationById(owner, conversation.id), /AI_POSTGRES_REQUIRED/);
      await assert.rejects(repository.createConversation(owner, input), /AI_POSTGRES_REQUIRED/);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });
});
