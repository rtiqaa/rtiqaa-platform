export const AI_MODEL_PROFILES = [
  'FAST',
  'BALANCED',
  'REASONING',
  'VISION',
  'EMBEDDING',
] as const;

export type AIModelProfile = (typeof AI_MODEL_PROFILES)[number];

export interface AIModelTarget {
  provider: string;
  model: string;
}

export interface AIModelRoute {
  primary: AIModelTarget;
  fallbacks: AIModelTarget[];
}

export interface AIModelRouter {
  resolve(profile: AIModelProfile): AIModelTarget;
  resolveRoute(profile: AIModelProfile): AIModelRoute;
  listProfiles(): AIModelProfile[];
}

type AIModelRoutes = Record<AIModelProfile, AIModelTarget>;
type AIModelFallbackRoutes = Partial<Record<AIModelProfile, AIModelTarget[]>>;
type AIModelEnvironment = Record<string, string | undefined>;

function assertSupportedProfile(profile: AIModelProfile): void {
  if (!AI_MODEL_PROFILES.includes(profile)) {
    throw new Error(`AI_MODEL_PROFILE_UNSUPPORTED:${String(profile)}`);
  }
}

function normalizeTarget(profile: AIModelProfile, target: AIModelTarget): AIModelTarget {
  const provider = target.provider?.trim().toLowerCase();
  const model = target.model?.trim();
  if (!provider || !model) {
    throw new Error(`AI_MODEL_CONFIGURATION_INVALID:${profile}`);
  }
  return Object.freeze({ provider, model });
}

function targetsMatch(left: AIModelTarget, right: AIModelTarget): boolean {
  return left.provider === right.provider && left.model === right.model;
}

export function createAIModelRouter(
  routes: AIModelRoutes,
  fallbacks: AIModelFallbackRoutes = {},
): AIModelRouter {
  const normalized = Object.fromEntries(
    AI_MODEL_PROFILES.map(profile => [profile, normalizeTarget(profile, routes[profile])]),
  ) as AIModelRoutes;
  const normalizedFallbacks = Object.fromEntries(
    AI_MODEL_PROFILES.map(profile => [
      profile,
      (fallbacks[profile] || []).map(target => normalizeTarget(profile, target)),
    ]),
  ) as Record<AIModelProfile, AIModelTarget[]>;

  for (const profile of AI_MODEL_PROFILES) {
    if (normalizedFallbacks[profile].some(target => targetsMatch(target, normalized[profile]))) {
      throw new Error(`AI_MODEL_CONFIGURATION_INVALID:${profile}:FALLBACK_DUPLICATES_PRIMARY`);
    }
  }

  return {
    resolve(profile: AIModelProfile): AIModelTarget {
      assertSupportedProfile(profile);
      return { ...normalized[profile] };
    },
    resolveRoute(profile: AIModelProfile): AIModelRoute {
      assertSupportedProfile(profile);
      return {
        primary: { ...normalized[profile] },
        fallbacks: normalizedFallbacks[profile].map(target => ({ ...target })),
      };
    },
    listProfiles(): AIModelProfile[] {
      return [...AI_MODEL_PROFILES];
    },
  };
}

function configuredTarget(
  env: AIModelEnvironment,
  profile: AIModelProfile,
  defaultProvider: string,
  defaultModel: string,
): AIModelTarget {
  const providerKey = `RTIQA_AI_${profile}_PROVIDER`;
  const modelKey = `RTIQA_AI_${profile}_MODEL`;
  const provider = env[providerKey]?.trim().toLowerCase() || defaultProvider;
  const explicitModel = env[modelKey]?.trim();

  // A provider override must always name its model explicitly. This prevents,
  // for example, accidentally sending a Gemini model identifier to OpenAI.
  if (provider !== defaultProvider && !explicitModel) {
    throw new Error(`AI_MODEL_CONFIGURATION_INVALID:${profile}:MODEL_REQUIRED_FOR_PROVIDER_OVERRIDE`);
  }

  return {
    provider,
    model: explicitModel || defaultModel,
  };
}

function configuredFallback(
  env: AIModelEnvironment,
  profile: AIModelProfile,
): AIModelTarget[] {
  const provider = env[`RTIQA_AI_${profile}_FALLBACK_PROVIDER`]?.trim().toLowerCase();
  const model = env[`RTIQA_AI_${profile}_FALLBACK_MODEL`]?.trim();
  if (!provider && !model) return [];
  if (profile === 'EMBEDDING') {
    throw new Error('AI_MODEL_CONFIGURATION_INVALID:EMBEDDING:FALLBACK_UNSUPPORTED');
  }
  if (!provider || !model) {
    throw new Error(`AI_MODEL_CONFIGURATION_INVALID:${profile}:FALLBACK_PROVIDER_AND_MODEL_REQUIRED`);
  }
  return [{ provider, model }];
}

function defaultGenerationModel(
  env: AIModelEnvironment,
  provider: string,
): string {
  const explicitDefault = env.RTIQA_AI_DEFAULT_MODEL?.trim();
  if (explicitDefault) return explicitDefault;

  if (provider === 'gemini') {
    return env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash';
  }

  if (provider === 'openai') {
    const openAIModel = env.OPENAI_MODEL?.trim();
    if (openAIModel) return openAIModel;
  }

  // A non-Gemini default provider must never inherit a Gemini model name.
  throw new Error('AI_MODEL_CONFIGURATION_INVALID:DEFAULT:MODEL_REQUIRED_FOR_PROVIDER_OVERRIDE');
}

/**
 * Builds the server-side Rtiqa AI routing table from environment configuration.
 * Product features consume profiles only; vendor and model identifiers remain
 * an infrastructure concern and can be changed without changing feature code.
 */
export function createDefaultAIModelRouter(
  env: AIModelEnvironment = process.env,
): AIModelRouter {
  const defaultGenerationProvider = env.RTIQA_AI_DEFAULT_PROVIDER?.trim().toLowerCase() || 'gemini';
  const defaultGenerationModelName = defaultGenerationModel(env, defaultGenerationProvider);

  // Embeddings intentionally have an independent default provider/model. A
  // generation-provider switch must not silently move RAG into another vector
  // space. Changing the embedding provider requires the EMBEDDING profile's
  // explicit provider + model configuration.
  const defaultEmbeddingProvider = 'gemini';
  const defaultEmbeddingModel = 'gemini-embedding-2';

  const routes: AIModelRoutes = {
    FAST: configuredTarget(env, 'FAST', defaultGenerationProvider, defaultGenerationModelName),
    BALANCED: configuredTarget(env, 'BALANCED', defaultGenerationProvider, defaultGenerationModelName),
    REASONING: configuredTarget(env, 'REASONING', defaultGenerationProvider, defaultGenerationModelName),
    VISION: configuredTarget(env, 'VISION', defaultGenerationProvider, defaultGenerationModelName),
    EMBEDDING: configuredTarget(env, 'EMBEDDING', defaultEmbeddingProvider, defaultEmbeddingModel),
  };
  const fallbacks = Object.fromEntries(
    AI_MODEL_PROFILES.map(profile => [profile, configuredFallback(env, profile)]),
  ) as Record<AIModelProfile, AIModelTarget[]>;

  return createAIModelRouter(routes, fallbacks);
}

export const aiModelRouter = createDefaultAIModelRouter();
