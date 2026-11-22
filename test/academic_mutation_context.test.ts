import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canReportAcademicMutation,
} from '../src/platform/pages/academic/academicMutationContext.ts';
import type { AcademicRequestScope } from '../src/platform/pages/academic/academicRequestGate.ts';

const context = (): AcademicRequestScope => ({
  token: 'old-token',
  tenantSlug: 'school-one',
  sessionGeneration: 3,
  contextType: 'ORGANIZATION',
});

it('does not report an old mutation error after leaving its page or session', () => {
  const old = context();
  assert.equal(canReportAcademicMutation(old, old, false), false);
  assert.equal(canReportAcademicMutation(old, { ...old, token: 'new-token', sessionGeneration: 4 }, true), false);
  assert.equal(canReportAcademicMutation(old, { ...old, tenantSlug: 'school-two' }, true), false);
  assert.equal(canReportAcademicMutation(old, { ...old, contextType: 'PERSONAL' }, true), false);
});

it('allows feedback for the still-active organization and session', () => {
  assert.equal(canReportAcademicMutation(context(), context(), true), true);
});
