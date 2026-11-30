import { withIdentityRepository, assertProductionIdentitySchema, type IdentityRepository } from './server/platform/identity/index.ts';
import express from 'express';
import type { RsbuildDevServer } from '@rsbuild/core';
import dotenv from 'dotenv';
import contactHandler from './api/contact.ts';
import demoHandler from './api/demo.ts';
import { submitFeatureInterest } from './server/platform/featureInterest.ts';
import path from 'path';
import { fileURLToPath } from 'url';
import { platformApiRouter } from './server/platform/index.ts';
import { assertProductionPostgres } from './src/db/postgres.ts';
import { assertProductionAuthSecret } from './server/platform/auth.ts';

const developmentFrontends = new WeakMap<express.Express, RsbuildDevServer>();
const serverPort = () => Number(process.env.PORT) || 3000;

export async function createApp(options: { identityRepository?: IdentityRepository } = {}) {
  dotenv.config({ quiet: true });
  assertProductionAuthSecret();
  if (!options.identityRepository) {
    await assertProductionPostgres();
    await assertProductionIdentitySchema();
  }
  const app = express();
  // Explicit repository injection supports isolated database integration tests.
  if (options.identityRepository) {
    app.use((_req, _res, next) => withIdentityRepository(options.identityRepository!, next));
  }


  // SEC-01: HTTP Security Headers
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const cspDirectives = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https: blob:",
      "connect-src 'self' https: ws: wss:",
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ];
    res.setHeader('Content-Security-Policy', cspDirectives.join('; '));

    next();
  });

  // SEC-03: Explicit, application-scoped CORS policy for API routes.
  // Same-origin requests do not require CORS headers. Cross-origin access is
  // granted only to explicitly configured origins; never reflect a fallback.
  app.use('/api', (req, res, next) => {
    const isProd = process.env.NODE_ENV === 'production';
    const origin = req.headers.origin;

    const configuredOrigins = [
      process.env.APP_URL,
      ...(process.env.APP_ALLOWED_ORIGINS || '').split(','),
    ]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value))
      .flatMap((value) => {
        try {
          const parsed = new URL(value);
          return parsed.protocol === 'https:' || (!isProd && parsed.protocol === 'http:')
            ? [parsed.origin]
            : [];
        } catch {
          return [];
        }
      });

    const allowedOrigins = new Set(configuredOrigins);

    res.vary('Origin');

    if (origin) {
      let normalizedOrigin: string;
      try {
        normalizedOrigin = new URL(origin).origin;
      } catch {
        return res.status(403).json({ success: false, error: 'ORIGIN_NOT_ALLOWED' });
      }

      if (!allowedOrigins.has(normalizedOrigin)) {
        return res.status(403).json({ success: false, error: 'ORIGIN_NOT_ALLOWED' });
      }

      res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Tenant-Id, X-Tenant-Slug');

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }

    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '500kb' }));

  // SEC-02: API Rate Limiting for Form Endpoints
  const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

  const formRateLimiter = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const rawIp = req.ip || req.socket.remoteAddress || 'unknown';
    const clientIp = rawIp.trim();
    const now = Date.now();
    const windowMs = 15 * 60 * 1000; // 15 minutes
    const maxRequests = 5;

    const record = rateLimitStore.get(clientIp);

    if (!record || now > record.resetTime) {
      rateLimitStore.set(clientIp, { count: 1, resetTime: now + windowMs });
      return next();
    }

    if (record.count >= maxRequests) {
      return res.status(429).json({
        success: false,
        error: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Please try again in 15 minutes.',
      });
    }

    record.count += 1;
    next();
  };

  // Input sanitization helper
  const sanitize = (val: unknown): string => {
    if (typeof val !== 'string') return '';
    return val.trim();
  };

  const isValidEmail = (email: string): boolean => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  };

  // API Route: Health & Readiness Check
  app.get('/api/health', async (req, res) => {
    try {
      const { checkPostgresConnection } = await import('./src/db/postgres.ts');
      const { getMigrationStatus } = await import('./src/db/migrate.ts');
      const { getStorageService } = await import('./server/platform/storage/service.ts');

      const dbStatus = await checkPostgresConnection();
      const migrationStatus = dbStatus.connected ? await getMigrationStatus() : { migrated: false };
      const storageHealth = getStorageService().getHealth();

      const isHealthy = process.env.NODE_ENV === 'production'
        ? dbStatus.connected && migrationStatus.migrated && storageHealth.status === 'READY'
        : true;

      res.status(isHealthy ? 200 : 503).json({
        status: isHealthy ? 'ok' : 'degraded',
        service: 'rtiqa-api-gateway',
        environment: process.env.NODE_ENV || 'development',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        database: {
          connected: dbStatus.connected,
          engine: dbStatus.engine,
          connectionUrlConfigured: dbStatus.connectionUrlConfigured,
          migration: migrationStatus,
          message: dbStatus.message,
        },
        storage: storageHealth,
      });
    } catch (err: unknown) {
      // Keep infrastructure details in server logs, not in the public response.
      console.error('Health check failed');
      res.status(500).json({
        status: 'error',
        service: 'rtiqa-api-gateway',
        error: process.env.NODE_ENV === 'production' ? 'HEALTH_CHECK_FAILED' : (err instanceof Error ? err.message : 'UNKNOWN_ERROR'),
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Explicit opt-in interest capture is public; rate-limited and durably stored or rejected.
  // No email is sent until a separately approved notification dispatcher exists.
  app.post('/api/v1/feature-interest', formRateLimiter, submitFeatureInterest);

  // Rtiqa Education Platform API (v1)
  app.use('/api/v1', platformApiRouter);

  // Share website handlers with the standalone Vercel endpoints.
  app.post('/api/contact', formRateLimiter, async (req, res) => {
    await contactHandler(req, res);
  });
  app.post('/api/demo', formRateLimiter, async (req, res) => {
    await demoHandler(req, res);
  });

  // API Route: Newsletter Subscription
  app.post('/api/subscribe', formRateLimiter, async (req, res) => {
    try {
      const email = sanitize(req.body?.email);
      if (!email || !isValidEmail(email) || email.length > 100) {
        return res.status(400).json({ success: false, error: 'INVALID_EMAIL' });
      }

      const webhookUrl = process.env.FORM_WEBHOOK_URL;
      if (webhookUrl) {
        try {
          await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'newsletter_subscription',
              email,
              timestamp: new Date().toISOString(),
            }),
          });
        } catch (webhookErr) {
          console.error('Failed to dispatch subscription webhook:', webhookErr);
        }
      }

      return res.json({
        success: true,
        message: 'Subscribed successfully',
        id: `sub_${Date.now()}`,
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  });

  // Serve the compiled frontend in production and enable live editing in development.
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else if (process.env.NODE_ENV !== 'test') {
    const { createRsbuild, loadConfig } = await import('@rsbuild/core');
    const { content: rsbuildConfig } = await loadConfig();
    const builder = await createRsbuild({
      rsbuildConfig: {
        ...rsbuildConfig,
        server: { ...rsbuildConfig.server, host: '0.0.0.0', port: serverPort(), middlewareMode: true },
      },
    });
    const frontend = await builder.createDevServer();
    developmentFrontends.set(app, frontend);
    app.use(frontend.middlewares);
  }

  return app;
}

export async function startServer() {
  const app = await createApp();
  const PORT = serverPort();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });

  const frontend = developmentFrontends.get(app);
  frontend?.connectWebSocket({ server });
  server.once('listening', () => {
    frontend?.afterListen().catch(error => console.error('Frontend development startup failed:', error));
  });

  const handleShutdown = (signal: string) => {
    console.log(`Received ${signal}, initiating graceful shutdown...`);
    const frontendClosed = frontend?.close().catch(error => console.error('Frontend development shutdown failed:', error));
    server.close(async () => {
      await frontendClosed;
      console.log('HTTP server closed cleanly.');
      process.exit(0);
    });

    setTimeout(() => {
      console.error('Forcing shutdown due to timeout.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  return server;
}

const isDirectRun = Boolean(
  process.argv.some((arg) => arg.includes('server.ts') || arg.includes('server.cjs') || arg.includes('server.js')) ||
  (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
);

if (isDirectRun && process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
