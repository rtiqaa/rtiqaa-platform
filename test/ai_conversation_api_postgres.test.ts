import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { promisify } from 'node:util';
import pg from 'pg';
import { createApp } from '../server.ts';
import { generateToken } from '../server/platform/auth.ts';
import { db } from '../server/platform/db.ts';
import { PostgresIdentityRepository } from '../server/platform/identity/postgresRepository.ts';
import { providerRegistry } from '../server/platform/ai/gateway/registry.ts';
import type { AIProvider } from '../server/platform/ai/types.ts';
import type { AIConversation } from '../server/platform/types.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing AI API tests outside an isolated loopback test database');
  }
}

describe('AI API conversations use durable PostgreSQL across instances', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  let server: Server;
  let baseUrl: string;
  let originalProvider: AIProvider;
  const orgId = 'ai_api_school_a';
  const otherOrgId = 'ai_api_school_b';
  const ownerId = 'ai_api_owner';
  const tokens: Record<string, string> = {};
  const generatedPrompts: string[] = [];
  let beforeReply: (() => Promise<void>) | undefined;
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, AUTH_SECRET: process.env.AUTH_SECRET };

  async function request(method: string, route: string, token = tokens.owner, body?: unknown) {
    const response = await fetch(`${baseUrl}${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }
  const chat = (prompt: string, conversationId?: string, token = tokens.owner) =>
    request('POST', '/ai/chat', token, { prompt, conversationId });
  const memorySnapshot = () => db.getAIConversations(orgId, ownerId).map(conversation => ({
    conversation: structuredClone(conversation), messages: structuredClone(db.getAIMessages(conversation.id, orgId)),
  }));

  before(async () => {
    await closePostgresPool();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = connectionString!;
    process.env.AUTH_SECRET = 'isolated-ai-api-test-signing-secret';
    pool = new pg.Pool({ connectionString, max: 4 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    for (const relative of ['../src/db/schema.sql', '../src/db/migrations/002_universal_identity_and_sis.sql', '../src/db/migrations/003_durable_identity.sql']) {
      await pool.query(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
    }
    for (const id of [orgId, otherOrgId]) await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [id]);
    for (const [id, organizationId, role] of [[ownerId, orgId, 'TEACHER'], ['ai_api_peer', orgId, 'TEACHER'], ['ai_api_admin', orgId, 'ORG_ADMIN'], ['ai_api_other', otherOrgId, 'TEACHER']]) {
      await pool.query('INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$1,$4)', [id, organizationId, `${id}@example.test`, role]);
    }
    const identityRepository = new PostgresIdentityRepository(() => pool);
    for (const [name, userId, organizationId, role] of [
      ['owner', ownerId, orgId, 'TEACHER'], ['peer', 'ai_api_peer', orgId, 'TEACHER'],
      ['admin', 'ai_api_admin', orgId, 'ORG_ADMIN'], ['other', 'ai_api_other', otherOrgId, 'TEACHER'],
      ['ownerOtherOrg', ownerId, otherOrgId, 'TEACHER'],
    ] as const) {
      const membershipId = `ai_api_member_${name}`;
      await pool.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES($1,$2,$3,$4,'ACTIVE')", [membershipId, userId, organizationId, role]);
      const user = await identityRepository.getUserById(userId);
      assert.ok(user);
      tokens[name] = generateToken(user, organizationId, role, membershipId, 'ORGANIZATION');
    }
    originalProvider = providerRegistry.getProvider('gemini');
    providerRegistry.registerProvider({ name: 'gemini', async generateContent(options) {
      generatedPrompts.push(options.prompt);
      await beforeReply?.();
      return { text: 'Durable assistant response', inputTokens: 12, outputTokens: 8, latencyMs: 1, provider: 'gemini', model: 'fixture-model' };
    } });
    const app = await createApp({ identityRepository });
    server = await new Promise<Server>(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  });
  beforeEach(() => { generatedPrompts.length = 0; beforeReply = undefined; });
  after(async () => {
    if (originalProvider) providerRegistry.registerProvider(originalProvider);
    if (server) {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    await closePostgresPool();
    if (pool) await pool.end();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('creates conversation/messages through API with the existing response contract and no memory copy', async () => {
    const prompt = 'Explain the durable context marker alpha in a longer educational prompt';
    const created = await chat(prompt);
    assert.equal(created.status, 200);
    assert.equal(created.body.success, true);
    const result = created.body.data;
    assert.deepEqual(Object.keys(result).sort(), ['text', 'conversationId', 'messageId', 'inputTokens', 'outputTokens', 'estimatedCost', 'model', 'provider', 'evidence'].sort());
    assert.deepEqual(result.evidence, []);
    assert.equal(result.text, 'Durable assistant response');
    assert.equal(result.model, 'fixture-model');
    const rows = await pool.query('SELECT * FROM ai_conversations WHERE id=$1', [result.conversationId]);
    assert.equal(rows.rowCount, 1);
    assert.equal(rows.rows[0].user_id, ownerId);
    assert.equal(rows.rows[0].organization_id, orgId);
    assert.equal(rows.rows[0].title, 'Explain the durable context marker alpha...');
    assert.equal(rows.rows[0].context_type, 'general');
    assert.equal(rows.rows[0].system_prompt_type, 'chat');
    const detail = await request('GET', `/ai/conversations/${result.conversationId}`);
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.body.data.messages.map((message: { role: string; content: string }) => [message.role, message.content]), [['user', prompt], ['assistant', result.text]]);
    assert.equal(detail.body.data.messages[1].id, result.messageId);
    for (const [index, message] of detail.body.data.messages.entries()) {
      assert.equal(typeof message.id, 'string');
      assert.equal(message.conversationId, result.conversationId);
      assert.equal(message.organizationId, orgId);
      assert.equal(message.userId, ownerId);
      assert.equal(message.inputTokens, index === 0 ? 12 : 0);
      assert.equal(message.outputTokens, index === 0 ? 0 : 8);
      assert.ok(Number.isFinite(Date.parse(message.createdAt)));
      assert.deepEqual(message.metadata, {});
    }
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [result.conversationId])).rows[0].count, 2);
    assert.equal(db.getAIConversationById(result.conversationId, orgId, ownerId), null);
    assert.deepEqual(db.getAIMessages(result.conversationId, orgId), []);
  });

  it('reads history and continues through a fresh process with independent API/service/repository context', async () => {
    const prompt = 'Persistent history marker beta';
    const created = await chat(prompt);
    assert.equal(created.status, 200);
    const id = created.body.data.conversationId;
    const source = `
      import { createApp } from './server.ts';
      import { PostgresIdentityRepository } from './server/platform/identity/postgresRepository.ts';
      import { providerRegistry } from './server/platform/ai/gateway/registry.ts';
      import { db } from './server/platform/db.ts';
      import { closePostgresPool } from './src/db/postgres.ts';
      let providerPrompt = '';
      providerRegistry.registerProvider({ name: 'gemini', async generateContent(options) {
        providerPrompt = options.prompt;
        return { text: 'Reply from fresh instance', inputTokens: 15, outputTokens: 5, latencyMs: 1, provider: 'gemini', model: 'fixture-model' };
      } });
      const app = await createApp({ identityRepository: new PostgresIdentityRepository() });
      const server = await new Promise(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
      try {
        const base = 'http://127.0.0.1:' + server.address().port + '/api/v1/ai';
        const headers = { Authorization: 'Bearer ' + process.env.RTIQA_AI_TEST_TOKEN, 'Content-Type': 'application/json' };
        const listResponse = await fetch(base + '/conversations', { headers });
        const detailResponse = await fetch(base + '/conversations/' + ${JSON.stringify(id)}, { headers });
        const continued = await fetch(base + '/chat', { method: 'POST', headers, body: JSON.stringify({ prompt: 'Continue in a new instance', conversationId: ${JSON.stringify(id)} }) });
        console.log(JSON.stringify({ listStatus: listResponse.status, list: await listResponse.json(), detailStatus: detailResponse.status,
          detail: await detailResponse.json(), continuedStatus: continued.status, continued: await continued.json(), providerPrompt,
          memoryConversation: db.getAIConversationById(${JSON.stringify(id)}, ${JSON.stringify(orgId)}, ${JSON.stringify(ownerId)}) }));
      } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await closePostgresPool(); }
    `;
    const child = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
      env: { ...process.env, RTIQA_AI_TEST_TOKEN: tokens.owner },
    });
    const result = JSON.parse(child.stdout.trim());
    assert.equal(result.listStatus, 200);
    assert.ok(result.list.data.some((conversation: { id: string }) => conversation.id === id));
    assert.equal(result.detailStatus, 200);
    assert.equal(result.detail.data.messages.length, 2);
    assert.equal(result.continuedStatus, 200);
    assert.equal(result.continued.data.conversationId, id);
    assert.ok(result.providerPrompt.includes(prompt));
    assert.ok(result.providerPrompt.includes(created.body.data.text));
    assert.equal(result.memoryConversation, null);
    const detail = await request('GET', `/ai/conversations/${id}`);
    assert.equal(detail.body.data.messages.length, 4);
    assert.equal(detail.body.data.messages[3].content, 'Reply from fresh instance');
  });

  it('denies peer/admin and other institution reads, continuation and deletion while preserving owner access', async () => {
    const created = await chat('Private owner history marker');
    const id = created.body.data.conversationId;
    for (const token of [tokens.peer, tokens.admin, tokens.other, tokens.ownerOtherOrg]) {
      const list = await request('GET', '/ai/conversations', token);
      assert.equal(list.status, 200);
      assert.ok(!list.body.data.some((conversation: { id: string }) => conversation.id === id));
      assert.equal((await request('GET', `/ai/conversations/${id}`, token)).status, 404);
      const continuation = await chat('Attempt to continue another history', id, token);
      assert.ok(continuation.status >= 400);
      assert.equal(continuation.body.success, false);
      assert.match(continuation.body.error, /CONVERSATION_NOT_FOUND/);
      assert.equal((await request('DELETE', `/ai/conversations/${id}`, token)).status, 404);
    }
    assert.equal(generatedPrompts.length, 1);
    const continued = await chat('Owner continuation', id);
    assert.equal(continued.status, 200);
    assert.equal(continued.body.data.conversationId, id);
    assert.ok(generatedPrompts[1].includes('Private owner history marker'));
    const detail = await request('GET', `/ai/conversations/${id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.messages.length, 4);
    assert.equal(detail.body.data.conversation.title, 'Private owner history marker');
    assert.equal(detail.body.data.conversation.contextType, 'general');
    assert.equal(detail.body.data.conversation.systemPromptType, 'chat');
  });

  it('uses PostgreSQL instead of stale memory for list/detail/continuation/delete', async () => {
    const created = await chat('Authoritative PostgreSQL history marker');
    const id = created.body.data.conversationId;
    const detail = await request('GET', `/ai/conversations/${id}`);
    db.createAIConversation({ ...detail.body.data.conversation, title: 'Stale memory title' });
    db.createAIMessage({
      id: 'ai_api_stale_message', conversationId: id, organizationId: orgId, userId: ownerId,
      role: 'user', content: 'Stale memory history marker', inputTokens: 0, outputTokens: 0, createdAt: new Date().toISOString(),
    });
    const memoryBefore = memorySnapshot();
    const list = await request('GET', '/ai/conversations');
    assert.equal(list.body.data.find((conversation: { id: string }) => conversation.id === id).title, 'Authoritative PostgreSQL history marker');
    assert.equal((await request('GET', `/ai/conversations/${id}`)).body.data.messages.length, 2);
    assert.equal((await chat('Continue from authoritative storage', id)).status, 200);
    assert.ok(generatedPrompts[1].includes('Authoritative PostgreSQL history marker'));
    assert.ok(!generatedPrompts[1].includes('Stale memory history marker'));
    assert.equal((await request('DELETE', `/ai/conversations/${id}`)).status, 200);
    assert.equal((await request('GET', `/ai/conversations/${id}`)).status, 404);
    assert.deepEqual(memorySnapshot(), memoryBefore);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [id])).rows[0].count, 0);
  });

  it('deletes durable messages through FK cascade without changing usage or another conversation', async () => {
    const removed = await chat('Conversation for deletion');
    const retained = await chat('Conversation to retain');
    const id = removed.body.data.conversationId;
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [id])).rows[0].count, 2);
    await pool.query("INSERT INTO ai_usage(id,organization_id,user_id,provider,model,feature_name) VALUES('ai_api_usage_sentinel',$1,$2,'fixture','fixture','chat')", [orgId, ownerId]);
    const sqlUsage = (await pool.query('SELECT * FROM ai_usage ORDER BY id')).rows;
    const memoryUsage = structuredClone(db.getAIUsage(orgId, ownerId));
    const result = await request('DELETE', `/ai/conversations/${id}`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { success: true, message: 'Conversation deleted successfully.' });
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_conversations WHERE id=$1', [id])).rows[0].count, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [id])).rows[0].count, 0);
    assert.equal((await request('GET', `/ai/conversations/${id}`)).status, 404);
    assert.equal((await request('DELETE', `/ai/conversations/${id}`)).status, 404);
    assert.equal((await request('GET', `/ai/conversations/${retained.body.data.conversationId}`)).body.data.messages.length, 2);
    assert.deepEqual((await pool.query('SELECT * FROM ai_usage ORDER BY id')).rows, sqlUsage);
    assert.deepEqual(db.getAIUsage(orgId, ownerId), memoryUsage);
  });

  it('does not treat a failed PostgreSQL history query as empty history or call the provider', async () => {
    const created = await chat('History must be available before continuation');
    const id = created.body.data.conversationId;
    const generatedBefore = generatedPrompts.length;
    const memoryBefore = memorySnapshot();
    await pool.query('ALTER TABLE ai_messages RENAME TO unavailable_ai_messages');
    try {
      const detail = await request('GET', `/ai/conversations/${id}`);
      assert.equal(detail.status, 500);
      assert.equal(detail.body.success, false);
      const continuation = await chat('Must fail instead of losing history', id);
      assert.equal(continuation.status, 500);
      assert.equal(continuation.body.success, false);
      assert.equal(generatedPrompts.length, generatedBefore);
      assert.deepEqual(memorySnapshot(), memoryBefore);
    } finally {
      await pool.query('ALTER TABLE unavailable_ai_messages RENAME TO ai_messages');
    }
  });

  it('fails message persistence after generation instead of saving messages in memory', async () => {
    const memoryBefore = memorySnapshot();
    beforeReply = async () => { await getPostgresPool()!.end(); };
    try {
      const result = await chat('Database disappears after generation');
      assert.equal(result.status, 500);
      assert.equal(result.body.success, false);
      assert.deepEqual(memorySnapshot(), memoryBefore);
      const conversations = await pool.query("SELECT id FROM ai_conversations WHERE user_id=$1 AND title='Database disappears after generation'", [ownerId]);
      assert.equal(conversations.rowCount, 1);
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [conversations.rows[0].id])).rows[0].count, 0);
    } finally {
      beforeReply = undefined;
      await closePostgresPool();
    }
  });

  it('rejects list/detail/delete/new/continued requests when the conversation pool fails despite memory sentinels', async () => {
    const created = await chat('Database failure sentinel');
    const id = created.body.data.conversationId;
    const conversation: AIConversation = {
      id, organizationId: orgId, userId: ownerId, title: 'Memory must not be read', contextType: 'general', systemPromptType: 'chat',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    db.createAIConversation(conversation);
    db.createAIMessage({ id: 'ai_api_memory_sentinel', conversationId: id, organizationId: orgId, userId: ownerId, role: 'user', content: 'Memory must not be read', inputTokens: 1, outputTokens: 0, createdAt: conversation.createdAt });
    const memoryBefore = memorySnapshot();
    const generatedBefore = generatedPrompts.length;
    await getPostgresPool()!.end();
    try {
      for (const operation of [
        () => request('GET', '/ai/conversations'),
        () => request('GET', `/ai/conversations/${id}`),
        () => request('DELETE', `/ai/conversations/${id}`),
        () => chat('Must not create a memory replacement'),
        () => chat('Must not continue from memory', id),
      ]) {
        const result = await operation();
        assert.equal(result.status, 500);
        assert.equal(result.body.success, false);
      }
      assert.equal(generatedPrompts.length, generatedBefore);
      assert.deepEqual(memorySnapshot(), memoryBefore);
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_messages WHERE conversation_id=$1', [id])).rows[0].count, 2);
    } finally {
      await closePostgresPool();
    }
  });
});
