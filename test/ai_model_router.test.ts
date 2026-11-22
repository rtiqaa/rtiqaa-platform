import { describe, it } from 'node:test';
import assert from 'node:assert';
import { GeminiProvider, buildGeminiGenerationConfig } from '../server/platform/ai/gateway/geminiProvider';
import { embedWithAIModelRoute, embeddingSpaceId } from '../server/platform/ai/gateway/embeddingRouter';
import { providerRegistry } from '../server/platform/ai/gateway/registry';
import { InMemoryVectorStore } from '../server/platform/ai/rag/inMemoryVectorStore';
import { db } from '../server/platform/db';
import {
  createAIModelRouter,
  createDefaultAIModelRouter,
  type AIModelProfile,
} from '../server/platform/ai/gateway/modelRouter';

const allProfiles: AIModelProfile[] = ['FAST', 'BALANCED', 'REASONING', 'VISION', 'EMBEDDING'];

describe('Rtiqa AI model router', () => {
  it('resolves product-facing profiles without exposing vendor names to feature code', () => {
    const router = createAIModelRouter({
      FAST: { provider: 'gemini', model: 'fast-model' },
      BALANCED: { provider: 'gemini', model: 'balanced-model' },
      REASONING: { provider: 'openai', model: 'reasoning-model' },
      VISION: { provider: 'gemini', model: 'vision-model' },
      EMBEDDING: { provider: 'gemini', model: 'embedding-model' },
    });

    assert.deepStrictEqual(router.resolve('FAST'), { provider: 'gemini', model: 'fast-model' });
    assert.deepStrictEqual(router.resolve('REASONING'), { provider: 'openai', model: 'reasoning-model' });
    assert.deepStrictEqual(router.listProfiles(), allProfiles);
  });

  it('rejects unsupported profiles instead of silently falling back to a vendor', () => {
    const router = createAIModelRouter({
      FAST: { provider: 'gemini', model: 'fast-model' },
      BALANCED: { provider: 'gemini', model: 'balanced-model' },
      REASONING: { provider: 'gemini', model: 'reasoning-model' },
      VISION: { provider: 'gemini', model: 'vision-model' },
      EMBEDDING: { provider: 'gemini', model: 'embedding-model' },
    });

    assert.throws(
      () => router.resolve('UNKNOWN' as AIModelProfile),
      /AI_MODEL_PROFILE_UNSUPPORTED/,
    );
  });

  it('allows a profile to move to another provider through configuration only', () => {
    const router = createDefaultAIModelRouter({
      GEMINI_MODEL: 'gemini-balanced',
      RTIQA_AI_REASONING_PROVIDER: 'openai',
      RTIQA_AI_REASONING_MODEL: 'openai-reasoning',
    });

    assert.deepStrictEqual(router.resolve('BALANCED'), {
      provider: 'gemini',
      model: 'gemini-balanced',
    });
    assert.deepStrictEqual(router.resolve('REASONING'), {
      provider: 'openai',
      model: 'openai-reasoning',
    });
  });

  it('uses current supported Gemini defaults for generation and embeddings', () => {
    const router = createDefaultAIModelRouter({});

    assert.deepStrictEqual(router.resolve('FAST'), {
      provider: 'gemini',
      model: 'gemini-3.8-flash',
    });
    assert.deepStrictEqual(router.resolve('EMBEDDING'), {
      provider: 'gemini',
      model: 'gemini-embedding-2',
    });
  });

  it('uses the default generation provider model while keeping embedding routing independent', () => {
    const router = createDefaultAIModelRouter({
      RTIQA_AI_DEFAULT_PROVIDER: 'openai',
      OPENAI_MODEL: 'openai-generation-model',
      GEMINI_MODEL: 'gemini-generation-model',
    });

    assert.deepStrictEqual(router.resolve('FAST'), {
      provider: 'openai',
      model: 'openai-generation-model',
    });
    assert.deepStrictEqual(router.resolve('EMBEDDING'), {
      provider: 'gemini',
      model: 'gemini-embedding-2',
    });
  });

  it('requires an explicit embedding model when the embedding provider is overridden', () => {
    assert.throws(
      () => createDefaultAIModelRouter({
        RTIQA_AI_EMBEDDING_PROVIDER: 'openai',
      }),
      /AI_MODEL_CONFIGURATION_INVALID:EMBEDDING:MODEL_REQUIRED_FOR_PROVIDER_OVERRIDE/,
    );
  });
});

describe('AI provider registry', () => {
  it('rejects an unregistered provider instead of silently falling back to Gemini', () => {
    assert.throws(
      () => providerRegistry.getProvider('unregistered-provider'),
      /AI_PROVIDER_NOT_REGISTERED:unregistered-provider/,
    );
  });

  it('exposes vendor-neutral provider capabilities for routing and health decisions', () => {
    const providers = providerRegistry.listProviderDescriptors();
    const gemini = providers.find(provider => provider.name === 'gemini');
    const openai = providers.find(provider => provider.name === 'openai');

    assert.ok(gemini);
    assert.ok(openai);
    assert.strictEqual(gemini.capabilities.generation, true);
    assert.strictEqual(gemini.capabilities.embedding, true);
    assert.strictEqual(openai.capabilities.generation, true);
    assert.strictEqual(openai.capabilities.embedding, true);
  });

  it('can require a provider capability without product code inspecting vendor internals', () => {
    assert.strictEqual(providerRegistry.getProviderForCapability('gemini', 'embedding').name, 'gemini');
    assert.strictEqual(providerRegistry.getProviderForCapability('openai', 'embedding').name, 'openai');
    assert.throws(
      () => providerRegistry.getProviderForCapability('gemini', 'unsupported' as 'generation'),
      /AI_PROVIDER_CAPABILITY_UNSUPPORTED:gemini:unsupported/,
    );
  });
});

describe('AI provider model selection', () => {
  it('honors the model selected by the router instead of always using the provider default', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousGeminiModel = process.env.GEMINI_MODEL;
    try {
      process.env.NODE_ENV = 'test';
      process.env.GEMINI_MODEL = 'provider-default';
      const provider = new GeminiProvider();

      const result = await provider.generateContent({
        prompt: 'اشرح مفهوم الجاذبية باختصار.',
        model: 'profile-selected-model',
      });

      assert.strictEqual(result.model, 'profile-selected-model');
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousGeminiModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = previousGeminiModel;
    }
  });

  it('strips deprecated sampling controls from Gemini 3.8 requests', () => {
    const config = buildGeminiGenerationConfig('gemini-3.8-flash', {
      prompt: 'أنشئ سؤالاً تعليمياً.',
      temperature: 0.3,
      maxOutputTokens: 512,
      responseMimeType: 'application/json',
    });

    assert.strictEqual('temperature' in config, false);
    assert.strictEqual(config.maxOutputTokens, 512);
    assert.strictEqual(config.responseMimeType, 'application/json');
  });

  it('keeps temperature for older Gemini models that still support sampling controls', () => {
    const config = buildGeminiGenerationConfig('gemini-2.5-flash', {
      prompt: 'اشرح مفهوماً تعليمياً.',
      temperature: 0.7,
    });

    assert.strictEqual(config.temperature, 0.7);
  });

  it('keeps Gemini embeddings at the existing 768-dimensional storage contract', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'test';
      const provider = new GeminiProvider();
      const embedding = await provider.embedText('محتوى تعليمي عربي للاختبار');
      assert.strictEqual(embedding.length, 768);
      assert.ok(embedding.every(value => Number.isFinite(value)));
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('namespaces embedding semantic spaces by provider and model', () => {
    assert.strictEqual(embeddingSpaceId('gemini', 'text-embedding-004'), 'gemini');
    assert.strictEqual(embeddingSpaceId('gemini', 'gemini-embedding-2'), 'gemini:gemini-embedding-2');
    assert.strictEqual(embeddingSpaceId('openai', 'text-embedding-3-small'), 'openai:text-embedding-3-small');
    assert.notStrictEqual(
      embeddingSpaceId('gemini', 'gemini-embedding-2'),
      embeddingSpaceId('gemini', 'text-embedding-004'),
    );
  });

  it('uses only the primary embedding route and never falls back across semantic spaces', async () => {
    const router = createAIModelRouter(
      {
        FAST: { provider: 'gemini', model: 'fast-model' },
        BALANCED: { provider: 'gemini', model: 'balanced-model' },
        REASONING: { provider: 'gemini', model: 'reasoning-model' },
        VISION: { provider: 'gemini', model: 'vision-model' },
        EMBEDDING: { provider: 'primary-embedder', model: 'embedding-v1' },
      },
      {
        EMBEDDING: [{ provider: 'fallback-embedder', model: 'embedding-v2' }],
      },
    );
    let fallbackRequested = false;
    const registry = {
      getProvider(name?: string) {
        if (name === 'primary-embedder') {
          return {
            name: 'primary-embedder',
            isAvailable: async () => true,
            generateContent: async () => { throw new Error('not used'); },
            embedText: async (_text: string, model?: string) => {
              assert.strictEqual(model, 'embedding-v1');
              return Array.from({ length: 768 }, () => 0.25);
            },
          };
        }
        fallbackRequested = true;
        throw new Error(`unexpected provider: ${name}`);
      },
    };

    const result = await embedWithAIModelRoute('اختبار مساحة المتجهات', {
      modelRouter: router,
      providerRegistry: registry,
    });

    assert.strictEqual(result.provider, 'primary-embedder');
    assert.strictEqual(result.model, 'embedding-v1');
    assert.strictEqual(result.spaceId, 'primary-embedder:embedding-v1');
    assert.strictEqual(fallbackRequested, false);
  });

  it('rejects invalid embedding dimensions before they can enter the vector store', async () => {
    const router = createAIModelRouter({
      FAST: { provider: 'gemini', model: 'fast-model' },
      BALANCED: { provider: 'gemini', model: 'balanced-model' },
      REASONING: { provider: 'gemini', model: 'reasoning-model' },
      VISION: { provider: 'gemini', model: 'vision-model' },
      EMBEDDING: { provider: 'test-embedder', model: 'embedding-v1' },
    });
    const registry = {
      getProvider() {
        return {
          name: 'test-embedder',
          isAvailable: async () => true,
          generateContent: async () => { throw new Error('not used'); },
          embedText: async () => [0.1, 0.2, 0.3],
        };
      },
    };

    await assert.rejects(
      () => embedWithAIModelRoute('bad vector', { modelRouter: router, providerRegistry: registry }),
      /Embedding dimension mismatch: expected 768, but got 3/,
    );
  });

  it('excludes untagged and different-model vectors from a scoped semantic-space search', async () => {
    db.resetData();
    const store = new InMemoryVectorStore();
    const vector = Array.from({ length: 768 }, () => 0.1);
    const baseChunk = {
      organizationId: 'org-semantic-space-test',
      documentId: 'doc-space-test',
      title: 'اختبار المساحة الدلالية',
      content: 'محتوى متطابق لاختبار عزل نموذج التضمين',
      chunkIndex: 0,
      embedding: vector,
      metadata: {},
      createdAt: new Date().toISOString(),
    };

    await store.indexChunk({
      ...baseChunk,
      id: 'chunk-current-space',
      embeddingModel: 'gemini:gemini-embedding-2',
    });
    await store.indexChunk({
      ...baseChunk,
      id: 'chunk-old-space',
      embeddingModel: 'gemini',
    });
    await store.indexChunk({
      ...baseChunk,
      id: 'chunk-untagged-space',
      embeddingModel: undefined as unknown as string,
    });

    const results = await store.search({
      queryEmbedding: vector,
      queryText: 'محتوى متطابق',
      topK: 10,
      filter: {
        organizationIds: ['org-semantic-space-test'],
        embeddingModel: 'gemini:gemini-embedding-2',
      },
    });

    assert.deepStrictEqual(results.map(result => result.chunk.id), ['chunk-current-space']);
  });

  it('supports Vertex AI authentication without requiring a Gemini API key', async () => {
    const keys = [
      'NODE_ENV',
      'GEMINI_API_KEY',
      'GOOGLE_GENAI_USE_VERTEXAI',
      'GOOGLE_CLOUD_PROJECT',
      'GOOGLE_CLOUD_LOCATION',
    ] as const;
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
      process.env.NODE_ENV = 'test';
      delete process.env.GEMINI_API_KEY;
      process.env.GOOGLE_GENAI_USE_VERTEXAI = 'true';
      process.env.GOOGLE_CLOUD_PROJECT = 'rtiqa-test-project';
      process.env.GOOGLE_CLOUD_LOCATION = 'global';

      const provider = new GeminiProvider();
      assert.strictEqual(await provider.isAvailable(), true);
    } finally {
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('does not enable Vertex AI when project configuration is incomplete', async () => {
    const keys = [
      'NODE_ENV',
      'GEMINI_API_KEY',
      'GOOGLE_GENAI_USE_VERTEXAI',
      'GOOGLE_CLOUD_PROJECT',
      'GOOGLE_CLOUD_LOCATION',
    ] as const;
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
      process.env.NODE_ENV = 'test';
      delete process.env.GEMINI_API_KEY;
      process.env.GOOGLE_GENAI_USE_VERTEXAI = 'true';
      delete process.env.GOOGLE_CLOUD_PROJECT;
      process.env.GOOGLE_CLOUD_LOCATION = 'global';

      const provider = new GeminiProvider();
      assert.strictEqual(await provider.isAvailable(), false);
    } finally {
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});