import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Server } from 'node:http';
import express from 'express';
import { db } from '../server/platform/db.ts';
import { platformApiRouter } from '../server/platform/index.ts';

test('public health fails closed without exposing database exception details', async () => {
  const original = db.getEngineStatus;
  let server: Server | undefined;
  const secret = 'postgres://privileged-user:secret-pass@internal-db.invalid/rtiqa';
  try {
    db.getEngineStatus = async () => { throw new Error(`connection failed: ${secret}`); };
    const app = express();
    app.use('/api/v1', platformApiRouter);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server?.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/health`);
    const body = await response.text();
    assert.equal(response.status, 500);
    assert.deepEqual(JSON.parse(body), { status: 'error', error: 'HEALTH_STATUS_UNAVAILABLE' });
    assert.doesNotMatch(body, /privileged-user|secret-pass|internal-db|postgres:\/\//i);
  } finally {
    db.getEngineStatus = original;
    server?.closeAllConnections();
    if (server) {
      await new Promise<void>((resolve, reject) => server?.close(error => error ? reject(error) : resolve()));
    }
  }
});
