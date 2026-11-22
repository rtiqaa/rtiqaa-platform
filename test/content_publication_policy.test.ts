import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePublicTextPublication } from '../server/platform/content/publicationPolicy.ts';
import type { PublicTextPublicationInput, PublicationReason } from '../server/platform/content/publicationPolicyTypes.ts';

function validInput(): PublicTextPublicationInput {
  return {
    nowMs: 1000, expectedVersion: 2, intendedVisibility: 'PLATFORM_PUBLIC',
    publisher: { accountId: 'editor', isActive: true, globalRole: 'SUPER_ADMIN',
      snapshotCurrent: true, actionAllowed: true, explicitDeny: false,
      authorityVersionId: 'publish-grant-1', scopeContentVersionId: 'cv-1' },
    candidate: { id: 'cv-1', contentItemId: 'ci-1', ownerAccountId: 'author',
      rightsId: 'right-1', version: 2, revision: 1, kind: 'TEXT',
      sourceScope: 'PERSONAL', locale: 'ar', title: 'درس', body: 'نص تعليمي',
      assetIds: [], state: 'IN_REVIEW' },
    rights: { id: 'right-1', ownerAccountId: 'author', version: 3,
      reviewState: 'VERIFIED', evidenceVerified: true,
      allowedMarketKeys: ['market-a'], validUntilMs: 2000 },
    review: { id: 'review-1', contentVersionId: 'cv-1', contentRevision: 1,
      approvedContentVersion: 2, rightsId: 'right-1', rightsVersion: 3,
      intendedVisibility: 'PLATFORM_PUBLIC', verdict: 'APPROVED',
      reviewerAccountId: 'editor', reviewerActive: true,
      reviewerGlobalRole: 'SUPER_ADMIN', reviewerActionAllowed: true,
      reviewerExplicitDeny: false, reviewerAuthorityVersionId: 'review-grant-1',
      scopeContentVersionId: 'cv-1', snapshotCurrent: true, reviewedAtMs: 900 },
    eligibility: { status: 'ELIGIBLE', policyVersionId: 'policy-1',
      requiredConsentSatisfied: true, requestedMarketKeys: ['market-a'],
      snapshotCurrent: true },
  };
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}
function check(name: string, change: (input: PublicTextPublicationInput) => void,
  reason: PublicationReason): void {
  test(name, () => {
    const input = validInput();
    change(input);
    const before = structuredClone(input);
    freeze(input);
    const result = evaluatePublicTextPublication(input);
    assert.equal(result.allowed, false);
    assert.equal(result.reason, reason);
    assert.deepEqual(input, before);
    assert.equal('body' in result, false);
    assert.equal('evidenceVerified' in result, false);
  });
}
test('C01 accepts current reviewed personal text without mutation', () => {
  const input = validInput(), before = structuredClone(input);
  freeze(input);
  assert.deepEqual(evaluatePublicTextPublication(input), {
    allowed: true, reason: 'ELIGIBLE_FOR_PUBLICATION', contentVersionId: 'cv-1',
  });
  assert.deepEqual(input, before);
});
const cases: Array<[string, (i: PublicTextPublicationInput) => void, PublicationReason]> = [
  ['C02 publisher inactive', i => { i.publisher.isActive = false; }, 'PUBLISHER_NOT_AUTHORIZED'],
  ['C02 publisher stale', i => { i.publisher.snapshotCurrent = false; }, 'PUBLISHER_NOT_AUTHORIZED'],
  ['C02 publisher denied', i => { i.publisher.explicitDeny = true; }, 'PUBLISHER_NOT_AUTHORIZED'],
  ['C02 publisher action revoked', i => { i.publisher.actionAllowed = false; }, 'PUBLISHER_NOT_AUTHORIZED'],
  ['C02 publisher wrong scope', i => { i.publisher.scopeContentVersionId = 'cv-2'; }, 'PUBLISHER_NOT_AUTHORIZED'],
  ...(['ORG_ADMIN','TEACHER','USER'] as const).map(role =>
    [`C02 role ${role}`, (i: PublicTextPublicationInput) => { i.publisher.globalRole = role; }, 'PUBLISHER_NOT_AUTHORIZED'] as [string, (i: PublicTextPublicationInput) => void, PublicationReason]),
  ['C03 video', i => { i.candidate.kind = 'VIDEO'; }, 'UNSUPPORTED_PUBLICATION_SCOPE'],
  ['C03 assets', i => { i.candidate.assetIds = ['asset-1']; }, 'UNSUPPORTED_PUBLICATION_SCOPE'],
  ['C03 organization', i => { i.candidate.organizationId = 'org-1'; }, 'UNSUPPORTED_PUBLICATION_SCOPE'],
  ['C03 source', i => { i.candidate.sourceScope = 'ORGANIZATION'; }, 'UNSUPPORTED_PUBLICATION_SCOPE'],
  ['C03 visibility', i => { i.intendedVisibility = 'PUBLIC_SCHOOL'; }, 'UNSUPPORTED_PUBLICATION_SCOPE'],
  ...(['DRAFT','PUBLISHED','RETIRED'] as const).map(state =>
    [`C04 state ${state}`, (i: PublicTextPublicationInput) => { i.candidate.state = state; }, 'STATE_NOT_REVIEWABLE'] as [string, (i: PublicTextPublicationInput) => void, PublicationReason]),
  ['C04 version', i => { i.expectedVersion = 1; }, 'VERSION_CONFLICT'],
  ['C05 rights id', i => { i.rights.id = 'other'; }, 'RIGHTS_BINDING_MISMATCH'],
  ['C05 rights owner', i => { i.rights.ownerAccountId = 'other'; }, 'RIGHTS_BINDING_MISMATCH'],
  ['C05 pending rights', i => { i.rights.reviewState = 'PENDING'; }, 'RIGHTS_NOT_VERIFIED'],
  ['C05 revoked rights', i => { i.rights.reviewState = 'REVOKED'; }, 'RIGHTS_NOT_VERIFIED'],
  ['C05 evidence', i => { i.rights.evidenceVerified = false; }, 'RIGHTS_NOT_VERIFIED'],
  ['C06 expiry equality', i => { i.nowMs = 2000; }, 'RIGHTS_EXPIRED'],
  ['C06 expired', i => { i.nowMs = 2001; }, 'RIGHTS_EXPIRED'],
  ['C07 candidate id', i => { i.review.contentVersionId = 'other'; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 revision', i => { i.review.contentRevision = 2; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 approved version', i => { i.review.approvedContentVersion = 1; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 rights id', i => { i.review.rightsId = 'other'; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 rights version', i => { i.review.rightsVersion = 2; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 visibility', i => { i.review.intendedVisibility = 'PRIVATE'; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 verdict', i => { i.review.verdict = 'REJECTED'; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 stale', i => { i.review.snapshotCurrent = false; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C07 version token', i => { i.candidate.version = 3; i.expectedVersion = 3; }, 'REVIEW_STALE_OR_MISMATCHED'],
  ['C08 self review', i => { i.review.reviewerAccountId = 'author'; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C08 inactive', i => { i.review.reviewerActive = false; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C08 role', i => { i.review.reviewerGlobalRole = 'ORG_ADMIN'; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C08 revoked action', i => { i.review.reviewerActionAllowed = false; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C08 denied', i => { i.review.reviewerExplicitDeny = true; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C08 scope', i => { i.review.scopeContentVersionId = 'other'; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C08 future', i => { i.review.reviewedAtMs = 1001; }, 'REVIEWER_NOT_AUTHORIZED'],
  ['C09 unknown', i => { i.eligibility.status = 'UNKNOWN'; }, 'ELIGIBILITY_UNRESOLVED'],
  ['C09 restricted', i => { i.eligibility.status = 'RESTRICTED'; }, 'ELIGIBILITY_UNRESOLVED'],
  ['C09 consent', i => { i.eligibility.requiredConsentSatisfied = false; }, 'ELIGIBILITY_UNRESOLVED'],
  ['C09 stale', i => { i.eligibility.snapshotCurrent = false; }, 'ELIGIBILITY_UNRESOLVED'],
  ['C10 market', i => { i.eligibility.requestedMarketKeys = ['market-b']; }, 'MARKET_NOT_ALLOWED'],
  ['C10 empty requested', i => { i.eligibility.requestedMarketKeys = []; }, 'MARKET_NOT_ALLOWED'],
  ['C10 wildcard requested', i => { i.eligibility.requestedMarketKeys = ['*']; }, 'MARKET_NOT_ALLOWED'],
  ['C10 empty allowed', i => { i.rights.allowedMarketKeys = []; }, 'MARKET_NOT_ALLOWED'],
  ['C10 wildcard allowed', i => { i.rights.allowedMarketKeys = ['market-a','*']; }, 'MARKET_NOT_ALLOWED'],
  ['BOUNDARIES title 256', i => { i.candidate.title = '😀'.repeat(256); }, 'INVALID_SNAPSHOT'],
  ['BOUNDARIES body 20001', i => { i.candidate.body = '😀'.repeat(20001); }, 'INVALID_SNAPSHOT'],
  ['BOUNDARIES title whitespace', i => { i.candidate.title = '   '; }, 'INVALID_SNAPSHOT'],
  ['BOUNDARIES body whitespace', i => { i.candidate.body = '  '; }, 'INVALID_SNAPSHOT'],
  ['BOUNDARIES locale short', i => { i.candidate.locale = 'a'; }, 'INVALID_SNAPSHOT'],
  ['BOUNDARIES locale long', i => { i.candidate.locale = 'a'.repeat(36); }, 'INVALID_SNAPSHOT'],
  ['PRECEDENCE deny before expiry', i => { i.publisher.explicitDeny = true; i.nowMs = 2000; }, 'PUBLISHER_NOT_AUTHORIZED'],
  ['PRECEDENCE state before version', i => { i.candidate.state = 'DRAFT'; i.expectedVersion = 1; }, 'STATE_NOT_REVIEWABLE'],
  ['PRECEDENCE rights binding before review', i => { i.rights.id = 'other'; i.review.verdict = 'REJECTED'; }, 'RIGHTS_BINDING_MISMATCH'],
  ['PRECEDENCE review before eligibility', i => { i.review.verdict = 'REJECTED'; i.eligibility.status = 'UNKNOWN'; }, 'REVIEW_STALE_OR_MISMATCHED'],
];
for (const [name, mutate, reason] of cases) check(name, mutate, reason);
test('C06 valid expiry and unbounded explicit null', () => {
  for (const expiry of [2000, null]) {
    const i = validInput(); i.nowMs = 1999; i.rights.validUntilMs = expiry;
    assert.equal(evaluatePublicTextPublication(i).allowed, true);
  }
});
test('C08 reviewer may be publisher but not author', () => {
  assert.equal(evaluatePublicTextPublication(validInput()).allowed, true);
});
test('BOUNDARIES valid Unicode limits', () => {
  const i = validInput(); i.candidate.title = '😀'.repeat(255);
  i.candidate.body = '😀'.repeat(20000); i.candidate.locale = 'a'.repeat(35);
  assert.equal(evaluatePublicTextPublication(i).allowed, true);
  i.candidate.locale = 'ar';
  assert.equal(evaluatePublicTextPublication(i).allowed, true);
});
test('C10 rights revoked after earlier successful decision', () => {
  const i = validInput();
  assert.equal(evaluatePublicTextPublication(i).allowed, true);
  i.rights.reviewState = 'REVOKED';
  assert.equal(evaluatePublicTextPublication(i).reason, 'RIGHTS_NOT_VERIFIED');
});
test('C02 malformed runtime values reject without throw', () => {
  const invalid: unknown[] = [null, [], {}, { ...validInput(), nowMs: NaN },
    { ...validInput(), nowMs: Infinity }, { ...validInput(), nowMs: -1 },
    { ...validInput(), expectedVersion: 0 }, { ...validInput(), expectedVersion: 1.5 },
    { ...validInput(), expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...validInput(), publisher: { ...validInput().publisher, isActive: 'true' } },
    { ...validInput(), candidate: { ...validInput().candidate, id: '' } },
    { ...validInput(), rights: { ...validInput().rights, validUntilMs: undefined } },
    { ...validInput(), rights: { ...validInput().rights, allowedMarketKeys: 'market-a' } },
    { ...validInput(), eligibility: null }];
  for (const value of invalid) {
    assert.equal(evaluatePublicTextPublication(value as PublicTextPublicationInput).reason,
      'INVALID_SNAPSHOT');
  }
});
