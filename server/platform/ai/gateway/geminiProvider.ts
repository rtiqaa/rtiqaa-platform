import { GoogleGenAI } from '@google/genai';
import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../types.ts';

type AIProviderFailureCode = 'AI_PROVIDER_UNAVAILABLE' | 'AI_PROVIDER_REQUEST_REJECTED';
type AIProviderFailure = Error & { code: AIProviderFailureCode; statusCode: number };

function usesSelfManagedSampling(model: string): boolean {
  return /^gemini-3(?:[.-]|$)/i.test(model.trim());
}

export function buildGeminiGenerationConfig(
  model: string,
  options: AIProviderGenerateOptions,
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (options.systemInstruction) config.systemInstruction = options.systemInstruction;
  if (typeof options.temperature === 'number' && !usesSelfManagedSampling(model)) {
    config.temperature = options.temperature;
  }
  if (options.maxOutputTokens) config.maxOutputTokens = options.maxOutputTokens;
  if (options.responseMimeType) config.responseMimeType = options.responseMimeType;
  if (options.responseSchema) config.responseSchema = options.responseSchema;
  return config;
}

export class GeminiProvider implements AIProvider {
  public name = 'gemini';
  private aiClient: GoogleGenAI | null = null;
  private defaultModel: string;

  constructor() {
    this.defaultModel = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
    this.initClient();
  }

  async isAvailable(): Promise<boolean> {
    return Boolean(this.aiClient);
  }

  private initClient(): void {
    const useVertexAI = process.env.GOOGLE_GENAI_USE_VERTEXAI?.trim().toLowerCase() === 'true';
    const project = process.env.GOOGLE_CLOUD_PROJECT?.trim();
    const location = process.env.GOOGLE_CLOUD_LOCATION?.trim() || 'global';
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    try {
      if (useVertexAI) {
        if (!project) {
          console.warn('[GeminiProvider] Vertex AI requested but GOOGLE_CLOUD_PROJECT is missing.');
          this.aiClient = null;
          return;
        }
        this.aiClient = new GoogleGenAI({
          vertexai: true,
          project,
          location,
          httpOptions: {
            headers: {
              'User-Agent': 'rtiqa-platform',
            },
          },
        });
        return;
      }

      if (apiKey) {
        this.aiClient = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'rtiqa-platform',
            },
          },
        });
      }
    } catch {
      console.warn('[GeminiProvider] SDK initialization failed.');
      this.aiClient = null;
    }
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
    return this.createProviderFailure('AI_PROVIDER_REQUEST_REJECTED', 502);
  }

  private extractHttpStatus(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const typed = error as { status?: unknown; statusCode?: unknown; code?: unknown };
    if (typeof typed.status === 'number') return typed.status;
    if (typeof typed.statusCode === 'number') return typed.statusCode;
    if (typeof typed.code === 'number') return typed.code;
    return undefined;
  }

  private classifyProviderError(error: unknown): AIProviderFailure {
    const status = this.extractHttpStatus(error);
    if (status === 408 || status === 429 || (status !== undefined && status >= 500)) {
      return this.createUnavailableError();
    }
    if (status !== undefined && status >= 400 && status < 500) {
      return this.createRequestRejectedError();
    }

    const code = error && typeof error === 'object'
      ? String((error as { code?: unknown; status?: unknown }).code || (error as { status?: unknown }).status || '').toUpperCase()
      : '';
    if (['INVALID_ARGUMENT', 'UNAUTHENTICATED', 'PERMISSION_DENIED', 'NOT_FOUND', 'FAILED_PRECONDITION'].includes(code)) {
      return this.createRequestRejectedError();
    }
    if (['RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'ABORTED'].includes(code)) {
      return this.createUnavailableError();
    }

    return this.createUnavailableError();
  }

  async generateContent(options: AIProviderGenerateOptions): Promise<AIProviderResult> {
    const startTime = Date.now();
    const prompt = options.prompt;
    const systemInstruction = options.systemInstruction;
    const modelName = options.model?.trim() || this.defaultModel;
    const isProduction = process.env.NODE_ENV === 'production';

    if (this.aiClient && process.env.NODE_ENV !== 'test') {
      try {
        const config = buildGeminiGenerationConfig(modelName, options);

        const response: any = await this.aiClient.models.generateContent({
          model: modelName,
          contents: prompt,
          config,
        });

        const text = response.text || '';
        const usage = response.usageMetadata;
        const inputTokens = usage?.promptTokenCount ?? Math.max(10, Math.ceil((prompt.length + (systemInstruction?.length || 0)) / 4));
        const outputTokens = usage?.candidatesTokenCount ?? Math.max(10, Math.ceil(text.length / 4));
        const latencyMs = Date.now() - startTime;

        return {
          text,
          inputTokens,
          outputTokens,
          model: modelName,
          provider: this.name,
          latencyMs,
          raw: response,
        };
      } catch (err) {
        console.warn('[GeminiProvider] Live API call failed.');
        if (isProduction) {
          throw this.classifyProviderError(err);
        }
      }
    }

    if (isProduction) {
      throw this.createUnavailableError();
    }

    const simulatedText = this.generateResilientEducationalResponse(prompt, systemInstruction);
    const inputTokens = Math.max(15, Math.ceil((prompt.length + (systemInstruction?.length || 0)) / 4));
    const outputTokens = Math.max(20, Math.ceil(simulatedText.length / 4));
    const latencyMs = Date.now() - startTime;

    return {
      text: simulatedText,
      inputTokens,
      outputTokens,
      model: modelName,
      provider: this.name,
      latencyMs,
    };
  }

  async generateStream(
    options: AIProviderGenerateOptions,
    onChunk: (text: string) => void
  ): Promise<AIProviderResult> {
    const result = await this.generateContent(options);
    const words = result.text.split(' ');
    for (let i = 0; i < words.length; i += 3) {
      const chunk = words.slice(i, i + 3).join(' ') + ' ';
      onChunk(chunk);
    }
    return result;
  }

  async embedText(text: string, model?: string): Promise<number[]> {
    const EXPECTED_DIMENSION = 768;
    const modelName = model?.trim()
      || process.env.RTIQA_AI_EMBEDDING_MODEL?.trim()
      || 'gemini-embedding-2';
    const isProduction = process.env.NODE_ENV === 'production';
    let embedding: number[] | null = null;

    if (this.aiClient && process.env.NODE_ENV !== 'test') {
      try {
        const res: any = await this.aiClient.models.embedContent({
          model: modelName,
          contents: text,
          config: { outputDimensionality: EXPECTED_DIMENSION },
        });
        if (res?.embedding?.values) {
          embedding = res.embedding.values;
        } else if (res?.embeddings?.[0]?.values) {
          embedding = res.embeddings[0].values;
        }
      } catch (err) {
        console.warn('[GeminiProvider] Live embedding request failed.');
        if (isProduction) {
          throw this.classifyProviderError(err);
        }
      }
    }

    if (!embedding && isProduction) {
      throw this.createUnavailableError();
    }

    if (!embedding) {
      embedding = new Array(EXPECTED_DIMENSION).fill(0);
      for (let i = 0; i < text.length; i++) {
        const charCode = text.charCodeAt(i);
        embedding[i % EXPECTED_DIMENSION] = ((embedding[i % EXPECTED_DIMENSION] * 31 + charCode) % 1000) / 1000;
      }
    }

    if (embedding.length !== EXPECTED_DIMENSION) {
      throw new Error(`Embedding dimension mismatch: expected ${EXPECTED_DIMENSION}, but got ${embedding.length}. Invalid vector cannot be stored.`);
    }

    return embedding;
  }

  private generateResilientEducationalResponse(prompt: string, systemInstruction?: string): string {
    const pLower = prompt.toLowerCase();
    const isArabic = /[\u0600-\u06FF]/.test(prompt) || (systemInstruction && /[\u0600-\u06FF]/.test(systemInstruction));

    if (pLower.includes('summarize') || pLower.includes('تلخيص') || pLower.includes('لخص')) {
      return isArabic
        ? `### ملخص الدرس وأهم المفاهيم الأساسية:\n1. **المفهوم الجوهري**: يركز هذا المحتوى على بناء الفهم العميق والربط بين المفاهيم النظرية والتطبيقات العملية.\n2. **النقاط الرئيسية**:\n   - تعريف المصطلحات الأساسية بدقة.\n   - الخطوات المنهجية لحل المسائل واستيعاب الأفكار.\n   - مراجعة النتائج والتحقق من صحة الاستنتاجات.\n3. **الخلاصة التعليمية**: إتقان هذه المهارات يمهد للانتقال بثقة إلى الموضوعات المتقدمة.`
        : `### Key Educational Summary & Takeaways:\n1. **Core Concept**: Focuses on structured understanding and connecting foundational principles with real-world applications.\n2. **Main Points**:\n   - Comprehensive breakdown of key terminology.\n   - Step-by-step methodologies for problem-solving.\n   - Self-assessment and verification checkpoints.\n3. **Conclusion**: Mastering these core competencies prepares students for advanced topics.`;
    }

    if (pLower.includes('question') || pLower.includes('quiz') || pLower.includes('اختبار') || pLower.includes('أسئلة')) {
      return JSON.stringify({
        topic: 'تقييم شامل ومصمم وفق معايير بلوم (Bloom\'s Taxonomy)',
        questions: [
          {
            id: 1,
            type: 'MULTIPLE_CHOICE',
            question: 'ما هو المفهوم الأساسي الذي يقوم عليه هذا الدرس؟',
            options: [
              'الفهم التأسيسي والتطبيق العملي',
              'الحفظ النظري المجرد فقط',
              'تجاوز الخطوات المنهجية',
              'الاعتماد على التخمين'
            ],
            correctAnswer: 'الفهم التأسيسي والتطبيق العملي',
            explanation: 'يركز النموذج التعليمي الذكي على تعميق الفهم وبناء المهارات التراكمية.'
          },
          {
            id: 2,
            type: 'SHORT_ANSWER',
            question: 'اشرح باختصار كيف يتم التحقق من صحة النتائج عند تطبيق هذه القاعدة.',
            sampleAnswer: 'عن طريق مراجعة الخطوات الحسابية والمنطقية ومقارنتها بالمعطيات الأساسية.'
          }
        ]
      }, null, 2);
    }

    return isArabic
      ? `أهلاً بك! بصفتي **مرشد رتقاء الذكي**، يسعدني مساعدتك في استكشاف هذا المفهوم وفهمه بعمق.\n\nدعنا نبدأ خطوة بخطوة:\n1. **ما هي فكرتك المبدئية حول هذا السؤال أو المفهوم؟**\n2. فكّر في المعطيات المتوفرة لديك: ما هو أول جزء تشعر أنه الأكثر وضوحاً بالنسبة لك؟\n\nأخبرني بإجابتك وسنواصل معاً للوصول إلى الحل الصحيح!`
      : `Welcome! As the **Rtiqa AI Educational Assistant**, I am glad to guide you through this concept step-by-step.\n\nLet's begin thoughtfully:\n1. What is your initial hypothesis or understanding regarding this topic?\n2. Looking at the key details provided, what is the first step you would naturally take?\n\nShare your thinking, and we will explore the solution together!`;
  }
}
