import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryAIRepository } from '../server/platform/memoryAIRepository.ts';
import type {
  AIConversation,
  AIMessage,
  AIUsageRecord,
  AIDocumentChunk,
} from '../server/platform/types.ts';

describe('MemoryAIRepository Isolated Domain Contract', () => {
  const setup = () => {
    const conversations = new Map<string, AIConversation>();
    const messages = new Map<string, AIMessage>();
    const usageRecords = new Map<string, AIUsageRecord>();
    const documentChunks = new Map<string, AIDocumentChunk>();

    const repo = new MemoryAIRepository({
      conversations,
      messages,
      usageRecords,
      documentChunks,
    });

    return { repo, conversations, messages, usageRecords, documentChunks };
  };

  it('creates, retrieves, updates and deletes AI conversations with message cascade', () => {
    const { repo, conversations, messages } = setup();

    const conv: AIConversation = {
      id: 'conv_1',
      organizationId: 'org_1',
      userId: 'user_1',
      title: 'Math Help',
      contextType: 'student_tutor',
      systemPromptType: 'student_tutor',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    repo.createAIConversation(conv);
    assert.equal(repo.getAIConversationById('conv_1', 'org_1')?.title, 'Math Help');
    assert.equal(repo.getAIConversationById('conv_1', 'other_org'), null);
    assert.equal(repo.getAIConversationById('conv_1', 'org_1', 'other_user'), null);

    const msg: AIMessage = {
      id: 'msg_1',
      organizationId: 'org_1',
      conversationId: 'conv_1',
      userId: 'user_1',
      role: 'user',
      content: 'Hello AI',
      inputTokens: 10,
      outputTokens: 20,
      createdAt: new Date().toISOString(),
    };
    repo.createAIMessage(msg);
    assert.equal(repo.getAIMessages('conv_1', 'org_1').length, 1);

    repo.updateAIConversation('conv_1', 'org_1', { title: 'Algebra Help' });
    assert.equal(repo.getAIConversationById('conv_1', 'org_1')?.title, 'Algebra Help');

    // Cascade delete
    const deleted = repo.deleteAIConversation('conv_1', 'org_1');
    assert.equal(deleted, true);
    assert.equal(conversations.has('conv_1'), false);
    assert.equal(messages.has('msg_1'), false);
  });

  it('records AI usage and computes usage summary correctly', () => {
    const { repo } = setup();

    const record: AIUsageRecord = {
      id: 'usage_1',
      organizationId: 'org_1',
      userId: 'user_1',
      provider: 'gemini',
      model: 'gemini-1.5-pro',
      featureName: 'student_tutor',
      inputTokens: 500,
      outputTokens: 200,
      estimatedCost: 0.005,
      latencyMs: 120,
      status: 'SUCCESS',
      createdAt: new Date().toISOString(),
    };

    repo.recordAIUsage(record);
    const summary = repo.getAIUsageSummary('org_1');

    assert.equal(summary.totalTokens, 700);
    assert.equal(summary.totalInputTokens, 500);
    assert.equal(summary.totalOutputTokens, 200);
    assert.equal(summary.requestsCount, 1);
    assert.equal(summary.featureBreakdown['student_tutor']?.requests, 1);
  });

  it('manages document chunks with source isolation', () => {
    const { repo } = setup();

    const chunk1: AIDocumentChunk = {
      id: 'chunk_1',
      organizationId: 'org_1',
      documentId: 'doc_1',
      sourceId: 'lesson_1',
      chunkIndex: 0,
      title: 'Title 1',
      content: 'First paragraph',
      embeddingModel: 'text-embedding-004',
      createdAt: new Date().toISOString(),
    };
    const chunk2: AIDocumentChunk = {
      id: 'chunk_2',
      organizationId: 'org_1',
      documentId: 'doc_1',
      sourceId: 'lesson_2',
      chunkIndex: 1,
      title: 'Title 2',
      content: 'Second paragraph',
      embeddingModel: 'text-embedding-004',
      createdAt: new Date().toISOString(),
    };

    repo.createAIDocumentChunk(chunk1);
    repo.createAIDocumentChunk(chunk2);

    assert.equal(repo.getAIDocumentChunks('org_1').length, 2);
    repo.deleteAIDocumentChunksBySource('org_1', 'lesson_1');
    assert.equal(repo.getAIDocumentChunks('org_1').length, 1);
    assert.equal(repo.getAIDocumentChunks('org_1')[0].id, 'chunk_2');
  });
});
