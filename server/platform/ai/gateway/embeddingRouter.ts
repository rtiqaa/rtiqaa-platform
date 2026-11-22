import type { AIProvider } from '../types.ts';
import { providerRegistry } from './registry.ts';
import { aiModelRouter, type AIModelRouter } from './modelRouter.ts';

const EMBEDDING_DIMENSION = 768;

type ProviderRegistryLike = {
  getProvider(name?: string): AIProvider;
  getProviderForCapability?(name: string, capability: 'embedding'): AIProvider;
};

interface EmbeddingDependencies {
  modelRouter?: AIModelRouter;
  providerRegistry?: ProviderRegistryLike;
}

export interface RoutedEmbeddingResult {
  embedding: number[];
  provider: string;
  model: string;
  spaceId: string;
  latencyMs: number;
}

/**
 * Preserve compatibility with vectors previously stored as `gemini` while
 * namespacing every new/different embedding space by provider and model.
 */
export function embeddingSpaceId(provider: string, model: string): string {
  const normalizedProvider = provider.trim().toLowerCase();
  const normalizedModel = model.trim();
  if (normalizedProvider === 'gemini' && normalizedModel === 'text-embedding-004') {
    return 'gemini';
  }
  return `${normalizedProvider}:${normalizedModel}`;
}

/**
 * Embeddings deliberately use only the primary EMBEDDING route. Falling back
 * across a different model/provider would compare vectors from different
 * semantic spaces and can silently corrupt retrieval quality.
 */
export async function embedWithAIModelRoute(
  text: string,
  dependencies: EmbeddingDependencies = {},
): Promise<RoutedEmbeddingResult> {
  const modelRouter = dependencies.modelRouter || aiModelRouter;
  const registry = dependencies.providerRegistry || providerRegistry;
  const target = modelRouter.resolveRoute('EMBEDDING').primary;
  const provider = registry.getProviderForCapability
    ? registry.getProviderForCapability(target.provider, 'embedding')
    : registry.getProvider(target.provider);

  if (!provider.embedText) {
    const error = new Error(`AI_PROVIDER_CAPABILITY_UNSUPPORTED:${target.provider}:embedding`) as Error & {
      statusCode: number;
      code: string;
    };
    error.statusCode = 503;
    error.code = 'AI_PROVIDER_CAPABILITY_UNSUPPORTED';
    throw error;
  }

  const startedAt = Date.now();
  const embedding = await provider.embedText(text, target.model);
  if (embedding.length !== EMBEDDING_DIMENSION) {
    throw new Error(
      `Embedding dimension mismatch: expected ${EMBEDDING_DIMENSION}, but got ${embedding.length}. Invalid vector cannot be stored.`,
    );
  }

  return {
    embedding,
    provider: target.provider,
    model: target.model,
    spaceId: embeddingSpaceId(target.provider, target.model),
    latencyMs: Date.now() - startedAt,
  };
}
