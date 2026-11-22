import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createAIModelRouter } from '../server/platform/ai/gateway/modelRouter';
import {
  embedWithAIModelRoute,
  embeddingSpaceId,
} from '../server/platform/ai/gateway/embeddingRouter';
import { GeminiProvider } from '../server/platform/ai/gateway/geminiProvider';

function createRouterWithEmbeddingRoute() {
  return createAIModelRouter({
    FAST: { provider: 'gemini', model: 'fast-model' },
    BALANCED: { provider: 'gemini', model: 'balanced-model' },
    REASONING: { provider: 'gemini', model: 'reasoning-model' },
    VISION: { provider: 'gemini', model: 'vision-model' },
    EMBEDDING: { provider: 'primary', model: 'embedding-model' },
  }, {
    EMBEDDING: [{ provider: 'fallback', model: 'different-embedding-model' }],
  });
}

describe('Rtiqa embedding router', () => {
  it('routes embeddings through the EMBEDDING profile and preserves provider/model identity', async () => {
    const calls: Array<{ text: string; model?: string }> = [];
    const router = createRouterWithEmbeddingRoute();
    const registry = {
      getProvider(name?: string) {
        assert.strictEqual(name, 'primary');
        return {
          name: 'primary',
          async generateContent() { throw new Error('not used'); },
          async embedText(text: string, model?: string) {
            calls.push({ text, model });
            return new Array(768).fill(0.25);
          },
        } as any;
      },
    };

    const result = await embedWithAIModelRoute('مرحبا بالعالم', {
      modelRouter: router,
      providerRegistry: registry,
    });

    assert.deepStrictEqual(calls, [{ text: 'مرحبا بالعالم', model: 'embedding-model' }]);
    assert.strictEqual(result.provider, 'primary');
    assert.strictEqual(result.model, 'embedding-model');
    assert.strictEqual(result.embedding.length, 768);
    assert.strictEqual(result.spaceId, 'primary:embedding-model');
  });

  it('does not fail over to a different embedding space when the primary embedding provider is unavailable', async () => {
    let fallbackCalls = 0;
    const router = createRouterWithEmbeddingRoute();
    const unavailable = Object.assign(new Error('AI_PROVIDER_UNAVAILABLE'), { statusCode: 503 });
    const registry = {
      getProvider(name?: string) {
        if (name === 'primary') {
          return {
            name: 'primary',
            async generateContent() { throw new Error('not used'); },
            async embedText() { throw unavailable; },
          } as any;
        }
        fallbackCalls += 1;
        return {
          name: 'fallback',
          async generateContent() { throw new Error('not used'); },
          async embedText() { return new Array(768).fill(0.5); },
        } as any;
      },
    };

    await assert.rejects(
      () => embedWithAIModelRoute('query', { modelRouter: router, providerRegistry: registry }),
      /AI_PROVIDER_UNAVAILABLE/,
    );
    assert.strictEqual(fallbackCalls, 0);
  });

  it('keeps the legacy Gemini embedding space id for existing text-embedding-004 vectors', () => {
    assert.strictEqual(embeddingSpaceId('gemini', 'text-embedding-004'), 'gemini');
    assert.strictEqual(
      embeddingSpaceId('openai', 'text-embedding-3-small'),
      'openai:text-embedding-3-small',
    );
  });
});

describe('Gemini embedding production safety', () => {
  it('never returns a deterministic pseudo-embedding in production when the live provider is unavailable', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousKey = process.env.GEMINI_API_KEY;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.GEMINI_API_KEY;
      const provider = new GeminiProvider();
      await assert.rejects(
        () => provider.embedText('production student content', 'gemini-embedding-2'),
        (error: unknown) => {
          const typed = error as Error & { statusCode?: number };
          return typed.message === 'AI_PROVIDER_UNAVAILABLE' && typed.statusCode === 503;
        },
      );
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
  });

  it('requests a 768-dimensional vector from Gemini Embedding 2', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const provider = new GeminiProvider();
      let capturedRequest: any;
      (provider as unknown as { aiClient: unknown }).aiClient = {
        models: {
          embedContent: async (request: any) => {
            capturedRequest = request;
            return { embeddings: [{ values: new Array(768).fill(0.125) }] };
          },
        },
      };

      const embedding = await provider.embedText('نص تعليمي', 'gemini-embedding-2');

      assert.strictEqual(capturedRequest.model, 'gemini-embedding-2');
      assert.deepStrictEqual(capturedRequest.config, { outputDimensionality: 768 });
      assert.strictEqual(embedding.length, 768);
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });
});
