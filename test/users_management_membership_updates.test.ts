import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { User, UserRole } from '../src/platform/types.ts';
import { buildMembershipUpdates } from '../src/platform/components/users/MembershipEditModal.tsx';

const fixture = (role: UserRole = 'STUDENT') => ({
  id: 'member-a',
  role,
  membershipStatus: 'ACTIVE',
  globalAccountActive: true,
  studentIdNumber: 'ID-001',
  teacherSpecialization: '',
} as User);

it('membership changes submit only editable role-owned fields', () => {
  const user = fixture();
  assert.deepEqual(buildMembershipUpdates({
    user, targetRole: 'TEACHER', studentIdNumber: 'ID-999', teacherSpecialization: 'Physics',
    isActive: true, canEditRole: true, canEditAccess: true, canEditMetadata: true,
  }), { role: 'TEACHER', teacherSpecialization: 'Physics' });
});

it('disabled global identity forbids membership changes even if a draft is filled', () => {
  const user = { ...fixture(), globalAccountActive: false } as User;
  assert.deepEqual(buildMembershipUpdates({
    user, targetRole: 'ORG_ADMIN', studentIdNumber: 'changed', teacherSpecialization: '',
    isActive: false, canEditRole: false, canEditAccess: false, canEditMetadata: false,
  }), {});
});

it('access changes are explicit booleans and only included with authorization', () => {
  const user = fixture('PARENT');
  assert.deepEqual(buildMembershipUpdates({
    user, targetRole: 'PARENT', studentIdNumber: '', teacherSpecialization: '',
    isActive: false, canEditRole: false, canEditAccess: true, canEditMetadata: true,
  }), { isActive: false });
  assert.deepEqual(buildMembershipUpdates({
    user, targetRole: 'PARENT', studentIdNumber: '', teacherSpecialization: '',
    isActive: false, canEditRole: false, canEditAccess: false, canEditMetadata: true,
  }), {});
});

it('unchanged membership produces no mutation', () => {
  const user = fixture();
  assert.deepEqual(buildMembershipUpdates({
    user, targetRole: 'STUDENT', studentIdNumber: 'ID-001', teacherSpecialization: '',
    isActive: true, canEditRole: true, canEditAccess: true, canEditMetadata: true,
  }), {});
});
