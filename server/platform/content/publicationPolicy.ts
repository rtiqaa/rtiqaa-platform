import type { PublicTextPublicationInput, PublicationDecision, PublicationReason } from './publicationPolicyTypes.ts';

type RecordValue = Record<string, unknown>;
const object = (v: unknown): v is RecordValue =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const positive = (v: unknown): v is number => integer(v) && (v as number) > 0;
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(id);
const text = (v: unknown, max: number): boolean =>
  typeof v === 'string' && v.trim().length > 0 && [...v].length <= max;
const reject = (reason: PublicationReason, candidateId?: string): PublicationDecision =>
  candidateId === undefined ? { allowed: false, reason } :
    { allowed: false, reason, contentVersionId: candidateId };

/** Pure decision over trusted, current server snapshots; not an authorization loader or publication endpoint. */
export function evaluatePublicTextPublication(input: PublicTextPublicationInput): PublicationDecision {
  const raw: unknown = input;
  if (!object(raw)) return reject('INVALID_SNAPSHOT');
  const { nowMs, expectedVersion, intendedVisibility, publisher: p, candidate: c,
    rights: r, review: v, eligibility: e } = raw;
  if (!object(p) || !object(c) || !object(r) || !object(v) || !object(e)) {
    return reject('INVALID_SNAPSHOT');
  }
  const valid =
    integer(nowMs) && positive(expectedVersion) && typeof intendedVisibility === 'string' &&
    id(p.accountId) && bool(p.isActive) && typeof p.globalRole === 'string' &&
    bool(p.snapshotCurrent) && bool(p.actionAllowed) && bool(p.explicitDeny) &&
    id(p.authorityVersionId) && id(p.scopeContentVersionId) &&
    id(c.id) && id(c.contentItemId) && id(c.ownerAccountId) && id(c.rightsId) &&
    positive(c.version) && positive(c.revision) && typeof c.kind === 'string' &&
    typeof c.sourceScope === 'string' && typeof c.state === 'string' &&
    text(c.locale, 35) && [...(typeof c.locale === 'string' ? c.locale : '')].length >= 2 &&
    text(c.title, 255) && text(c.body, 20000) && strings(c.assetIds) &&
    (c.organizationId === undefined || typeof c.organizationId === 'string') &&
    id(r.id) && id(r.ownerAccountId) && positive(r.version) &&
    typeof r.reviewState === 'string' && bool(r.evidenceVerified) &&
    strings(r.allowedMarketKeys) && (r.validUntilMs === null || integer(r.validUntilMs)) &&
    Object.prototype.hasOwnProperty.call(r, 'validUntilMs') &&
    id(v.id) && id(v.contentVersionId) && positive(v.contentRevision) &&
    positive(v.approvedContentVersion) && id(v.rightsId) && positive(v.rightsVersion) &&
    typeof v.intendedVisibility === 'string' && typeof v.verdict === 'string' &&
    id(v.reviewerAccountId) && bool(v.reviewerActive) &&
    typeof v.reviewerGlobalRole === 'string' && bool(v.reviewerActionAllowed) &&
    bool(v.reviewerExplicitDeny) && id(v.reviewerAuthorityVersionId) &&
    id(v.scopeContentVersionId) && bool(v.snapshotCurrent) && integer(v.reviewedAtMs) &&
    typeof e.status === 'string' && id(e.policyVersionId) &&
    bool(e.requiredConsentSatisfied) && strings(e.requestedMarketKeys) &&
    bool(e.snapshotCurrent);
  if (!valid) return reject('INVALID_SNAPSHOT');
  const candidateId = c.id as string;
  const deny = (reason: PublicationReason): PublicationDecision => reject(reason, candidateId);
  if (!p.isActive || p.globalRole !== 'SUPER_ADMIN' || !p.snapshotCurrent ||
      !p.actionAllowed || p.explicitDeny || p.scopeContentVersionId !== candidateId) {
    return deny('PUBLISHER_NOT_AUTHORIZED');
  }
  if (intendedVisibility !== 'PLATFORM_PUBLIC' || c.kind !== 'TEXT' ||
      c.sourceScope !== 'PERSONAL' || c.organizationId !== undefined ||
      (c.assetIds as string[]).length !== 0) return deny('UNSUPPORTED_PUBLICATION_SCOPE');
  if (c.state !== 'IN_REVIEW') return deny('STATE_NOT_REVIEWABLE');
  if (expectedVersion !== c.version) return deny('VERSION_CONFLICT');
  if (r.id !== c.rightsId || r.ownerAccountId !== c.ownerAccountId) {
    return deny('RIGHTS_BINDING_MISMATCH');
  }
  if (r.reviewState !== 'VERIFIED' || !r.evidenceVerified) return deny('RIGHTS_NOT_VERIFIED');
  if (r.validUntilMs !== null && (nowMs as number) >= (r.validUntilMs as number)) {
    return deny('RIGHTS_EXPIRED');
  }
  if (v.verdict !== 'APPROVED' || !v.snapshotCurrent ||
      v.contentVersionId !== candidateId || v.contentRevision !== c.revision ||
      v.approvedContentVersion !== c.version || v.rightsId !== r.id ||
      v.rightsVersion !== r.version || v.intendedVisibility !== intendedVisibility) {
    return deny('REVIEW_STALE_OR_MISMATCHED');
  }
  if (v.reviewerAccountId === c.ownerAccountId || !v.reviewerActive ||
      v.reviewerGlobalRole !== 'SUPER_ADMIN' || !v.reviewerActionAllowed ||
      v.reviewerExplicitDeny || v.scopeContentVersionId !== candidateId ||
      (v.reviewedAtMs as number) > (nowMs as number)) return deny('REVIEWER_NOT_AUTHORIZED');
  if (e.status !== 'ELIGIBLE' || !e.snapshotCurrent || !e.requiredConsentSatisfied) {
    return deny('ELIGIBILITY_UNRESOLVED');
  }
  const allowed = r.allowedMarketKeys as string[];
  const requested = e.requestedMarketKeys as string[];
  if (allowed.length === 0 || requested.length === 0 ||
      allowed.includes('*') || requested.includes('*') ||
      requested.some(market => !allowed.includes(market))) return deny('MARKET_NOT_ALLOWED');
  return { allowed: true, reason: 'ELIGIBLE_FOR_PUBLICATION', contentVersionId: candidateId };
}
