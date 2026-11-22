/** Server-derived snapshots only. Never construct these from untrusted client payloads. */
export interface PublicationAuthority {
  accountId: string;
  isActive: boolean;
  globalRole: string;
  snapshotCurrent: boolean;
  actionAllowed: boolean;
  explicitDeny: boolean;
  authorityVersionId: string;
  scopeContentVersionId: string;
}
export interface PublicationCandidate {
  id: string; contentItemId: string; ownerAccountId: string; rightsId: string;
  version: number; revision: number; kind: string; sourceScope: string;
  locale: string; title: string; body: string; assetIds: string[];
  state: string; organizationId?: string;
}
export interface PublicationRights {
  id: string; ownerAccountId: string; version: number; reviewState: string;
  evidenceVerified: boolean; allowedMarketKeys: string[]; validUntilMs: number | null;
}
export interface PublicationReview {
  id: string; contentVersionId: string; contentRevision: number;
  approvedContentVersion: number; rightsId: string; rightsVersion: number;
  intendedVisibility: string; verdict: string; reviewerAccountId: string;
  reviewerActive: boolean; reviewerGlobalRole: string; reviewerActionAllowed: boolean;
  reviewerExplicitDeny: boolean; reviewerAuthorityVersionId: string;
  scopeContentVersionId: string; snapshotCurrent: boolean; reviewedAtMs: number;
}
export interface PublicationEligibility {
  status: string; policyVersionId: string; requiredConsentSatisfied: boolean;
  requestedMarketKeys: string[]; snapshotCurrent: boolean;
}
export interface PublicTextPublicationInput {
  nowMs: number; expectedVersion: number; intendedVisibility: string;
  publisher: PublicationAuthority; candidate: PublicationCandidate;
  rights: PublicationRights; review: PublicationReview; eligibility: PublicationEligibility;
}
export type PublicationReason =
  | 'INVALID_SNAPSHOT' | 'PUBLISHER_NOT_AUTHORIZED'
  | 'UNSUPPORTED_PUBLICATION_SCOPE' | 'STATE_NOT_REVIEWABLE'
  | 'VERSION_CONFLICT' | 'RIGHTS_BINDING_MISMATCH'
  | 'RIGHTS_NOT_VERIFIED' | 'RIGHTS_EXPIRED'
  | 'REVIEW_STALE_OR_MISMATCHED' | 'REVIEWER_NOT_AUTHORIZED'
  | 'ELIGIBILITY_UNRESOLVED' | 'MARKET_NOT_ALLOWED'
  | 'ELIGIBLE_FOR_PUBLICATION';
export interface PublicationDecision {
  allowed: boolean; reason: PublicationReason; contentVersionId?: string;
}
