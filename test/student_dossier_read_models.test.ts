import assert from 'node:assert/strict';
import { it } from 'node:test';
import { averageSubmissionScore } from '../server/platform/studentDossierReadModels.ts';

it('dossier score projection preserves its existing empty and ungraded default', () => {
  const noAssignmentLookup = () => { throw new Error('Ungraded submissions must not resolve assignments'); };
  assert.equal(averageSubmissionScore([], noAssignmentLookup), 92);
  assert.equal(averageSubmissionScore([{ assignmentId: 'ungraded', score: undefined }], noAssignmentLookup), 92);
});

it('dossier score projection includes zero scores and preserves zero-max fallback and rounding', () => {
  const maxima: Record<string, number> = { zeroScore: 10, partial: 20, zeroMax: 0 };
  assert.equal(averageSubmissionScore([
    { assignmentId: 'zeroScore', score: 0 },
    { assignmentId: 'partial', score: 15 },
    { assignmentId: 'zeroMax', score: 20 },
    { assignmentId: 'ungraded', score: undefined },
  ], assignmentId => maxima[assignmentId]), 32);
});

it('dossier score projection preserves missing-assignment fallback and unbounded numeric results', () => {
  assert.equal(averageSubmissionScore([{ assignmentId: 'missing', score: 70 }], () => undefined), 70);
  assert.equal(averageSubmissionScore([{ assignmentId: 'negative', score: -10 }], () => 100), -10);
  assert.equal(averageSubmissionScore([{ assignmentId: 'nonfinite', score: Infinity }], () => 100), Infinity);
  assert.ok(Number.isNaN(averageSubmissionScore([{ assignmentId: 'nan', score: NaN }], () => 100)));
});
