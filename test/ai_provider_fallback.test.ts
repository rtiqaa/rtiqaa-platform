import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { AIProvider } from '../server/platform/ai/types';
import { executeWithAIModelRoute } from '../server/platform/ai/gateway/executionRouter';
import { createAIModelRouter } from '../server/platform/ai/gateway/modelRouter';

function providerFailure(code: string): Error & { code: string } {
  const error = new Error(code) as Error & { code: string };
  error.code = code;
  return error;
}

function makeProvider(
  name: string,
  generateContent: AIProvider['generateContent'],
): AIProvider {
  return { name, generateContent, isAvailable: async () => true };
}

function routerWithFastFallback(hasFallback = true) {
  return createAIModelRouter(
    {
      FAST: { provider: 'primary', model: 'primary-fast' },
      BALANCED: { provider: 'primary', model: 'primary-balanced' },
      REASONING: { provider: 'primary', model: 'primary-reasoning' },
      VISION: { provider: 'primary', model: 'primary-vision' },
      EMBEDDING: { provider: 'primary', model: 'primary-embedding' },
    },
    hasFallback
      ? { FAST: [{ provider: 'fallback', model: 'fallback-fast' }] }
      : {},
  );
}

describe('Rtiqa AI generation fallback policy', () => {
  it('uses only an explicitly configured fallback after retryable provider unavailability', async () => {
    const attempts: string[] = [];
    const providers = new Map<string, AIProvider>([
      ['primary', makeProvider('primary', async options => {
        attempts.push(`primary:${options.model}`);
        throw providerFailure('AI_PROVIDER_UNAVAILABLE');
      })],
      ['fallback', makeProvider('fallback', async options => {
        attempts.push(`fallback:${options.model}`);
        return {
          text: 'fallback response',
          inputTokens: 1,
          outputTokens: 1,
          model: options.model || '',
          provider: 'fallback',
          latencyMs: 1,
        };
      })],
    ]);

    const result = await executeWithAIModelRoute('FAST', { prompt: 'test' }, {
      modelRouter: routerWithFastFallback(true),
      providerRegistry: { getProvider: name => providers.get(name || '')! },
    });

    assert.strictEqual(result.provider, 'fallback');
    assert.deepStrictEqual(attempts, ['primary:primary-fast', 'fallback:fallback-fast']);
  });

  it('does not resend a request to another provider after a non-retryable rejection', async () => {
    let fallbackCalls = 0;
    const providers = new Map<string, AIProvider>([
      ['primary', makeProvider('primary', async () => {
        throw providerFailure('AI_PROVIDER_REQUEST_REJECTED');
      })],
      ['fallback', makeProvider('fallback', async options => {
        fallbackCalls += 1;
        return {
          text: 'must not run',
          inputTokens: 1,
          outputTokens: 1,
          model: options.model || '',
          provider: 'fallback',
          latencyMs: 1,
        };
      })],
    ]);

    await assert.rejects(
      () => executeWithAIModelRoute('FAST', { prompt: 'test' }, {
        modelRouter: routerWithFastFallback(true),
        providerRegistry: { getProvider: name => providers.get(name || '')! },
      }),
      /AI_PROVIDER_REQUEST_REJECTED/,
    );
    assert.strictEqual(fallbackCalls, 0);
  });

  it('fails closed when the primary is unavailable and no fallback is configured', async () => {
    const primary = makeProvider('primary', async () => {
      throw providerFailure('AI_PROVIDER_UNAVAILABLE');
    });

    await assert.rejects(
      () => executeWithAIModelRoute('FAST', { prompt: 'test' }, {
        modelRouter: routerWithFastFallback(false),
        providerRegistry: { getProvider: () => primary },
      }),
      /AI_PROVIDER_UNAVAILABLE/,
    );
  });

  it('does not bypass capability checks when selecting a generation provider', async () => {
    let legacyLookupCalled = false;
    const registry = {
      getProvider() {
        legacyLookupCalled = true;
        throw new Error('legacy lookup must not be used');
      },
      getProviderForCapability(name: string, capability: 'generation' | 'embedding') {
        assert.strictEqual(name, 'primary');
        assert.strictEqual(capability, 'generation');
        return makeProvider('primary', async options => ({
          text: 'ok',
          inputTokens: 1,
          outputTokens: 1,
          model: options.model || '',
          provider: 'primary',
          latencyMs: 1,
        }));
      },
    };

    const result = await executeWithAIModelRoute('FAST', { prompt: 'test' }, {
      modelRouter: routerWithFastFallback(false),
      providerRegistry: registry,
    });

    assert.strictEqual(result.provider, 'primary');
    assert.strictEqual(legacyLookupCalled, false);
  });
});
