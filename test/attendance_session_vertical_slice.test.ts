import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { createApp } from '../server.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Academic vertical slice: formal attendance session lifecycle', () => {
  let server: any;
  let baseUrl = '';
  let teacherToken = '';

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'test_secret_key_32_characters_long_rtiqa_2026';

    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const port = (server.address() as any).port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    const login = await fetch(`${baseUrl}/api/v1/auth/demo-switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persona: 'teacher', tenantSlug: 'horizon' }),
    });
    assert.strictEqual(login.status, 200);
    const loginData = await login.json();
    teacherToken = loginData.token;
    assert.ok(teacherToken);
  });

  after(async () => {
    if (server) {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await closePostgresPool();
  });

  it('opens a session, exposes the classroom roster, records roll-call, and completes the session', async () => {
    const date = '2026-10-11';
    const createRes = await fetch(`${baseUrl}/api/v1/attendance/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        classroomId: 'class_horizon_10a',
        courseId: 'crs_horizon_math_10a',
        date,
        periodNumber: 1,
        title: 'اختبار دورة التحضير المتكاملة',
        notes: 'جلسة اختبارية للتحقق من التدفق الأكاديمي',
      }),
    });

    assert.strictEqual(createRes.status, 201);
    const createData = await createRes.json();
    assert.strictEqual(createData.success, true);
    assert.strictEqual(createData.data.status, 'OPEN');
    assert.strictEqual(createData.data.classroomId, 'class_horizon_10a');
    assert.strictEqual(createData.data.courseId, 'crs_horizon_math_10a');
    assert.strictEqual(createData.data.notes, 'جلسة اختبارية للتحقق من التدفق الأكاديمي');
    const sessionId = createData.data.id as string;
    assert.ok(sessionId);

    const detailRes = await fetch(`${baseUrl}/api/v1/attendance/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.strictEqual(detailRes.status, 200);
    const detailData = await detailRes.json();
    assert.strictEqual(detailData.success, true);
    assert.strictEqual(detailData.data.session.id, sessionId);
    assert.ok(Array.isArray(detailData.data.roster));

    const roster = detailData.data.roster as Array<{ studentId: string; status: string }>;
    const omar = roster.find((student) => student.studentId === 'usr_horizon_s_omar');
    const noura = roster.find((student) => student.studentId === 'usr_horizon_s_noura');
    assert.ok(omar, 'Expected Omar in the seeded classroom roster');
    assert.ok(noura, 'Expected Noura in the seeded classroom roster');
    assert.strictEqual(omar.status, 'PENDING');
    assert.strictEqual(noura.status, 'PENDING');

    const rollCallRes = await fetch(`${baseUrl}/api/v1/attendance/sessions/${sessionId}/roll-call`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        records: roster.map(student => ({
          studentId: student.studentId,
          status: student.studentId === 'usr_horizon_s_noura' ? 'EXCUSED' : 'PRESENT',
          notes: student.studentId === 'usr_horizon_s_noura' ? 'عذر معتمد' : 'حاضر',
        })),
      }),
    });
    assert.strictEqual(rollCallRes.status, 200);
    const rollCallData = await rollCallRes.json();
    assert.strictEqual(rollCallData.success, true);
    assert.strictEqual(rollCallData.data.length, roster.length);

    const completedRes = await fetch(`${baseUrl}/api/v1/attendance/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.strictEqual(completedRes.status, 200);
    const completedData = await completedRes.json();
    assert.strictEqual(completedData.data.session.status, 'COMPLETED');

    const completedRoster = completedData.data.roster as Array<{ studentId: string; status: string; notes?: string }>;
    assert.strictEqual(completedRoster.find((student) => student.studentId === 'usr_horizon_s_omar')?.status, 'PRESENT');
    assert.strictEqual(completedRoster.find((student) => student.studentId === 'usr_horizon_s_noura')?.status, 'EXCUSED');

    const sessionsRes = await fetch(`${baseUrl}/api/v1/attendance/sessions?classroomId=class_horizon_10a&date=${date}`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.strictEqual(sessionsRes.status, 200);
    const sessionsData = await sessionsRes.json();
    const persistedSession = sessionsData.data.find((session: { id: string }) => session.id === sessionId);
    assert.ok(persistedSession, 'Completed attendance session must remain queryable');
    assert.strictEqual(persistedSession.status, 'COMPLETED');
    assert.strictEqual(persistedSession.presentCount, roster.length - 1);
    assert.strictEqual(persistedSession.excusedCount, 1);
  });
});
