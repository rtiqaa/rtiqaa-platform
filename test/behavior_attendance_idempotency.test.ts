import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Attendance and Behavior Concurrency and Idempotency Protections', () => {
  let server: Server | undefined;
  let baseUrl: string;

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'idempotency_resilience_test_secret_32_chars';
    const app = await createApp();

    await new Promise<void>((resolve) => {
      const runningServer = app.listen(0, '127.0.0.1', () => {
        const address = runningServer.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        baseUrl = `http://127.0.0.1:${port}/api/v1`;
        resolve();
      });
      server = runningServer;
    });
  });

  after(async () => {
    const activeServer = server;
    if (activeServer) {
      if (typeof activeServer.closeAllConnections === 'function') {
        activeServer.closeAllConnections();
      }
      await new Promise<void>((resolve, reject) => {
        activeServer.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    }
    await closePostgresPool();
  });

  beforeEach(() => {
    db.resetData();
  });

  const request = async (
    path: string,
    options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
  ) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, headers: res.headers };
  };

  const getAuthHeader = async (email: string, orgSlug = 'horizon') => {
    const loginRes = await request('/auth/login', {
      method: 'POST',
      body: { email, password: 'Password@2026', tenantSlug: orgSlug },
    });
    const token = loginRes.data?.token || loginRes.data?.data?.token;
    return {
      Authorization: `Bearer ${token}`,
      'x-tenant-slug': orgSlug,
    };
  };

  describe('1. Attendance Roll-Call Idempotency Replay', () => {
    test('Resubmitting completed roll-call idempotently returns records without 409 conflict', async () => {
      const headers = await getAuthHeader('teacher@horizon.edu.sa');

      // 1. Create open attendance session on a fresh date
      const sessionRes = await request('/attendance/sessions', {
        method: 'POST',
        headers,
        body: {
          classroomId: 'class_horizon_10a',
          courseId: 'crs_horizon_math_10a',
          date: '2026-11-25',
          periodNumber: 1,
        },
      });
      assert.equal(sessionRes.status, 201);
      assert.equal(sessionRes.data.success, true);
      const sessionId = sessionRes.data.data.id;

      // 2. Fetch session roster to obtain legitimate eligible students
      const detailRes = await request(`/attendance/sessions/${sessionId}`, { headers });
      assert.equal(detailRes.status, 200);
      const roster = detailRes.data.data.roster as Array<{ studentId: string }>;
      assert.ok(roster.length > 0);

      const rollCallRecords = roster.map((item, idx) => ({
        studentId: item.studentId,
        status: idx === 0 ? 'PRESENT' : 'ABSENT',
        notes: idx === 0 ? 'حاضر' : 'غياب بعذر',
      }));

      // 3. Complete roll-call for the first time
      const firstSave = await request(`/attendance/sessions/${sessionId}/roll-call`, {
        method: 'POST',
        headers,
        body: { records: rollCallRecords },
      });
      assert.equal(firstSave.status, 200);
      assert.equal(firstSave.data.success, true);
      assert.equal(firstSave.data.data.length, roster.length);

      // 4. Re-submit identical roll-call (simulating network retry/lost response)
      const secondSave = await request(`/attendance/sessions/${sessionId}/roll-call`, {
        method: 'POST',
        headers,
        body: { records: rollCallRecords },
      });
      assert.equal(secondSave.status, 200);
      assert.equal(secondSave.data.success, true);
      assert.equal(secondSave.data.data.length, roster.length);

      // 5. Submitting conflicting/different data on completed session must reject with 409
      const conflictingRecords = roster.map((item) => ({
        studentId: item.studentId,
        status: 'LATE',
        notes: 'تعديل غير مسموح',
      }));
      const conflictRes = await request(`/attendance/sessions/${sessionId}/roll-call`, {
        method: 'POST',
        headers,
        body: { records: conflictingRecords },
      });
      assert.equal(conflictRes.status, 409);
      assert.equal(conflictRes.data.error, 'SESSION_NOT_OPEN');
    });
  });

  describe('2. Student Behavior Duplicate and Concurrency Protection', () => {
    test('Rapid consecutive submissions of identical incident return same record and prevent point duplication', async () => {
      const headers = await getAuthHeader('admin@horizon.edu.sa');
      const studentId = 'usr_horizon_s_omar';

      const payload = {
        type: 'MERIT',
        title: 'مشاركة متميزة في مسابقة الرياضيات',
        description: 'حل المسائل المعقدة بدقة متناهية وسرعة فائقة',
        points: 5,
        incidentDate: '2026-11-08',
      };

      // 1. First submission
      const res1 = await request(`/students/${studentId}/behavior`, {
        method: 'POST',
        headers,
        body: payload,
      });
      assert.equal(res1.status, 201);
      assert.equal(res1.data.success, true);
      const record1Id = res1.data.data.id;
      assert.ok(record1Id);

      // 2. Rapid duplicate submission (simulating double-click or network retry)
      const res2 = await request(`/students/${studentId}/behavior`, {
        method: 'POST',
        headers,
        body: payload,
      });
      assert.equal(res2.status, 201);
      assert.equal(res2.data.success, true);
      assert.equal(res2.data.data.id, record1Id, 'Duplicate submission must return the existing record ID');

      // 3. Verify student behavior records count has not duplicated
      const behaviorListRes = await request(`/students/${studentId}/behavior`, { headers });
      assert.equal(behaviorListRes.status, 200);
      const records = behaviorListRes.data.data as Array<{ id: string; title: string; points: number }>;
      assert.ok(Array.isArray(records));
      const matchingRecords = records.filter(r => r.title === payload.title);
      assert.equal(matchingRecords.length, 1, 'Duplicate incident must not produce a second record');
      assert.equal(matchingRecords[0].points, 5);

      // 4. Distinct incident with different title creates a separate record normally
      const res3 = await request(`/students/${studentId}/behavior`, {
        method: 'POST',
        headers,
        body: {
          ...payload,
          title: 'مساعدة زميل في الفصل',
          points: 3,
        },
      });
      assert.equal(res3.status, 201);
      assert.notEqual(res3.data.data.id, record1Id);

      // 5. Same title/date but different content is a distinct incident, not a replay.
      const changedDescription = await request(`/students/${studentId}/behavior`, {
        method: 'POST', headers,
        body: { ...payload, description: 'مساهمة ثانية منفصلة بنفس العنوان والتاريخ' },
      });
      assert.equal(changedDescription.status, 201);
      assert.notEqual(changedDescription.data.data.id, record1Id);

      const changedPoints = await request(`/students/${studentId}/behavior`, {
        method: 'POST', headers,
        body: { ...payload, points: 7 },
      });
      assert.equal(changedPoints.status, 201);
      assert.notEqual(changedPoints.data.data.id, record1Id);
      assert.notEqual(changedPoints.data.data.id, changedDescription.data.data.id);

      // 6. Total count of matching distinct records
      const updatedList = await request(`/students/${studentId}/behavior`, { headers });
      const updatedRecords = updatedList.data.data as Array<{ id: string }>;
      assert.ok(updatedRecords.length >= 4);
    });
  });
});
