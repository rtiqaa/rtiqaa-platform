import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';
import { it } from 'node:test';
import { createPostgresTlsFixture } from './helpers/postgresTls.ts';

it('refuses a non-loopback PostgreSQL target before creating the TLS fixture', async () => {
  await assert.rejects(
    createPostgresTlsFixture('postgresql://fixture:fixture@db.example.test/rtiqa_identity_test'),
    /TLS fixture requires loopback PostgreSQL/,
  );
});

it('isolated PostgreSQL TLS transport requires trust and a matching server identity', { timeout: 10000 }, async () => {
  const connections = new Set<net.Socket>();
  const backend = net.createServer(socket => {
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.pipe(socket);
  });
  await new Promise<void>(resolve => backend.listen(0, '127.0.0.1', resolve));
  try {
    const address = backend.address();
    assert.ok(address && typeof address !== 'string');
    const fixture = await createPostgresTlsFixture(`postgresql://fixture:fixture@127.0.0.1:${address.port}/rtiqa_identity_test`);
    const connect = async (ca?: string, servername = 'localhost') => {
      const socket = net.connect(Number(new URL(fixture.connectionString).port), '127.0.0.1');
      await once(socket, 'connect');
      socket.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]));
      const [reply] = await once(socket, 'data');
      assert.equal(reply.toString(), 'S');
      const secure = tls.connect({ socket, ca, servername, rejectUnauthorized: true });
      try {
        await once(secure, 'secureConnect');
        return secure;
      } catch (error) {
        socket.destroy();
        secure.destroy();
        throw error;
      }
    };
    try {
      const trusted = await connect(fixture.ca);
      try {
        assert.equal(trusted.authorized, true);
        const response = once(trusted, 'data');
        trusted.write('verified TLS roundtrip');
        assert.equal((await response)[0].toString(), 'verified TLS roundtrip');
      } finally { trusted.destroy(); }
      await assert.rejects(connect(), (error: unknown) => error instanceof Error && 'code' in error && error.code === 'DEPTH_ZERO_SELF_SIGNED_CERT');
      await assert.rejects(connect(fixture.ca, 'wrong.example.test'), (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ERR_TLS_CERT_ALTNAME_INVALID');
    } finally {
      await fixture.close();
    }
  } finally {
    for (const socket of connections) socket.destroy();
    await new Promise<void>(resolve => backend.close(() => resolve()));
  }
});
