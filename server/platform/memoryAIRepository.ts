import type {
  AIConversation,
  AIMessage,
  AIUsageRecord,
  AIDocumentChunk,
  AIUsageSummary,
} from './types.ts';
import { numericDefault } from './memoryReadModelSupport.ts';

export interface AIPorts {
  conversations: Map<string, AIConversation>;
  messages: Map<string, AIMessage>;
  usageRecords: Map<string, AIUsageRecord>;
  documentChunks: Map<string, AIDocumentChunk>;
}

interface UsageAccumulator {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  featureBreakdown: Record<string, { requests: number; tokens: number; cost: number }>;
}

const getFeatureBucket = (
  breakdown: Record<string, { requests: number; tokens: number; cost: number }>,
  featureName?: string,
): { requests: number; tokens: number; cost: number } => {
  const key = featureName ? String(featureName) : 'other';
  if (!breakdown[key]) {
    breakdown[key] = { requests: 0, tokens: 0, cost: 0 };
  }
  return breakdown[key];
};

const aggregateRecordUsage = (accumulator: UsageAccumulator, record: AIUsageRecord): void => {
  const inputTokens = numericDefault(record.inputTokens, 0);
  const outputTokens = numericDefault(record.outputTokens, 0);
  const cost = numericDefault(record.estimatedCost, 0);

  accumulator.totalInputTokens += inputTokens;
  accumulator.totalOutputTokens += outputTokens;
  accumulator.totalCostUsd += cost;

  const bucket = getFeatureBucket(accumulator.featureBreakdown, record.featureName);
  bucket.requests += 1;
  bucket.tokens += inputTokens + outputTokens;
  bucket.cost += cost;
};

export class MemoryAIRepository {
  constructor(private readonly ports: AIPorts) {}

  getAIConversations(organizationId: string, userId?: string): AIConversation[] {
    return Array.from(this.ports.conversations.values())
      .filter((conversation) => conversation.organizationId === organizationId && (!userId || conversation.userId === userId))
      .sort((first, second) => new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime());
  }

  getAIConversationById(id: string, organizationId: string, userId?: string): AIConversation | null {
    const conv = this.ports.conversations.get(id);
    if (!conv || conv.organizationId !== organizationId) return null;
    if (userId && conv.userId !== userId) return null;
    return conv;
  }

  createAIConversation(conv: AIConversation): AIConversation {
    this.ports.conversations.set(conv.id, conv);
    return conv;
  }

  updateAIConversation(id: string, organizationId: string, updates: Partial<AIConversation>): AIConversation | null {
    const conv = this.getAIConversationById(id, organizationId);
    if (!conv) return null;
    const updated = {
      ...conv,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.ports.conversations.set(id, updated);
    return updated;
  }

  deleteAIConversation(id: string, organizationId: string, userId?: string): boolean {
    const conv = this.getAIConversationById(id, organizationId, userId);
    if (!conv) return false;
    this.ports.conversations.delete(id);
    // Cascade delete conversation messages
    for (const [msgId, msg] of this.ports.messages.entries()) {
      if (msg.conversationId === id) {
        this.ports.messages.delete(msgId);
      }
    }
    return true;
  }

  getAIMessages(conversationId: string, organizationId: string): AIMessage[] {
    // Validate conversation belongs to organization first
    const conv = this.getAIConversationById(conversationId, organizationId);
    if (!conv) return [];

    return Array.from(this.ports.messages.values())
      .filter((message) => message.conversationId === conversationId && message.organizationId === organizationId)
      .sort((first, second) => new Date(first.createdAt).getTime() - new Date(second.createdAt).getTime());
  }

  createAIMessage(msg: AIMessage): AIMessage {
    this.ports.messages.set(msg.id, msg);
    // Touch conversation updated_at
    const conv = this.ports.conversations.get(msg.conversationId);
    if (conv) {
      conv.updatedAt = new Date().toISOString();
      this.ports.conversations.set(conv.id, conv);
    }
    return msg;
  }

  recordAIUsage(usage: AIUsageRecord): AIUsageRecord {
    this.ports.usageRecords.set(usage.id, usage);
    return usage;
  }

  getAIUsage(organizationId: string, userId?: string): AIUsageRecord[] {
    return Array.from(this.ports.usageRecords.values())
      .filter((record) => record.organizationId === organizationId && (!userId || record.userId === userId))
      .sort((first, second) => new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime());
  }

  getAIUsageSummary(organizationId: string): AIUsageSummary {
    const records = this.getAIUsage(organizationId);
    const monthlyQuotaTokens = 1000000;
    const accumulator: UsageAccumulator = {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostUsd: 0,
      featureBreakdown: {},
    };

    records.forEach((record) => aggregateRecordUsage(accumulator, record));

    const totalTokens = accumulator.totalInputTokens + accumulator.totalOutputTokens;
    const usedQuotaPercentage = Math.min(100, Math.round((totalTokens / monthlyQuotaTokens) * 100));

    return {
      organizationId,
      totalTokens,
      totalInputTokens: accumulator.totalInputTokens,
      totalOutputTokens: accumulator.totalOutputTokens,
      totalCostUsd: Number(accumulator.totalCostUsd.toFixed(6)),
      monthlyQuotaTokens,
      usedQuotaPercentage,
      requestsCount: records.length,
      featureBreakdown: accumulator.featureBreakdown,
    };
  }

  createAIDocumentChunk(chunk: AIDocumentChunk): AIDocumentChunk {
    this.ports.documentChunks.set(chunk.id, chunk);
    return chunk;
  }

  deleteAIDocumentChunksBySource(organizationId: string, sourceId: string): void {
    for (const [id, chunk] of this.ports.documentChunks.entries()) {
      if (chunk.organizationId === organizationId && chunk.sourceId === sourceId) {
        this.ports.documentChunks.delete(id);
      }
    }
  }

  getAIDocumentChunks(organizationId: string, documentId?: string): AIDocumentChunk[] {
    return Array.from(this.ports.documentChunks.values())
      .filter((chunk) => chunk.organizationId === organizationId && (!documentId || chunk.documentId === documentId))
      .sort((first, second) => first.chunkIndex - second.chunkIndex);
  }
}
