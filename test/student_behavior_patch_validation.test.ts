import { it } from 'node:test';
import assert from 'node:assert/strict';
import { parseStudentBehaviorPatch } from '../server/platform/studentBehaviorInput.ts';

it('rejects malformed, empty and privileged field changes', () => {
  for (const body of [null, [], {}, { status: 'INVALID' }, { status: null }, { actionTaken: null },
    { actionTaken: 5 }, { studentId: 'other', status: 'RESOLVED' }, { points: 10 },
    { status: 'OPEN', organizationId: 'other' }]) {
    assert.equal(parseStudentBehaviorPatch(body).ok, false, JSON.stringify(body));
  }
});
it('accepts only normalized status/action changes including clearing action text', () => {
  assert.deepEqual(parseStudentBehaviorPatch({ status: 'RESOLVED', actionTaken: '  done  ' }),
    { ok: true, value: { status: 'RESOLVED', actionTaken: 'done' } });
  assert.deepEqual(parseStudentBehaviorPatch({ actionTaken: '' }),
    { ok: true, value: { actionTaken: '' } });
});
