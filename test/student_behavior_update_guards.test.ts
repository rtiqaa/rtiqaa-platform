import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createStudentJourneyEnvironment } from './helpers/studentJourneyEnvironment.ts';

type JourneyDatabase = Awaited<ReturnType<typeof createStudentJourneyEnvironment>>['database'];
type BehaviorState = { status: string; action_taken: string | null };

const seedBehavior = async (database: JourneyDatabase) => {
  await database.query(
    "INSERT INTO student_behavior_records(id,organization_id,student_id,type,title,description,points,incident_date,recorded_by,status) VALUES('behavior_a','a','student_a','MERIT','Existing note','Existing description',4,'2026-10-29','teacher_a','OPEN')",
  );
};

it('rejects a teacher outside the student scope when updating a behavior record', async t => {
  const { database, base, originalFetch } = await createStudentJourneyEnvironment(t);
  await seedBehavior(database);

  const response = await originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer peer_a', 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'RESOLVED', actionTaken: 'Unauthorized change' }),
  });

  assert.equal(response.status, 403);
  const stored = (await database.query<BehaviorState>("SELECT status,action_taken FROM student_behavior_records WHERE id='behavior_a'")).rows[0];
  assert.equal(stored.status, 'OPEN');
  assert.ok(stored.action_taken == null);
});

it('rejects an invalid or empty behavior update instead of returning false success', async t => {
  const { database, base, originalFetch } = await createStudentJourneyEnvironment(t);
  await seedBehavior(database);

  for (const body of [{ status: 'INVALID_STATUS' }, {}]) {
    const response = await originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin_a', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 400);
    const payload = await response.json();
    assert.equal(payload.success, false);
  }

  const stored = (await database.query<BehaviorState>("SELECT status,action_taken FROM student_behavior_records WHERE id='behavior_a'")).rows[0];
  assert.equal(stored.status, 'OPEN');
  assert.ok(stored.action_taken == null);
});

it('allows the scoped teacher and organization admin to update valid fields', async t => {
  const { database, base, originalFetch } = await createStudentJourneyEnvironment(t);
  await seedBehavior(database);

  const teacherResponse = await originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer teacher_a', 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'UNDER_REVIEW', actionTaken: 'Teacher follow-up' }),
  });
  assert.equal(teacherResponse.status, 200);

  const adminResponse = await originalFetch(`${base}/api/v1/students/behavior/behavior_a`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer admin_a', 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'RESOLVED', actionTaken: 'Admin closed' }),
  });
  assert.equal(adminResponse.status, 200);

  const stored = (await database.query<BehaviorState>("SELECT status,action_taken FROM student_behavior_records WHERE id='behavior_a'")).rows[0];
  assert.equal(stored.status, 'RESOLVED');
  assert.equal(stored.action_taken, 'Admin closed');
});
