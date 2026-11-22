import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { safeAttendancePreflightDiagnostic } from '../scripts/attendance-preflight-tls.ts';
import { certificateFixture, postgresTlsFixture } from './helpers/attendanceTlsFixture.ts';

const execute = promisify(execFile);
const credentials = 'fixture-credential-do-not-log';

describe('Attendance preflight TLS verification with local PostgreSQL protocol', () => {
  let certificates: ReturnType<typeof certificateFixture>;
  let server: Awaited<ReturnType<typeof postgresTlsFixture>>;
  let worker: string;
  before(async () => {
    certificates = certificateFixture();
    fs.writeFileSync(path.join(certificates.directory, 'root-crlf.pem'), certificates.ca.replace(/\r?\n/g, '\r\n'));
    fs.writeFileSync(path.join(certificates.directory, 'bundle.pem'), `${certificates.ca}\n${fs.readFileSync(path.join(certificates.directory, 'unrelated.pem'), 'utf8')}`);
    server = await postgresTlsFixture(certificates.directory);
    worker = path.join(certificates.directory, 'worker.mts');
    const helper = path.resolve('scripts/attendance-preflight-tls.ts');
    fs.writeFileSync(worker, `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAttendancePreflightClient, safeAttendancePreflightDiagnostic } from ${JSON.stringify(pathToFileURL(helper).href)};
let client;
try {
  if (process.env.LATE_CA_FILE) process.env.NODE_EXTRA_CA_CERTS = process.env.LATE_CA_FILE;
  client = createAttendancePreflightClient(process.env.DIRECT_DATABASE_URL);
  const expectedCa = readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8').match(/-----BEGIN CERTIFICATE-----[\\s\\S]*?-----END CERTIFICATE-----/g);
  assert.equal(typeof client.ssl, 'object');
  assert.equal(client.ssl.rejectUnauthorized, true);
  assert.deepEqual(client.ssl.ca, expectedCa);
  assert.equal(client.ssl.checkServerIdentity, undefined);
  await client.connect();
  console.log(JSON.stringify({ ok: true }));
} catch (error) { console.log(JSON.stringify({ ok: false, ...safeAttendancePreflightDiagnostic(error) })); }
finally { await client?.end().catch(() => {}); }
`);
  });
  after(async () => { await server?.dispose(); certificates?.dispose(); });

  async function run(ca = 'root.pem', host = 'localhost', query = '', extra: Record<string, string> = {}) {
    const result = await execute(process.execPath, ['node_modules/tsx/dist/cli.mjs', worker], {
      env: {
        PATH: process.env.PATH!,
        DIRECT_DATABASE_URL: `postgresql://fixture:${credentials}@${host}:${server.port}/fixture${query}`,
        ...(ca ? { NODE_EXTRA_CA_CERTS: path.join(certificates.directory, ca) } : {}),
        ...extra,
      }, timeout: 15000,
    });
    const output = `${result.stdout}${result.stderr}`;
    assert.ok(!output.includes(credentials));
    assert.ok(!output.includes(certificates.ca.trim()));
    assert.doesNotMatch(output, /BEGIN CERTIFICATE|BEGIN PRIVATE KEY|postgresql:\/\//);
    return JSON.parse(result.stdout.trim());
  }

  it('connects using the official configuration with a trusted synthetic CA', async () => {
    assert.deepEqual(await run(), { ok: true });
  });
  it('accepts multiline PEM with both ordinary LF and CRLF line breaks', async () => {
    for (const name of ['root.pem', 'root-crlf.pem']) {
      assert.deepEqual(await run(name), { ok: true });
    }
  });
  it('uses the exact supplied CA bundle while retaining hostname verification', async () => {
    assert.deepEqual(await run('bundle.pem'), { ok: true });
    assert.equal((await run('bundle.pem', '127.0.0.1')).code, 'ERR_TLS_CERT_ALTNAME_INVALID');
  });
  it('supports the existing isolated integration test through a verified loopback TLS proxy', async () => {
    let startups = 0;
    const backend = net.createServer(socket => {
      socket.on('error', () => {});
      socket.once('data', () => {
        startups++;
        socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]));
        socket.on('data', () => socket.end());
      });
    });
    await new Promise<void>(resolve => backend.listen(0, '127.0.0.1', resolve));
    let proxy: Awaited<ReturnType<typeof postgresTlsFixture>> | undefined;
    try {
      proxy = await postgresTlsFixture(certificates.directory, { host: '127.0.0.1', port: (backend.address() as net.AddressInfo).port });
      assert.deepEqual(await run('root.pem', 'localhost', '', {
        DIRECT_DATABASE_URL: `postgresql://fixture:${credentials}@localhost:${proxy.port}/fixture`,
      }), { ok: true });
      assert.equal(startups, 1);
    } finally {
      await proxy?.dispose();
      await new Promise<void>(resolve => backend.close(() => resolve()));
    }
  });
  it('rejects an unrelated CA while keeping certificate verification enabled', async () => {
    assert.equal((await run('unrelated.pem')).code, 'SELF_SIGNED_CERT_IN_CHAIN');
  });
  it('rejects a hostname mismatch with a trusted CA', async () => {
    assert.equal((await run('root.pem', '127.0.0.1')).code, 'ERR_TLS_CERT_ALTNAME_INVALID');
  });
  it('fails closed without a startup CA before opening a connection', async () => {
    const count = server.connections();
    assert.equal((await run('')).code, 'ATTENDANCE_TLS_CONFIGURATION_INVALID');
    assert.equal(server.connections(), count);
  });
  it('rejects non-CA certificates before opening a connection', async () => {
    const count = server.connections();
    assert.equal((await run('leaf.pem')).code, 'ATTENDANCE_TLS_CONFIGURATION_INVALID');
    assert.equal(server.connections(), count);
  });
  it('rejects CA configuration changed after Node startup', async () => {
    const count = server.connections();
    assert.equal((await run('root.pem', 'localhost', '', {
      LATE_CA_FILE: path.join(certificates.directory, 'unrelated.pem'),
    })).code, 'ATTENDANCE_TLS_CONFIGURATION_INVALID');
    assert.equal(server.connections(), count);
  });
  it('retains the exact CA and verification with accepted URL SSL modes', async () => {
    for (const query of ['?sslmode=require', '?sslmode=verify-full', '?ssl=true', '?ssl=1']) {
      assert.deepEqual(await run('root.pem', 'localhost', query), { ok: true });
      assert.equal((await run('unrelated.pem', 'localhost', query)).code, 'SELF_SIGNED_CERT_IN_CHAIN');
      assert.equal((await run('root.pem', '127.0.0.1', query)).code, 'ERR_TLS_CERT_ALTNAME_INVALID');
    }
  });
  it('rejects insecure or overriding URL TLS settings before opening a connection', async () => {
    const count = server.connections();
    for (const query of ['?sslmode=disable', '?sslmode=no-verify', '?sslmode=verify-ca', '?ssl=0', '?ssl=no-verify', '?sslrootcert=secret-path', '?sslkey=secret-path', '?sslcert=secret-path', '?sslnegotiation=direct', '?uselibpqcompat=true&sslmode=require', '?sslmode=require&sslmode=no-verify', '?ssl=1&ssl=0']) {
      assert.equal((await run('root.pem', 'localhost', query)).code, 'ATTENDANCE_TLS_CONFIGURATION_INVALID', query);
    }
    assert.equal(server.connections(), count);
  });
  it('rejects attempts to override TLS policy through Node environment', async () => {
    const count = server.connections();
    assert.equal((await run('root.pem', 'localhost', '', { NODE_TLS_REJECT_UNAUTHORIZED: '1' })).code, 'ATTENDANCE_TLS_CONFIGURATION_INVALID');
    assert.equal(server.connections(), count);
  });
  it('does not log parser errors containing credentials', async () => {
    const result = await run('root.pem', 'localhost', '', { DIRECT_DATABASE_URL: `invalid-${credentials}` });
    assert.equal(result.code, 'ATTENDANCE_TLS_CONFIGURATION_INVALID');
  });
  it('the actual CLI fails safely without a CA or with invalid credentials syntax', async () => {
    const count = server.connections();
    for (const withCa of [false, true]) {
      let result;
      try {
        result = await execute(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/preflight-attendance-integrity.ts'], {
          env: {
            PATH: process.env.PATH!,
            DIRECT_DATABASE_URL: withCa ? `invalid-${credentials}` : `postgresql://fixture:${credentials}@localhost:${server.port}/fixture`,
            ...(withCa ? { NODE_EXTRA_CA_CERTS: path.join(certificates.directory, 'root.pem') } : {}),
          }, timeout: 15000,
        });
        assert.fail('CLI must reject invalid TLS configuration');
      } catch (error) {
        const failure = error as Error & { code: number; stdout: string; stderr: string };
        assert.equal(failure.code, 1);
        assert.equal(failure.stdout, '');
        assert.match(failure.stderr, /ATTENDANCE_TLS_CONFIGURATION_INVALID/);
        assert.ok(!failure.stderr.includes(credentials));
        assert.doesNotMatch(failure.stderr, /BEGIN CERTIFICATE|postgresql:\/\//);
      }
    }
    assert.equal(server.connections(), count);
  });
  it('does not log arbitrary driver error messages, names, codes or certificates', () => {
    for (const code of [credentials, 'TOKEN']) {
      const error = Object.assign(new Error(`${credentials}\n${certificates.ca}`), { name: credentials, code });
      assert.deepEqual(safeAttendancePreflightDiagnostic(error), {
        name: 'Error', message: 'PostgreSQL connection or read-only attendance integrity check failed.', code: 'ATTENDANCE_PREFLIGHT_FAILED',
      });
    }
  });
});
