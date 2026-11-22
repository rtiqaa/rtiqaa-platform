import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import { after, afterEach, before, describe, it } from 'node:test';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { vector } from '@electric-sql/pglite-pgvector';
import {
  generateToken,
  platformAuthMiddleware,
  requireAuth,
  requireOrg,
  requireRoles,
} from '../server/platform/auth.ts';
import { withIdentityRepository } from '../server/platform/identity/index.ts';
import {
  PostgresIdentityRepository,
  type IdentityPool,
} from '../server/platform/identity/postgresRepository.ts';
import { hashPassword } from '../server/platform/security.ts';
import { authRouter } from '../server/platform/routes/authRoutes.ts';
import type { Organization, User, UserRole } from '../server/platform/types.ts';

describe('Authentication and Identity Security under PostgreSQL Failure and Tenant Isolation', () => {
  let sql: PGlite;
  let repo: PostgresIdentityRepository;
  let server: Server;
  let base: string;
  let orgA: Organization;
  let orgB: Organization;
  let adminA: User;
  let studentA: User;
  let sequence = 0;
  let simulateDatabaseFailure = false;
  let savedAuthSecret: string | undefined;

  const testSecret = 'resilience-test-auth-secret-32-chars-long!';

  const createActor = (
    role: UserRole,
    organizationId: string,
    extra: Partial<User> = {},
  ) => {
    sequence += 1;
    return repo.createUser({
      email: `resilience-user-${sequence}@example.test`,
      fullName: `Resilience User ${sequence}`,
      role,
      organizationId,
      isActive: true,
      authVersion: 0,
      passwordHash: hashPassword('CorrectPassword123!'),
      ...extra,
    });
  };

  before(async () => {
    savedAuthSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = testSecret;

    sql = new PGlite({ extensions: { uuid_ossp, vector } });
    for (const schemaPath of [
      'src/db/schema.sql',
      'src/db/migrations/002_universal_identity_and_sis.sql',
      'src/db/migrations/003_durable_identity.sql',
    ]) {
      const content = fs
        .readFileSync(schemaPath, 'utf8')
        .replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, '');
      await sql.exec(content);
    }

    const query = async (text: string, params?: unknown[]) => {
      if (simulateDatabaseFailure) {
        throw new Error('connection refused: database server unexpectedly unavailable');
      }
      const result = await sql.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    };

    const pool = {
      query,
      connect: () =>
        Promise.resolve({
          query,
          release() {
            /* noop */
          },
        }),
    } as unknown as IdentityPool;

    repo = new PostgresIdentityRepository(() => pool);

    orgA = await repo.createOrganization({
      slug: 'resilience-org-a',
      name: 'Resilience School A',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      locale: 'ar',
      isActive: true,
    });

    orgB = await repo.createOrganization({
      slug: 'resilience-org-b',
      name: 'Resilience School B',
      countryCode: 'SA',
      timezone: 'Asia/Riyadh',
      locale: 'ar',
      isActive: true,
    });

    adminA = await createActor('ORG_ADMIN', orgA.id);
    studentA = await createActor('STUDENT', orgA.id);

    const app = express();
    app.use(express.json());

    // Bind identity repository via async context
    app.use((req, res, next) =>
      withIdentityRepository(repo, () => platformAuthMiddleware(req, res, next)),
    );

    app.use('/api/v1/auth', authRouter);

    // Protected organization endpoint: requires active membership
    app.get('/api/test/protected-org', requireOrg, (req: express.Request, res: express.Response) => {
      const platformReq = req as unknown as {
        organization: { id: string };
        user: { id: string; role: string };
      };
      res.json({
        success: true,
        organizationId: platformReq.organization.id,
        userId: platformReq.user.id,
        role: platformReq.user.role,
      });
    });

    // Admin-only endpoint: requires active ORG_ADMIN or SUPER_ADMIN role
    app.get(
      '/api/test/admin-only',
      requireOrg,
      requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']),
      (req: express.Request, res: express.Response) => {
        const platformReq = req as unknown as { organization: { id: string } };
        res.json({
          success: true,
          adminScope: platformReq.organization.id,
        });
      },
    );

    // Context endpoint: requires authentication only
    app.get('/api/test/authenticated', requireAuth, (req: express.Request, res: express.Response) => {
      const platformReq = req as unknown as { user: { id: string; role: string } };
      res.json({
        success: true,
        userId: platformReq.user.id,
        role: platformReq.user.role,
      });
    });

    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(() => {
    simulateDatabaseFailure = false;
  });

  after(async () => {
    simulateDatabaseFailure = false;
    if (savedAuthSecret !== undefined) {
      process.env.AUTH_SECRET = savedAuthSecret;
    } else {
      delete process.env.AUTH_SECRET;
    }
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
    await sql?.close();
  });

  // =========================================================================
  // 1. تسجيل الدخول الصحيح واستخدام الصلاحيات المعتمدة
  // =========================================================================
  describe('1. Valid Authentication and Authorized Access', () => {
    it('authenticates an active administrator and grants access to protected org resources', async () => {
      const token = generateToken(adminA, orgA.id, 'ORG_ADMIN');
      const res = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.organizationId, orgA.id);
      assert.equal(body.userId, adminA.id);
      assert.equal(body.role, 'ORG_ADMIN');
    });

    it('allows ORG_ADMIN into admin-only endpoint within their own organization', async () => {
      const token = generateToken(adminA, orgA.id, 'ORG_ADMIN');
      const res = await fetch(`${base}/api/test/admin-only`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.adminScope, orgA.id);
    });

    it('authenticates a student and allows protected org access but rejects admin endpoints', async () => {
      const token = generateToken(studentA, orgA.id, 'STUDENT');
      const resOrg = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(resOrg.status, 200);

      const resAdmin = await fetch(`${base}/api/test/admin-only`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(resAdmin.status, 403);
      const bodyAdmin = await resAdmin.json();
      assert.equal(bodyAdmin.error, 'FORBIDDEN');
    });

    it('successfully logs in via credentials when database is healthy', async () => {
      const res = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminA.email,
          password: 'CorrectPassword123!',
          tenantSlug: orgA.slug,
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.ok(body.token);
      assert.equal(body.user.email, adminA.email);
    });
  });

  // =========================================================================
  // 2. الهوية غير الصالحة ورفض الوصول
  // =========================================================================
  describe('2. Invalid Identity and Rejection Guards', () => {
    it('rejects requests without authentication token with 401 UNAUTHORIZED', async () => {
      const res = await fetch(`${base}/api/test/protected-org`);
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.error, 'UNAUTHORIZED');
    });

    it('rejects requests with forged/tampered token signatures with 401 UNAUTHORIZED', async () => {
      const validToken = generateToken(adminA, orgA.id, 'ORG_ADMIN');
      const [payload] = validToken.split('.');
      const forgedToken = `${payload}.invalidsignature1234567890`;

      const res = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${forgedToken}` },
      });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.error, 'UNAUTHORIZED');
    });

    it('rejects tokens when the user authVersion is bumped (revoked sessions)', async () => {
      const revokedUser = await createActor('ORG_ADMIN', orgA.id, { authVersion: 1 });
      // Token signed with older version (ver: 0)
      const staleToken = generateToken(
        { ...revokedUser, authVersion: 0 },
        orgA.id,
        'ORG_ADMIN',
      );

      const res = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${staleToken}` },
      });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.error, 'UNAUTHORIZED');
    });

    it('rejects inactive/deactivated users with 401 UNAUTHORIZED', async () => {
      const inactiveUser = await createActor('ORG_ADMIN', orgA.id, { isActive: false });
      const token = generateToken(inactiveUser, orgA.id, 'ORG_ADMIN');

      const res = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.error, 'UNAUTHORIZED');
    });

    it('rejects login with wrong password with 401 INVALID_CREDENTIALS', async () => {
      const res = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminA.email,
          password: 'WrongPassword!',
          tenantSlug: orgA.slug,
        }),
      });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.error, 'INVALID_CREDENTIALS');
    });
  });

  // =========================================================================
  // 3. تعطل قاعدة البيانات وعدم اللجوء إلى الذاكرة لمنح صلاحيات
  // =========================================================================
  describe('3. Authoritative Identity Store Failure (Database Down)', () => {
    it('rejects protected requests with 503 IDENTITY_DATABASE_UNAVAILABLE when database is down', async () => {
      const token = generateToken(adminA, orgA.id, 'ORG_ADMIN');

      // First verify it works when DB is up
      const resUp = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(resUp.status, 200);

      // Now simulate sudden database failure
      simulateDatabaseFailure = true;
      try {
        const resDown = await fetch(`${base}/api/test/protected-org`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        // MUST be HTTP 503 IDENTITY_DATABASE_UNAVAILABLE
        assert.equal(resDown.status, 503);
        const bodyDown = await resDown.json();
        assert.equal(bodyDown.success, false);
        assert.equal(bodyDown.error, 'IDENTITY_DATABASE_UNAVAILABLE');
      } finally {
        simulateDatabaseFailure = false;
      }
    });

    it('does not leak or fallback to in-memory demo data when authoritative DB fails', async () => {
      // Token using a well-known demo ID ('usr_horizon_admin') that exists in db.ts seed data
      const token = generateToken(
        {
          id: 'usr_horizon_admin',
          email: 'admin@horizon.edu.sa',
          role: 'ORG_ADMIN',
          globalRole: 'USER',
          isActive: true,
          authVersion: 0,
        } as User,
        'org_horizon_001',
        'ORG_ADMIN',
      );

      simulateDatabaseFailure = true;
      try {
        const res = await fetch(`${base}/api/test/protected-org`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        // The system must NOT fallback to in-memory seed maps to grant admin access
        assert.equal(res.status, 503);
        const body = await res.json();
        assert.equal(body.success, false);
        assert.equal(body.error, 'IDENTITY_DATABASE_UNAVAILABLE');
      } finally {
        simulateDatabaseFailure = false;
      }
    });

    it('rejects unauthenticated tenant resolution with 503 when database is down', async () => {
      simulateDatabaseFailure = true;
      try {
        const res = await fetch(`${base}/api/test/protected-org`, {
          headers: { 'x-tenant-id': orgA.id },
        });

        assert.equal(res.status, 503);
        const body = await res.json();
        assert.equal(body.success, false);
        assert.equal(body.error, 'IDENTITY_DATABASE_UNAVAILABLE');
      } finally {
        simulateDatabaseFailure = false;
      }
    });

    it('rejects credential login with service failure when database is down and does not grant token', async () => {
      simulateDatabaseFailure = true;
      try {
        const res = await fetch(`${base}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: adminA.email,
            password: 'CorrectPassword123!',
            tenantSlug: orgA.slug,
          }),
        });

        // Fails safely at platformAuthMiddleware boundary: returns HTTP 503 with IDENTITY_DATABASE_UNAVAILABLE
        assert.equal(res.status, 503);
        const body = await res.json();
        assert.equal(body.success, false);
        assert.equal(body.error, 'IDENTITY_DATABASE_UNAVAILABLE');
        assert.equal(typeof body.token, 'undefined');
      } finally {
        simulateDatabaseFailure = false;
      }
    });
  });

  // =========================================================================
  // 4. عدم تسرب صلاحيات مؤسسة إلى أخرى (Cross-Tenant Isolation)
  // =========================================================================
  describe('4. Cross-Tenant Isolation and Boundary Enforcement', () => {
    it('prevents an Org A administrator from accessing Org B protected resources', async () => {
      // Admin A tries to pass Org B in token
      const token = generateToken(adminA, orgB.id, 'ORG_ADMIN');
      const res = await fetch(`${base}/api/test/protected-org`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      // Denied because Admin A has NO active membership in Org B
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.error, 'NO_ORGANIZATION_MEMBERSHIP');
    });

    it('does not allow Org A administrator to execute admin-only operations on Org B via headers', async () => {
      const token = generateToken(adminA, orgA.id, 'ORG_ADMIN');
      const res = await fetch(`${base}/api/test/admin-only`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-tenant-id': orgB.id,
        },
      });

      assert.equal(res.status, 200);
      const body = await res.json();
      // Verified: Scope remains strictly Org A, header is ignored in favor of verified membership
      assert.equal(body.adminScope, orgA.id);
      assert.notEqual(body.adminScope, orgB.id);
    });

    it('denies access when token role is forged to ORG_ADMIN for a user who is only a STUDENT', async () => {
      // Student A attempts to self-escalate by claiming ORG_ADMIN in token
      const escalatedToken = generateToken(studentA, orgA.id, 'ORG_ADMIN');
      const res = await fetch(`${base}/api/test/admin-only`, {
        headers: { Authorization: `Bearer ${escalatedToken}` },
      });

      // The authoritative identity DB membership overrides the claimed token role
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.error, 'FORBIDDEN');
    });
  });
});
