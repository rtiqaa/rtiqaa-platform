import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { resolveOpenSslBinary } from './postgresTls.ts';

// Synthetic one-day certificates only; never loads credentials or a real CA.
export function certificateFixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rtiqa-attendance-tls-'));
  fs.chmodSync(directory, 0o700);
  const openssl = (args: string[]) => execFileSync(resolveOpenSslBinary(), args, { cwd: directory, stdio: 'ignore' });
  try {
    for (const name of ['root', 'unrelated']) {
      openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1', '-subj', `/CN=Synthetic ${name} CA`,
        '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', `${name}.key`, '-out', `${name}.pem`]);
    }
    openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', 'leaf.key', '-out', 'leaf.csr']);
    fs.writeFileSync(path.join(directory, 'leaf.ext'), 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment\nbasicConstraints=CA:FALSE\n');
    openssl(['x509', '-req', '-in', 'leaf.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial', '-days', '1', '-sha256', '-extfile', 'leaf.ext', '-out', 'leaf.pem']);
    for (const name of ['root.key', 'unrelated.key', 'leaf.key']) fs.chmodSync(path.join(directory, name), 0o600);
    return {
      directory,
      ca: fs.readFileSync(path.join(directory, 'root.pem'), 'utf8'),
      dispose: () => fs.rmSync(directory, { recursive: true, force: true }),
    };
  } catch {
    fs.rmSync(directory, { recursive: true, force: true });
    throw new Error('Synthetic TLS certificate fixture generation failed.');
  }
}

export async function postgresTlsFixture(directory: string, upstream?: { host: string; port: number }) {
  if (upstream && !['127.0.0.1', 'localhost'].includes(upstream.host)) throw new Error('TLS test proxy requires a loopback upstream.');
  const sockets = new Set<net.Socket>();
  let connections = 0;
  const context = tls.createSecureContext({
    key: fs.readFileSync(path.join(directory, 'leaf.key')),
    cert: Buffer.concat([fs.readFileSync(path.join(directory, 'leaf.pem')), fs.readFileSync(path.join(directory, 'root.pem'))]),
  });
  const server = net.createServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.once('data', request => {
      if (request.length !== 8 || request.readInt32BE(4) !== 80877103) { socket.destroy(); return; }
      socket.write('S');
      const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: context });
      sockets.add(secure);
      secure.on('close', () => sockets.delete(secure));
      secure.on('error', () => {});
      secure.once('data', startup => {
        if (upstream) {
          // For the existing disposable-PG integration test, terminate verified
          // synthetic TLS and relay only to its guarded loopback database.
          const target = net.createConnection(upstream);
          sockets.add(target);
          target.on('error', () => secure.destroy());
          target.on('close', () => { sockets.delete(target); secure.destroy(); });
          secure.on('close', () => target.destroy());
          target.once('connect', () => {
            target.write(startup);
            secure.pipe(target);
            target.pipe(secure);
          });
          return;
        }
        // PostgreSQL startup response only. No SQL is implemented or executed.
        secure.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]));
        secure.on('data', () => secure.end());
      });
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    connections: () => connections,
    dispose: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
