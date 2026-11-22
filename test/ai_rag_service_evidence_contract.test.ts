import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { ExecuteAIResult } from '../server/platform/ai/aiService';

describe('AI service RAG evidence contract', () => {
  it('exposes a client-safe evidence collection on AI results', () => {
    const result: ExecuteAIResult = {
      text: 'الإجابة [rag-1]',
      conversationId: 'conv-1',
      messageId: 'msg-1',
      inputTokens: 10,
      outputTokens: 5,
      estimatedCost: 0,
      model: 'model',
      provider: 'provider',
      evidence: [{
        id: 'rag-1',
        title: 'قوانين نيوتن',
        documentId: 'doc-1',
        sourceId: 'lesson-1',
        sourceType: 'LESSON',
        chunkIndex: 0,
        score: 0.9,
      }],
    };

    assert.ok(result.evidence);
    assert.strictEqual(result.evidence.length, 1);
    assert.strictEqual(result.evidence[0].id, 'rag-1');
  });
});
