import type { IncomingMessage, ServerResponse } from "http";
import { createApp } from "../server.ts";
import { getPostgresInitializationDiagnostic } from "../src/db/postgres.ts";

export function createInitializationCache<T>(factory: () => Promise<T>) {
  let cached: Promise<T> | null = null;
  return async () => {
    const initialization = (cached ||= factory());
    try {
      return await initialization;
    } catch (error) {
      if (cached === initialization) cached = null;
      throw error;
    }
  };
}

const DATABASE_DIAGNOSTICS = new Set([
  'DATABASE_CONFIG_MISSING',
  'DATABASE_URL_INVALID',
  'POOL_CONFIG_INVALID',
  'DATABASE_TLS_VERIFICATION_FAILED',
  'DATABASE_CONNECTION_FAILED',
]);

const applicationFailureCode = (error: unknown) => {
  if (!(error instanceof Error)) return undefined;
  if (error.message.startsWith('[FATAL SECURITY ERROR] AUTH_SECRET')) return 'AUTH_SECRET_MISSING';
  if (error.message === 'IDENTITY_MIGRATION_REQUIRED_OR_DRIFTED') return 'IDENTITY_SCHEMA_NOT_READY';
  return undefined;
};

const initializationFailureCode = (error: unknown) => {
  const applicationCode = applicationFailureCode(error);
  if (applicationCode) return applicationCode;
  const databaseCode = getPostgresInitializationDiagnostic();
  return databaseCode && DATABASE_DIAGNOSTICS.has(databaseCode)
    ? databaseCode
    : 'APPLICATION_INITIALIZATION_FAILED';
};

const initializeApp = async () => {
  try {
    return await createApp();
  } catch (error) {
    // Emit only fixed codes, once per shared initialization attempt. Never log
    // the exception, stack, request, credentials, or connection URL.
    console.error('[Platform initialization failed]', { reason: initializationFailureCode(error) });
    throw error;
  }
};

const loadApp = createInitializationCache(initializeApp);

export const getPreviewInitializationDiagnostic = (url: string | undefined) => {
  if (process.env.VERCEL_ENV !== 'preview') return undefined;
  if (url?.split('?', 1)[0] !== '/api/health') return undefined;
  return getPostgresInitializationDiagnostic();
};

const handler = async (
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  // Share initialization between concurrent cold-start requests; reset after failure.
  let app: Awaited<ReturnType<typeof createApp>>;
  try {
    app = await loadApp();
  } catch {
    const diagnosticCode = getPreviewInitializationDiagnostic(req.url);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        success: false,
        error: "IDENTITY_DATABASE_UNAVAILABLE",
        ...(diagnosticCode ? { diagnosticCode } : {}),
      }),
    );
    return;
  }
  await app(req, res);
};

export default handler;
