import type { AIFeatureType, AIMessageRole, User, Organization, Course, Lesson } from '../types.ts';

export interface AIProviderGenerateOptions {
  prompt: string;
  model?: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
}

export interface AIProviderResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  provider: string;
  latencyMs: number;
  raw?: unknown;
}

export interface AIProvider {
  name: string;
  generateContent(options: AIProviderGenerateOptions): Promise<AIProviderResult>;
  generateStream?(
    options: AIProviderGenerateOptions,
    onChunk: (text: string) => void
  ): Promise<AIProviderResult>;
  /**
   * Return an embedding in Rtiqa's current vector dimension contract (768).
   * The optional model is selected server-side by the EMBEDDING route.
   */
  embedText?(text: string, model?: string): Promise<number[]>;
  isAvailable?(): Promise<boolean> | boolean;
}

export interface AIRequestContext {
  user: User;
  organization: Organization;
  feature: AIFeatureType;
  course?: Course;
  lesson?: Lesson;
  conversationId?: string;
  prompt: string;
  systemInstruction?: string;
  extraContext?: string;
  history?: { role: AIMessageRole; content: string }[];
}

export interface SafetyCheckResult {
  safe: boolean;
  sanitizedPrompt: string;
  violationReason?: string;
  blocked: boolean;
}
