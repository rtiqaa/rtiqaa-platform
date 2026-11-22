import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAIUsageRepository } from '../server/platform/ai/usagePersistence.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const keys = ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE'] as const;
const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
const input = {
  provider: 'gemini', model: 'stored-model', featureName: 'chat' as const,
  inputTokens: 123, outputTokens: 45, estimatedCost: 0.123456, latencyMs: 678, status: 'SUCCESS' as const,
};

describe('AI usage persistence in intentional unconfigured memory mode', () => {
  before(async () => {
    await closePostgresPool();
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = 'test';
  });
  after(async () => {
    await closePostgresPool();
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  });

  it('stores scoped records in the existing adapter and returns detached values', async () => {
    const repository = createAIUsageRepository();
    const owner = { organizationId: 'usage_memory_owner_school', userId: 'owner' };
    const stored = await repository.createUsage(owner, input);
    const expected = structuredClone(stored);
    assert.deepEqual(db.getAIUsage(owner.organizationId, owner.userId), [expected]);
    stored.userId = 'mutated';
    const records = await repository.listLatestUserUsage(owner);
    assert.deepEqual(records, [expected]);
    records[0].organizationId = 'mutated';
    assert.deepEqual(await createAIUsageRepository().listLatestUserUsage(owner), [expected]);
  });

  it('keeps personal reads and summaries separate from explicit organization totals', async () => {
    const repository = createAIUsageRepository();
    const owner = { organizationId: 'usage_memory_scoping', userId: 'owner' };
    const peer = { ...owner, userId: 'peer' };
    const foreign = { ...owner, organizationId: 'usage_memory_foreign' };
    await repository.createUsage(owner, input);
    await repository.createUsage(peer, { ...input, inputTokens: 200 });
    await repository.createUsage(foreign, { ...input, inputTokens: 900 });
    assert.ok((await repository.listLatestUserUsage(owner)).every(record => record.userId === owner.userId && record.organizationId === owner.organizationId));
    assert.equal((await repository.getUserSummary(owner)).totalInputTokens, 123);
    assert.equal((await repository.getUserSummary(peer)).totalInputTokens, 200);
    assert.equal((await repository.getOrganizationSummary({ organizationId: owner.organizationId })).totalInputTokens, 323);
  });

  it('preserves the all-time legacy summary despite its monthly quota label', async () => {
    const repository = createAIUsageRepository();
    const scope = { organizationId: 'usage_memory_all_time', userId: 'owner' };
    await repository.createUsage(scope, { ...input, createdAt: '2000-01-01T00:00:00.000Z', inputTokens: 600000, status: 'BLOCKED' });
    await repository.createUsage(scope, { ...input, createdAt: '2099-01-01T00:00:00.000Z', inputTokens: 600000, status: 'RATE_LIMITED' });
    const summary = await repository.getOrganizationSummary({ organizationId: scope.organizationId });
    assert.deepEqual(summary, db.getAIUsageSummary(scope.organizationId));
    assert.equal(summary.requestsCount, 2);
    assert.equal(summary.totalInputTokens, 1200000);
    assert.equal(summary.monthlyQuotaTokens, 1000000);
    assert.equal(summary.usedQuotaPercentage, 100);
    assert.deepEqual(await repository.getUserSummary(scope), summary);
  });

  it('returns only the latest 20 records of the scoped user in descending time order', async () => {
    const repository = createAIUsageRepository();
    const owner = { organizationId: 'usage_memory_latest', userId: 'owner' };
    for (let index = 0; index < 23; index++) {
      await repository.createUsage(owner, { ...input, latencyMs: index, createdAt: new Date(Date.UTC(2020, 0, index + 1)).toISOString() });
    }
    await repository.createUsage({ ...owner, userId: 'peer' }, { ...input, createdAt: '2099-01-01T00:00:00.000Z' });
    const records = await repository.listLatestUserUsage(owner);
    assert.deepEqual(records.map(record => record.latencyMs), Array.from({ length: 20 }, (_, index) => 22 - index));
    assert.equal((await repository.getUserSummary(owner)).requestsCount, 23);
  });

  it('requires complete personal scope and rejects conflicting or unrepresentable creation fields', async () => {
    const repository = createAIUsageRepository();
    const scope = { organizationId: 'usage_memory_guards', userId: 'owner' };
    for (const invalid of [{ ...scope, userId: '' }, { ...scope, organizationId: '' }]) {
      await assert.rejects(repository.createUsage(invalid, input), /AI_USAGE_SCOPE_REQUIRED/);
      await assert.rejects(repository.listLatestUserUsage(invalid), /AI_USAGE_SCOPE_REQUIRED/);
      await assert.rejects(repository.getUserSummary(invalid), /AI_USAGE_SCOPE_REQUIRED/);
    }
    await assert.rejects(repository.getOrganizationSummary({ organizationId: '' }), /AI_USAGE_SCOPE_REQUIRED/);
    const wrongUser = { ...input, ...scope, userId: 'peer' };
    const wrongTenant = { ...input, ...scope, organizationId: 'other' };
    await assert.rejects(repository.createUsage(scope, wrongUser), /AI_USAGE_SCOPE_MISMATCH/);
    await assert.rejects(repository.createUsage(scope, wrongTenant), /AI_USAGE_SCOPE_MISMATCH/);
    for (const field of ['membershipId', 'conversationId', 'messageId', 'requestId']) {
      await assert.rejects(repository.createUsage(scope, { ...input, [field]: 'unsupported' }), /AI_USAGE_UNSUPPORTED_FIELD/);
    }
    assert.deepEqual(await repository.listLatestUserUsage(scope), []);
  });

  it('does not let caller-owned IDs or returned records overwrite another user usage', async () => {
    const repository = createAIUsageRepository();
    const scope = { organizationId: 'usage_memory_ids', userId: 'owner' };
    const original = await repository.createUsage(scope, input);
    const hostileScope = { ...scope, userId: 'peer', id: original.id };
    const hostileInput = { ...input, id: original.id };
    const peer = await repository.createUsage(hostileScope, hostileInput);
    assert.notEqual(peer.id, original.id);
    assert.deepEqual(await repository.listLatestUserUsage(scope), [original]);
  });

  it('supports unconfigured development but refuses production memory even if records exist', async () => {
    const repository = createAIUsageRepository();
    const scope = { organizationId: 'usage_memory_modes', userId: 'owner' };
    process.env.NODE_ENV = 'development';
    try {
      const stored = await repository.createUsage(scope, input);
      assert.deepEqual(await repository.listLatestUserUsage(scope), [stored]);
      process.env.NODE_ENV = 'production';
      for (const operation of [
        () => repository.createUsage(scope, input), () => repository.listLatestUserUsage(scope),
        () => repository.getUserSummary(scope), () => repository.getOrganizationSummary({ organizationId: scope.organizationId }),
      ]) await assert.rejects(operation, /AI_USAGE_POSTGRES_REQUIRED/);
    } finally { process.env.NODE_ENV = 'test'; }
  });
});
