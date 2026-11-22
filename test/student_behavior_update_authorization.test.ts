import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

const setup = async (t: Parameters<typeof createStudentJourneyEnvironment>[0]) => {
  const env = await createStudentJourneyEnvironment(t);
  await env.database.query(`INSERT INTO student_behavior_records
    (id,organization_id,student_id,type,title,description,points,incident_date,recorded_by,status,action_taken)
    VALUES ('behavior_a','a','student_a','MERIT','Original note','Keep original details',4,'2026-10-29','teacher_a','OPEN','Initial action'),
           ('other_note','a','probation_a','MERIT','Other student','Other details',2,'2026-10-29','teacher_a','OPEN','Other action')`);
  const snapshot = () => env.database.query<Record<string, unknown>>('SELECT * FROM student_behavior_records ORDER BY id').then(r => r.rows);
  const update = (actor: string, body: unknown, id = 'behavior_a') => env.originalFetch(
    `${env.base}/api/v1/students/behavior/${id}`,
    { method: 'PUT', headers: { Authorization: `Bearer ${actor}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  return { ...env, snapshot, update };
};

it('denies behavior updates by an unrelated or revoked teacher without changing either student record', async t => {
  const { database, snapshot, update } = await setup(t);
  const before = await snapshot();
  assert.equal((await update('peer_a', { status: 'RESOLVED', actionTaken: 'Unauthorized change' })).status, 403);
  assert.deepEqual(await snapshot(), before);
  await database.query("INSERT INTO teacher_assignments(id,organization_id,teacher_id,course_id,subject_id,classroom_id,academic_year_id,status) VALUES('revoked_teacher','a','teacher_a','course_a','subject_a','class_a','year_a','INACTIVE')");
  assert.equal((await update('teacher_a', { status: 'RESOLVED' })).status, 403);
  assert.deepEqual(await snapshot(), before);
});

it('allows the assigned teacher and administrator to update only status and action for the intended record', async t => {
  const { snapshot, update } = await setup(t);
  const before = await snapshot();
  const response = await update('teacher_a', { status: 'UNDER_REVIEW', actionTaken: '  Teacher follow-up  ' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.actionTaken, 'Teacher follow-up');
  const resolved = await update('admin_a', { status: 'RESOLVED' });
  assert.equal(resolved.status, 200);
  const after = await snapshot();
  assert.deepEqual(after, before.map((row) => row.id === 'behavior_a'
    ? { ...row, status: 'RESOLVED', action_taken: 'Teacher follow-up' } : row));
  assert.equal((await update('admin_a', { actionTaken: '' })).status, 200);
  assert.equal((await snapshot()).find((row) => row.id === 'behavior_a')?.action_taken, '');
});

it('denies wrong-role and cross-school updates and keeps behavior deletion restricted to administrators', async t => {
  const { snapshot, update, originalFetch, base, actors } = await setup(t);
  actors.student_a = { id: 'student_a', role: 'STUDENT', organizationId: 'a', email: 'student_a@example.test' };
  const before = await snapshot();
  for (const actor of ['parent_a', 'student_a']) {
    assert.equal((await update(actor, { status: 'RESOLVED' })).status, 403);
  }
  for (const actor of ['teacher_b', 'admin_b']) {
    assert.equal((await update(actor, { status: 'RESOLVED' })).status, 404);
  }
  assert.equal((await update('admin_a', { status: 'RESOLVED' }, 'missing')).status, 404);
  assert.equal((await originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
    method: 'DELETE', headers: { Authorization: 'Bearer teacher_a' },
  })).status, 403);
  assert.deepEqual(await snapshot(), before);
});

it('rejects malformed, empty and unsupported behavior patches instead of reporting success', async t => {
  const { snapshot, update } = await setup(t);
  const before = await snapshot();
  const invalid: unknown[] = [
    {}, [], null, { status: 'INVALID_STATUS' }, { status: '' }, { status: null },
    { status: false }, { status: 1 }, { actionTaken: null }, { actionTaken: 7 },
    { actionTaken: {} }, { actionTaken: [] }, { studentId: 'probation_a', status: 'RESOLVED' },
    { status: 'RESOLVED', title: 'Do not change this field' },
  ];
  for (const body of invalid) {
    const response = await update('admin_a', body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await snapshot(), before);
  }
});

it('enforces behavior update scope and validation through the real memory adapter and authentication middleware', async t => {
  const saved = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, PGHOST: process.env.PGHOST, PGDATABASE: process.env.PGDATABASE };
  process.env.NODE_ENV = 'test';
  delete process.env.DATABASE_URL; delete process.env.PGHOST; delete process.env.PGDATABASE;
  const { closePostgresPool } = await import('../src/db/postgres.ts');
  await closePostgresPool();
  const { db } = await import('../server/platform/db.ts');
  const { createApp } = await import('../server.ts');
  const { generateToken } = await import('../server/platform/auth.ts');
  db.resetData();
  const app = await createApp();
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePostgresPool(); db.resetData();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key); else process.env[key] = value;
    }
  });
  if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve));
  const organization = db.getOrganizationBySlug('horizon');
  assert.ok(organization);
  const unrelated = db.createUser({ email: 'unrelated-behavior@example.test', fullName: 'Synthetic unrelated teacher', role: 'TEACHER', organizationId: organization.id, isActive: true });
  const originalRecord = db.getStudentBehaviorRecordById('beh_horizon_001', organization.id);
  assert.ok(originalRecord);
  const original = structuredClone(originalRecord);
  assert.ok(original.recordedBy);
  const teacher = db.getUserById(original.recordedBy, organization.id);
  assert.ok(teacher);
  const token = (user: typeof unrelated) => {
    const membership = db.getMembership(user.id, organization.id);
    assert.ok(membership);
    return generateToken(user, organization.id, 'TEACHER', membership.id, 'ORGANIZATION');
  };
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/students/behavior/${original.id}`;
  const update = (user: typeof unrelated, body: unknown) => fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${token(user)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await update(unrelated, { status: 'OPEN' })).status, 403);
  assert.deepEqual(db.getStudentBehaviorRecordById(original.id, organization.id), original);
  assert.equal((await update(teacher, { status: 'INVALID_STATUS' })).status, 400);
  assert.deepEqual(db.getStudentBehaviorRecordById(original.id, organization.id), original);
  assert.equal((await update(teacher, { status: 'UNDER_REVIEW', actionTaken: 'Memory follow-up' })).status, 200);
  assert.deepEqual(db.getStudentBehaviorRecordById(original.id, organization.id), { ...original, status: 'UNDER_REVIEW', actionTaken: 'Memory follow-up' });
});

it('rejects out-of-scope teacher updates and malformed patches before mutation', async t => {
  const { snapshot, update } = await setup(t);
  const before = await snapshot();
  assert.equal((await update('peer_a', { status: 'RESOLVED' })).status, 403);
  assert.equal((await update('admin_a', { studentId: 'probation_a', status: 'RESOLVED' })).status, 400);
  assert.equal((await update('admin_a', { actionTaken: null })).status, 400);
  assert.deepEqual(await snapshot(), before);
});

it('serializes concurrent updates and deletes without resurrecting a removed record', async t => {
  const { database, update, originalFetch, base, snapshot } = await setup(t);
  const operations = await Promise.all([
    update('admin_a', { status: 'UNDER_REVIEW' }),
    originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
      method: 'DELETE', headers: { Authorization: 'Bearer admin_a' },
    }),
  ]);
  assert.ok([200, 404].includes(operations[0].status));
  assert.equal(operations[1].status, 200);
  const rows = await snapshot();
  assert.equal(rows.some(row => row.id === 'behavior_a'), false);
  const countResult = await database.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM student_behavior_records WHERE id='behavior_a'",
  );
  assert.equal(countResult.rows[0]?.count, 0);
});

it('rejects cross-tenant deletion and teacher deletion without modifying records', async t => {
  const { snapshot, originalFetch, base } = await setup(t);
  const before = await snapshot();
  for (const actor of ['teacher_a', 'admin_b']) {
    const response = await originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${actor}` },
    });
    assert.equal(response.status, actor === 'teacher_a' ? 403 : 404);
  }
  assert.deepEqual(await snapshot(), before);
});
