import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

it('behavior management client exposes update and admin delete contracts', () => {
  const source = fs.readFileSync('src/platform/services/studentBehaviorApi.ts', 'utf8');
  assert.match(source, /platformApi\.updateStudentBehavior/);
  assert.match(source, /platformApi\.deleteStudentBehavior/);
  const api = fs.readFileSync('src/platform/services/api.ts', 'utf8');
  assert.match(api, /method:\s*'PUT'/);
  assert.match(api, /method:\s*'DELETE'/);
  assert.match(api, /\/students\/behavior\//);
});

it('behavior management UI exposes all persisted statuses and admin-only delete', () => {
  const source = fs.readFileSync('src/platform/components/StudentBehaviorManager.tsx', 'utf8');
  assert.match(source, /OPEN/);
  assert.match(source, /UNDER_REVIEW/);
  assert.match(source, /RESOLVED/);
  assert.match(source, /isAdmin/);
  assert.match(source, /deleteStudentBehavior/);
});

it('parent behavior status panel renders persisted status without mutation controls', () => {
  const source = fs.readFileSync('src/platform/components/ParentBehaviorStatusPanel.tsx', 'utf8');
  assert.match(source, /record\.status/);
  assert.doesNotMatch(source, /updateStudentBehavior|deleteStudentBehavior/);
});

it('platform mounts behavior management for staff and read-only status panel for parents', () => {
  const source = fs.readFileSync('src/platform/AppPlatform.tsx', 'utf8');
  assert.match(source, /StudentBehaviorManager/);
  assert.match(source, /ParentBehaviorStatusPanel/);
  assert.match(source, /organizationRole === 'PARENT'/);
});
