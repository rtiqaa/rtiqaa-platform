import { randomUUID } from 'node:crypto';
import { db } from '../db.ts';
import type { AIUsageRecord, AIUsageSummary } from '../types.ts';
import { getPostgresPool, withTenantClient } from '../../../src/db/postgres.ts';

/** Scopes come from verified server identity, never arbitrary request body fields. */
export interface AIUsageOrganizationScope { organizationId: string }
export interface AIUsageScope extends AIUsageOrganizationScope { userId: string }
export type AIUsageCreateInput = Pick<AIUsageRecord,
  'provider' | 'model' | 'featureName' | 'inputTokens' | 'outputTokens' | 'estimatedCost' | 'latencyMs' | 'status'
> & { createdAt?: string };

function organizationScope(scope: AIUsageOrganizationScope): AIUsageOrganizationScope {
  if (!scope || typeof scope.organizationId !== 'string' || !scope.organizationId.trim()) throw new Error('AI_USAGE_SCOPE_REQUIRED');
  return { organizationId: scope.organizationId };
}

function userScope(scope: AIUsageScope): AIUsageScope {
  const organization = organizationScope(scope);
  if (typeof scope.userId !== 'string' || !scope.userId.trim()) throw new Error('AI_USAGE_SCOPE_REQUIRED');
  return { ...organization, userId: scope.userId };
}

function validatePayload(scope: AIUsageScope, input: AIUsageCreateInput): void {
  const payload = input as AIUsageCreateInput & { organizationId?: unknown; userId?: unknown };
  if ((Object.hasOwn(payload, 'organizationId') && payload.organizationId !== scope.organizationId) ||
      (Object.hasOwn(payload, 'userId') && payload.userId !== scope.userId)) throw new Error('AI_USAGE_SCOPE_MISMATCH');
  // These fields cannot be round-tripped by the existing table. Do not silently discard them.
  for (const field of ['membershipId', 'conversationId', 'messageId', 'requestId'] as const) {
    if (Object.hasOwn(input, field) && (input as unknown as Record<string, unknown>)[field] !== undefined) {
      throw new Error(`AI_USAGE_UNSUPPORTED_FIELD: ${field}`);
    }
  }
}

function usePostgres(): boolean {
  const configured = Boolean(process.env.DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE));
  const intentionalMemory = !process.env.NODE_ENV || process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (!configured && intentionalMemory) return false;
  if (!getPostgresPool()) throw new Error('AI_USAGE_POSTGRES_REQUIRED');
  return true;
}

const fields = 'id, organization_id, user_id, provider, model, feature_name, input_tokens, output_tokens, estimated_cost, latency_ms, status, created_at';
function fromRow(row: Record<string, any>): AIUsageRecord {
  return {
    id: row.id, organizationId: row.organization_id, userId: row.user_id,
    provider: row.provider, model: row.model, featureName: row.feature_name,
    inputTokens: row.input_tokens, outputTokens: row.output_tokens, estimatedCost: Number(row.estimated_cost),
    latencyMs: row.latency_ms, status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

// The nullable user is private and deliberate: only getOrganizationSummary passes null.
async function readUsage(organizationId: string, userId: string | null, latest: boolean): Promise<AIUsageRecord[]> {
  if (!usePostgres()) {
    const records = db.getAIUsage(organizationId, userId === null ? undefined : userId);
    return structuredClone(latest ? records.slice(0, 20) : records);
  }
  return withTenantClient(organizationId, async client => {
    const result = await client.query(
      `SELECT ${fields} FROM ai_usage WHERE organization_id=$1${userId === null ? '' : ' AND user_id=$2'}
       ORDER BY created_at DESC, id DESC${latest ? ' LIMIT 20' : ''}`,
      userId === null ? [organizationId] : [organizationId, userId],
    );
    return result.rows.map(fromRow);
  });
}

/** Preserve the existing all-time calculation, including all statuses and its monthly quota label. */
function summarize(organizationId: string, records: AIUsageRecord[]): AIUsageSummary {
  const monthlyQuotaTokens = 1000000;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  const features = new Map<string, { requests: number; tokens: number; cost: number }>();
  for (const record of records) {
    const input = record.inputTokens || 0;
    const output = record.outputTokens || 0;
    const cost = Number(record.estimatedCost) || 0;
    totalInputTokens += input;
    totalOutputTokens += output;
    totalCostUsd += cost;
    const feature = record.featureName || 'other';
    const breakdown = features.get(feature) ?? { requests: 0, tokens: 0, cost: 0 };
    breakdown.requests++;
    breakdown.tokens += input + output;
    breakdown.cost += cost;
    features.set(feature, breakdown);
  }
  const totalTokens = totalInputTokens + totalOutputTokens;
  return {
    organizationId, totalTokens, totalInputTokens, totalOutputTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)), monthlyQuotaTokens,
    usedQuotaPercentage: Math.min(100, Math.round((totalTokens / monthlyQuotaTokens) * 100)),
    requestsCount: records.length, featureBreakdown: Object.fromEntries(features),
  };
}

/** Standalone infrastructure; usage writers, AIService and HTTP routes are not wired here. */
export function createAIUsageRepository() {
  return {
    async createUsage(scope: AIUsageScope, input: AIUsageCreateInput): Promise<AIUsageRecord> {
      scope = userScope(scope);
      validatePayload(scope, input);
      input = structuredClone(input);
      const postgres = usePostgres();
      const record: AIUsageRecord = {
        id: `aiu_${randomUUID().replaceAll('-', '')}`, organizationId: scope.organizationId, userId: scope.userId,
        provider: input.provider, model: input.model, featureName: input.featureName,
        inputTokens: input.inputTokens, outputTokens: input.outputTokens, estimatedCost: input.estimatedCost,
        latencyMs: input.latencyMs, status: input.status, createdAt: input.createdAt ?? new Date().toISOString(),
      };
      if (!postgres) return structuredClone(db.recordAIUsage(record));
      return withTenantClient(scope.organizationId, async client => {
        const result = await client.query(
          `INSERT INTO ai_usage(${fields}) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${fields}`,
          [record.id, record.organizationId, record.userId, record.provider, record.model, record.featureName,
            record.inputTokens, record.outputTokens, record.estimatedCost, record.latencyMs, record.status, record.createdAt],
        );
        return fromRow(result.rows[0]);
      });
    },

    async listLatestUserUsage(scope: AIUsageScope): Promise<AIUsageRecord[]> {
      scope = userScope(scope);
      return readUsage(scope.organizationId, scope.userId, true);
    },

    async getUserSummary(scope: AIUsageScope): Promise<AIUsageSummary> {
      scope = userScope(scope);
      return summarize(scope.organizationId, await readUsage(scope.organizationId, scope.userId, false));
    },

    async getOrganizationSummary(scope: AIUsageOrganizationScope): Promise<AIUsageSummary> {
      scope = organizationScope(scope);
      return summarize(scope.organizationId, await readUsage(scope.organizationId, null, false));
    },
  };
}

export type AIUsageRepository = ReturnType<typeof createAIUsageRepository>;
