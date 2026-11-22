import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import tls from 'node:tls';

export const resolveOpenSslBinary = (): string => {
  if (process.platform === 'win32') {
    const check = spawnSync('openssl', ['version'], { stdio: 'ignore' });
    if (check.status === 0) return 'openssl';
    const gitOpenSsl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
    if (existsSync(gitOpenSsl)) return gitOpenSsl;
    const gitX86OpenSsl = 'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe';
    if (existsSync(gitX86OpenSsl)) return gitX86OpenSsl;
  }
  return 'openssl';
};

const readLoopbackTarget = (databaseUrl: string) => {
  const upstream = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost'].includes(upstream.hostname)) {
    throw new Error('TLS fixture requires loopback PostgreSQL');
  }
  return {
    upstream,
    backendHost: upstream.hostname,
    backendPort: Number(upstream.port || 5432),
  };
};

// Test-only TLS termination for the disposable, plaintext loopback PostgreSQL.
// Clients must trust this fixture's real, ephemeral certificate explicitly.
export const createPostgresTlsFixture = async (databaseUrl: string) => {
  const { upstream, backendHost, backendPort } = readLoopbackTarget(databaseUrl);
  const directory = mkdtempSync(join(tmpdir(), 'rtiqa-postgres-tls-'));
  let key: Buffer;
  let ca: string;
  try {
    const opensslBin = resolveOpenSslBinary();
    execFileSync(opensslBin, [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
      '-keyout', join(directory, 'key.pem'), '-out', join(directory, 'cert.pem'),
    ], { stdio: 'ignore' });
    ca = readFileSync(join(directory, 'cert.pem'), 'utf8');
    key = readFileSync(join(directory, 'key.pem'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const sockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };
  const tlsServer = tls.createServer({ key, cert: ca }, secure => {
    track(secure);
    const backend = track(net.connect(backendPort, backendHost));
    secure.on('error', () => secure.destroy());
    backend.on('error', () => secure.destroy());
    secure.once('close', () => backend.destroy());
    backend.once('close', () => secure.destroy());
    secure.pipe(backend).pipe(secure);
  });
  tlsServer.on('tlsClientError', (_error, socket) => socket.destroy());
  const server = net.createServer(socket => {
    track(socket);
    socket.on('error', () => socket.destroy());
    // PostgreSQL negotiates TLS before sending its startup/authentication packet.
    let request = Buffer.alloc(0);
    const negotiate = (chunk: Buffer) => {
      request = Buffer.concat([request, chunk]);
      if (request.length < 8) return;
      socket.off('data', negotiate);
      if (!request.equals(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]))) {
        socket.destroy();
        return;
      }
      socket.write('S');
      tlsServer.emit('connection', socket);
    };
    socket.on('data', negotiate);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('TLS fixture did not start');
  upstream.hostname = '127.0.0.1';
  upstream.port = String(address.port);
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) upstream.searchParams.delete(key);
  return {
    connectionString: upstream.toString(),
    ca,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
};
