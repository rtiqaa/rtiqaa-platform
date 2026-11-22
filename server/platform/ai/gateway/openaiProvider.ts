import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../types.ts';

type FetchImplementation = typeof fetch;

type OpenAIResponsePayload = {
  status?: string;
  model?: string;
  error?: unknown;
  output?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
};

type OpenAIEmbeddingPayload = {
  model?: string;
  error?: unknown;
  data?: Array<{
    index?: number;
    embedding?: number[];
  }>;
};

type AIProviderFailureCode = 'AI_PROVIDER_UNAVAILABLE' | 'AI_PROVIDER_REQUEST_REJECTED';
type AIProviderFailure = Error & { code: AIProviderFailureCode; statusCode: number };

export class OpenAIProvider implements AIProvider {
  public name = 'openai';
  private readonly fetchImpl: FetchImplementation;
  private readonly apiKey: string;
  private readonly defaultModel: string;

  constructor(fetchImpl: FetchImplementation = globalThis.fetch.bind(globalThis)) {
    this.fetchImpl = fetchImpl;
    this.apiKey = process.env.OPENAI_API_KEY?.trim() || '';
    this.defaultModel = process.env.OPENAI_MODEL?.trim() || '';
  }

  async isAvailable(): Promise<boolean> {
    return Boolean(this.apiKey);
  }

  private createProviderFailure(code: AIProviderFailureCode, statusCode: number): AIProviderFailure {
    const error = new Error(code) as AIProviderFailure;
    error.code = code;
    error.statusCode = statusCode;
    return error;
  }

  private createUnavailableError(): AIProviderFailure {
    return this.createProviderFailure('AI_PROVIDER_UNAVAILABLE', 503);
  }

  private createRequestRejectedError(): AIProviderFailure {
    // Keep external-provider client/configuration failures distinct from
    // transient availability failures so the router never fails over and
    // resends the same school request to another provider.
    return this.createProviderFailure('AI_PROVIDER_REQUEST_REJECTED', 502);
  }

  private createHttpFailure(status: number): AIProviderFailure {
    if (status === 429 || status >= 500) {
      return this.createUnavailableError();
    }
    return this.createRequestRejectedError();
  }

  private isProviderFailure(error: unknown): error is AIProviderFailure {
    if (!(error instanceof Error)) return false;
    const code = (error as Error & { code?: string }).code;
    return code === 'AI_PROVIDER_UNAVAILABLE' || code === 'AI_PROVIDER_REQUEST_REJECTED';
  }

  private extractText(payload: OpenAIResponsePayload): string {
    const parts: string[] = [];
    for (const item of payload.output || []) {
      if (item.type !== 'message') continue;
      for (const content of item.content || []) {
        if (content.type === 'output_text' && typeof content.text === 'string') {
          parts.push(content.text);
        }
      }
    }
    return parts.join('\n').trim();
  }

  async generateContent(options: AIProviderGenerateOptions): Promise<AIProviderResult> {
    const startedAt = Date.now();
    if (!this.apiKey) {
      throw this.createUnavailableError();
    }

    const modelName = options.model?.trim() || this.defaultModel;
    if (!modelName) {
      throw this.createUnavailableError();
    }

    const body: Record<string, unknown> = {
      model: modelName,
      input: options.prompt,
      // Rtiqa owns conversation persistence. Do not ask the external provider
      // to retain school prompts/responses for provider-side conversation state.
      store: false,
    };

    let instructions = options.systemInstruction?.trim() || '';
    if (options.maxOutputTokens) {
      body.max_output_tokens = options.maxOutputTokens;
    }

    if (options.responseMimeType === 'application/json') {
      if (options.responseSchema) {
        body.text = {
          format: {
            type: 'json_schema',
            name: 'rtiqa_response',
            strict: true,
            schema: options.responseSchema,
          },
        };
      } else {
        body.text = { format: { type: 'json_object' } };
        instructions = `${instructions}${instructions ? '\n\n' : ''}Return a valid JSON object.`;
      }
    }

    if (instructions) {
      body.instructions = instructions;
    }

    try {
      const response = await this.fetchImpl('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        console.warn(`[OpenAIProvider] Responses API returned HTTP ${response.status}.`);
        throw this.createHttpFailure(response.status);
      }

      const payload = await response.json() as OpenAIResponsePayload;
      if (payload.error || (payload.status && payload.status !== 'completed')) {
        throw this.createUnavailableError();
      }

      const text = this.extractText(payload);
      if (!text) {
        throw this.createUnavailableError();
      }

      return {
        text,
        inputTokens: payload.usage?.input_tokens ?? 0,
        outputTokens: payload.usage?.output_tokens ?? 0,
        model: payload.model || modelName,
        provider: this.name,
        latencyMs: Date.now() - startedAt,
        raw: payload,
      };
    } catch (error) {
      if (this.isProviderFailure(error)) {
        throw error;
      }
      console.warn('[OpenAIProvider] Responses API request failed.');
      throw this.createUnavailableError();
    }
  }

  async embedText(text: string, model?: string): Promise<number[]> {
    const EXPECTED_DIMENSION = 768;
    if (!this.apiKey) {
      throw this.createUnavailableError();
    }

    const modelName = model?.trim() || process.env.OPENAI_EMBEDDING_MODEL?.trim() || '';
    if (!modelName) {
      throw this.createUnavailableError();
    }

    try {
      const response = await this.fetchImpl('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: modelName,
          input: text,
          dimensions: EXPECTED_DIMENSION,
          encoding_format: 'float',
        }),
      });

      if (!response.ok) {
        console.warn(`[OpenAIProvider] Embeddings API returned HTTP ${response.status}.`);
        throw this.createHttpFailure(response.status);
      }

      const payload = await response.json() as OpenAIEmbeddingPayload;
      const embedding = payload.data?.[0]?.embedding;
      if (payload.error || !Array.isArray(embedding)) {
        throw this.createUnavailableError();
      }

      if (embedding.length !== EXPECTED_DIMENSION) {
        throw new Error(
          `Embedding dimension mismatch: expected ${EXPECTED_DIMENSION}, but got ${embedding.length}. Invalid vector cannot be stored.`,
        );
      }

      return embedding;
    } catch (error) {
      if (this.isProviderFailure(error)) {
        throw error;
      }
      if (error instanceof Error && error.message.startsWith('Embedding dimension mismatch:')) {
        throw error;
      }
      console.warn('[OpenAIProvider] Embeddings API request failed.');
      throw this.createUnavailableError();
    }
  }
}