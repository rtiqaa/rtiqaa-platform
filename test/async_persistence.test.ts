import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AttendanceSession } from '../server/platform/types.ts';

describe('Async Persistence Failure Safety', () => {
  let server: Server;
  let baseUrl: string;
  let adminTokenOrg1: string;

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const port = (server.address() as AddressInfo).port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    const resAdmin = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: 'admin', tenantSlug: 'horizon' }),
    });
    adminTokenOrg1 = (await resAdmin.json()).token;
  });

  after(() => {
    server.close();
  });

  it('safely rejects and skips memory update when PostgreSQL fails', async context => {
    // 1. Hook the DB persistence to simulate a failure
    // Now in MemoryAttendanceRepository
    const persistence = db['attendanceRepository'].constructor as unknown as {
      persistAttendanceSessionToPostgres: (session: AttendanceSession) => Promise<void>;
    };
    let persistCalled = false;
    let notifyStarted: (() => void) | undefined;
    let rejectPersistence: ((error: Error) => void) | undefined;
    const started = new Promise<void>(resolve => { notifyStarted = resolve; });
    context.mock.method(persistence, 'persistAttendanceSessionToPostgres', () => {
      persistCalled = true;
      return new Promise<void>((_resolve, reject) => {
        rejectPersistence = reject;
        notifyStarted?.();
      });
    });

    // 2. Call the API
    const response = fetch(`${baseUrl}/api/v1/attendance/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminTokenOrg1}`,
      },
      body: JSON.stringify({
        classroomId: 'class_horizon_10a',
        title: 'Async Failure Test Session',
      }),
    });

    await started;
    assert.ok(rejectPersistence);
    try {
      assert.ok(!db.getAttendanceSessions('org_horizon_001').some(session => session.title === 'Async Failure Test Session'),
        'Session must not be written to memory while persistence is still pending');
    } finally {
      rejectPersistence(new Error('SIMULATED_DB_ERROR'));
    }
    const res = await response;

    // 3. Verify the HTTP response is NOT 2xx
    assert.strictEqual(res.status, 500);
    const body = await res.json();
    assert.strictEqual(body.success, false);

    // 4. Verify memory does not contain the ghost session
    // We search the entire map for 'Async Failure Test Session'
    const allSessions = db.getAttendanceSessions('org_horizon_001');
    const ghost = allSessions.find(session => session.title === 'Async Failure Test Session');
    assert.ok(!ghost, 'Ghost session was saved to memory despite DB failure');
    assert.ok(persistCalled, 'Persistence method was not called');
  });
});
