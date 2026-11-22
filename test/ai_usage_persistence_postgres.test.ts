import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import pg from 'pg';
import { createAIUsageRepository } from '../server/platform/ai/usagePersistence.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';
import type { AIUsageRecord } from '../server/platform/types.ts';

const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Refusing AI usage tests outside an isolated loopback test database');
  }
}
const owner = { organizationId: 'usage_school_a', userId: 'usage_owner' };
const peer = { ...owner, userId: 'usage_peer' };
const foreign = { ...owner, organizationId: 'usage_school_b' };
const input = {
  provider: 'fixture-provider', model: 'fixture-model', featureName: 'chat' as const,
  inputTokens: 123, outputTokens: 45, estimatedCost: 0.123456, latencyMs: 678, status: 'SUCCESS' as const,
};

describe('PostgreSQL AI usage persistence without service or route wiring', { skip: !connectionString }, () => {
  let pool: pg.Pool;
  const repository = createAIUsageRepository();
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };

  before(async () => {
    await closePostgresPool();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = connectionString!;
    pool = new pg.Pool({ connectionString, max: 3 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await pool.query(fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
    for (const id of [owner.organizationId, foreign.organizationId]) await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [id]);
    for (const userId of [owner.userId, peer.userId]) {
      await pool.query("INSERT INTO users(id,organization_id,email,full_name,role) VALUES($1,$2,$3,$1,'TEACHER')", [userId, owner.organizationId, `${userId}@example.test`]);
    }
  });
  after(async () => {
    await closePostgresPool();
    if (pool) await pool.end();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('stores all existing schema fields and survives a new repository, pool and process', async () => {
    const stored = await repository.createUsage(owner, { ...input, createdAt: '2020-06-15T12:34:56.789Z' });
    const sql = (await pool.query('SELECT * FROM ai_usage WHERE id=$1', [stored.id])).rows[0];
    assert.equal(sql.organization_id, owner.organizationId);
    assert.equal(sql.user_id, owner.userId);
    assert.equal(sql.provider, input.provider);
    assert.equal(sql.model, input.model);
    assert.equal(sql.feature_name, input.featureName);
    assert.equal(sql.input_tokens, input.inputTokens);
    assert.equal(sql.output_tokens, input.outputTokens);
    assert.equal(sql.estimated_cost, '0.123456');
    assert.equal(sql.latency_ms, input.latencyMs);
    assert.equal(sql.status, input.status);
    assert.equal(sql.created_at.toISOString(), stored.createdAt);
    await closePostgresPool();
    assert.deepEqual(await createAIUsageRepository().listLatestUserUsage(owner), [stored]);
    const source = `
      import { createAIUsageRepository } from './server/platform/ai/usagePersistence.ts';
      import { closePostgresPool } from './src/db/postgres.ts';
      import { db } from './server/platform/db.ts';
      const repository = createAIUsageRepository();
      console.log(JSON.stringify({ records: await repository.listLatestUserUsage(${JSON.stringify(owner)}),
        summary: await repository.getUserSummary(${JSON.stringify(owner)}), memory: db.getAIUsage(${JSON.stringify(owner.organizationId)}, ${JSON.stringify(owner.userId)}) }));
      await closePostgresPool();
    `;
    const child = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], { env: process.env });
    const result = JSON.parse(child.stdout.trim());
    assert.deepEqual(result.records, [stored]);
    assert.equal(result.summary.totalInputTokens, input.inputTokens);
    assert.deepEqual(result.memory, []);
    assert.deepEqual(db.getAIUsage(owner.organizationId, owner.userId), []);
  });

  it('isolates personal records and summaries by both tenant and user, with explicit organization aggregation', async () => {
    const own = await repository.createUsage(owner, input);
    const otherUser = await repository.createUsage(peer, { ...input, featureName: 'student_tutor', inputTokens: 200 });
    const otherTenant = await repository.createUsage(foreign, { ...input, inputTokens: 900 });
    const personal = await repository.listLatestUserUsage(owner);
    assert.ok(personal.some(record => record.id === own.id));
    assert.ok(personal.every(record => record.organizationId === owner.organizationId && record.userId === owner.userId));
    assert.ok(!personal.some(record => record.id === otherUser.id || record.id === otherTenant.id));
    assert.deepEqual(await repository.listLatestUserUsage(peer), [otherUser]);
    assert.deepEqual(await repository.listLatestUserUsage(foreign), [otherTenant]);
    assert.equal((await repository.getUserSummary(peer)).totalInputTokens, 200);
    assert.equal((await repository.getUserSummary(foreign)).totalInputTokens, 900);
    const userSummary = await repository.getUserSummary(owner);
    const organizationSummary = await repository.getOrganizationSummary({ organizationId: owner.organizationId });
    assert.equal(organizationSummary.requestsCount, userSummary.requestsCount + 1);
    assert.equal(organizationSummary.totalInputTokens, userSummary.totalInputTokens + 200);
    assert.equal(organizationSummary.featureBreakdown.student_tutor.requests, 1);
    await assert.rejects(repository.createUsage(owner, { ...input, ...peer }), /AI_USAGE_SCOPE_MISMATCH/);
    await assert.rejects(repository.createUsage(owner, { ...input, ...foreign }), /AI_USAGE_SCOPE_MISMATCH/);
  });

  it('preserves every existing status and supplied provider/model/feature metrics without computing prices', async () => {
    const scope = { ...owner, userId: peer.userId };
    for (const status of ['SUCCESS', 'ERROR', 'BLOCKED', 'RATE_LIMITED'] as const) {
      const created = await repository.createUsage(scope, { ...input, status, estimatedCost: 0.654321, latencyMs: 987, provider: 'unchanged-provider', model: 'unchanged-model', featureName: 'lesson_summary' });
      assert.equal(created.status, status);
      assert.equal(created.estimatedCost, 0.654321);
      assert.equal(created.latencyMs, 987);
      assert.equal(created.provider, 'unchanged-provider');
      assert.equal(created.model, 'unchanged-model');
      assert.equal(created.featureName, 'lesson_summary');
      assert.deepEqual((await repository.listLatestUserUsage(scope)).find(record => record.id === created.id), created);
    }
  });

  it('keeps latest records user-scoped and limited to 20 while summaries include all records', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 23; index++) {
      const stored = await repository.createUsage(owner, { ...input, createdAt: new Date(Date.UTC(2100, 0, index + 1)).toISOString() });
      ids.push(stored.id);
    }
    await repository.createUsage(peer, { ...input, createdAt: '2200-01-01T00:00:00.000Z' });
    await repository.createUsage(foreign, { ...input, createdAt: '2200-01-01T00:00:00.000Z' });
    assert.deepEqual((await repository.listLatestUserUsage(owner)).map(record => record.id), ids.slice(-20).reverse());
    assert.ok((await repository.getUserSummary(owner)).requestsCount > 20);
  });

  it('matches the current all-time organization summary across past/future dates and every status', async () => {
    const scope = { organizationId: 'usage_all_time_school', userId: owner.userId };
    await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$1,$1)', [scope.organizationId]);
    const records = [
      { ...input, inputTokens: 600000, outputTokens: 1, estimatedCost: 0.1, status: 'SUCCESS' as const, createdAt: '2000-01-01T00:00:00.000Z' },
      { ...input, inputTokens: 600000, outputTokens: 2, estimatedCost: 0.2, status: 'ERROR' as const, createdAt: '2099-01-01T00:00:00.000Z' },
      { ...input, inputTokens: 0, outputTokens: 0, estimatedCost: 0, status: 'BLOCKED' as const, createdAt: '2001-01-01T00:00:00.000Z' },
      { ...input, inputTokens: 0, outputTokens: 0, estimatedCost: 0, status: 'RATE_LIMITED' as const, createdAt: '2098-01-01T00:00:00.000Z' },
    ];
    for (const record of records) {
      const stored = await repository.createUsage(scope, record);
      // Independent legacy adapter reference, not a reimplementation of its formula.
      db.recordAIUsage(stored);
    }
    const summary = await repository.getOrganizationSummary({ organizationId: scope.organizationId });
    assert.deepEqual(summary, db.getAIUsageSummary(scope.organizationId));
    assert.equal(summary.totalInputTokens, 1200000);
    assert.equal(summary.totalOutputTokens, 3);
    assert.equal(summary.totalCostUsd, 0.3);
    assert.equal(summary.requestsCount, 4);
    assert.equal(summary.monthlyQuotaTokens, 1000000);
    assert.equal(summary.usedQuotaPercentage, 100);
    assert.deepEqual(await repository.getUserSummary(scope), summary);
  });

  it('snapshots scope and payload before asynchronous insertion', async () => {
    const mutableScope = { ...peer };
    const mutableInput = { ...input, provider: 'original-provider' };
    const pending = repository.createUsage(mutableScope, mutableInput);
    mutableScope.organizationId = foreign.organizationId;
    mutableScope.userId = owner.userId;
    mutableInput.provider = 'mutated-provider';
    const stored = await pending;
    assert.equal(stored.organizationId, peer.organizationId);
    assert.equal(stored.userId, peer.userId);
    assert.equal(stored.provider, 'original-provider');
    assert.equal((await pool.query('SELECT organization_id FROM ai_usage WHERE id=$1', [stored.id])).rows[0].organization_id, peer.organizationId);
  });

  it('propagates a real SQL insert error without creating a memory record', async () => {
    const before = structuredClone(db.getAIUsage(owner.organizationId, owner.userId));
    await assert.rejects(repository.createUsage(owner, { ...input, provider: 'x'.repeat(33) }));
    assert.deepEqual(db.getAIUsage(owner.organizationId, owner.userId), before);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM ai_usage WHERE provider=$1', ['x'.repeat(33)])).rows[0].count, 0);
  });

  it('propagates read query errors from a live pool instead of empty history or memory summaries', async () => {
    db.recordAIUsage({ id: 'usage_read_memory_sentinel', ...owner, ...input, createdAt: new Date().toISOString() });
    const before = structuredClone(db.getAIUsage(owner.organizationId));
    // A reversible fault confined to this disposable test database, not a migration.
    await pool.query('ALTER TABLE ai_usage RENAME TO unavailable_ai_usage');
    try {
      for (const operation of [
        () => repository.listLatestUserUsage(owner), () => repository.getUserSummary(owner),
        () => repository.getOrganizationSummary({ organizationId: owner.organizationId }),
      ]) await assert.rejects(operation);
      assert.deepEqual(db.getAIUsage(owner.organizationId), before);
    } finally {
      await pool.query('ALTER TABLE unavailable_ai_usage RENAME TO ai_usage');
    }
  });

  it('fails closed on configured pool initialization failure even in development', async () => {
    const source = `
      import assert from 'node:assert/strict';
      import { createAIUsageRepository } from './server/platform/ai/usagePersistence.ts';
      const repository = createAIUsageRepository();
      await assert.rejects(repository.createUsage(${JSON.stringify(owner)}, ${JSON.stringify(input)}), /AI_USAGE_POSTGRES_REQUIRED/);
      await assert.rejects(repository.listLatestUserUsage(${JSON.stringify(owner)}), /AI_USAGE_POSTGRES_REQUIRED/);
      await assert.rejects(repository.getUserSummary(${JSON.stringify(owner)}), /AI_USAGE_POSTGRES_REQUIRED/);
      await assert.rejects(repository.getOrganizationSummary({ organizationId: ${JSON.stringify(owner.organizationId)} }), /AI_USAGE_POSTGRES_REQUIRED/);
    `;
    await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
      env: { ...process.env, NODE_ENV: 'development', PGMAX_POOL: 'invalid' },
    });
  });

  it('fails every operation on an unavailable configured pool without reading or changing memory', async () => {
    const sentinel: AIUsageRecord = { id: 'usage_memory_sentinel', ...owner, ...input, createdAt: new Date().toISOString() };
    db.recordAIUsage(sentinel);
    const before = structuredClone(db.getAIUsage(owner.organizationId));
    await getPostgresPool()!.end();
    for (const mode of ['production', 'development', 'test']) {
      process.env.NODE_ENV = mode;
      for (const operation of [
        () => repository.createUsage(owner, input), () => repository.listLatestUserUsage(owner),
        () => repository.getUserSummary(owner), () => repository.getOrganizationSummary({ organizationId: owner.organizationId }),
      ]) await assert.rejects(operation);
    }
    assert.deepEqual(db.getAIUsage(owner.organizationId), before);
  });
});
