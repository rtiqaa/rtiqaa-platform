import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { checkPostgresConnection, closePostgresPool, getPostgresPool } from '../src/db/postgres.ts';

const managed = [
  'NODE_ENV',
  'DATABASE_URL',
  'POSTGRES_URL',
  'PGHOST',
  'PGDATABASE',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGSSLMODE',
  'POSTGRES_CA_CERT',
  'PGMAX_POOL',
] as const;

const original = Object.fromEntries(managed.map(key => [key, process.env[key]]));

const unsetEnvironment = (key: (typeof managed)[number]) => {
  Reflect.deleteProperty(process.env, key);
};

const restoreEnvironment = () => {
  for (const key of managed) {
    const value = original[key];
    if (value === undefined) unsetEnvironment(key);
    else process.env[key] = value;
  }
};

const reset = async () => {
  await closePostgresPool();
  restoreEnvironment();
};

afterEach(reset);

const configureBase = (environment: 'production' | 'development' = 'production') => {
  for (const key of managed) unsetEnvironment(key);
  process.env.NODE_ENV = environment;
  process.env.DATABASE_URL = 'postgresql://fixture:fixture@db.example.test:5432/rtiqa';
  process.env.PGSSLMODE = 'require';
};

describe('runtime PostgreSQL TLS security contract', () => {
  it('uses Vercel Supabase POSTGRES_URL when DATABASE_URL is absent and preserves verified TLS', () => {
    configureBase();
    unsetEnvironment('DATABASE_URL');
    process.env.POSTGRES_URL = 'postgresql://postgres.project:fixture@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=require&workaround=supabase-pooler.vercel';
    process.env.POSTGRES_CA_CERT = '-----BEGIN CERTIFICATE-----\\nfixture-ca\\n-----END CERTIFICATE-----';

    const pool = getPostgresPool();
    assert.ok(pool);
    const connectionString = pool.options.connectionString;
    assert.ok(connectionString);
    const url = new URL(connectionString);
    assert.equal(url.hostname, 'aws-0-region.pooler.supabase.com');
    assert.equal(url.port, '6543');
    assert.equal(url.searchParams.get('workaround'), 'supabase-pooler.vercel');
    assert.equal(url.searchParams.has('sslmode'), false);
    assert.deepEqual(new pg.Client(pool.options).ssl, {
      ca: '-----BEGIN CERTIFICATE-----\nfixture-ca\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
  });

  it('prefers explicit DATABASE_URL over integration POSTGRES_URL', () => {
    configureBase();
    process.env.POSTGRES_URL = 'postgresql://integration:fixture@pooler.example.test:6543/postgres';

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.equal(new URL(pool.options.connectionString as string).hostname, 'db.example.test');
  });

  it('uses the configured CA and enables certificate verification', () => {
    configureBase();
    process.env.POSTGRES_CA_CERT = '-----BEGIN CERTIFICATE-----\\nfixture-ca\\n-----END CERTIFICATE-----';

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.deepEqual(pool.options.ssl, {
      ca: '-----BEGIN CERTIFICATE-----\nfixture-ca\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
  });

  it('uses Node default trust in production when no custom CA or TLS flag is configured', () => {
    configureBase();
    unsetEnvironment('PGSSLMODE');

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.deepEqual(pool.options.ssl, { rejectUnauthorized: true });
    assert.equal(Object.hasOwn(pool.options.ssl, 'ca'), false);
  });

  it('forces verified TLS in production even without an explicit TLS flag', () => {
    configureBase();
    unsetEnvironment('PGSSLMODE');
    process.env.POSTGRES_CA_CERT = '-----BEGIN CERTIFICATE-----\\nfixture-ca\\n-----END CERTIFICATE-----';

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.deepEqual(pool.options.ssl, {
      ca: '-----BEGIN CERTIFICATE-----\nfixture-ca\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
  });

  it('never configures the runtime pool to accept an untrusted certificate', () => {
    configureBase();
    process.env.POSTGRES_CA_CERT = '-----BEGIN CERTIFICATE-----\\nfixture-ca\\n-----END CERTIFICATE-----';

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.notEqual(typeof pool.options.ssl === 'object' && pool.options.ssl?.rejectUnauthorized, false);
  });

  it('prevents DATABASE_URL sslmode=require from overriding the verified TLS object', () => {
    configureBase();
    process.env.DATABASE_URL = 'postgresql://fixture:fixture@db.example.test:5432/rtiqa?sslmode=require';
    unsetEnvironment('PGSSLMODE');
    process.env.POSTGRES_CA_CERT = '-----BEGIN CERTIFICATE-----\\nfixture-ca\\n-----END CERTIFICATE-----';

    const pool = getPostgresPool();
    assert.ok(pool);
    const connectionString = pool.options.connectionString;
    assert.ok(connectionString);
    assert.equal(new URL(connectionString).searchParams.has('sslmode'), false);
    assert.deepEqual(pool.options.ssl, {
      ca: '-----BEGIN CERTIFICATE-----\nfixture-ca\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
  });

  for (const mode of ['disable', 'require', 'no-verify']) {
    it(`keeps default trust and verified TLS when DATABASE_URL requests ${mode}`, () => {
      configureBase();
      process.env.PGSSLMODE = 'disable';
      process.env.DATABASE_URL += `?sslmode=${mode}`;

      const pool = getPostgresPool();
      assert.ok(pool);
      assert.deepEqual(pool.options.ssl, { rejectUnauthorized: true });
      assert.equal(new URL(pool.options.connectionString as string).searchParams.has('sslmode'), false);
    });
  }

  for (const customCa of [undefined, 'fixture-ca']) {
    for (const query of [
      'ssl=0',
      'ssl=false',
      'ssl=no-verify',
      'ssl=true',
      'sslnegotiation=direct',
      'uselibpqcompat=true&sslmode=require',
      'sslcert=/missing/cert&sslkey=/missing/key&sslrootcert=/missing/root',
      '%73sl=0&ssl=1&sslmode=disable&SSLMODE=no-verify',
    ]) {
      it(`keeps actual Client TLS authoritative for ${query} with ${customCa ? 'custom' : 'default'} trust`, () => {
        configureBase();
        process.env.PGSSLMODE = 'disable';
        if (customCa) process.env.POSTGRES_CA_CERT = customCa;
        process.env.DATABASE_URL += `?application_name=tls-regression&${query}`;
        const originalUrl = process.env.DATABASE_URL;

        const pool = getPostgresPool();
        assert.ok(pool);
        const client = new pg.Client(pool.options);
        assert.deepEqual(client.ssl, {
          ...(customCa ? { ca: customCa } : {}),
          rejectUnauthorized: true,
        });
        const url = new URL(pool.options.connectionString as string);
        assert.deepEqual([...url.searchParams], [['application_name', 'tls-regression']]);
        assert.equal(process.env.DATABASE_URL, originalUrl);
      });
    }
  }

  it('does not require a production CA for isolated development PostgreSQL', () => {
    configureBase('development');

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.equal(typeof pool.options.ssl, 'undefined');
  });

  it('keeps verified TLS when configured with individual PG variables', () => {
    configureBase();
    unsetEnvironment('DATABASE_URL');
    process.env.PGHOST = 'db.example.test';
    process.env.PGDATABASE = 'rtiqa';
    process.env.PGPORT = '6543';

    const pool = getPostgresPool();
    assert.ok(pool);
    assert.equal(pool.options.host, 'db.example.test');
    assert.equal(pool.options.database, 'rtiqa');
    assert.equal(pool.options.port, 6543);
    assert.deepEqual(new pg.Client(pool.options).ssl, { rejectUnauthorized: true });
    assert.equal(getPostgresPool(), pool);
  });

  it('caches missing configuration until an explicit reset allows initialization', async () => {
    configureBase();
    unsetEnvironment('DATABASE_URL');
    assert.equal(getPostgresPool(), null);
    process.env.DATABASE_URL = 'postgresql://fixture:fixture@db.example.test/rtiqa';
    assert.equal(getPostgresPool(), null);

    await closePostgresPool();
    const pool = getPostgresPool();
    assert.ok(pool);
    assert.deepEqual(pool.options.ssl, { rejectUnauthorized: true });
  });

  it('reports DATABASE_URL_INVALID without exposing the malformed secret', async () => {
    configureBase();
    process.env.DATABASE_URL = 'invalid connection URL with super-secret-value';
    assert.equal(getPostgresPool(), null);

    const status = await checkPostgresConnection();
    assert.equal(status.diagnosticCode, 'DATABASE_URL_INVALID');
    assert.equal(status.error, 'DATABASE_URL_INVALID');
    assert.equal(JSON.stringify(status).includes('super-secret-value'), false);
  });

  it('reports POOL_CONFIG_INVALID without exposing configuration values', async () => {
    configureBase();
    process.env.PGMAX_POOL = '0';
    assert.equal(getPostgresPool(), null);

    const status = await checkPostgresConnection();
    assert.equal(status.diagnosticCode, 'POOL_CONFIG_INVALID');
    assert.equal(status.error, 'POOL_CONFIG_INVALID');
    assert.equal(JSON.stringify(status).includes('PGMAX_POOL must be'), false);
  });
});
