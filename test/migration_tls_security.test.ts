import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createMigrationClientConfig } from '../src/db/migrate.ts';

describe('Migration runner TLS security', () => {
  it('enforces authenticated TLS in production and ignores URL TLS override modes', () => {
    for (const requested of ['disable', 'require', 'no-verify', 'verify-full']) {
      const config = createMigrationClientConfig(
        `postgresql://fixture:secret@db.example.test:5432/rtiqa?application_name=migration-test&sslmode=${requested}&ssl=0`,
        { NODE_ENV: 'production', PGSSLMODE: 'disable' },
      );
      const client = new pg.Client(config);
      assert.deepEqual(client.ssl, { rejectUnauthorized: true });
      const connectionString = config.connectionString;
      assert.ok(connectionString);
      const url = new URL(connectionString);
      assert.equal(url.searchParams.get('application_name'), 'migration-test');
      assert.equal(url.searchParams.has('sslmode'), false);
      assert.equal(url.searchParams.has('ssl'), false);
    }
  });

  it('enforces verified TLS with explicit require in non-production and normalizes the CA', () => {
    const ca = '-----BEGIN CERTIFICATE-----\\nfixture-ca\\n-----END CERTIFICATE-----';
    const config = createMigrationClientConfig(
      'postgresql://fixture:secret@db.example.test:5432/rtiqa?sslmode=require&uselibpqcompat=true',
      { NODE_ENV: 'test', POSTGRES_CA_CERT: ca },
    );
    const client = new pg.Client(config);
    assert.deepEqual(client.ssl, {
      ca: '-----BEGIN CERTIFICATE-----\nfixture-ca\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
    const connectionString = config.connectionString;
    assert.ok(connectionString);
    assert.equal(new URL(connectionString).searchParams.has('uselibpqcompat'), false);
  });

  it('enforces TLS when any case-insensitive duplicate URL flag requests verification', () => {
    const config = createMigrationClientConfig(
      'postgresql://fixture:secret@db.example.test:5432/rtiqa?sslmode=disable&SSLMODE=verify-full&ssl=0',
      { NODE_ENV: 'test' },
    );
    assert.deepEqual(new pg.Client(config).ssl, { rejectUnauthorized: true });
    const connectionString = config.connectionString;
    assert.ok(connectionString);
    const search = new URL(connectionString).searchParams;
    assert.equal([...search].length, 0);
  });

  it('enforces verified TLS for production with no explicit flag and in explicit SSL mode', () => {
    const url = 'postgresql://fixture:secret@db.example.test:5432/rtiqa';
    assert.deepEqual(new pg.Client(createMigrationClientConfig(url, { NODE_ENV: 'production' })).ssl, { rejectUnauthorized: true });
    assert.deepEqual(new pg.Client(createMigrationClientConfig(url, { NODE_ENV: 'test', PGSSLMODE: 'require' })).ssl, { rejectUnauthorized: true });
  });

  it('keeps non-TLS localhost isolated PostgreSQL tests working without production secrets', () => {
    const config = createMigrationClientConfig('postgresql://fixture:secret@localhost:5432/rtiqa_test', {
      NODE_ENV: 'test',
    });
    assert.equal(typeof config.ssl, 'undefined');
  });
});
