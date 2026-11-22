import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { GeminiProvider } from '../server/platform/ai/gateway/geminiProvider';

const originalNodeEnv = process.env.NODE_ENV;
const originalGeminiApiKey = process.env.GEMINI_API_KEY;

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;

  if (originalGeminiApiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalGeminiApiKey;
});

describe('AI provider production availability', () => {
  it('fails closed instead of returning simulated content when Gemini is not configured in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.GEMINI_API_KEY;

    const provider = new GeminiProvider();

    await assert.rejects(
      () => provider.generateContent({ prompt: 'اشرح مفهوم الجاذبية.' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /AI_PROVIDER_UNAVAILABLE/);
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 503);
        return true;
      },
    );
  });

  it('does not classify Gemini 4xx request/configuration failures as provider unavailability', async () => {
    process.env.NODE_ENV = 'production';
    process.env.GEMINI_API_KEY = 'test-key';

    const provider = new GeminiProvider();
    const badRequest = new Error('invalid model/request') as Error & { status?: number };
    badRequest.status = 400;
    (provider as unknown as { aiClient: unknown }).aiClient = {
      models: {
        generateContent: async () => {
          throw badRequest;
        },
      },
    };

    await assert.rejects(
      () => provider.generateContent({ prompt: 'اختبار تصنيف الخطأ' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.strictEqual((error as Error & { code?: string }).code, 'AI_PROVIDER_REQUEST_REJECTED');
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 502);
        return true;
      },
    );
  });

  it('classifies Gemini transient/server failures as provider unavailability', async () => {
    process.env.NODE_ENV = 'production';
    process.env.GEMINI_API_KEY = 'test-key';

    const provider = new GeminiProvider();
    const unavailable = new Error('upstream unavailable') as Error & { status?: number };
    unavailable.status = 503;
    (provider as unknown as { aiClient: unknown }).aiClient = {
      models: {
        generateContent: async () => {
          throw unavailable;
        },
      },
    };

    await assert.rejects(
      () => provider.generateContent({ prompt: 'اختبار العطل المؤقت' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.strictEqual((error as Error & { code?: string }).code, 'AI_PROVIDER_UNAVAILABLE');
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 503);
        return true;
      },
    );
  });
});
