import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../server/platform/ai/types';
import { createAIModelRouter } from '../server/platform/ai/gateway/modelRouter';
import {
  executeWithAIModelRoute,
  resolveAIProviderTimeoutMs,
  DEFAULT_AI_PROVIDER_TIMEOUT_MS,
} from '../server/platform/ai/gateway/executionRouter';

function successResult(provider: string, model: string, text = 'ok'): AIProviderResult {
  return {
    text,
    inputTokens: 1,
    outputTokens: 1,
    model,
    provider,
    latencyMs: 1,
  };
}

function provider(name: string, handler: (options: AIProviderGenerateOptions) => Promise<AIProviderResult>): AIProvider {
  return { name, generateContent: handler };
}

function unavailable(): Error & { statusCode: number } {
  const error = new Error('AI_PROVIDER_UNAVAILABLE') as Error & { statusCode: number };
  error.statusCode = 503;
  return error;
}

const baseRoutes = {
  FAST: { provider: 'gemini', model: 'gemini-fast' },
  BALANCED: { provider: 'gemini', model: 'gemini-balanced' },
  REASONING: { provider: 'gemini', model: 'gemini-reasoning' },
  VISION: { provider: 'gemini', model: 'gemini-vision' },
  EMBEDDING: { provider: 'gemini', model: 'gemini-embedding' },
} as const;

describe('Rtiqa AI execution router', () => {
  it('uses the primary provider only when it succeeds', async () => {
    const calls: string[] = [];
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', options => {
        calls.push(`gemini:${options.model}`);
        return Promise.resolve(successResult('gemini', String(options.model), 'primary'));
      })],
      ['openai', provider('openai', options => {
        calls.push(`openai:${options.model}`);
        return Promise.resolve(successResult('openai', String(options.model), 'fallback'));
      })],
    ]);

    const result = await executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
      modelRouter: router,
      providerRegistry: { getProvider: name => {
          const found = name ? providers.get(name) : undefined;
          if (!found) throw new Error(`Provider not found in test registry: ${name}`);
          return found;
        } },
    });

    assert.strictEqual(result.text, 'primary');
    assert.deepStrictEqual(calls, ['gemini:gemini-balanced']);
  });

  it('moves sequentially to fallback only when the primary provider is unavailable', async () => {
    const calls: string[] = [];
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', options => {
        calls.push(`gemini:${options.model}`);
        return Promise.reject(unavailable());
      })],
      ['openai', provider('openai', options => {
        calls.push(`openai:${options.model}`);
        return Promise.resolve(successResult('openai', String(options.model), 'fallback'));
      })],
    ]);

    const result = await executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
      modelRouter: router,
      providerRegistry: { getProvider: name => {
          const found = name ? providers.get(name) : undefined;
          if (!found) throw new Error(`Provider not found in test registry: ${name}`);
          return found;
        } },
    });

    assert.strictEqual(result.provider, 'openai');
    assert.strictEqual(result.model, 'openai-balanced');
    assert.deepStrictEqual(calls, ['gemini:gemini-balanced', 'openai:openai-balanced']);
  });

  it('does not fail over for non-retryable provider errors', async () => {
    const calls: string[] = [];
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const invalid = new Error('INVALID_PROVIDER_REQUEST') as Error & { statusCode: number };
    invalid.statusCode = 400;
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', () => {
        calls.push('gemini');
        return Promise.reject(invalid);
      })],
      ['openai', provider('openai', () => {
        calls.push('openai');
        return Promise.resolve(successResult('openai', 'openai-balanced'));
      })],
    ]);

    await assert.rejects(
      () => executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
        modelRouter: router,
        providerRegistry: { getProvider: name => {
          const found = name ? providers.get(name) : undefined;
          if (!found) throw new Error(`Provider not found in test registry: ${name}`);
          return found;
        } },
      }),
      /INVALID_PROVIDER_REQUEST/,
    );
    assert.deepStrictEqual(calls, ['gemini']);
  });

  it('does not fail over on an arbitrary 503 unless it is explicitly AI_PROVIDER_UNAVAILABLE', async () => {
    const calls: string[] = [];
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const rejected = new Error('AI_PROVIDER_REQUEST_REJECTED') as Error & { statusCode: number };
    rejected.statusCode = 503;
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', () => {
        calls.push('gemini');
        return Promise.reject(rejected);
      })],
      ['openai', provider('openai', () => {
        calls.push('openai');
        return Promise.resolve(successResult('openai', 'openai-balanced'));
      })],
    ]);

    await assert.rejects(
      () => executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
        modelRouter: router,
        providerRegistry: { getProvider: name => {
          const found = name ? providers.get(name) : undefined;
          if (!found) throw new Error(`Provider not found in test registry: ${name}`);
          return found;
        } },
      }),
      /AI_PROVIDER_REQUEST_REJECTED/,
    );
    assert.deepStrictEqual(calls, ['gemini']);
  });

  it('returns unavailable when every configured provider is unavailable', async () => {
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', () => { return Promise.reject(unavailable()); })],
      ['openai', provider('openai', () => { return Promise.reject(unavailable()); })],
    ]);

    await assert.rejects(
      () => executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
        modelRouter: router,
        providerRegistry: { getProvider: name => {
          const found = name ? providers.get(name) : undefined;
          if (!found) throw new Error(`Provider not found in test registry: ${name}`);
          return found;
        } },
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 503);
        return true;
      },
    );
  });

  const createHangingProviderPromise = (): Promise<AIProviderResult> =>
    new Promise<AIProviderResult>(() => {
      // Intentionally never settles: exercises the provider timeout and failover path.
    });

  const createTestRegistry = (providers: Map<string, AIProvider>) => ({
    getProvider: (name?: string): AIProvider => {
      if (!name) {
        throw new Error('Provider name is required in test registry');
      }
      const found = providers.get(name);
      if (!found) {
        throw new Error(`Provider not found in test registry: ${name}`);
      }
      return found;
    },
  });

  it('fails over to fallback when the primary provider hangs beyond timeoutMs', async () => {
    const calls: string[] = [];
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', () => {
        calls.push('gemini');
        return createHangingProviderPromise();
      })],
      ['openai', provider('openai', options => {
        calls.push(`openai:${options.model}`);
        return Promise.resolve(successResult('openai', String(options.model), 'fallback-after-timeout'));
      })],
    ]);

    const result = await executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
      modelRouter: router,
      providerRegistry: createTestRegistry(providers),
      timeoutMs: 25,
    });

    assert.strictEqual(result.provider, 'openai');
    assert.strictEqual(result.text, 'fallback-after-timeout');
    assert.deepStrictEqual(calls, ['gemini', 'openai:openai-balanced']);
  });

  it('terminates within timeoutMs and returns unavailable when all providers hang', async () => {
    const router = createAIModelRouter(baseRoutes, {
      BALANCED: [{ provider: 'openai', model: 'openai-balanced' }],
    });
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', () => createHangingProviderPromise())],
      ['openai', provider('openai', () => createHangingProviderPromise())],
    ]);

    const start = Date.now();
    await assert.rejects(
      () => executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
        modelRouter: router,
        providerRegistry: createTestRegistry(providers),
        timeoutMs: 25,
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 503);
        return true;
      },
    );
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 1000, `Expected bounded timeout termination, took ${elapsed}ms`);
  });

  it('safely resolves invalid or non-finite timeout configuration to 30000ms default', () => {
    assert.strictEqual(DEFAULT_AI_PROVIDER_TIMEOUT_MS, 30_000);

    // Valid positive finite numbers
    assert.strictEqual(resolveAIProviderTimeoutMs(5000), 5000);
    assert.strictEqual(resolveAIProviderTimeoutMs('12000'), 12000);

    // Invalid non-positive, non-finite, or malformed inputs must fallback to 30000ms
    assert.strictEqual(resolveAIProviderTimeoutMs(0), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(-500), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(NaN), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(Infinity), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(-Infinity), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(''), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs('   '), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs('not-a-number'), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(), 30_000);
    assert.strictEqual(resolveAIProviderTimeoutMs(null), 30_000);
  });

  it('preserves execution with fallback timeout when negative or invalid timeout is passed', async () => {
    const router = createAIModelRouter(baseRoutes);
    const providers = new Map<string, AIProvider>([
      ['gemini', provider('gemini', options => Promise.resolve(successResult('gemini', String(options.model), 'ok-with-safe-timeout')))],
    ]);

    const result = await executeWithAIModelRoute('BALANCED', { prompt: 'hello' }, {
      modelRouter: router,
      providerRegistry: createTestRegistry(providers),
      timeoutMs: -999, // invalid timeout should not disable protection or crash
    });

    assert.strictEqual(result.text, 'ok-with-safe-timeout');
  });
});
