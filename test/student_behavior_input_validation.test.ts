import { it } from 'node:test';
import assert from 'node:assert/strict';
import { parseStudentBehaviorInput } from '../server/platform/studentBehaviorInput.ts';

const context = { organizationId: 'school_a', studentId: 'student_a', recordedBy: 'teacher_a' };
const valid = { type: 'MERIT', title: '  Good work  ', description: '  Completed task  ', points: 5, incidentDate: '2026-11-10' };

it('normalizes behavior incident content while preserving tenant and actor scope', () => {
  const parsed = parseStudentBehaviorInput(valid, context);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.title, 'Good work');
  assert.equal(parsed.value.description, 'Completed task');
  assert.equal(parsed.value.organizationId, context.organizationId);
  assert.equal(parsed.value.recordedBy, context.recordedBy);
  assert.equal(parsed.value.status, 'OPEN');
});

it('rejects invalid points, malformed dates, empty sanitized text and nonstring actions', () => {
  const invalid = [
    { ...valid, points: '5' }, { ...valid, points: null },
    { ...valid, points: Number.POSITIVE_INFINITY }, { ...valid, points: Number.NaN },
    { ...valid, incidentDate: '2026-02-30' }, { ...valid, incidentDate: '2026-13-01' },
    { ...valid, incidentDate: null }, { ...valid, actionTaken: {} },
    { ...valid, title: '  ' }, { ...valid, description: 42 },
    { ...valid, type: 'UNKNOWN' }, [], null,
  ];
  for (const payload of invalid) {
    const result = parseStudentBehaviorInput(payload, context);
    assert.equal(result.ok, false, JSON.stringify(payload));
  }
});

it('does not let a request body override trusted organization/student/actor fields', () => {
  const result = parseStudentBehaviorInput({ ...valid, organizationId: 'school_b', studentId: 'student_b', recordedBy: 'attacker' }, context);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.organizationId, 'school_a');
  assert.equal(result.value.studentId, 'student_a');
  assert.equal(result.value.recordedBy, 'teacher_a');
});

it('accepts real calendar dates and rejects impossible dates', () => {
  const ctx = { organizationId: 'a', studentId: 's', recordedBy: 't' };
  const body = { type: 'MERIT', title: 'Title', description: 'Description' };
  const good = parseStudentBehaviorInput({ ...body, incidentDate: '2024-02-29' }, ctx);
  assert.equal(good.ok, true);
  for (const date of ['2026-02-29', '2026-04-31', '2026-00-01']) {
    assert.equal(parseStudentBehaviorInput({ ...body, incidentDate: date }, ctx).ok, false);
  }
});
