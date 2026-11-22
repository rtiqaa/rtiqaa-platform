import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { OpenAIProvider } from '../server/platform/ai/gateway/openaiProvider';

const originalNodeEnv = process.env.NODE_ENV;
const originalOpenAIKey = process.env.OPENAI_API_KEY;
const originalOpenAIModel = process.env.OPENAI_MODEL;

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;

  if (originalOpenAIKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalOpenAIKey;

  if (originalOpenAIModel === undefined) delete process.env.OPENAI_MODEL;
  else process.env.OPENAI_MODEL = originalOpenAIModel;
});

describe('OpenAI provider', () => {
  it('fails closed when no server-side API key is configured', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.OPENAI_API_KEY;

    const provider = new OpenAIProvider();

    await assert.rejects(
      () => provider.generateContent({ prompt: 'مرحبا', model: 'configured-model' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /AI_PROVIDER_UNAVAILABLE/);
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 503);
        return true;
      },
    );
  });

  it('does not classify a non-retryable upstream 4xx rejection as provider unavailability', async () => {
    process.env.OPENAI_API_KEY = 'test-server-key';
    const fakeFetch: typeof fetch = async () => new Response(
      JSON.stringify({ error: { message: 'invalid request' } }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );

    const provider = new OpenAIProvider(fakeFetch);
    await assert.rejects(
      () => provider.generateContent({ prompt: 'hello', model: 'configured-model' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.strictEqual(error.message, 'AI_PROVIDER_REQUEST_REJECTED');
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 502);
        return true;
      },
    );
  });

  it('classifies retryable upstream throttling as provider unavailability for sequential failover', async () => {
    process.env.OPENAI_API_KEY = 'test-server-key';
    const fakeFetch: typeof fetch = async () => new Response(
      JSON.stringify({ error: { message: 'rate limited' } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );

    const provider = new OpenAIProvider(fakeFetch);
    await assert.rejects(
      () => provider.generateContent({ prompt: 'hello', model: 'configured-model' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.strictEqual(error.message, 'AI_PROVIDER_UNAVAILABLE');
        assert.strictEqual((error as Error & { statusCode?: number }).statusCode, 503);
        return true;
      },
    );
  });

  it('uses the Responses API, keeps storage disabled, and reports real usage metadata', async () => {
    process.env.NODE_ENV = 'production';
    process.env.OPENAI_API_KEY = 'test-server-key';

    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const fakeFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({
        id: 'resp_test',
        status: 'completed',
        model: 'routed-openai-model',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'إجابة حقيقية من المزود.' }],
          },
        ],
        usage: { input_tokens: 21, output_tokens: 9, total_tokens: 30 },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const provider = new OpenAIProvider(fakeFetch);
    const result = await provider.generateContent({
      prompt: 'اشرح الجاذبية.',
      model: 'routed-openai-model',
      systemInstruction: 'أنت مساعد تعليمي.',
      maxOutputTokens: 300,
    });

    assert.strictEqual(capturedUrl, 'https://api.openai.com/v1/responses');
    assert.strictEqual(capturedInit?.method, 'POST');
    assert.strictEqual((capturedInit?.headers as Record<string, string>).Authorization, 'Bearer test-server-key');

    const body = JSON.parse(String(capturedInit?.body));
    assert.strictEqual(body.model, 'routed-openai-model');
    assert.strictEqual(body.input, 'اشرح الجاذبية.');
    assert.strictEqual(body.instructions, 'أنت مساعد تعليمي.');
    assert.strictEqual(body.store, false);
    assert.strictEqual(body.max_output_tokens, 300);

    assert.strictEqual(result.text, 'إجابة حقيقية من المزود.');
    assert.strictEqual(result.provider, 'openai');
    assert.strictEqual(result.model, 'routed-openai-model');
    assert.strictEqual(result.inputTokens, 21);
    assert.strictEqual(result.outputTokens, 9);
  });

  it('uses Responses API structured output configuration for JSON requests', async () => {
    process.env.OPENAI_API_KEY = 'test-server-key';

    let capturedBody: Record<string, unknown> = {};
    const fakeFetch: typeof fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        status: 'completed',
        model: 'routed-openai-model',
        output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }],
        usage: { input_tokens: 5, output_tokens: 3 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const provider = new OpenAIProvider(fakeFetch);
    await provider.generateContent({
      prompt: 'Generate JSON for this educational task.',
      model: 'routed-openai-model',
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
        additionalProperties: false,
      },
    });

    assert.deepStrictEqual(capturedBody.text, {
      format: {
        type: 'json_schema',
        name: 'rtiqa_response',
        strict: true,
        schema: {
          type: 'object',
          properties: { ok: { type: 'boolean' } },
          required: ['ok'],
          additionalProperties: false,
        },
      },
    });
  });

  it('creates routed 768-dimensional embeddings through the Embeddings API', async () => {
    process.env.OPENAI_API_KEY = 'test-server-key';

    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};
    const fakeFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        object: 'list',
        data: [{ object: 'embedding', index: 0, embedding: new Array(768).fill(0.125) }],
        model: 'text-embedding-3-small',
        usage: { prompt_tokens: 4, total_tokens: 4 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const provider = new OpenAIProvider(fakeFetch);
    const embedding = await provider.embedText('نص تعليمي', 'text-embedding-3-small');

    assert.strictEqual(capturedUrl, 'https://api.openai.com/v1/embeddings');
    assert.deepStrictEqual(capturedBody, {
      model: 'text-embedding-3-small',
      input: 'نص تعليمي',
      dimensions: 768,
      encoding_format: 'float',
    });
    assert.strictEqual(embedding.length, 768);
    assert.strictEqual(embedding[0], 0.125);
  });

  it('rejects an embedding response that violates Rtiqa vector dimension contract', async () => {
    process.env.OPENAI_API_KEY = 'test-server-key';

    const fakeFetch: typeof fetch = async () => new Response(JSON.stringify({
      data: [{ embedding: [0.1, 0.2] }],
      model: 'text-embedding-3-small',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });

    const provider = new OpenAIProvider(fakeFetch);
    await assert.rejects(
      () => provider.embedText('نص', 'text-embedding-3-small'),
      /Embedding dimension mismatch/,
    );
  });
});
