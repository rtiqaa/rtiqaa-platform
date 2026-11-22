import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createAIModelRouter, createDefaultAIModelRouter } from '../server/platform/ai/gateway/modelRouter';

describe('Rtiqa AI provider route configuration', () => {
  const routes = {
    FAST: { provider: 'gemini', model: 'gemini-fast' },
    BALANCED: { provider: 'gemini', model: 'gemini-balanced' },
    REASONING: { provider: 'gemini', model: 'gemini-reasoning' },
    VISION: { provider: 'gemini', model: 'gemini-vision' },
    EMBEDDING: { provider: 'gemini', model: 'gemini-embedding' },
  } as const;

  it('rejects a fallback identical to the primary target to prevent duplicate paid requests', () => {
    assert.throws(
      () => createAIModelRouter(routes, {
        FAST: [{ provider: 'gemini', model: 'gemini-fast' }],
      }),
      /AI_MODEL_CONFIGURATION_INVALID:FAST:FALLBACK_DUPLICATES_PRIMARY/,
    );
  });

  it('rejects embedding fallback environment configuration because RAG must not cross semantic spaces', () => {
    assert.throws(
      () => createDefaultAIModelRouter({
        RTIQA_AI_EMBEDDING_FALLBACK_PROVIDER: 'openai',
        RTIQA_AI_EMBEDDING_FALLBACK_MODEL: 'text-embedding-3-small',
      }),
      /AI_MODEL_CONFIGURATION_INVALID:EMBEDDING:FALLBACK_UNSUPPORTED/,
    );
  });
});
