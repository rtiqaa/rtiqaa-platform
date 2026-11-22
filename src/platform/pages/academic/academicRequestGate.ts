import { platformApi } from '../../services/api';

// Capture the exact credentials and tenant used to initiate each read.
// Membership/organization changes remount the owner with a different React key.
export interface AcademicRequestScope {
  token: string | null;
  tenantSlug: string;
  sessionGeneration: number;
  contextType: 'PERSONAL' | 'ORGANIZATION';
}
export const currentAcademicRequestScope = (): AcademicRequestScope => ({
  token: platformApi.getToken(),
  tenantSlug: platformApi.getTenantSlug(),
  sessionGeneration: platformApi.getSessionGeneration(),
  contextType: platformApi.getPreferredContextType(),
});
export const sameAcademicRequestScope = (a: AcademicRequestScope, b: AcademicRequestScope): boolean =>
  a.token === b.token && a.tenantSlug === b.tenantSlug
  && a.sessionGeneration === b.sessionGeneration && a.contextType === b.contextType;

// The latest read is the only one permitted to update the page. The HTTP
// calls cannot be cancelled through the current platformApi interface.
export class AcademicRequestGate {
  private sequence = 0;
  private active = false;
  constructor(private readonly readScope: () => AcademicRequestScope) {}
  activate(): void { this.active = true; }
  invalidate(): void {
    this.sequence += 1;
    this.active = false;
  }
  begin(): () => boolean {
    const sequence = ++this.sequence;
    const scope = this.readScope();
    return () => this.active && sequence === this.sequence && sameAcademicRequestScope(scope, this.readScope());
  }
}


export interface AcademicViewScope {
  userId: string;
  organizationId: string;
  membershipId?: string;
  role: string;
  tenantSlug: string;
  sessionGeneration: number;
}

// The React key isolates data even if two memberships share a tenant slug.
export const academicViewScopeKey = (scope: AcademicViewScope): string => JSON.stringify([
  scope.userId, scope.organizationId, scope.membershipId ?? '',
  scope.role, scope.tenantSlug, scope.sessionGeneration,
]);
