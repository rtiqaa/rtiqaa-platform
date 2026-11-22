import type { LearningActivityDefinition } from './learningActivity.ts';
export type ContentKind = 'TEXT';
export type ContentScope = 'PERSONAL' | 'ORGANIZATION';
export type ContentItemStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'RETIRED' | 'REVOKED';
export type ContentVersionState = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'RETIRED' | 'REVOKED';
export type ContentVisibility = 'PRIVATE' | 'IN_REVIEW' | 'PLATFORM_PUBLIC';

export interface ContentItem {
  id: string;
  ownerAccountId: string;
  sourceScope: ContentScope;
  organizationId?: string;
  kind: ContentKind;
  currentPublishedVersion?: number;
  status: ContentItemStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ContentRightsRecord {
  id: string;
  contentItemId: string;
  ownerAccountId: string;
  version: number;
  reviewState: 'PENDING' | 'VERIFIED' | 'REJECTED';
  evidenceVerified: boolean;
  allowedMarketKeys: string[];
  validUntilMs: number | null;
  licenseType: string;
  attribution?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContentVersionRecord {
  id: string;
  contentItemId: string;
  rightsId: string;
  version: number;
  revision: number;
  locale: string;
  title: string;
  summary?: string;
  body: string;
  assetIds: string[];
  visibility: ContentVisibility;
  state: ContentVersionState;
  publishedAt?: string;
  publishedBy?: string;
  revokedAt?: string;
  revokedBy?: string;
  revocationReason?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ContentReviewRecord {
  id: string;
  contentVersionId: string;
  contentRevision: number;
  approvedContentVersion: number;
  rightsId: string;
  rightsVersion: number;
  intendedVisibility: string;
  verdict: 'APPROVED' | 'REJECTED';
  reviewerAccountId: string;
  reviewNotes?: string;
  reviewedAtMs: number;
}

export interface CatalogItemSummary {
  id: string;
  contentItemId: string;
  version: number;
  locale: string;
  title: string;
  summary?: string;
  kind: ContentKind;
  licenseType: string;
  attribution?: string;
  publishedAt: string;
}

export interface LearningOption {
  id: string;
  text: string;
}

export interface PublicLearningActivity {
  prompt: string;
  options: LearningOption[];
}

export interface CatalogItemDetail extends CatalogItemSummary {
  body: string;
  allowedMarkets: string[];
  metadata?: Record<string, unknown>;
  activity?: PublicLearningActivity;
}

export interface PublishContentVersionParams {
  contentVersionId: string;
  publisherAccountId: string;
  publisherGlobalRole: string;
  publisherIsActive: boolean;
  expectedVersion: number;
  nowMs?: number;
  requestedMarketKeys: string[];
}

export interface RevokeContentVersionParams {
  contentVersionId: string;
  actorAccountId: string;
  actorGlobalRole: string;
  reason: string;
}

export interface CreateContentItemParams {
  ownerAccountId: string;
  sourceScope: ContentScope;
  organizationId?: string;
  kind?: ContentKind;
}

export interface CreateContentRightsParams {
  contentItemId: string;
  ownerAccountId: string;
  allowedMarketKeys: string[];
  licenseType?: string;
  attribution?: string;
  validUntilMs?: number | null;
}

export interface CreateContentVersionParams {
  contentItemId: string;
  rightsId: string;
  locale: string;
  title: string;
  summary?: string;
  body: string;
  assetIds?: string[];
  activity?: LearningActivityDefinition;
}
