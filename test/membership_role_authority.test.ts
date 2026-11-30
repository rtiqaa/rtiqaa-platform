import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Response } from 'express';
import {
  decodeAndVerifyToken,
  generateToken,
  organizationRoleOf,
  personalContext,
  personalUser,
  requireRoles,
  type PlatformRequest,
} from '../server/platform/auth.ts';
import type { OrganizationMembership, User, UserRole } from '../server/platform/types.ts';

const responseRecorder = () => {
  let status: number | undefined;
  const response = {
    status(code: number) { status = code; return response; },
    json() { return response; },
  } as unknown as Response;
  return { response, status: () => status };
};

describe('organization membership role authority', () => {
  it('keeps PENDING identities subordinate to active Admin, Teacher and Student memberships', () => {
    const oldMode = process.env.NODE_ENV;
    const oldSecret = process.env.AUTH_SECRET;
    process.env.NODE_ENV = 'test';
    process.env.AUTH_SECRET = 'membership-role-authority-regression-secret';
    try {
      for (const role of ['ORG_ADMIN', 'TEACHER', 'STUDENT'] as UserRole[]) {
        const user = {
          id: `usr_pending_${role.toLowerCase()}`, email: `${role.toLowerCase()}@example.test`,
          fullName: `${role} Fixture`, role: 'PENDING', globalRole: 'USER', authVersion: 0, isActive: true,
        } as User;
        const membership = {
          id: `mem_${role.toLowerCase()}`, userId: user.id, organizationId: 'org_authority',
          role, status: 'ACTIVE', isDefault: true,
        } as OrganizationMembership;
        const token = generateToken(user, membership.organizationId, membership.role, membership.id, 'ORGANIZATION');
        const payload = decodeAndVerifyToken(token);
        assert.equal(payload?.role, role);
        assert.equal(payload?.oid, membership.organizationId);
        assert.equal(payload?.mid, membership.id);
        const req = {
          user: { ...user, organizationId: membership.organizationId, role: membership.role },
          organization: { id: membership.organizationId }, membership,
          activeContext: { type: 'ORGANIZATION', organizationId: membership.organizationId,
            role: membership.role, isPersonal: false },
        } as PlatformRequest;
        assert.equal(req.user?.role, membership.role, 'authenticated user role follows active membership');
        assert.equal(req.activeContext?.role, membership.role, 'organization context role follows active membership');
        assert.equal(organizationRoleOf(req), role);
        let allowed = false;
        const own = responseRecorder();
        requireRoles([role])(req, own.response, () => { allowed = true; });
        assert.equal(allowed, true, role);
        for (const otherRole of ['ORG_ADMIN', 'TEACHER', 'STUDENT'].filter(candidate => candidate !== role) as UserRole[]) {
          let crossRoleAllowed = false;
          const denied = responseRecorder();
          requireRoles([otherRole])(req, denied.response, () => { crossRoleAllowed = true; });
          assert.equal(crossRoleAllowed, false, `${role} -> ${otherRole}`);
          assert.equal(denied.status(), 403, `${role} -> ${otherRole}`);
        }
      }
    } finally {
      if (oldMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = oldMode;
      if (oldSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = oldSecret;
    }
  });

  it('does not treat inactive organization memberships as an organization role', () => {
    for (const status of ['PENDING', 'SUSPENDED', 'REVOKED']) {
      const membership = {
        id: `mem_${status.toLowerCase()}`, userId: 'usr_inactive_membership', organizationId: 'org_authority',
        role: 'ORG_ADMIN', status, isDefault: true,
      } as OrganizationMembership;
      const req = {
        user: { id: membership.userId, email: 'inactive@example.test', fullName: 'Inactive Fixture',
          role: 'PENDING', globalRole: 'USER', organizationId: membership.organizationId, isActive: true },
        organization: { id: membership.organizationId }, membership,
        activeContext: { type: 'ORGANIZATION', organizationId: membership.organizationId,
          role: 'ORG_ADMIN', isPersonal: false },
      } as PlatformRequest;
      assert.equal(typeof organizationRoleOf(req), 'undefined', status);
    }
  });

  it('keeps a PENDING identity in personal context unprivileged', () => {
    const user = {
      id: 'usr_personal_pending', email: 'personal@example.test', fullName: 'Personal Fixture',
      role: 'PENDING', globalRole: 'USER', isActive: true,
    } as User;
    const req = { user: personalUser(user), activeContext: personalContext(user) } as PlatformRequest;
    assert.equal(req.user?.role, 'GUEST');
    assert.equal(req.activeContext?.type, 'PERSONAL');
    assert.equal(typeof organizationRoleOf(req), 'undefined');
    for (const role of ['ORG_ADMIN', 'TEACHER', 'STUDENT'] as UserRole[]) {
      let allowed = false;
      const denied = responseRecorder();
      requireRoles([role])(req, denied.response, () => { allowed = true; });
      assert.equal(allowed, false, role);
      assert.equal(denied.status(), 403, role);
    }
  });

  it('never treats SUPER_ADMIN stored on a tenant membership as platform authority', () => {
    const user = {
      id: 'usr_tenant_super_admin', email: 'tenant-admin@example.test', fullName: 'Tenant Fixture',
      role: 'PENDING', globalRole: 'USER', isActive: true,
    } as User;
    const membership = {
      id: 'mem_tenant_super_admin', userId: user.id, organizationId: 'org_authority',
      role: 'SUPER_ADMIN', status: 'ACTIVE', isDefault: true,
    } as OrganizationMembership;
    const req = {
      user: { ...user, organizationId: membership.organizationId, role: 'PENDING' },
      organization: { id: membership.organizationId },
      membership,
      activeContext: {
        type: 'ORGANIZATION',
        organizationId: membership.organizationId,
        role: 'SUPER_ADMIN',
        isPersonal: false,
      },
    } as PlatformRequest;

    assert.equal(organizationRoleOf(req), undefined);
    let allowed = false;
    const denied = responseRecorder();
    requireRoles(['SUPER_ADMIN'])(req, denied.response, () => { allowed = true; });
    assert.equal(allowed, false);
    assert.equal(denied.status(), 403);
  });

  it('rejects a membership role outside its active organization context', () => {
    const membership = {
      id: 'mem_scoped', userId: 'usr_scoped', organizationId: 'org_one',
      role: 'ORG_ADMIN', status: 'ACTIVE', isDefault: true,
    } as OrganizationMembership;
    const base = {
      user: { id: membership.userId, role: membership.role, organizationId: membership.organizationId },
      membership,
    };
    for (const req of [
      { ...base, organization: { id: 'org_two' },
        activeContext: { type: 'ORGANIZATION', organizationId: 'org_two', role: membership.role } },
      { ...base, organization: { id: 'org_one' },
        activeContext: { type: 'ORGANIZATION', organizationId: 'org_two', role: membership.role } },
      { ...base, organization: { id: 'org_one' },
        activeContext: { type: 'PERSONAL', role: membership.role } },
    ] as PlatformRequest[]) {
      assert.equal(organizationRoleOf(req), undefined);
    }
  });
});
