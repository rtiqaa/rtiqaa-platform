import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../types.ts';
import { providerRegistry } from './registry.ts';
import { aiModelRouter, type AIModelProfile, type AIModelRouter } from './modelRouter.ts';

type ProviderRegistryLike = {
  getProvider(name?: string): AIProvider;
  getProviderForCapability?(name: string, capability: 'generation' | 'embedding'): AIProvider;
};

export const DEFAULT_AI_PROVIDER_TIMEOUT_MS = 30_000;

const parseTimeoutNumber = (configuredTimeout?: unknown): number | null => {
  if (typeof configuredTimeout === 'number') {
    return configuredTimeout;
  }
  if (typeof configuredTimeout === 'string' && configuredTimeout.trim() !== '') {
    return Number(configuredTimeout.trim());
  }
  return null;
};

export const resolveAIProviderTimeoutMs = (configuredTimeout?: unknown): number => {
  const parsed = parseTimeoutNumber(configuredTimeout);
  if (parsed !== null && Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647) {
    return parsed;
  }
  return DEFAULT_AI_PROVIDER_TIMEOUT_MS;
};

interface ExecutionDependencies {
  modelRouter?: AIModelRouter;
  providerRegistry?: ProviderRegistryLike;
  timeoutMs?: number;
}

export const withTimeout = <T>(promise: Promise<T>, ms?: unknown): Promise<T> => {
  const safeMs = resolveAIProviderTimeoutMs(ms);
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('AI_PROVIDER_UNAVAILABLE') as Error & { code: string; statusCode: number };
      err.code = 'AI_PROVIDER_UNAVAILABLE';
      err.statusCode = 503;
      reject(err);
    }, safeMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) {
      clearTimeout(timer);
    }
  });
};

const isRetryableProviderFailure = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as Error & { code?: string }).code;
  return code === 'AI_PROVIDER_UNAVAILABLE' || error.message === 'AI_PROVIDER_UNAVAILABLE';
};

const getGenerationProvider = (registry: ProviderRegistryLike, name: string): AIProvider => {
  if (registry.getProviderForCapability) {
    return registry.getProviderForCapability(name, 'generation');
  }
  return registry.getProvider(name);
};

const resolveExecutionTimeout = (dependencies: ExecutionDependencies): number => {
  if (dependencies.timeoutMs !== undefined) {
    return resolveAIProviderTimeoutMs(dependencies.timeoutMs);
  }
  return resolveAIProviderTimeoutMs(process.env.AI_PROVIDER_TIMEOUT_MS);
};

const createUnavailableError = (): Error & { statusCode: number; code: string } => {
  const error = new Error('AI_PROVIDER_UNAVAILABLE') as Error & { statusCode: number; code: string };
  error.statusCode = 503;
  error.code = 'AI_PROVIDER_UNAVAILABLE';
  return error;
};

/**
 * Execute one Rtiqa AI capability profile against its ordered provider route.
 * Providers are attempted sequentially. We only fail over on explicit provider
 * unavailability, never on validation/safety/authorization/configuration failures.
 * The production registry also verifies that every selected adapter supports
 * generation before any school request is sent to it.
 */
export const executeWithAIModelRoute = async (
  profile: AIModelProfile,
  options: AIProviderGenerateOptions,
  dependencies: ExecutionDependencies = {},
): Promise<AIProviderResult> => {
  const modelRouter = dependencies.modelRouter || aiModelRouter;
  const registry = dependencies.providerRegistry || providerRegistry;
  const route = modelRouter.resolveRoute(profile);
  const targets = [route.primary, ...route.fallbacks];
  const timeoutMs = resolveExecutionTimeout(dependencies);
  let lastUnavailable: unknown;

  for (const target of targets) {
    const provider = getGenerationProvider(registry, target.provider);
    try {
      return await withTimeout(
        provider.generateContent({
          ...options,
          model: target.model,
        }),
        timeoutMs,
      );
    } catch (error) {
      if (!isRetryableProviderFailure(error)) {
        throw error;
      }
      lastUnavailable = error;
    }
  }

  if (lastUnavailable) {
    throw lastUnavailable;
  }
  throw createUnavailableError();
};
