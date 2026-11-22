import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import pg from "pg";
import type { Server } from "node:http";
import { createApp } from "../server.ts";
import { closePostgresPool } from "../src/db/postgres.ts";
import { db } from "../server/platform/db.ts";
import { createPostgresTlsFixture } from "./helpers/postgresTls.ts";
import {
  PostgresIdentityRepository,
  type IdentityPool,
} from "../server/platform/identity/postgresRepository.ts";
import { hashPassword, verifyPassword } from "../server/platform/security.ts";
import { createGoogleProviderFixture } from "./helpers/googleProvider.ts";
import {
  verifyGoogleIdToken,
  exchangeGoogleCodeForProfile,
} from "../server/platform/googleAuth.ts";
import { runIdentityMigrationPreflight } from "../src/db/identityPreflight.ts";
import { runIdentityMigrationVerification } from "../src/db/identityVerification.ts";
import { saveFeatureInterest } from "../server/platform/featureInterest.ts";
import { generateToken } from "../server/platform/auth.ts";
import { hashOtp, tokenLookupHash } from "../server/platform/security.ts";

// Destructive checks are permitted ONLY on an explicitly named loopback test DB.
const connectionString = process.env.RTIQA_IDENTITY_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !/^\/rtiqa_identity_test(?:_[a-z0-9_]+)?$/.test(url.pathname)
  ) {
    throw new Error(
      "Refusing identity integration tests outside an isolated loopback test database",
    );
  }
}

describe(
  "Durable PostgreSQL identity and authentication",
  { skip: !connectionString },
  () => {
    let pool: pg.Pool;
    let repository: PostgresIdentityRepository;
    const servers: Server[] = [];
    const google = createGoogleProviderFixture();
    const oldMode = process.env.NODE_ENV;
    const oldSecret = process.env.AUTH_SECRET;
    const oldCa = process.env.POSTGRES_CA_CERT;
    let postgresTls: Awaited<ReturnType<typeof createPostgresTlsFixture>>;
    const password = "FixtureAccountPassword2026!";
    let next = 0;
    const school = () => {
      const suffix = `${Date.now()}-${++next}`;
      return {
        schoolName: "Isolated Test School",
        slug: `identity-${suffix}`,
        adminName: "Fixture Admin",
        adminEmail: `admin-${suffix}@example.test`,
        password,
        countryCode: "SA",
      };
    };
    async function app(repo = new PostgresIdentityRepository(() => pool)) {
      const application = await createApp({ identityRepository: repo });
      const server = await new Promise<Server>((resolve) => {
        const listening = application.listen(0, "127.0.0.1", () =>
          resolve(listening),
        );
      });
      servers.push(server);
      return `http://127.0.0.1:${(server.address() as any).port}/api/v1`;
    }
    async function postRaw(
      base: string,
      route: string,
      body: unknown,
      token?: string,
    ) {
      const response = await fetch(base + route, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }
    // Organization/security fixtures provision a durable global identity directly;
    // public signup/password behavior is tested independently below. This avoids
    // exhausting the real production signup limiter with unrelated fixtures.
    async function post(base: string, route: string, body: any, token?: string) {
      if (route === '/auth/register-school' && !token) {
        if (await repository.findUserByEmail(body.adminEmail)) {
          return postRaw(base, '/auth/register', { fullName: body.adminName, email: body.adminEmail, password: body.password });
        }
        const user = await repository.createUser({ fullName: body.adminName, email: body.adminEmail,
          passwordHash: hashPassword(body.password), role: 'PENDING', authProviders: ['email'], isActive: true });
        assert.equal((await repository.getMembershipsByUserId(user.id)).length, 0);
        token = generateToken(user, undefined, 'GUEST', undefined, 'PERSONAL');
      }
      return postRaw(base, route, body, token);
    }

    before(async () => {
      process.env.NODE_ENV = "production";
      process.env.AUTH_SECRET = "isolated-identity-regression-signing-secret";
      pool = new pg.Pool({ connectionString, max: 5 });
      repository = new PostgresIdentityRepository(() => pool);
      assert.ok(connectionString);
      postgresTls = await createPostgresTlsFixture(connectionString);
      process.env.POSTGRES_CA_CERT = postgresTls.ca;
      // This DB is created by the harness, never supplied by the production environment.
      await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
      await pool.query(fs.readFileSync("src/db/schema.sql", "utf8"));
      await pool.query(
        fs.readFileSync(
          "src/db/migrations/002_universal_identity_and_sis.sql",
          "utf8",
        ),
      );
      await pool.query(
        "INSERT INTO _schema_migrations(version) VALUES ('001_initial_schema'),('002_universal_identity_and_sis')",
      );
      const preflightClient = await pool.connect();
      try {
        const preflight = await runIdentityMigrationPreflight(preflightClient);
        assert.equal(preflight.ok, true, JSON.stringify(preflight.checks));
      } finally {
        preflightClient.release();
      }
      await pool.query(
        fs.readFileSync("src/db/migrations/003_durable_identity.sql", "utf8"),
      );
      // The supported runner skips an applied marker; the SQL itself is also
      // repeat-safe so interrupted fixture/development reruns do not drift.
      await pool.query(
        fs.readFileSync("src/db/migrations/003_durable_identity.sql", "utf8"),
      );
      await pool.query("INSERT INTO _schema_migrations(version) VALUES ('003_durable_identity')");
      const verification = await runIdentityMigrationVerification(pool);
      assert.equal(verification.ok, true, JSON.stringify(verification.checks));
      google.install();
    });
    after(async () => {
      for (const server of servers) {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
      google.restore();
      await closePostgresPool().catch(() => {});
      await pool?.end();
      await postgresTls?.close();
      if (oldCa === undefined) delete process.env.POSTGRES_CA_CERT;
      else process.env.POSTGRES_CA_CERT = oldCa;
      if (oldMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = oldMode;
      if (oldSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = oldSecret;
    });

    it("global account sessions survive a cold app and legacy roles cannot leak into PERSONAL", async () => {
      const base = await app();
      const data = school();
      for (const invalid of [undefined, '', 'short']) {
        const failed = await postRaw(base, '/auth/register', { fullName: data.adminName, email: data.adminEmail, password: invalid });
        assert.equal(failed.status, 400);
        assert.equal(await repository.findUserByEmail(data.adminEmail), undefined);
      }
      const beforeOrganizations = (await pool.query('SELECT count(*) FROM organizations')).rows[0].count;
      const account = await postRaw(base, '/auth/register', { fullName: data.adminName, email: data.adminEmail, password, role: 'SUPER_ADMIN', organizationId: 'org_horizon_001', tenantSlug: 'horizon' });
      assert.equal(account.status, 201);
      assert.equal(account.body.user.globalRole, 'USER');
      assert.deepEqual(account.body.user.memberships, []);
      assert.equal(account.body.activeContext.role, 'USER');
      assert.equal((await pool.query('SELECT count(*) FROM organizations')).rows[0].count, beforeOrganizations);
      const stored = await repository.getUserById(account.body.user.id);
      assert.equal(stored?.organizationId, undefined);
      assert.ok(stored?.passwordHash && verifyPassword(password, stored.passwordHash));
      const login = await postRaw(await app(), '/auth/login', { email: data.adminEmail, password, contextType: 'PERSONAL' });
      assert.equal(login.status, 200);
      assert.equal(login.body.requiresOnboarding, false);
      for (const role of ['PENDING', 'GUEST', 'TEACHER', 'STUDENT', 'PARENT', 'ORG_ADMIN'] as const) {
        await repository.updateUser(stored!.id, undefined, { role });
        const cold = await app(new PostgresIdentityRepository(() => pool));
        const me = await fetch(cold + '/auth/me', { headers: { Authorization: `Bearer ${login.body.token}`, 'X-Tenant-Slug': 'horizon' } });
        assert.equal(me.status, 200);
        const session = await me.json();
        assert.equal(session.activeContext.role, 'USER');
        assert.equal(session.organization, null);
        const denied = await fetch(cold + '/dashboard/stats', { headers: { Authorization: `Bearer ${login.body.token}` } });
        assert.equal(denied.status, 403);
      }
    });

    it("anonymous organization creation rejects before any durable writes", async () => {
      const data = school();
      const tables = ['users', 'organizations', 'organization_memberships'];
      const before = await Promise.all(tables.map(async table => (await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count));
      const response = await postRaw(await app(), '/auth/register-school', data);
      assert.equal(response.status, 401);
      for (let i = 0; i < tables.length; i++) assert.equal((await pool.query(`SELECT count(*) FROM ${tables[i]}`)).rows[0].count, before[i], tables[i]);
    });

    it("persists supported country timezones and normalizes country codes", async () => {
      const base = await app();
      for (const [countryCode, timezone] of Object.entries({ ye: 'Asia/Aden', ' YE ': 'Asia/Aden', SA: 'Asia/Riyadh', AE: 'Asia/Dubai', EG: 'Africa/Cairo', KW: 'Asia/Kuwait', QA: 'Asia/Qatar' })) {
        const data = { ...school(), countryCode };
        const result = await post(base, '/auth/register-school', data);
        assert.equal(result.status, 200);
        const fresh = new PostgresIdentityRepository(() => pool);
        const org = await fresh.getOrganizationById(result.body.organization.id);
        assert.equal(org?.countryCode, countryCode.trim().toUpperCase());
        assert.equal(org?.timezone, timezone);
      }
    });

    it("creates institutions globally with explicit IANA timezone and selected locale", async () => {
      const base = await app();
      for (const [countryCode, timezone] of Object.entries({
        US: 'America/New_York', IN: 'Asia/Kolkata', JP: 'Asia/Tokyo',
        BR: 'America/Sao_Paulo', DE: 'Europe/Berlin', ZA: 'Africa/Johannesburg',
      })) {
        const data = { ...school(), countryCode, timezone, locale: 'en' };
        const result = await post(base, '/auth/register-school', data);
        assert.equal(result.status, 200, countryCode);
        const stored = await repository.getOrganizationById(result.body.organization.id);
        assert.equal(stored?.countryCode, countryCode);
        assert.equal(stored?.timezone, timezone);
        assert.equal(stored?.locale, 'en');
      }
    });

    it("rejects invalid or missing IANA timezones for new markets before writes", async () => {
      const base = await app();
      for (const [timezone, error] of [[undefined, 'TIMEZONE_REQUIRED'], ['', 'INVALID_TIMEZONE'],
        ['Mars/Olympus', 'INVALID_TIMEZONE']] as const) {
        const data = { ...school(), countryCode: 'US', timezone };
        const result = await post(base, '/auth/register-school', data);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, error);
        assert.equal(await repository.getOrganizationBySlug(data.slug), undefined);
      }
    });

    it("rejects unsupported countries without creating tenants", async () => {
      const base = await app();
      for (const countryCode of ['XX', '', '   ', 'ſa', null, 1, '__proto__']) {
        const data = { ...school(), countryCode };
        const result = await post(base, '/auth/register-school', data);
        assert.equal(result.status, 400);
        assert.equal(result.body.error, 'UNSUPPORTED_COUNTRY_CODE');
        assert.equal(await repository.getOrganizationBySlug(data.slug), undefined);
      }
    });

    it("registration creates only durable identity, including with legacy academic fields", async () => {
      const base = await app();
      for (const extra of [{}, { academicYearName: 'Legacy', gradeName: 'Legacy', classroomName: 'Legacy', subjectName: 'Legacy' }]) {
        const result = await post(base, '/auth/register-school', { ...school(), ...extra });
        assert.equal(result.status, 200);
        assert.equal(result.body.initialAcademicSetup, undefined);
        const membership = await repository.getMembership(result.body.user.id, result.body.organization.id);
        assert.equal(membership?.role, 'ORG_ADMIN');
        assert.equal(membership?.status, 'ACTIVE');
        for (const table of ['academic_years', 'terms', 'grade_levels', 'classrooms', 'subjects']) {
          assert.equal((await pool.query(`SELECT id FROM ${table} WHERE organization_id=$1`, [result.body.organization.id])).rowCount, 0, table);
        }
        const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${result.body.token}` } });
        assert.equal(me.status, 200);
        const session = await me.json();
        assert.equal(session.organization.id, result.body.organization.id);
        assert.ok(session.user.memberships.some((m: { organizationId: string; status: string; role: string }) => m.organizationId === result.body.organization.id && m.status === 'ACTIVE' && m.role === 'ORG_ADMIN'));
        const previousDatabaseUrl = process.env.DATABASE_URL;
        process.env.DATABASE_URL = postgresTls.connectionString;
        try {
          for (const route of ['/dashboard/stats', '/academic/years', '/academic/terms', '/academic/grades', '/academic/classrooms', '/academic/subjects']) {
          const response = await fetch(base + route, { headers: { Authorization: `Bearer ${result.body.token}` } });
          assert.equal(response.status, 200, route);
          const body = await response.json();
          if (route !== '/dashboard/stats') assert.deepEqual(body.data, [], route);
          }
        } finally {
          await closePostgresPool().catch(() => {});
          if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
          else process.env.DATABASE_URL = previousDatabaseUrl;
        }
      }
    });

    it("visitor needs a password and authenticated creation preserves identity, hash and prior memberships", async () => {
      const base = await app();
      const missing = { ...school(), password: undefined };
      assert.equal((await postRaw(base, '/auth/register-school', missing)).status, 401);
      assert.equal(await repository.getOrganizationBySlug(missing.slug), undefined);
      const first = await post(base, '/auth/register-school', school());
      const before = await repository.getUserById(first.body.user.id);
      const existingYear = await repository.createAcademicYear({ organizationId: first.body.organization.id, name: 'Existing academic data', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true });
      const second = await post(base, '/auth/register-school', { ...school(), password: undefined, adminEmail: 'ignored@example.test' }, first.body.token);
      assert.equal(second.status, 200);
      assert.equal(second.body.user.id, first.body.user.id);
      assert.equal((await pool.query('SELECT id FROM academic_years WHERE id=$1', [existingYear.id])).rowCount, 1);
      assert.equal(second.body.user.email, first.body.user.email);
      assert.equal((await repository.getUserById(first.body.user.id))?.passwordHash, before?.passwordHash);
      const memberships = await repository.getMembershipsByUserId(first.body.user.id);
      assert.equal(memberships.length, 2);
      assert.ok(memberships.some(m => m.organizationId === first.body.organization.id && m.status === 'ACTIVE'));
      assert.ok(memberships.some(m => m.organizationId === second.body.organization.id && m.status === 'ACTIVE' && m.role === 'ORG_ADMIN'));
    });

    it("register school -> logout -> password login succeeds from a fresh application/repository instance", async () => {
      const data = school(),
        first = await app();
      const registered = await post(first, "/auth/register-school", data);
      assert.equal(registered.status, 200);
      assert.equal(registered.body.user.role, "ORG_ADMIN");
      assert.equal(registered.body.user.passwordHash, undefined);
      assert.equal(
        (await post(first, "/auth/logout", {}, registered.body.token)).status,
        200,
      );
      const second = await app();
      const login = await post(second, "/auth/login", {
        email: data.adminEmail,
        password,
        tenantSlug: data.slug,
      });
      assert.equal(login.status, 200);
      assert.equal(login.body.user.id, registered.body.user.id);
      assert.equal(login.body.user.memberships[0].role, "ORG_ADMIN");
      assert.equal(login.body.organization.id, registered.body.organization.id);
      const stored = await repository.findUserByEmail(data.adminEmail);
      assert.ok(
        stored?.passwordHash && verifyPassword(password, stored.passwordHash),
      );
      assert.equal(
        (
          await pool.query(
            "SELECT count(*)::int AS count FROM academic_years WHERE organization_id=$1",
            [registered.body.organization.id],
          )
        ).rows[0].count,
        0,
      );
    });
    it("cold start/database reconnect ignores all process-local identity Maps", async () => {
      const data = school(),
        first = await app();
      const registered = await post(first, "/auth/register-school", data);
      assert.equal(registered.status, 200);
      db.resetData();
      const freshPool = new pg.Pool({ connectionString });
      try {
        const cold = await app(new PostgresIdentityRepository(() => freshPool));
        const login = await post(cold, "/auth/login", {
          email: data.adminEmail,
          password,
        });
        assert.equal(login.status, 200);
        assert.equal(login.body.user.id, registered.body.user.id);
      } finally {
        await freshPool.end();
      }
    });
    it("a separate production Node process authenticates a persisted account without repository injection", async () => {
      const data = school(),
        created = await post(await app(), "/auth/register-school", data);
      assert.equal(created.status, 200);
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "test/helpers/identityProcess.ts"],
        {
          env: {
            ...process.env,
            NODE_ENV: "production",
            DATABASE_URL: postgresTls.connectionString,
            POSTGRES_CA_CERT: postgresTls.ca,
            PGSSLMODE: "verify-full",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      try {
        const port = await new Promise<number>((resolve, reject) => {
          const timer = setTimeout(
            () =>
              reject(new Error("Isolated identity process startup timed out")),
            15000,
          );
          child.once("exit", () => {
            clearTimeout(timer);
            reject(
              new Error("Isolated identity process exited before startup"),
            );
          });
          child.stdout.once("data", (data) => {
            clearTimeout(timer);
            resolve(JSON.parse(data.toString()).port);
          });
        });
        const login = await post(
          `http://127.0.0.1:${port}/api/v1`,
          "/auth/login",
          { email: data.adminEmail, password },
        );
        assert.equal(login.status, 200);
        assert.equal(login.body.user.id, created.body.user.id);
      } finally {
        if (child.exitCode === null) {
          const exited = once(child, "exit");
          child.kill("SIGTERM");
          await exited;
        }
      }
    });
    it("wrong, empty, missing passwords and a missing stored hash all fail", async () => {
      const data = school(),
        base = await app();
      const result = await post(base, "/auth/register-school", data);
      assert.equal(result.status, 200);
      for (const attempted of ["wrong", "", undefined]) {
        assert.equal(
          (
            await post(base, "/auth/login", {
              email: data.adminEmail,
              password: attempted,
            })
          ).status,
          401,
        );
      }
      await repository.updateUser(result.body.user.id, undefined, {
        passwordHash: undefined,
      });
      assert.equal(
        (await post(base, "/auth/login", { email: data.adminEmail, password }))
          .status,
        401,
      );
    });
    it("authenticated organization creation ignores identity/password fields and preserves prior memberships", async () => {
      const user = await repository.createUser({
        email: `personal-${Date.now()}@example.test`,
        fullName: "Personal User",
        role: "PENDING",
        authProviders: ["google"],
        googleId: `google-${Date.now()}`,
        isActive: true,
      });
      const { generateToken } = await import("../server/platform/auth.ts");
      const base = await app(),
        data = { ...school(), adminEmail: user.email };
      const result = await post(
        base,
        "/auth/register-school",
        data,
        generateToken(user),
      );
      assert.equal(result.status, 200);
      assert.equal(result.body.user.id, user.id);
      assert.equal((await repository.getUserById(user.id))!.passwordHash, undefined);
      assert.equal((await repository.getUserById(user.id))!.fullName, 'Personal User');
      const other = await post(
        base,
        "/auth/register-school",
        { ...school(), password: "UpdatedBackupPassword2026!" },
        result.body.token,
      );
      assert.equal(other.status, 200);
      assert.equal(
        (
          await new PostgresIdentityRepository(
            () => pool,
          ).getMembershipsByUserId(user.id)
        ).length,
        2,
      );
      const cold = await app();
      assert.equal(
        (
          await post(cold, "/auth/login", {
            email: user.email,
            password: "UpdatedBackupPassword2026!",
          })
        ).status,
        401,
      );
    });
    it("password policy rejects weak global account passwords without creating an organization", async () => {
      const base = await app(),
        data = { ...school(), password: "short" };
      assert.equal(
        (await postRaw(base, "/auth/register", { fullName: data.adminName, email: data.adminEmail, password: data.password })).status,
        400,
      );
      assert.equal(
        await repository.getOrganizationBySlug(data.slug),
        undefined,
      );
    });
    it("Google provider-verified credentials link the durable account and keep ORG_ADMIN membership", async () => {
      const base = await app(),
        data = school(),
        result = await post(base, "/auth/register-school", data);
      assert.equal(result.status, 200);
      // Existing password retention requires an already verified email identity.
      await repository.updateUser(result.body.user.id, undefined, {
        emailVerified: true,
      });
      const credential = google.issue({
        sub: `google-${data.slug}`,
        email: data.adminEmail,
        email_verified: true,
        name: "Verified Admin",
      });
      const linked = await post(await app(), "/auth/google/verify-credential", {
        credential,
      });
      assert.equal(linked.status, 200);
      assert.equal(linked.body.user.id, result.body.user.id);
      assert.equal(linked.body.user.memberships[0].role, "ORG_ADMIN");
      assert.equal(
        (await repository.findUserByGoogleId(`google-${data.slug}`))?.id,
        result.body.user.id,
      );
      assert.equal(
        (
          await post(await app(), "/auth/login", {
            email: data.adminEmail,
            password,
          })
        ).status,
        200,
      );
    });
    it("verified Google recovery clears credentials planted on an unverified email identity", async () => {
      const base = await app();
      const email = `google-recovery-${Date.now()}@example.test`;
      const phone = "+966511223344";
      const plantedPassword = "PlantedPassword2026!";
      const registered = await post(base, "/auth/register", {
        fullName: "Unverified Registrant",
        email,
        phone,
        password: plantedPassword,
      });
      assert.equal(registered.status, 201);

      await repository.createPhoneOtp(phone, hashOtp("654321"), undefined);
      const phoneVerified = await post(base, "/auth/phone/otp/verify", { phone, code: "654321" });
      assert.equal(phoneVerified.status, 200);
      assert.equal(phoneVerified.body.user.id, registered.body.user.id);

      const before = await repository.getUserById(registered.body.user.id);
      assert.equal(before?.emailVerified, false);
      assert.equal(before?.phoneVerified, true);
      assert.ok(before?.authProviders?.includes("phone"));
      assert.ok(before?.passwordHash);

      const credential = google.issue({
        sub: `google-recovery-${Date.now()}`,
        email,
        email_verified: true,
        name: "Verified Email Owner",
      });
      const recovered = await post(base, "/auth/google/verify-credential", { credential });
      assert.equal(recovered.status, 200);
      assert.equal(recovered.body.user.id, registered.body.user.id);

      const after = await repository.getUserById(registered.body.user.id);
      assert.equal(after?.emailVerified, true);
      assert.equal(after?.passwordHash, undefined);
      assert.equal(after?.phone, undefined);
      assert.equal(after?.phoneVerified, false);
      assert.deepEqual(after?.authProviders, ["google"]);
      assert.equal(await repository.findUserByPhone(phone), undefined);

      const plantedPasswordLogin = await post(base, "/auth/login", { email, password: plantedPassword });
      assert.equal(plantedPasswordLogin.status, 401);
    });
    it("unlinking email and phone removes the corresponding usable credentials", async () => {
      const base = await app();
      const email = `unlink-credentials-${Date.now()}@example.test`;
      const phone = "+966522334455";
      const registered = await post(base, "/auth/register", {
        fullName: "Provider Lifecycle",
        email,
        password,
      });
      assert.equal(registered.status, 201);
      const userId = registered.body.user.id;

      await repository.updateUser(userId, undefined, { emailVerified: true });
      let sessionToken = generateToken((await repository.getUserById(userId))!);
      await repository.createPhoneOtp(phone, hashOtp("123456"), userId);
      const linkedPhone = await postRaw(base, "/auth/link/phone", { phone, code: "123456" }, sessionToken);
      assert.equal(linkedPhone.status, 200);

      const googleCredential = google.issue({
        sub: `unlink-google-${Date.now()}`,
        email,
        email_verified: true,
      });
      const linkedGoogle = await postRaw(base, "/auth/link/google", { credential: googleCredential }, sessionToken);
      assert.equal(linkedGoogle.status, 200);

      const before = (await repository.getUserById(userId))!;
      assert.ok(before.passwordHash);
      assert.equal(before.phone, phone);
      assert.equal(before.phoneVerified, true);
      assert.deepEqual(new Set(before.authProviders), new Set(["email", "phone", "google"]));

      const unlinkEmail = await fetch(base + "/auth/unlink/email", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(unlinkEmail.status, 200);
      const afterEmail = (await repository.getUserById(userId))!;
      assert.equal(afterEmail.passwordHash, undefined);
      const staleSession = await fetch(base + "/auth/me", {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(staleSession.status, 401, "removing a password revokes the previous authentication version");
      assert.ok(!afterEmail.authProviders?.includes("email"));
      assert.equal((await post(base, "/auth/login", { email, password })).status, 401);

      sessionToken = generateToken((await repository.getUserById(userId))!);
      const unlinkPhone = await fetch(base + "/auth/unlink/phone", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert.equal(unlinkPhone.status, 200);
      const afterPhone = (await repository.getUserById(userId))!;
      assert.equal(afterPhone.phone, undefined);
      assert.equal(afterPhone.phoneVerified, false);
      assert.ok(!afterPhone.authProviders?.includes("phone"));
      assert.equal(await repository.findUserByPhone(phone), undefined);
    });

    it("Google personal identities survive a fresh instance without duplicate users", async () => {
      const email = `new-google-${Date.now()}@example.test`;
      const credential = google.issue({
        sub: email,
        email,
        email_verified: true,
        name: "New User",
      });
      const first = await post(await app(), "/auth/google/verify-credential", {
        credential,
      });
      const second = await post(await app(), "/auth/google/verify-credential", {
        credential,
      });
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.equal(first.body.user.id, second.body.user.id);
      assert.equal(second.body.user.role, "GUEST");
      assert.equal(
        (
          await pool.query(
            "SELECT count(*)::int AS count FROM users WHERE email=$1",
            [email],
          )
        ).rows[0].count,
        1,
      );
    });
    it("production rejects unverified JWTs, invalid/test credentials, wrong audience and expired Google claims", async () => {
      const base = await app();
      const forged = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ sub: "forged", email: "forged@example.test", email_verified: true })).toString("base64url")}.fake`;
      for (const credential of [
        forged,
        "invalid",
        "test_google_id_token_valid",
        google.issue({
          sub: "unverified",
          email: "unverified@example.test",
          email_verified: false,
        }),
        google.issue({
          sub: "aud",
          email: "aud@example.test",
          email_verified: true,
          aud: "another-client",
        }),
        google.issue({
          sub: "expired",
          email: "expired@example.test",
          email_verified: true,
          exp: 1,
        }),
      ]) {
        assert.equal(
          (await post(base, "/auth/google/verify-credential", { credential }))
            .status,
          401,
        );
      }
      assert.equal(
        (
          await exchangeGoogleCodeForProfile(
            "test_google_code_valid",
            "https://example.test/callback",
          )
        ).success,
        false,
      );
      assert.equal(
        (await verifyGoogleIdToken("test_google_id_token_valid")).success,
        false,
      );
      assert.equal(
        await repository.findUserByEmail("forged@example.test"),
        undefined,
      );
    });
    it("membership role/status changes persist and a revoked membership cannot authorize a stale token", async () => {
      const base = await app(),
        data = school(),
        created = await post(base, "/auth/register-school", data);
      assert.equal(created.status, 200);
      const member = (
        await repository.getMembershipsByUserId(created.body.user.id)
      )[0];
      await repository.updateMembership(member.id, { role: "TEACHER" });
      const me = await fetch(base + "/auth/me", {
        headers: { Authorization: `Bearer ${created.body.token}` },
      });
      assert.equal(me.status, 200);
      assert.equal((await me.json()).user.role, "TEACHER");
      await repository.updateMembership(member.id, { status: "REVOKED" });
      const denied = await fetch(base + "/dashboard/organization", {
        headers: { Authorization: `Bearer ${created.body.token}` },
      });
      assert.equal(denied.status, 403);
    });
    it("tenant-scoped account updates cannot mutate another tenant or promote a global SUPER_ADMIN", async () => {
      const a = school(),
        b = school(),
        base = await app();
      const created = await post(base, "/auth/register-school", a),
        other = await post(base, "/auth/register-school", b);
      assert.equal(created.status, 200);
      assert.equal(other.status, 200);
      assert.equal(
        await repository.updateUser(
          created.body.user.id,
          other.body.organization.id,
          { role: "TEACHER" },
        ),
        undefined,
      );
      await assert.rejects(() =>
        repository.updateUser(
          created.body.user.id,
          created.body.organization.id,
          { role: "SUPER_ADMIN" },
        ),
      );
      assert.equal(
        (await repository.getUserById(created.body.user.id))?.role,
        "PENDING",
      );
    });
    it("failed membership insert reaches injection after organization insert and rolls it back while preserving identity", async () => {
      const data = school();
      const base = await app();
      const account = await postRaw(base, '/auth/register', { fullName: data.adminName, email: data.adminEmail, password });
      assert.equal(account.status, 201);
      const preservedUser = await repository.getUserById(account.body.user.id);
      const previousOrganization = await postRaw(base, '/auth/register-school', { ...school(), password: undefined }, account.body.token);
      assert.equal(previousOrganization.status, 200);
      const previousMemberships = await repository.getMembershipsByUserId(account.body.user.id);
      assert.equal(previousMemberships.length, 1);
      assert.equal(previousMemberships[0].isDefault, true);
      let reachedFailure = false;
      let organizationId = '';
      let userId = '';
      const failingPool = {
        ...pool,
        query: pool.query.bind(pool),
        connect: async () => {
          const client = await pool.connect();
          return {
            release: () => client.release(),
            query: async (sql: any, params: any[]) => {
              if (
                typeof sql === "string" &&
                sql.startsWith("INSERT INTO organization_memberships")
              ) {
                reachedFailure = true;
                const org = await client.query('SELECT id FROM organizations WHERE slug=$1', [data.slug]);
                const user = await client.query('SELECT id FROM users WHERE email=$1', [data.adminEmail]);
                assert.equal(org.rowCount, 1);
                assert.equal(user.rowCount, 1);
                organizationId = org.rows[0].id;
                userId = user.rows[0].id;
                const prior = await client.query('SELECT is_default FROM organization_memberships WHERE id=$1', [previousMemberships[0].id]);
                assert.equal(prior.rows[0].is_default, false, 'Must observe the default-membership update before the injected failure');
                throw new Error("Injected membership failure");
              }
              return client.query(sql, params);
            },
          };
        },
      } as unknown as IdentityPool;
      const response = await post(
        await app(new PostgresIdentityRepository(() => failingPool)),
        "/auth/register-school",
        data,
        account.body.token,
      );
      assert.equal(reachedFailure, true);
      assert.ok(organizationId);
      assert.ok(userId);
      const independent = new pg.Client({ connectionString });
      await independent.connect();
      try {
        assert.equal((await independent.query('SELECT id FROM organizations WHERE id=$1', [organizationId])).rowCount, 0);
        assert.equal((await independent.query('SELECT id FROM users WHERE id=$1', [userId])).rowCount, 1);
        assert.equal((await independent.query('SELECT id FROM organization_memberships WHERE organization_id=$1', [organizationId])).rowCount, 0);
        assert.equal((await independent.query('SELECT is_default FROM organization_memberships WHERE id=$1', [previousMemberships[0].id])).rows[0].is_default, true);
      } finally { await independent.end(); }
      assert.ok(response.status >= 500);
      assert.equal(response.body.success, false);
      assert.deepEqual(await repository.getUserById(account.body.user.id), preservedUser);
      assert.deepEqual(await repository.getMembershipsByUserId(account.body.user.id), previousMemberships);
      assert.equal(
        await repository.getOrganizationBySlug(data.slug),
        undefined,
      );
      assert.equal(
        (await repository.findUserByEmail(data.adminEmail))?.id,
        preservedUser?.id,
      );
    });
    it("unavailable PostgreSQL cannot return successful production registration", async () => {
      const unavailable = new PostgresIdentityRepository(() => {
        throw new Error("Injected database outage");
      });
      const result = await post(
        await app(unavailable),
        "/auth/register-school",
        school(),
      );
      assert.ok(result.status >= 500);
      assert.equal(result.body.success, false);
    });
    it("duplicate identity aborts school registration without leaving a partial organization", async () => {
      const base = await app(),
        data = school();
      assert.equal(
        (await post(base, "/auth/register-school", data)).status,
        200,
      );
      const before = await repository.findUserByEmail(data.adminEmail);
      const priorMemberships = await repository.getMembershipsByUserId(before!.id);
      const duplicate = { ...school(), adminEmail: data.adminEmail, password: 'AttackerPassword2026!' };
      const result = await post(base, "/auth/register-school", duplicate);
      assert.ok(result.status >= 400);
      const after = await repository.findUserByEmail(data.adminEmail);
      assert.equal(after?.id, before?.id);
      assert.equal(after?.passwordHash, before?.passwordHash);
      assert.deepEqual(await repository.getMembershipsByUserId(before!.id), priorMemberships);
      assert.equal((await post(base, '/auth/login', { email: data.adminEmail, password: duplicate.password })).status, 401);
      assert.equal(
        await repository.getOrganizationBySlug(duplicate.slug),
        undefined,
      );
    });
    it("recovery tokens and password changes work across instances and tokens are single-use", async () => {
      const base = await app(),
        data = school(),
        created = await post(base, "/auth/register-school", data);
      assert.equal(created.status, 200);
      const { hashOtp } = await import("../server/platform/security.ts");
      await repository.createPasswordResetToken(
        created.body.user.id,
        data.adminEmail,
        hashOtp("fixture-reset-token"),
      );
      const reset = await post(await app(), "/auth/reset-password", {
        token: "fixture-reset-token",
        newPassword: "ChangedPassword2026!",
      });
      assert.equal(reset.status, 200);
      assert.equal(
        (
          await post(await app(), "/auth/login", {
            email: data.adminEmail,
            password: "ChangedPassword2026!",
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await post(base, "/auth/reset-password", {
            token: "fixture-reset-token",
            newPassword: password,
          })
        ).status,
        400,
      );
    });
    it("concurrent Google sign-in resolves one durable universal identity", async () => {
      const email = `concurrent-${Date.now()}@example.test`,
        credential = google.issue({
          sub: email,
          email,
          email_verified: true,
          name: "Concurrent User",
        });
      const a = await app(),
        b = await app();
      const results = await Promise.all([
        post(a, "/auth/google/verify-credential", { credential }),
        post(b, "/auth/google/verify-credential", { credential }),
      ]);
      assert.ok(results.every((r) => r.status === 200));
      assert.equal(results[0].body.user.id, results[1].body.user.id);
    });
    it("production createApp and the Vercel handler fail safely without PostgreSQL", async () => {
      const keys = ["DATABASE_URL", "PGHOST", "PGDATABASE"];
      const saved = Object.fromEntries(
        keys.map((key) => [key, process.env[key]]),
      );
      for (const key of keys) delete process.env[key];
      try {
        await assert.rejects(() => createApp());
        const { default: handler } = await import("../server/vercelHandler.ts");
        const response = {
          statusCode: 0,
          setHeader: () => {},
          end: (body: string) => {
            assert.equal(
              JSON.parse(body).error,
              "IDENTITY_DATABASE_UNAVAILABLE",
            );
          },
        };
        await handler({} as any, response as any);
        assert.equal(response.statusCode, 503);
      } finally {
        for (const key of keys) {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        }
      }
    });
    it("Vercel initialization cache shares cold starts and cannot erase a newer retry", async () => {
      const { createInitializationCache } = await import("../server/vercelHandler.ts");
      let calls = 0;
      let rejectFirst!: (error: Error) => void;
      const first = new Promise<string>((_, reject) => { rejectFirst = reject; });
      const loader = createInitializationCache(async () => {
        calls += 1;
        if (calls === 1) return first;
        return `ready-${calls}`;
      });
      const a = loader(), b = loader();
      assert.equal(calls, 1);
      rejectFirst(new Error("cold start failed"));
      const failed = await Promise.allSettled([a, b]);
      assert.ok(failed.every((result) => result.status === "rejected"));
      assert.equal(await loader(), "ready-2");
      assert.equal(await loader(), "ready-2");
      assert.equal(calls, 2);
    });
    it("parallel institution provisioning across app instances persists one PostgreSQL membership", async () => {
      const data = school();
      const first = await app();
      const second = await app();
      const registered = await post(first, "/auth/register-school", data);
      assert.equal(registered.status, 200);
      const email = "concurrent-" + data.slug + "@example.test";
      const payload = { email, fullName: "Concurrent Teacher", role: "TEACHER" };
      const [left, right] = await Promise.all([
        postRaw(first, "/users", payload, registered.body.token),
        postRaw(second, "/users", payload, registered.body.token),
      ]);
      assert.deepEqual([left.status, right.status].sort((a, b) => a - b), [200, 400]);
      const account = await repository.findUserByEmail(email);
      assert.ok(account);
      const membership = await repository.getMembership(account.id, registered.body.organization.id);
      assert.ok(membership);
      assert.equal((await repository.getMembershipsByUserId(account.id)).length, 1);
      assert.equal(left.body.data?.passwordHash, undefined);
      assert.equal(right.body.data?.passwordHash, undefined);
    });

    it("parallel institution invitations across PostgreSQL app instances issue one pending code", async () => {
      const data = school();
      const first = await app();
      const second = await app();
      const registered = await post(first, "/auth/register-school", data);
      assert.equal(registered.status, 200);
      const email = "existing-" + data.slug + "@example.test";
      const existing = await repository.createUser({
        email, fullName: "Independent Teacher", role: "PENDING", isActive: true,
        passwordHash: hashPassword(password),
      });
      const payload = { email, fullName: "Independent Teacher", role: "TEACHER" };
      const [manual, csv] = await Promise.all([
        postRaw(first, "/users", payload, registered.body.token),
        postRaw(second, "/users/import-csv", {
          targetRole: "TEACHER", csvContent: "Name,Email\nIndependent Teacher," + email,
        }, registered.body.token),
      ]);
      assert.equal(csv.status, 200);
      assert.ok(manual.status === 202 || (manual.status === 409 && manual.body.error === "INVITATION_ALREADY_PENDING"));
      assert.equal(Number(manual.status === 202) + csv.body.summary.importedCount, 1);
      const pending = await repository.getPendingInvitationsByEmail(email);
      assert.equal(pending.filter(inv => inv.organizationId === registered.body.organization.id).length, 1);
      assert.equal(await repository.getMembership(existing.id, registered.body.organization.id), undefined);
    });

    it("parallel direct invitation requests across PostgreSQL instances create one live code", async () => {
      const data = school();
      const first = await app();
      const second = await app();
      const registered = await post(first, "/auth/register-school", data);
      assert.equal(registered.status, 200);
      const email = "direct-invite-" + data.slug + "@example.test";
      const payload = { email, role: "TEACHER" };
      const [left, right] = await Promise.all([
        postRaw(first, "/auth/invitations", payload, registered.body.token),
        postRaw(second, "/auth/invitations", payload, registered.body.token),
      ]);
      assert.deepEqual([left.status, right.status].sort((a, b) => a - b), [200, 409]);
      const pending = await repository.getPendingInvitationsByEmail(email);
      assert.equal(pending.filter(inv => inv.organizationId === registered.body.organization.id).length, 1);
    });

    it("pending invitations block manual and CSV membership creation for new identities", async () => {
      const base = await app();
      const registered = await post(base, "/auth/register-school", school());
      assert.equal(registered.status, 200);
      const email = `pending-new-${registered.body.organization.slug}@example.test`;
      const invited = await postRaw(base, "/auth/invitations", { email, role: "TEACHER" }, registered.body.token);
      assert.equal(invited.status, 200);
      const csvContent = `Name,Email\nInvited Teacher,${email}`;

      const preview = await postRaw(base, "/users/import-csv/preview", { csvContent, targetRole: "TEACHER" }, registered.body.token);
      assert.equal(preview.body.summary.errorCount, 1);
      assert.equal(preview.body.preview[0].isValid, false);
      const manual = await postRaw(base, "/users", { email, fullName: "Invited Teacher", role: "TEACHER" }, registered.body.token);
      assert.equal(manual.status, 409);
      assert.equal(manual.body.error, "INVITATION_ALREADY_PENDING");
      const bulk = await postRaw(base, "/users/import-csv", { csvContent, targetRole: "TEACHER" }, registered.body.token);
      assert.equal(bulk.body.summary.importedCount, 0);
      assert.equal((await repository.findUserByEmail(email)), undefined);
      const pending = await repository.getPendingInvitationsByEmail(email);
      assert.equal(pending.filter(inv => inv.organizationId === registered.body.organization.id).length, 1);
    });

    it("admin membership edits persist across instances and do not expose password hashes", async () => {
      const data = school(),
        base = await app(),
        created = await post(base, "/auth/register-school", data);
      assert.equal(created.status, 200);
      const createdUser = await post(
        base,
        "/users",
        {
          email: `teacher-${data.slug}@example.test`,
          fullName: "Teacher",
          role: "TEACHER",
        },
        created.body.token,
      );
      assert.equal(createdUser.status, 200);
      await repository.updateUser(createdUser.body.data.id, undefined, {
        passwordHash: hashPassword(password),
      });
      const response = await fetch(
        base + "/users/" + createdUser.body.data.id,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${created.body.token}`,
          },
          body: JSON.stringify({ role: "PARENT" }),
        },
      );
      assert.equal(response.status, 200);
      const edited = await response.json();
      assert.equal(edited.data.passwordHash, undefined);
      assert.equal(edited.data.role, "PARENT");
      const login = await post(await app(), "/auth/login", {
        email: createdUser.body.data.email,
        password,
        tenantSlug: data.slug,
      });
      assert.equal(login.status, 200);
      assert.equal(login.body.user.role, "PARENT");
      assert.equal(login.body.user.fullName, "Teacher");
    });
    it("account classroom references are validated against the correct persisted tenant", async () => {
      const base = await app(),
        aData = school(),
        bData = school();
      const a = await post(base, "/auth/register-school", aData),
        b = await post(base, "/auth/register-school", bData);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      const fixtureClassroom = async (organizationId: string) => {
        const grade = await repository.createGradeLevel({ organizationId, name: 'Fixture grade', sequenceOrder: 1 });
        return repository.createClassroom({ organizationId, gradeLevelId: grade.id, name: 'Fixture class', capacity: 30 });
      };
      const aClass = await fixtureClassroom(a.body.organization.id);
      const bClass = await fixtureClassroom(b.body.organization.id);
      const body = {
        email: `student-${aData.slug}@example.test`,
        fullName: "Student",
        role: "STUDENT",
        classroomId: bClass.id,
      };
      assert.equal(
        (await post(base, "/users", body, a.body.token)).status,
        400,
      );
      await assert.rejects(() =>
        repository.createUser({
          ...body,
          role: "STUDENT",
          organizationId: a.body.organization.id,
          isActive: true,
        }),
      );
      const correct = await post(
        base,
        "/users",
        { ...body, classroomId: aClass.id },
        a.body.token,
      );
      assert.equal(correct.status, 200);
      assert.equal(
        (
          await repository.getMembership(
            correct.body.data.id,
            a.body.organization.id,
          )
        )?.classroomId,
        aClass.id,
      );
    });
    it("production startup requires migration 003 before accepting account traffic", async () => {
      await pool.query(
        "DELETE FROM _schema_migrations WHERE version='003_durable_identity'",
      );
      try {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "test/helpers/identityProcess.ts"],
          {
            env: {
              ...process.env,
              DATABASE_URL: connectionString!,
              PGSSLMODE: "disable",
            },
            stdio: ["ignore", "ignore", "ignore"],
          },
        );
        const [code] = await once(child, "exit");
        assert.equal(code, 1);
      } finally {
        await pool.query(
          "INSERT INTO _schema_migrations(version) VALUES ('003_durable_identity')",
        );
      }
    });
    it("public registration cannot self-assign institutional roles or unverified super-admin privileges", async () => {
      const base = await app(),
        data = school(),
        schoolAccount = await post(base, "/auth/register-school", data);
      assert.equal(schoolAccount.status, 200);
      const email = `unverified-${Date.now()}@example.test`,
        oldWhitelist = process.env.SUPER_ADMIN_EMAILS;
      process.env.SUPER_ADMIN_EMAILS = email;
      try {
        const registered = await post(base, "/auth/register", {
          fullName: "Personal User",
          email,
          password,
          role: "ORG_ADMIN",
          tenantSlug: data.slug,
        });
        assert.equal(registered.status, 201);
        assert.equal(registered.body.user.role, "GUEST");
        assert.equal(registered.body.user.emailVerified, false);
        assert.equal(registered.body.user.memberships.length, 0);
        const login = await post(await app(), "/auth/login", {
          email,
          password,
          tenantSlug: data.slug,
        });
        assert.equal(login.status, 200);
        assert.equal(login.body.user.role, "GUEST");
        assert.equal(login.body.organization, null);
      } finally {
        if (oldWhitelist === undefined) delete process.env.SUPER_ADMIN_EMAILS;
        else process.env.SUPER_ADMIN_EMAILS = oldWhitelist;
      }
    });
    it("Google ownership verification clears unverified passwords and invalidates pre-claim sessions", async () => {
      const base = await app(),
        data = school(),
        created = await post(base, "/auth/register-school", data);
      assert.equal(created.status, 200);
      assert.equal(created.body.user.emailVerified, false);
      const credential = google.issue({
        sub: `claim-${data.slug}`,
        email: data.adminEmail,
        email_verified: true,
        name: "Verified Owner",
      });
      const claimed = await post(
        await app(),
        "/auth/google/verify-credential",
        { credential },
      );
      assert.equal(claimed.status, 200);
      assert.equal(claimed.body.user.id, created.body.user.id);
      assert.equal(claimed.body.user.memberships[0].role, "ORG_ADMIN");
      assert.equal(
        (await post(base, "/auth/login", { email: data.adminEmail, password }))
          .status,
        401,
      );
      const stale = await fetch(base + "/auth/me", {
        headers: { Authorization: `Bearer ${created.body.token}` },
      });
      assert.equal(stale.status, 401);
      const current = await fetch(base + "/auth/me", {
        headers: { Authorization: `Bearer ${claimed.body.token}` },
      });
      assert.equal(current.status, 200);
    });
    it("tenant-visible invitation codes cannot leave a password foothold after Google ownership proof", async () => {
      const base = await app();
      const schoolAccount = await post(base, "/auth/register-school", school());
      const email = `invite-preclaim-${Date.now()}@example.test`;
      const invitation = await post(base, "/auth/invitations", {
        email, role: "TEACHER", fullName: "Invited Owner",
      }, schoolAccount.body.token);
      assert.equal(invitation.status, 200);
      const accepted = await post(base, "/auth/invitations/accept", {
        code: invitation.body.data.inviteCode,
        fullName: "Preclaimed",
        password,
      });
      assert.equal(accepted.status, 200);
      assert.equal(accepted.body.user.emailVerified, false);
      const credential = google.issue({
        sub: `invite-owner-${Date.now()}`,
        email,
        email_verified: true,
        name: "Verified Invite Owner",
      });
      const claimed = await post(await app(), "/auth/google/verify-credential", { credential });
      assert.equal(claimed.status, 200);
      assert.equal(claimed.body.user.id, accepted.body.user.id);
      assert.equal((await post(base, "/auth/login", { email, password })).status, 401);
      assert.equal((await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${accepted.body.token}` } })).status, 401);
    });
    it("migration leaves RLS enabled and a restricted tenant role cannot read another tenant", async () => {
      const rows = await pool.query(
        "SELECT relname,relrowsecurity FROM pg_class WHERE relname IN ('users','organizations','organization_memberships')",
      );
      assert.equal(rows.rows.length, 3);
      assert.ok(rows.rows.every((r) => r.relrowsecurity));
      const base = await app(),
        a = await post(base, "/auth/register-school", school()),
        b = await post(base, "/auth/register-school", school());
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      // Preserve coverage for existing legacy tenant-bound identities as well
      // as newly global identities; their organization_id is intentionally NULL.
      const legacyA = await repository.createUser({ organizationId: a.body.organization.id, email: `legacy-a-${Date.now()}@example.test`, fullName: 'Legacy A', role: 'TEACHER', isActive: true });
      const legacyB = await repository.createUser({ organizationId: b.body.organization.id, email: `legacy-b-${Date.now()}@example.test`, fullName: 'Legacy B', role: 'TEACHER', isActive: true });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("CREATE ROLE identity_rls_fixture NOLOGIN");
        await client.query(
          "GRANT USAGE ON SCHEMA public TO identity_rls_fixture",
        );
        await client.query(
          "GRANT SELECT ON organizations,users,organization_memberships TO identity_rls_fixture",
        );
        await client.query("SET LOCAL ROLE identity_rls_fixture");
        await client.query(
          "SELECT set_config('app.current_tenant_id',$1,true)",
          [a.body.organization.id],
        );
        assert.equal(
          (
            await client.query("SELECT id FROM organizations WHERE id=$1", [
              b.body.organization.id,
            ])
          ).rowCount,
          0,
        );
        assert.equal(
          (
            await client.query("SELECT id FROM users WHERE id=$1", [
              legacyB.id,
            ])
          ).rowCount,
          0,
        );
        assert.equal(
          (
            await client.query("SELECT id FROM users WHERE id=$1", [
              legacyA.id,
            ])
          ).rowCount,
          1,
        );
        assert.equal((await client.query('SELECT id FROM users WHERE id=$1', [a.body.user.id])).rowCount, 0, 'Global NULL-tenant identity remains hidden from the restricted tenant DB role');
        assert.equal((await client.query('SELECT id FROM organization_memberships WHERE organization_id=$1', [b.body.organization.id])).rowCount, 0);
        assert.ok((await client.query('SELECT id FROM organization_memberships WHERE organization_id=$1', [a.body.organization.id])).rowCount! > 0);
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    });
    it("restricted tenant role cannot read critical academic or storage rows from another tenant", async () => {
      const base = await app();
      const a = await post(base, "/auth/register-school", school());
      const b = await post(base, "/auth/register-school", school());
      const client = await pool.connect();
      const tables = ["attendance_sessions", "attendance_records", "assessments", "assessment_grades", "storage_objects"];
      try {
        for (const table of tables) {
          await pool.query(`INSERT INTO ${table} SELECT * FROM ${table} WHERE false`);
        }
        const rows = await pool.query(
          "SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1::text[])",
          [tables],
        );
        assert.equal(rows.rows.length, tables.length);
        assert.ok(rows.rows.every((row) => row.relrowsecurity), "Every critical tenant table must have RLS enabled");

        await client.query("BEGIN");
        await client.query("CREATE ROLE tenant_critical_rls_fixture NOLOGIN");
        await client.query("GRANT USAGE ON SCHEMA public TO tenant_critical_rls_fixture");
        await client.query(`GRANT SELECT ON ${tables.join(",")} TO tenant_critical_rls_fixture`);
        await client.query("SET LOCAL ROLE tenant_critical_rls_fixture");
        await client.query("SELECT set_config('app.current_tenant_id',$1,true)", [a.body.organization.id]);

        for (const table of tables) {
          const visibleOtherTenant = await client.query(
            `SELECT count(*)::int AS count FROM ${table} WHERE organization_id=$1`,
            [b.body.organization.id],
          );
          assert.equal(visibleOtherTenant.rows[0].count, 0, table);
        }
      } finally {
        await client.query("ROLLBACK").catch(() => {});
        client.release();
      }
    });

    it("tenant administrators can change membership data but cannot redirect global auth factors", async () => {
      const base = await app();
      const a = await post(base, "/auth/register-school", school());
      const b = await post(base, "/auth/register-school", school());
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      const victim = await repository.createUser({
        organizationId: b.body.organization.id,
        email: `victim-${Date.now()}@example.test`,
        fullName: "Victim Identity",
        passwordHash: hashPassword(password),
        phone: "+966500000111",
        phoneVerified: true,
        googleId: `victim-google-${Date.now()}`,
        authProviders: ["email", "phone", "google"],
        role: "TEACHER",
        isActive: true,
      });
      await repository.addMembership({
        userId: victim.id,
        organizationId: a.body.organization.id,
        role: "TEACHER",
        status: "ACTIVE",
        isDefault: false,
      });
      const before = await repository.getUserById(victim.id);
      const rejected = await fetch(`${base}/users/${victim.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${a.body.token}` },
        body: JSON.stringify({
          email: "attacker@example.test",
          phone: "+966500009999",
          fullName: "Attacker Controlled",
          authProviders: ["phone"],
          googleId: "attacker-google",
        }),
      });
      assert.equal(rejected.status, 400);
      assert.equal((await rejected.json()).error, "IDENTITY_FIELD_REQUIRES_OWNER_VERIFICATION");
      await assert.rejects(() => repository.updateUser(victim.id, a.body.organization.id, { phone: "+966500009999" }));

      // Role-owned SIS metadata must never carry over to a guardian during
      // institutional role changes, even when the tenant administrator asks.
      const invalidMembershipEdit = await fetch(`${base}/users/${victim.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${a.body.token}` },
        body: JSON.stringify({ role: "PARENT", studentIdNumber: "TENANT-A-42" }),
      });
      assert.equal(invalidMembershipEdit.status, 400);
      assert.equal((await invalidMembershipEdit.json()).error, "ROLE_FIELDS_MISMATCH");
      assert.equal((await repository.getMembership(victim.id, a.body.organization.id))?.role, "TEACHER");

      const membershipEdit = await fetch(`${base}/users/${victim.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${a.body.token}` },
        body: JSON.stringify({ role: "PARENT" }),
      });
      assert.equal(membershipEdit.status, 200);
      const after = await repository.getUserById(victim.id);
      assert.equal(after?.email, before?.email);
      assert.equal(after?.phone, before?.phone);
      assert.equal(after?.googleId, before?.googleId);
      assert.deepEqual(after?.authProviders, before?.authProviders);
      assert.equal((await repository.getMembership(victim.id, a.body.organization.id))?.role, "PARENT");
      assert.equal((await repository.getMembership(victim.id, b.body.organization.id))?.role, "TEACHER");

      await repository.createPhoneOtp("+966500009999", hashOtp("654321"), undefined);
      const attackerOtp = await post(base, "/auth/phone/otp/verify", { phone: "+966500009999", code: "654321" });
      assert.equal(attackerOtp.status, 200);
      assert.notEqual(attackerOtp.body.user.id, victim.id);
      assert.equal((await repository.getUserById(victim.id))?.phone, "+966500000111");

      const bOnly = await repository.createUser({
        organizationId: b.body.organization.id,
        email: `bonly-${Date.now()}@example.test`,
        fullName: "B Only",
        role: "STUDENT",
        isActive: true,
      });
      const crossTenant = await fetch(`${base}/users/${bOnly.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${a.body.token}` },
        body: JSON.stringify({ role: "ORG_ADMIN" }),
      });
      assert.equal(crossTenant.status, 404);
    });

    it("an existing universal identity joins a second organization only after owner acceptance", async () => {
      const base = await app();
      const aData = school(), bData = school();
      const a = await post(base, "/auth/register-school", aData);
      const b = await post(base, "/auth/register-school", bData);
      await repository.linkAccountProvider(a.body.user.id, "google", { googleId: `multi-google-${Date.now()}` });
      await repository.linkAccountProvider(a.body.user.id, "phone", { phone: "+966511111111" });
      await repository.updateUser(a.body.user.id, undefined, { emailVerified: true });
      const verifiedOwner = await repository.getUserById(a.body.user.id);
      const ownerMember = await repository.getMembership(a.body.user.id, a.body.organization.id);
      assert.ok(verifiedOwner && ownerMember);
      const verifiedOwnerToken = generateToken(
        verifiedOwner, a.body.organization.id, ownerMember.role, ownerMember.id, "ORGANIZATION",
      );
      const before = await repository.getUserById(a.body.user.id);
      const invited = await post(base, "/users", {
        email: aData.adminEmail,
        fullName: "Tenant Supplied Name",
        role: "TEACHER",
        phone: "+966522222222",
      }, b.body.token);
      assert.equal(invited.status, 202);
      assert.equal(await repository.getMembership(a.body.user.id, b.body.organization.id), undefined);
      const joined = await post(base, "/auth/join-school", { inviteCode: invited.body.data.inviteCode }, verifiedOwnerToken);
      assert.equal(joined.status, 200);
      const memberships = await repository.getMembershipsByUserId(a.body.user.id);
      assert.equal(memberships.filter((membership) => [a.body.organization.id, b.body.organization.id].includes(membership.organizationId)).length, 2);
      const after = await repository.getUserById(a.body.user.id);
      assert.equal(after?.passwordHash, before?.passwordHash);
      assert.equal(after?.googleId, before?.googleId);
      assert.equal(after?.phone, before?.phone);
      assert.equal(after?.authVersion, before?.authVersion);
      assert.equal(after?.fullName, before?.fullName);
    });

    it("personal pending invitations are scoped to the authenticated identity and disappear after acceptance", async () => {
      const base = await app();
      const organization = await post(base, "/auth/register-school", school());
      const inviteeEmail = `pending-${Date.now()}@example.test`;
      const invitee = await repository.createUser({
        email: inviteeEmail,
        fullName: "Pending Invitee",
        role: "PENDING",
        passwordHash: hashPassword(password),
        authProviders: ["email"],
        isActive: true,
      });
      const other = await repository.createUser({
        email: `other-${Date.now()}@example.test`,
        fullName: "Other Identity",
        role: "PENDING",
        passwordHash: hashPassword(password),
        authProviders: ["email"],
        emailVerified: true,
        isActive: true,
      });
      const invitation = await repository.createInvitation({
        organizationId: organization.body.organization.id,
        email: inviteeEmail,
        role: "TEACHER",
        inviteCode: `PENDING-${Date.now()}`,
        createdBy: organization.body.user.id,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      });

      const unverifiedToken = generateToken(invitee, undefined, "GUEST", undefined, "PERSONAL");
      const unverified = await fetch(`${base}/auth/invitations/pending-for-me`, {
        headers: { Authorization: `Bearer ${unverifiedToken}` },
      });
      assert.equal(unverified.status, 403);
      assert.equal((await unverified.json()).error, "EMAIL_VERIFICATION_REQUIRED");
      await repository.updateUser(invitee.id, undefined, { emailVerified: true });
      const verifiedInvitee = await repository.getUserById(invitee.id);
      assert.ok(verifiedInvitee);
      const inviteeToken = generateToken(verifiedInvitee, undefined, "GUEST", undefined, "PERSONAL");
      const otherToken = generateToken(other, undefined, "GUEST", undefined, "PERSONAL");

      const pending = await fetch(`${base}/auth/invitations/pending-for-me`, {
        headers: { Authorization: `Bearer ${inviteeToken}` },
      });
      assert.equal(pending.status, 200);
      const pendingBody = await pending.json();
      assert.equal(pendingBody.data.length, 1);
      assert.equal(pendingBody.data[0].code, invitation.inviteCode);
      assert.equal(pendingBody.data[0].organizationId, organization.body.organization.id);
      assert.equal(pendingBody.data[0].role, "TEACHER");

      const isolated = await fetch(`${base}/auth/invitations/pending-for-me?email=${encodeURIComponent(inviteeEmail)}`, {
        headers: { Authorization: `Bearer ${otherToken}` },
      });
      assert.equal(isolated.status, 200);
      assert.deepEqual((await isolated.json()).data, []);

      const joined = await post(base, "/auth/join-school", { inviteCode: invitation.inviteCode }, inviteeToken);
      assert.equal(joined.status, 200);

      const after = await fetch(`${base}/auth/invitations/pending-for-me`, {
        headers: { Authorization: `Bearer ${inviteeToken}` },
      });
      assert.equal(after.status, 200);
      assert.deepEqual((await after.json()).data, []);
    });

    it("concurrent invitation consumers produce exactly one successful claim", async () => {
      const baseA = await app(), baseB = await app();
      const org = await post(baseA, "/auth/register-school", school());
      const invitee = await repository.createUser({
        email: `claim-${Date.now()}@example.test`, fullName: "Invitee", role: "PENDING",
        passwordHash: hashPassword(password), authProviders: ["email"], emailVerified: true, isActive: true,
      });
      const invitation = await repository.createInvitation({
        organizationId: org.body.organization.id,
        email: invitee.email,
        role: "TEACHER",
        inviteCode: `RACE-${Date.now()}`,
        createdBy: org.body.user.id,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      });
      const token = generateToken(invitee);
      const results = await Promise.all([
        post(baseA, "/auth/join-school", { inviteCode: invitation.inviteCode }, token),
        post(baseB, "/auth/join-school", { inviteCode: invitation.inviteCode }, token),
      ]);
      assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
      const count = await pool.query("SELECT count(*)::int AS count FROM organization_memberships WHERE user_id=$1 AND organization_id=$2", [invitee.id, org.body.organization.id]);
      assert.equal(count.rows[0].count, 1);
      assert.equal((await repository.getInvitationByCode(invitation.inviteCode))?.isUsed, true);
    });

    it("deleting an original organization preserves the universal identity and another membership", async () => {
      const base = await app();
      const a = await post(base, "/auth/register-school", school());
      const b = await post(base, "/auth/register-school", school());
      await repository.addMembership({
        userId: a.body.user.id,
        organizationId: b.body.organization.id,
        role: "TEACHER",
        status: "ACTIVE",
        isDefault: false,
      });
      await pool.query("DELETE FROM organizations WHERE id=$1", [a.body.organization.id]);
      const user = await repository.getUserById(a.body.user.id);
      assert.ok(user);
      assert.equal(user?.organizationId, undefined);
      assert.equal((await repository.getMembership(a.body.user.id, b.body.organization.id))?.status, "ACTIVE");
      assert.equal(await repository.getMembership(a.body.user.id, a.body.organization.id), undefined);
    });

    it("OAuth popup state is origin-bound, tamper-resistant, expiring, and single-use", async () => {
      const base = await app();
      const previousAppUrl = process.env.APP_URL;
      process.env.APP_URL = base.replace(/\/api\/v1$/, "");
      const appOrigin = process.env.APP_URL;
      const issue = async () => {
        const response = await fetch(`${base}/auth/google/url`);
        const body = await response.json();
        return { body, cookie: response.headers.get("set-cookie")!.split(";")[0] };
      };
      const callback = (state: string, cookie: string, code: string) => fetch(
        `${base}/auth/google/callback?popup=true&state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}`,
        { headers: { Accept: "text/html", Cookie: cookie } },
      );
      try {
        const valid = await issue();
        assert.equal(valid.body.trustedOrigin, appOrigin);
        const validCode = google.issueCode({ sub: `oauth-${Date.now()}`, email: `oauth-${Date.now()}@example.test`, email_verified: true, name: "OAuth User" });
        const success = await callback(valid.body.state, valid.cookie, validCode);
        const html = await success.text();
        assert.equal(success.status, 200);
        assert.match(html, new RegExp(JSON.stringify(appOrigin).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        assert.doesNotMatch(html, /postMessage\([^)]*,\s*['"]\*['"]\)/);

        const replay = await callback(valid.body.state, valid.cookie, google.issueCode({ sub: "replay", email: "replay@example.test", email_verified: true, name: "Replay" }));
        assert.equal(replay.status, 400);

        const tampered = await issue();
        const altered = `${tampered.body.state.slice(0, -1)}${tampered.body.state.endsWith("a") ? "b" : "a"}`;
        assert.equal((await callback(altered, tampered.cookie, google.issueCode({ sub: "tamper", email: "tamper@example.test", email_verified: true }))).status, 400);

        const expired = await issue();
        await pool.query("UPDATE oauth_states SET expires_at=now()-interval '1 second' WHERE state_hash=$1", [tokenLookupHash(expired.body.state)]);
        assert.equal((await callback(expired.body.state, expired.cookie, google.issueCode({ sub: "expired", email: "expired-oauth@example.test", email_verified: true }))).status, 400);
        assert.equal((await fetch(`${base}/auth/google/callback?code=x`)).status, 400);
      } finally {
        if (previousAppUrl === undefined) delete process.env.APP_URL;
        else process.env.APP_URL = previousAppUrl;
      }
    });

    it("pending-only and suspended-only memberships keep valid PERSONAL sessions without tenant permissions", async () => {
      for (const status of ["PENDING", "SUSPENDED"] as const) {
        const base = await app(), data = school();
        const created = await post(base, "/auth/register-school", data);
        const membership = (await repository.getMembershipsByUserId(created.body.user.id))[0];
        await repository.updateMembership(membership.id, { status }, membership.organizationId);
        const oldSession = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${created.body.token}` } });
        assert.equal(oldSession.status, 200);
        const stale = await oldSession.json();
        assert.equal(stale.activeContext.type, 'PERSONAL');
        assert.equal(stale.activeContext.role, 'USER');
        assert.equal(stale.user.role, 'GUEST');
        assert.equal(stale.organization, null);
        assert.equal(stale.activeContext.membershipId, undefined);
        assert.equal((await fetch(base + '/dashboard/stats', { headers: { Authorization: `Bearer ${created.body.token}` } })).status, 403);
        const login = await post(base, "/auth/login", { email: data.adminEmail, password });
        assert.equal(login.status, 200);
        assert.equal(login.body.requiresOnboarding, false);
        assert.equal(login.body.organization, null);
      }
    });

    for (const scenario of ['new-admin', 'multi-membership', 'personal', 'super-admin', 'member-super-admin', 'personal-super-admin'] as const) {
      it(`account mutations project the server-authorized context (${scenario})`, async () => {
        const base = await app();
        const superAdmin = scenario.endsWith('super-admin');
        const personal = scenario.startsWith('personal');
        const legacyRole = superAdmin ? 'SUPER_ADMIN' : scenario === 'personal' ? 'ORG_ADMIN' : scenario === 'multi-membership' ? 'STUDENT' : 'PENDING';
        const user = await repository.createUser({ email: `mutation-${Date.now()}-${++next}@example.test`,
          fullName: 'Mutation User', role: legacyRole, passwordHash: hashPassword(password), authProviders: ['email'], isActive: true });
        let organizationId: string | undefined;
        let membershipId: string | undefined;
        let role: 'ORG_ADMIN' | 'TEACHER' | 'SUPER_ADMIN' | 'GUEST' = superAdmin ? 'SUPER_ADMIN' : 'GUEST';
        if (!personal) {
          const created = await postRaw(base, '/auth/register-school', school(), generateToken(user, undefined, role, undefined, 'PERSONAL'));
          assert.equal(created.status, 200);
          organizationId = created.body.organization.id;
          membershipId = created.body.activeContext.membershipId;
          role = 'ORG_ADMIN';
          if (scenario === 'multi-membership') {
            const second = await postRaw(base, '/auth/register-school', school(), created.body.token);
            assert.equal(second.status, 200);
            organizationId = second.body.organization.id;
            membershipId = second.body.activeContext.membershipId;
            await repository.updateMembership(membershipId!, { role: 'TEACHER' });
            const switched = await postRaw(base, '/auth/switch-context', { membershipId }, second.body.token);
            assert.equal(switched.status, 200);
            assert.equal(switched.body.activeContext.role, 'TEACHER');
            role = 'TEACHER';
          }
          if (scenario === 'super-admin') {
            // Exercise the global administrator exception without a membership.
            const other = await repository.createOrganization({ name: 'Admin target', slug: `admin-target-${++next}-${Date.now()}`, isActive: true, countryCode: 'SA', timezone: 'Asia/Riyadh', locale: 'ar' });
            organizationId = other.id;
            membershipId = undefined;
            role = 'SUPER_ADMIN';
          }
        }
        const memberships = await repository.getMembershipsByUserId(user.id);
        const phone = `+96650${String(++next).padStart(7, '0')}`;
        const emailToken = `verify-mutation-${Date.now()}-${next}`;
        await repository.createEmailVerificationToken(user.id, user.email, hashOtp(emailToken), 60, tokenLookupHash(emailToken));
        await repository.createPhoneOtp(phone, hashOtp('123456'), user.id);
        const credential = google.issue({ sub: `mutation-sub-${next}`, email: user.email, email_verified: true });
        const operations = [
          ['PUT', '/auth/profile', { fullName: 'Updated identity', role: 'SUPER_ADMIN', organizationId: 'forged' }],
          ['POST', '/auth/change-password', { currentPassword: password, newPassword: 'ChangedMutationPassword2026!' }],
          ['POST', '/auth/verify-email/confirm', { token: emailToken }],
          ['POST', '/auth/link/google', { credential }],
          ['POST', '/auth/link/phone', { phone, code: '123456' }],
          ['DELETE', '/auth/unlink/google', undefined],
          ['DELETE', '/auth/unlink/phone', undefined],
        ] as const;
        for (const [method, path, body] of operations) {
          const stored = (await repository.getUserById(user.id))!;
          const token = generateToken(stored, organizationId, role, membershipId, organizationId ? 'ORGANIZATION' : 'PERSONAL');
          const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            ...(body ? { body: JSON.stringify(body) } : {}) });
          const result = await response.json();
          assert.equal(response.status, 200, `${scenario}: ${path}: ${JSON.stringify(result)}`);
          if (path === '/auth/verify-email/confirm') {
            assert.equal(result.user, undefined, 'public ownership links must not disclose user records');
            assert.equal((await repository.getUserById(user.id))?.emailVerified, true);
          } else {
            assert.equal(result.user.id, user.id, path);
            assert.equal(result.user.role, role, path);
            assert.equal(result.user.organizationId, organizationId, path);
            assert.equal(result.user.globalRole, superAdmin ? 'SUPER_ADMIN' : 'USER', path);
          }
          assert.deepEqual(await repository.getMembershipsByUserId(user.id), memberships, path);
          assert.equal((await repository.getUserById(user.id))?.role, legacyRole, path);
          const current = (await repository.getUserById(user.id))!;
          const freshToken = generateToken(current, organizationId, role, membershipId, organizationId ? 'ORGANIZATION' : 'PERSONAL');
          const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${freshToken}` } });
          const session = await me.json();
          assert.equal(me.status, 200);
          assert.equal(session.user.role, role, path);
          assert.equal(session.activeContext.role, organizationId ? role : superAdmin ? 'SUPER_ADMIN' : 'USER', path);
          assert.equal(session.activeContext.membershipId, membershipId, path);
          assert.equal(session.activeContext.type, organizationId ? 'ORGANIZATION' : 'PERSONAL', path);
          if (!organizationId) assert.equal((await fetch(base + '/dashboard/stats', { headers: { Authorization: `Bearer ${freshToken}` } })).status, 403);
        }
        assert.equal((await repository.getUserById(user.id))?.fullName, 'Updated identity');
      });
    }

    it('public email confirmation for another identity cannot inherit the caller organization context', async () => {
      const base = await app();
      const caller = await post(base, '/auth/register-school', school());
      assert.equal(caller.status, 200);
      const owner = await repository.createUser({ email: `other-confirm-${++next}-${Date.now()}@example.test`, fullName: 'Other owner',
        role: 'ORG_ADMIN', passwordHash: hashPassword(password), authProviders: ['email'], isActive: true });
      const raw = `other-confirm-token-${next}`;
      await repository.createEmailVerificationToken(owner.id, owner.email, hashOtp(raw), 60, tokenLookupHash(raw));
      const confirmed = await postRaw(base, '/auth/verify-email/confirm', { token: raw }, caller.body.token);
      assert.equal(confirmed.status, 200);
      assert.equal(confirmed.body.user, undefined, 'email token does not grant access to profile fields');
      assert.equal((await repository.getUserById(owner.id))?.emailVerified, true);
      assert.equal((await repository.getUserById(owner.id))?.role, 'ORG_ADMIN');
      const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${caller.body.token}` } });
      const session = await me.json();
      assert.equal(session.user.id, caller.body.user.id);
      assert.equal(session.activeContext.membershipId, caller.body.activeContext.membershipId);
    });

    it("indexed recovery token consumption does not lock unrelated active tokens and is single-use", async () => {
      const first = await post(await app(), "/auth/register-school", school());
      const second = await post(await app(), "/auth/register-school", school());
      const decoyRaw = `decoy-${Date.now()}`, targetRaw = `target-${Date.now()}`;
      const decoy = await repository.createPasswordResetToken(first.body.user.id, first.body.user.email, hashOtp(decoyRaw), 60, tokenLookupHash(decoyRaw));
      await repository.createPasswordResetToken(second.body.user.id, second.body.user.email, hashOtp(targetRaw), 60, tokenLookupHash(targetRaw));
      const blocker = await pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM password_reset_tokens WHERE id=$1 FOR UPDATE", [decoy.id]);
        const consumed = await Promise.race([
          repository.consumePasswordReset(targetRaw, hashPassword("IndexedPassword2026!")),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("unrelated token lock blocked consumption")), 1500)),
        ]);
        assert.ok(consumed);
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
      }
      const raceRaw = `single-${Date.now()}`;
      await repository.createPasswordResetToken(second.body.user.id, second.body.user.email, hashOtp(raceRaw), 60, tokenLookupHash(raceRaw));
      const race = await Promise.all([
        repository.consumePasswordReset(raceRaw, hashPassword("RacePassword2026!")),
        repository.consumePasswordReset(raceRaw, hashPassword("RacePassword2026!")),
      ]);
      assert.equal(race.filter(Boolean).length, 1);
    });

    it("preflight reports dirty data/schema drift and failed migration rolls back completely", async () => {
      const schema = `identity_dirty_${Date.now()}`;
      const client = await pool.connect();
      try {
        await client.query(`CREATE SCHEMA ${schema}`);
        await client.query(`SET search_path TO ${schema},public`);
        await client.query(fs.readFileSync("src/db/schema.sql", "utf8"));
        await client.query(fs.readFileSync("src/db/migrations/002_universal_identity_and_sis.sql", "utf8"));
        await client.query("INSERT INTO organizations(id,slug,name,country_code,timezone,locale,is_active) VALUES ('dirty_a','dirty-a','A','SA','UTC','en',true),('dirty_b','dirty-b','B','SA','UTC','en',true)");
        await client.query("INSERT INTO users(id,organization_id,email,full_name,role,google_id,is_active) VALUES ('dirty_u1','dirty_a','Dup@Example.test','One','ORG_ADMIN','duplicate-google',true),('dirty_u2','dirty_b',' dup@example.test ','Two','TEACHER',' duplicate-google ',true),('dirty_u3','dirty_b','empty@example.test','Three','STUDENT','',true)");
        await client.query("ALTER TABLE users DROP CONSTRAINT users_role_check; ALTER TABLE organization_memberships DROP CONSTRAINT organization_memberships_status_check");
        await client.query("UPDATE users SET role='BROKEN_ROLE' WHERE id='dirty_u3'");
        await client.query("INSERT INTO organization_memberships(id,user_id,organization_id,role,status) VALUES ('dirty_mem','dirty_u3','dirty_b','STUDENT','BROKEN_STATUS')");
        await client.query("ALTER TABLE users ALTER COLUMN google_id TYPE VARCHAR(64)");
        await client.query("CREATE INDEX uq_users_normalized_email ON users(id)");
        const report = await runIdentityMigrationPreflight(client);
        assert.equal(report.ok, false);
        for (const name of ['duplicate_normalized_emails','duplicate_google_ids','empty_google_ids','noncanonical_google_ids','valid_user_roles','valid_membership_statuses','expected_column_definitions','expected_constraint_definitions','no_preexisting_003_object_drift']) {
          assert.equal(report.checks.find((check) => check.name === name)?.ok, false, name);
        }
        await client.query("BEGIN");
        await assert.rejects(() => client.query(fs.readFileSync("src/db/migrations/003_durable_identity.sql", "utf8")));
        await client.query("ROLLBACK");
        const column = await client.query("SELECT is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='users' AND column_name='organization_id'");
        assert.equal(column.rows[0].is_nullable, "NO");
        assert.equal((await client.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='oauth_states'")).rows[0].count, 0);
        const fk = await client.query("SELECT confdeltype FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) WHERE c.conrelid='users'::regclass AND c.contype='f' AND a.attname='organization_id'");
        assert.equal(fk.rows[0].confdeltype, "c");
      } finally {
        await client.query("RESET search_path").catch(() => {});
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
        client.release();
      }
    });

    it("supported migration runner applies all schema migrations atomically and repeat run is a no-op", async () => {
      const database = "rtiqa_identity_test_runner";
      await pool.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await pool.query(`CREATE DATABASE ${database}`);
      const url = new URL(connectionString!);
      url.pathname = `/${database}`;
      const previousDirect = process.env.DIRECT_DATABASE_URL;
      const previousFlag = process.env.RUN_MIGRATIONS;
      const previousMode = process.env.NODE_ENV;
      const previousCa = process.env.POSTGRES_CA_CERT;
      const previousSslMode = process.env.PGSSLMODE;
      // The disposable loopback PostgreSQL container is intentionally non-TLS.
      // Keep production TLS verification enabled everywhere outside this test.
      process.env.NODE_ENV = "test";
      delete process.env.POSTGRES_CA_CERT;
      delete process.env.PGSSLMODE;
      process.env.DIRECT_DATABASE_URL = url.toString();
      process.env.RUN_MIGRATIONS = "true";
      try {
        const { runMigrations } = await import("../src/db/migrate.ts");
        const first = await runMigrations();
        assert.equal(first.success, true, first.message);
        const expectedVersions = [
          "001_initial_schema",
          ...fs.readdirSync("src/db/migrations")
            .filter((file) => file.endsWith(".sql") && file !== "001_initial_schema.sql")
            .sort()
            .map((file) => file.slice(0, -4)),
        ];
        assert.deepEqual(first.appliedMigrations, expectedVersions);
        const second = await runMigrations();
        assert.equal(second.success, true, second.message);
        assert.deepEqual(second.appliedMigrations, []);
        const verification = new pg.Pool({ connectionString: url.toString() });
        try {
          const state = await verification.query(`
            SELECT
              (SELECT is_nullable='YES' FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='organization_id') AS nullable,
              EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) WHERE c.conrelid='users'::regclass AND a.attname='organization_id' AND c.confdeltype='n') AS set_null_fk,
              to_regclass('public.oauth_states') IS NOT NULL AS oauth_states
          `);
          assert.deepEqual(state.rows[0], { nullable: true, set_null_fk: true, oauth_states: true });
          const progressTable = await verification.query("SELECT to_regclass('public.personal_learning_progress') IS NOT NULL AS exists");
          assert.equal(progressTable.rows[0].exists, true);
          const eventsTable = await verification.query("SELECT to_regclass('public.personal_learning_events') IS NOT NULL AS exists");
          assert.equal(eventsTable.rows[0].exists, true);
          const interestTable = await verification.query("SELECT to_regclass('public.global_feature_interest') IS NOT NULL AS exists");
          assert.equal(interestTable.rows[0].exists, true);
          const interestRls = await verification.query(
            "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.global_feature_interest'::regclass",
          );
          assert.deepEqual(interestRls.rows[0], { relrowsecurity: true, relforcerowsecurity: true });

          // All role changes, inserted test records and grants roll back together.
          // This probes the exact runtime INSERT ... ON CONFLICT DO NOTHING
          // under a non-owner, non-BYPASSRLS role with no SELECT privilege.
          const rlsClient = await verification.connect();
          try {
            const role = `rtiqa_interest_probe_${process.pid}`;
            await rlsClient.query('BEGIN');
            await rlsClient.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
            await rlsClient.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
            await rlsClient.query(`GRANT INSERT ON TABLE public.global_feature_interest TO ${role}`);
            await rlsClient.query(`SET LOCAL ROLE ${role}`);
            const interest = { featureId: 'challenges', email: 'consented@example.test' };
            const insert = (sql: string, parameters: unknown[]) => rlsClient.query(sql, parameters);
            assert.equal(await saveFeatureInterest(interest, insert), 'CREATED');
            assert.equal(await saveFeatureInterest(interest, insert), 'ALREADY_REGISTERED');
            await rlsClient.query('SAVEPOINT denied_read');
            await assert.rejects(
              rlsClient.query('SELECT email FROM global_feature_interest'),
              (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === '42501',
            );
            await rlsClient.query('ROLLBACK TO SAVEPOINT denied_read');
          } finally {
            await rlsClient.query('ROLLBACK');
            rlsClient.release();
          }
        } finally {
          await verification.end();
        }
      } finally {
        if (previousDirect === undefined) delete process.env.DIRECT_DATABASE_URL;
        else process.env.DIRECT_DATABASE_URL = previousDirect;
        if (previousFlag === undefined) delete process.env.RUN_MIGRATIONS;
        else process.env.RUN_MIGRATIONS = previousFlag;
        if (previousMode === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousMode;
        if (previousCa === undefined) delete process.env.POSTGRES_CA_CERT;
        else process.env.POSTGRES_CA_CERT = previousCa;
        if (previousSslMode === undefined) delete process.env.PGSSLMODE;
        else process.env.PGSSLMODE = previousSslMode;

        // runMigrations() uses dedicated pg.Client connections. Give their
        // protocol shutdown a chance to settle before FORCE-dropping the
        // disposable database; otherwise PostgreSQL can terminate a client
        // while node-postgres is still consuming the final socket event.
        await new Promise((resolve) => setTimeout(resolve, 100));
        await pool.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      }
    });
  },
);
