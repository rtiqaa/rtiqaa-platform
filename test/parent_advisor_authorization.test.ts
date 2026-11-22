import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';
import { db } from '../server/platform/db.ts';
import { providerRegistry } from '../server/platform/ai/gateway/registry.ts';
import { AIRateLimiterService } from '../server/platform/ai/limits/rateLimiter.ts';
import type { AIProvider, AIProviderGenerateOptions, AIProviderResult } from '../server/platform/ai/types.ts';

describe('parent advisor authorization', () => {
  let server: Server;
  let baseUrl = '';
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_SECRET: process.env.AUTH_SECRET,
  };

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'parent-advisor-authorization-test-secret';
    const app = await createApp();
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closePostgresPool();
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  beforeEach(() => {
    db.resetData();
    AIRateLimiterService.resetAll();
  });

  async function headersFor(email: string, organizationSlug = 'horizon') {
    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Password@2026', tenantSlug: organizationSlug }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    const token = body.token ?? body.data?.token;
    assert.equal(typeof token, 'string');
    return {
      Authorization: `Bearer ${token}`,
      'x-tenant-slug': organizationSlug,
    };
  }

  async function withMockProvider<T>(work: (getCallCount: () => number) => Promise<T>): Promise<T> {
    const originalProvider = providerRegistry.getProvider('gemini');
    let callCount = 0;
    const mockProvider: AIProvider = {
      name: 'gemini',
      async generateContent(_options: AIProviderGenerateOptions): Promise<AIProviderResult> {
        callCount += 1;
        return {
          text: 'Mocked advisor response',
          inputTokens: 1,
          outputTokens: 1,
          model: 'test-model',
          provider: 'mock',
          latencyMs: 0,
        };
      },
    };
    providerRegistry.registerProvider(mockProvider);
    try {
      return await work(() => callCount);
    } finally {
      providerRegistry.registerProvider(originalProvider);
    }
  }

  async function advise(headers: Record<string, string>, studentId: string) {
    const response = await fetch(`${baseUrl}/ai/parent-advisor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ studentId, question: 'How can I help this student?' }),
    });
    return { status: response.status, body: await response.json() };
  }

  it('denies students before invoking the AI provider', async () => {
    const headers = await headersFor('student@horizon.edu.sa');
    await withMockProvider(async (getCallCount) => {
      const response = await advise(headers, 'usr_horizon_s_noura');
      assert.equal(response.status, 403);
      assert.equal(getCallCount(), 0);
    });
  });

  it('denies an unlinked parent before reading student performance or invoking AI', async () => {
    const headers = await headersFor('parent@horizon.edu.sa');
    await withMockProvider(async (getCallCount) => {
      const response = await advise(headers, 'usr_horizon_s_reem');
      assert.equal(response.status, 403);
      assert.equal(response.body.error, 'ACCESS_DENIED');
      assert.equal(getCallCount(), 0);
    });
  });

  it('does not expose a student from another organization to AI', async () => {
    const headers = await headersFor('admin@horizon.edu.sa');
    await withMockProvider(async (getCallCount) => {
      const response = await advise(headers, 'usr_elite_student');
      assert.equal(response.status, 404);
      assert.equal(response.body.error, 'STUDENT_NOT_FOUND');
      assert.equal(getCallCount(), 0);
    });
  });

  it('allows an authorized teacher to use the mocked advisor provider', async () => {
    const headers = await headersFor('teacher@horizon.edu.sa');
    await withMockProvider(async (getCallCount) => {
      const response = await advise(headers, 'usr_horizon_s_omar');
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.data.text, 'Mocked advisor response');
      assert.equal(getCallCount(), 1);
    });
  });
});
