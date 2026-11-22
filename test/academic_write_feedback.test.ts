import { it } from 'node:test';
import assert from 'node:assert/strict';
import { refreshAfterAcademicWrite } from '../src/platform/pages/academic/academicWriteFeedback.ts';

it('keeps a successful write successful even when its refresh fails', async () => {
  let reads = 0;
  const result = await refreshAfterAcademicWrite(async () => { reads++; throw new Error('refresh failed'); });
  assert.equal(result, false);
  assert.equal(reads, 1);
});

it('reports successful reload separately from the write', async () => {
  let reads = 0;
  const result = await refreshAfterAcademicWrite(async () => { reads++; });
  assert.equal(result, true);
  assert.equal(reads, 1);
});
