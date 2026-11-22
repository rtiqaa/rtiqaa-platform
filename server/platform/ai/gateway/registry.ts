import type { AIProvider } from '../types.ts';
import { GeminiProvider } from './geminiProvider.ts';
import { OpenAIProvider } from './openaiProvider.ts';

export type AIProviderCapability = 'generation' | 'embedding';

export interface AIProviderCapabilities {
  generation: boolean;
  embedding: boolean;
}

export interface AIProviderDescriptor {
  name: string;
  capabilities: AIProviderCapabilities;
}

export class AIProviderRegistry {
  private static instance: AIProviderRegistry;
  private providers: Map<string, AIProvider> = new Map();
  private defaultProviderName = 'gemini';

  private constructor() {
    this.registerProvider(new GeminiProvider());
    this.registerProvider(new OpenAIProvider());
  }

  public static getInstance(): AIProviderRegistry {
    if (!AIProviderRegistry.instance) {
      AIProviderRegistry.instance = new AIProviderRegistry();
    }
    return AIProviderRegistry.instance;
  }

  public registerProvider(provider: AIProvider): void {
    this.providers.set(provider.name.toLowerCase(), provider);
  }

  public getProvider(name?: string): AIProvider {
    const targetName = (name || this.defaultProviderName).trim().toLowerCase();
    const provider = this.providers.get(targetName);
    if (!provider) {
      throw new Error(`AI_PROVIDER_NOT_REGISTERED:${targetName}`);
    }
    return provider;
  }

  public getProviderForCapability(name: string, capability: AIProviderCapability): AIProvider {
    const provider = this.getProvider(name);
    if (!this.capabilitiesFor(provider)[capability]) {
      throw new Error(`AI_PROVIDER_CAPABILITY_UNSUPPORTED:${provider.name.toLowerCase()}:${capability}`);
    }
    return provider;
  }

  public listProviders(): string[] {
    return Array.from(this.providers.keys());
  }

  public listProviderDescriptors(): AIProviderDescriptor[] {
    return Array.from(this.providers.values()).map(provider => ({
      name: provider.name.toLowerCase(),
      capabilities: this.capabilitiesFor(provider),
    }));
  }

  private capabilitiesFor(provider: AIProvider): AIProviderCapabilities {
    return {
      generation: typeof provider.generateContent === 'function',
      embedding: typeof provider.embedText === 'function',
    };
  }
}

export const providerRegistry = AIProviderRegistry.getInstance();
