import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import { storedTimestamp } from '../memoryReadModelSupport.ts';
import { evaluatePublicTextPublication } from './publicationPolicy.ts';
import {
  parseLearningActivity,
  projectLearningActivity,
  publicLearningMetadata,
} from './learningActivity.ts';
import type {
  PublicationAuthority,
  PublicationCandidate,
  PublicationRights,
  PublicationReview,
} from './publicationPolicyTypes.ts';
import type {
  ContentItem,
  ContentRightsRecord,
  ContentVersionRecord,
  ContentReviewRecord,
  CatalogItemSummary,
  CatalogItemDetail,
  CreateContentItemParams,
  CreateContentRightsParams,
  CreateContentVersionParams,
  PublishContentVersionParams,
  RevokeContentVersionParams,
  ContentScope,
  ContentKind,
  ContentItemStatus,
} from './contentPublicationTypes.ts';

export const safeParseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export const parseStringArray = (value: unknown = ''): string[] => {
  const candidate = typeof value === 'string' ? safeParseJson(value) : value;
  if (!Array.isArray(candidate)) return [];
  return candidate.map(String);
};

const parseOptionalString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed;
};

const parseOptionalDateIso = (value: unknown): string | undefined => {
  if (!value) return undefined;
  return storedTimestamp(value as Date | string);
};

const parseDateEpochMs = (value: unknown): number | null => {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  if (!Number.isFinite(time)) return null;
  return time;
};

const parseMetadataObject = (value: unknown): Record<string, unknown> => {
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return {};
};

export class ContentPublicationPersistence {
  private readonly memoryItems = new Map<string, ContentItem>();
  private readonly memoryRights = new Map<string, ContentRightsRecord>();
  private readonly memoryVersions = new Map<string, ContentVersionRecord>();
  private readonly memoryReviews = new Map<string, ContentReviewRecord>();

  constructor(private readonly getPool: () => Pool | null = getPostgresPool) {}

  reset(): void {
    this.memoryItems.clear();
    this.memoryRights.clear();
    this.memoryVersions.clear();
    this.memoryReviews.clear();
  }

  private static async querySingleRow<T>(
    pool: Pool,
    query: string,
    params: unknown[],
    mapper: (row: Record<string, unknown>) => T
  ): Promise<T | null> {
    const res = await pool.query(query, params);
    if (res.rows.length === 0) return null;
    return mapper(res.rows[0]);
  }

  // --- Content Items ---
  async createContentItem(params: CreateContentItemParams): Promise<ContentItem> {
    const id = `citem_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const item: ContentItem = {
      id,
      ownerAccountId: params.ownerAccountId,
      sourceScope: params.sourceScope,
      organizationId: params.organizationId,
      kind: params.kind ?? 'TEXT',
      status: 'DRAFT',
      createdAt: now,
      updatedAt: now,
    };

    const pool = this.getPool();
    if (pool) {
      await pool.query(
        'INSERT INTO published_content_items (id, owner_account_id, source_scope, organization_id, kind, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [item.id, item.ownerAccountId, item.sourceScope, item.organizationId ?? null, item.kind, item.status, item.createdAt, item.updatedAt]
      );
    }
    this.memoryItems.set(item.id, item);
    return item;
  }

  private static mapContentItemRow(row: Record<string, unknown>): ContentItem {
    return {
      id: String(row.id),
      ownerAccountId: String(row.owner_account_id),
      sourceScope: String(row.source_scope) as ContentScope,
      organizationId: row.organization_id ? String(row.organization_id) : undefined,
      kind: String(row.kind) as ContentKind,
      currentPublishedVersion: row.current_published_version ? Number(row.current_published_version) : undefined,
      status: String(row.status) as ContentItemStatus,
      createdAt: storedTimestamp(row.created_at as Date | string),
      updatedAt: storedTimestamp(row.updated_at as Date | string),
    };
  }

  async getContentItemById(id: string): Promise<ContentItem | null> {
    const pool = this.getPool();
    if (pool) {
      return await ContentPublicationPersistence.querySingleRow(
        pool,
        'SELECT * FROM published_content_items WHERE id = $1',
        [id],
        ContentPublicationPersistence.mapContentItemRow
      );
    }
    return this.memoryItems.get(id) ?? null;
  }

  async getContentItemsByOwnerAccountId(ownerAccountId: string): Promise<ContentItem[]> {
    const pool = this.getPool();
    if (pool) {
      const res = await pool.query(
        'SELECT * FROM published_content_items WHERE owner_account_id = $1 ORDER BY created_at DESC',
        [ownerAccountId]
      );
      return res.rows.map(ContentPublicationPersistence.mapContentItemRow);
    }
    return Array.from(this.memoryItems.values())
      .filter((item) => item.ownerAccountId === ownerAccountId)
      .sort((first, second) => new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime());
  }

  // --- Content Rights ---
  private static async insertRightsPostgres(pool: Pool, rights: ContentRightsRecord): Promise<void> {
    const validUntil = rights.validUntilMs ? new Date(rights.validUntilMs) : null;
    await pool.query(
      'INSERT INTO content_rights (id, content_item_id, owner_account_id, version, review_state, evidence_verified, allowed_market_keys, valid_until, license_type, attribution, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
      [
        rights.id,
        rights.contentItemId,
        rights.ownerAccountId,
        rights.version,
        rights.reviewState,
        rights.evidenceVerified,
        JSON.stringify(rights.allowedMarketKeys),
        validUntil,
        rights.licenseType,
        rights.attribution ?? null,
        rights.createdAt,
        rights.updatedAt,
      ]
    );
  }

  async createContentRights(params: CreateContentRightsParams): Promise<ContentRightsRecord> {
    const id = `crights_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const rights: ContentRightsRecord = {
      id,
      contentItemId: params.contentItemId,
      ownerAccountId: params.ownerAccountId,
      version: 1,
      reviewState: 'PENDING',
      evidenceVerified: false,
      allowedMarketKeys: params.allowedMarketKeys,
      validUntilMs: params.validUntilMs ?? null,
      licenseType: params.licenseType ?? 'CC_BY_4_0',
      attribution: params.attribution,
      createdAt: now,
      updatedAt: now,
    };

    const pool = this.getPool();
    if (pool) {
      await ContentPublicationPersistence.insertRightsPostgres(pool, rights);
    }
    this.memoryRights.set(rights.id, rights);
    return rights;
  }

  private static mapContentRightsRow(row: Record<string, unknown>): ContentRightsRecord {
    return {
      id: String(row.id),
      contentItemId: String(row.content_item_id),
      ownerAccountId: String(row.owner_account_id),
      version: Number(row.version),
      reviewState: String(row.review_state) as 'PENDING' | 'VERIFIED' | 'REJECTED',
      evidenceVerified: Boolean(row.evidence_verified),
      allowedMarketKeys: parseStringArray(row.allowed_market_keys),
      validUntilMs: parseDateEpochMs(row.valid_until),
      licenseType: String(row.license_type),
      attribution: parseOptionalString(row.attribution),
      createdAt: storedTimestamp(row.created_at as Date | string),
      updatedAt: storedTimestamp(row.updated_at as Date | string),
    };
  }

  async getContentRightsById(id: string): Promise<ContentRightsRecord | null> {
    const pool = this.getPool();
    if (pool) {
      return await ContentPublicationPersistence.querySingleRow(
        pool,
        'SELECT * FROM content_rights WHERE id = $1',
        [id],
        ContentPublicationPersistence.mapContentRightsRow
      );
    }
    return this.memoryRights.get(id) ?? null;
  }

  async verifyContentRights(id: string): Promise<ContentRightsRecord | null> {
    const rights = await this.getContentRightsById(id);
    if (!rights) return null;
    rights.reviewState = 'VERIFIED';
    rights.evidenceVerified = true;
    rights.updatedAt = new Date().toISOString();

    const pool = this.getPool();
    if (pool) {
      await pool.query(
        "UPDATE content_rights SET review_state = 'VERIFIED', evidence_verified = true, updated_at = clock_timestamp() WHERE id = $1",
        [id]
      );
    }
    this.memoryRights.set(id, rights);
    return rights;
  }

  private async getNextVersionNumber(contentItemId: string): Promise<number> {
    const pool = this.getPool();
    if (pool) {
      const res = await pool.query(
        'SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM published_content_versions WHERE content_item_id = $1',
        [contentItemId]
      );
      return Number(res.rows[0].next_version);
    }
    const matching = Array.from(this.memoryVersions.values()).filter(
      (ver) => ver.contentItemId === contentItemId
    );
    const maxVer = matching.reduce((max, ver) => Math.max(max, ver.version), 0);
    return maxVer + 1;
  }

  // --- Content Versions ---
  private static assertVersionCreationBindings(item: ContentItem | null, rights: ContentRightsRecord | null): void {
    if (!item) throw new Error('CONTENT_ITEM_NOT_FOUND');
    if (!rights) throw new Error('RIGHTS_NOT_FOUND');
    if (rights.contentItemId !== item.id) throw new Error('RIGHTS_BINDING_MISMATCH');
  }

  private static async insertVersionPostgres(pool: Pool, version: ContentVersionRecord): Promise<void> {
    await pool.query(
      'INSERT INTO published_content_versions (id, content_item_id, rights_id, version, revision, locale, title, summary, body, asset_ids, visibility, state, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)',
      [
        version.id,
        version.contentItemId,
        version.rightsId,
        version.version,
        version.revision,
        version.locale,
        version.title,
        version.summary ?? null,
        version.body,
        JSON.stringify(version.assetIds),
        version.visibility,
        version.state,
        version.createdAt,
        version.updatedAt,
      ]
    );
  }

  async createContentVersion(params: CreateContentVersionParams): Promise<ContentVersionRecord> {
    const activity = parseLearningActivity(params.activity);
    const item = await this.getContentItemById(params.contentItemId);
    const rights = await this.getContentRightsById(params.rightsId);
    ContentPublicationPersistence.assertVersionCreationBindings(item, rights);

    const id = `cver_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const versionNumber = await this.getNextVersionNumber(params.contentItemId);

    const version: ContentVersionRecord = {
      id,
      contentItemId: params.contentItemId,
      rightsId: params.rightsId,
      version: versionNumber,
      revision: 1,
      locale: params.locale,
      title: params.title,
      summary: params.summary,
      body: params.body,
      assetIds: params.assetIds ?? [],
      metadata: activity ? { personalLearningActivity: activity } : undefined,
      visibility: 'PRIVATE',
      state: 'DRAFT',
      createdAt: now,
      updatedAt: now,
    };

    const pool = this.getPool();
    if (pool) {
      await ContentPublicationPersistence.insertVersionPostgres(pool, version);
    }
    this.memoryVersions.set(version.id, version);
    return version;
  }

  private static mapContentVersionRow(row: Record<string, unknown>): ContentVersionRecord {
    return {
      id: String(row.id),
      contentItemId: String(row.content_item_id),
      rightsId: String(row.rights_id),
      version: Number(row.version),
      revision: Number(row.revision),
      locale: String(row.locale),
      title: String(row.title),
      summary: parseOptionalString(row.summary),
      body: String(row.body),
      assetIds: parseStringArray(row.asset_ids),
      visibility: String(row.visibility) as 'PRIVATE' | 'IN_REVIEW' | 'PLATFORM_PUBLIC',
      state: String(row.state) as 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'RETIRED' | 'REVOKED',
      publishedAt: parseOptionalDateIso(row.published_at),
      publishedBy: parseOptionalString(row.published_by),
      revokedAt: parseOptionalDateIso(row.revoked_at),
      revokedBy: parseOptionalString(row.revoked_by),
      revocationReason: parseOptionalString(row.revocation_reason),
      metadata: parseMetadataObject(row.metadata),
      createdAt: storedTimestamp(row.created_at as Date | string),
      updatedAt: storedTimestamp(row.updated_at as Date | string),
    };
  }

  async getContentVersionById(id: string): Promise<ContentVersionRecord | null> {
    const pool = this.getPool();
    if (pool) {
      return await ContentPublicationPersistence.querySingleRow(
        pool,
        'SELECT * FROM published_content_versions WHERE id = $1',
        [id],
        ContentPublicationPersistence.mapContentVersionRow
      );
    }
    return this.memoryVersions.get(id) ?? null;
  }

  async getContentVersionsByItemId(contentItemId: string): Promise<ContentVersionRecord[]> {
    const pool = this.getPool();
    if (pool) {
      const res = await pool.query(
        'SELECT * FROM published_content_versions WHERE content_item_id = $1 ORDER BY version DESC, revision DESC',
        [contentItemId]
      );
      return res.rows.map(ContentPublicationPersistence.mapContentVersionRow);
    }
    return Array.from(this.memoryVersions.values())
      .filter((version) => version.contentItemId === contentItemId)
      .sort((first, second) => {
        if (first.version !== second.version) return second.version - first.version;
        return second.revision - first.revision;
      });
  }

  async submitForReview(versionId: string): Promise<ContentVersionRecord> {
    const version = await this.getContentVersionById(versionId);
    if (!version) throw new Error('VERSION_NOT_FOUND');
    if (version.state !== 'DRAFT') throw new Error('STATE_NOT_DRAFT');

    const rights = await this.getContentRightsById(version.rightsId);
    if (!rights) throw new Error('RIGHTS_NOT_FOUND');

    const pool = this.getPool();
    if (pool) {
      const result = await pool.query(
        "UPDATE published_content_versions SET state = 'IN_REVIEW', visibility = 'IN_REVIEW', updated_at = clock_timestamp() WHERE id = $1 AND state = 'DRAFT' RETURNING updated_at",
        [versionId]
      );
      if (result.rowCount !== 1) throw new Error('CONCURRENT_STATE_CONFLICT');
      version.updatedAt = storedTimestamp(result.rows[0].updated_at as Date | string);
    } else {
      version.updatedAt = new Date().toISOString();
    }
    // Mutate the cached object only after the conditional database update succeeds.
    version.state = 'IN_REVIEW';
    version.visibility = 'IN_REVIEW';
    this.memoryVersions.set(versionId, version);
    return version;
  }

  // --- Content Reviews ---
  private static assertReviewPreconditions(version: ContentVersionRecord | null, rights: ContentRightsRecord | null): void {
    if (!version) throw new Error('VERSION_NOT_FOUND');
    if (version.state !== 'IN_REVIEW') throw new Error('VERSION_NOT_IN_REVIEW');
    if (!rights) throw new Error('RIGHTS_NOT_FOUND');
  }

  private static async insertReviewPostgres(pool: Pool, review: ContentReviewRecord, nowMs: number): Promise<void> {
    await pool.query(
      'INSERT INTO content_publication_reviews (id, content_version_id, content_revision, approved_content_version, rights_id, rights_version, intended_visibility, verdict, reviewer_account_id, review_notes, reviewed_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, to_timestamp($11 / 1000.0))',
      [
        review.id,
        review.contentVersionId,
        review.contentRevision,
        review.approvedContentVersion,
        review.rightsId,
        review.rightsVersion,
        review.intendedVisibility,
        review.verdict,
        review.reviewerAccountId,
        review.reviewNotes ?? null,
        nowMs,
      ]
    );
  }

  async createReview(params: {
    contentVersionId: string;
    verdict: 'APPROVED' | 'REJECTED';
    reviewerAccountId: string;
    reviewNotes?: string;
  }): Promise<ContentReviewRecord> {
    const version = await this.getContentVersionById(params.contentVersionId);
    const rights = version ? await this.getContentRightsById(version.rightsId) : null;
    ContentPublicationPersistence.assertReviewPreconditions(version, rights);

    const id = `crev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const nowMs = Date.now();
    const review: ContentReviewRecord = {
      id,
      contentVersionId: (version as ContentVersionRecord).id,
      contentRevision: (version as ContentVersionRecord).revision,
      approvedContentVersion: (version as ContentVersionRecord).version,
      rightsId: (rights as ContentRightsRecord).id,
      rightsVersion: (rights as ContentRightsRecord).version,
      intendedVisibility: 'PLATFORM_PUBLIC',
      verdict: params.verdict,
      reviewerAccountId: params.reviewerAccountId,
      reviewNotes: params.reviewNotes,
      reviewedAtMs: nowMs,
    };

    const pool = this.getPool();
    if (pool) {
      await ContentPublicationPersistence.insertReviewPostgres(pool, review, nowMs);
    }
    this.memoryReviews.set(review.id, review);
    return review;
  }

  private static mapContentReviewRow(row: Record<string, unknown>): ContentReviewRecord {
    const reviewedAtMs = row.reviewed_at instanceof Date
      ? row.reviewed_at.getTime()
      : new Date(String(row.reviewed_at)).getTime();

    return {
      id: String(row.id),
      contentVersionId: String(row.content_version_id),
      contentRevision: Number(row.content_revision),
      approvedContentVersion: Number(row.approved_content_version),
      rightsId: String(row.rights_id),
      rightsVersion: Number(row.rights_version),
      intendedVisibility: String(row.intended_visibility),
      verdict: String(row.verdict) as 'APPROVED' | 'REJECTED',
      reviewerAccountId: String(row.reviewer_account_id),
      reviewNotes: row.review_notes ? String(row.review_notes) : undefined,
      reviewedAtMs: Number.isFinite(reviewedAtMs) ? reviewedAtMs : Date.now(),
    };
  }

  async getLatestReviewForVersion(versionId: string): Promise<ContentReviewRecord | null> {
    const pool = this.getPool();
    if (pool) {
      const res = await pool.query(
        'SELECT * FROM content_publication_reviews WHERE content_version_id = $1 ORDER BY reviewed_at DESC LIMIT 1',
        [versionId]
      );
      if (res.rows.length === 0) return null;
      return ContentPublicationPersistence.mapContentReviewRow(res.rows[0]);
    }
    const matching = Array.from(this.memoryReviews.values())
      .filter((rev) => rev.contentVersionId === versionId)
      .sort((first, second) => second.reviewedAtMs - first.reviewedAtMs);
    return matching[0] ?? null;
  }

  private static buildPublisherSnapshot(params: PublishContentVersionParams): PublicationAuthority {
    return {
      accountId: params.publisherAccountId,
      isActive: params.publisherIsActive,
      globalRole: params.publisherGlobalRole,
      snapshotCurrent: true,
      actionAllowed: true,
      explicitDeny: false,
      authorityVersionId: `auth_${params.publisherAccountId}`,
      scopeContentVersionId: params.contentVersionId,
    };
  }

  private static buildCandidateSnapshot(item: ContentItem, version: ContentVersionRecord, rights: ContentRightsRecord): PublicationCandidate {
    return {
      id: version.id,
      contentItemId: item.id,
      ownerAccountId: item.ownerAccountId,
      rightsId: rights.id,
      version: version.version,
      revision: version.revision,
      kind: item.kind,
      sourceScope: item.sourceScope,
      organizationId: item.organizationId,
      locale: version.locale,
      title: version.title,
      body: version.body,
      assetIds: version.assetIds,
      state: version.state,
    };
  }

  private static buildRightsSnapshot(rights: ContentRightsRecord): PublicationRights {
    return {
      id: rights.id,
      ownerAccountId: rights.ownerAccountId,
      version: rights.version,
      reviewState: rights.reviewState,
      evidenceVerified: rights.evidenceVerified,
      allowedMarketKeys: rights.allowedMarketKeys,
      validUntilMs: rights.validUntilMs,
    };
  }

  private static buildReviewSnapshot(review: ContentReviewRecord, versionId: string): PublicationReview {
    return {
      id: review.id,
      contentVersionId: review.contentVersionId,
      contentRevision: review.contentRevision,
      approvedContentVersion: review.approvedContentVersion,
      rightsId: review.rightsId,
      rightsVersion: review.rightsVersion,
      intendedVisibility: review.intendedVisibility,
      verdict: review.verdict,
      reviewerAccountId: review.reviewerAccountId,
      reviewerActive: true,
      reviewerGlobalRole: 'SUPER_ADMIN',
      reviewerActionAllowed: true,
      reviewerExplicitDeny: false,
      reviewerAuthorityVersionId: `rev_auth_${review.reviewerAccountId}`,
      scopeContentVersionId: versionId,
      snapshotCurrent: true,
      reviewedAtMs: review.reviewedAtMs,
    };
  }

  private static validateEntityPresence(version: unknown, item: unknown, rights: unknown, review: unknown): string | null {
    const missingIndex = [version, item, rights, review].findIndex((entity) => !entity);
    const errorLookup: Record<number, string> = {
      0: 'VERSION_NOT_FOUND',
      1: 'CONTENT_ITEM_NOT_FOUND',
      2: 'RIGHTS_NOT_FOUND',
      3: 'REVIEW_STALE_OR_MISMATCHED',
    };
    return errorLookup[missingIndex] ?? null;
  }

  private static assertPublishPreconditions(
    version: ContentVersionRecord | null,
    item: ContentItem | null,
    rights: ContentRightsRecord | null,
    review: ContentReviewRecord | null,
  ): {
    version: ContentVersionRecord;
    item: ContentItem;
    rights: ContentRightsRecord;
    review: ContentReviewRecord;
  } {
    const error = ContentPublicationPersistence.validateEntityPresence(version, item, rights, review);
    if (error) throw new Error(error);
    if (version?.state !== 'IN_REVIEW') throw new Error('CONCURRENT_STATE_CONFLICT');

    return {
      version: version as ContentVersionRecord,
      item: item as ContentItem,
      rights: rights as ContentRightsRecord,
      review: review as ContentReviewRecord,
    };
  }

  private static assertRightsPolicyEligibility(rights: ContentRightsRecord, nowMs: number): void {
    if (!ContentPublicationPersistence.isRightsTermValid(rights, nowMs)) {
      throw new Error('PUBLICATION_DENIED:RIGHTS_EXPIRED');
    }
    if (!rights.evidenceVerified) {
      throw new Error('PUBLICATION_DENIED:RIGHTS_NOT_VERIFIED');
    }
  }

  private static enforcePublicationPolicy(
    nowMs: number,
    params: PublishContentVersionParams,
    item: ContentItem,
    version: ContentVersionRecord,
    rights: ContentRightsRecord,
    review: ContentReviewRecord
  ): void {
    ContentPublicationPersistence.assertRightsPolicyEligibility(rights, nowMs);

    const decision = evaluatePublicTextPublication({
      nowMs,
      expectedVersion: params.expectedVersion,
      intendedVisibility: 'PLATFORM_PUBLIC',
      publisher: ContentPublicationPersistence.buildPublisherSnapshot(params),
      candidate: ContentPublicationPersistence.buildCandidateSnapshot(item, version, rights),
      rights: ContentPublicationPersistence.buildRightsSnapshot(rights),
      review: ContentPublicationPersistence.buildReviewSnapshot(review, version.id),
      eligibility: {
        status: 'ELIGIBLE',
        policyVersionId: 'PK05_POLICY_V1',
        requiredConsentSatisfied: true,
        requestedMarketKeys: params.requestedMarketKeys,
        snapshotCurrent: true,
      },
    });

    if (!decision.allowed) {
      throw new Error(`PUBLICATION_DENIED:${decision.reason}`);
    }
  }

  private static async executePostgresPublish(
    pool: Pool,
    versionId: string,
    expectedVersion: number,
    itemId: string,
    versionNumber: number,
    publisherAccountId: string,
    publishedAt: string,
    jobPayload: string,
  ): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updateRes = await client.query(
        "UPDATE published_content_versions SET state = 'PUBLISHED', visibility = 'PLATFORM_PUBLIC', published_at = $1, published_by = $2, updated_at = $1 WHERE id = $3 AND version = $4 AND state = 'IN_REVIEW'",
        [publishedAt, publisherAccountId, versionId, expectedVersion]
      );
      if (updateRes.rowCount === 0) throw new Error('CONCURRENT_STATE_CONFLICT');

      await client.query(
        "UPDATE published_content_items SET status = 'PUBLISHED', current_published_version = $1, updated_at = $2 WHERE id = $3",
        [versionNumber, publishedAt, itemId]
      );

      const jobId = `job_pub_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      await client.query(
        'INSERT INTO outbox_jobs (id, type, payload, max_retries) VALUES ($1, $2, $3, $4)',
        [jobId, 'CONTENT_PUBLICATION_NOTIFICATION', jobPayload, 3]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async fetchPublishEntities(versionId: string): Promise<{
    version: ContentVersionRecord | null;
    item: ContentItem | null;
    rights: ContentRightsRecord | null;
    review: ContentReviewRecord | null;
  }> {
    const version = await this.getContentVersionById(versionId);
    if (!version) return { version: null, item: null, rights: null, review: null };

    const item = await this.getContentItemById(version.contentItemId);
    const rights = await this.getContentRightsById(version.rightsId);
    const review = await this.getLatestReviewForVersion(version.id);
    return { version, item, rights, review };
  }

  private static applyPublishState(
    version: ContentVersionRecord,
    item: ContentItem,
    publisherAccountId: string,
    publishedAt: string
  ): void {
    version.state = 'PUBLISHED';
    version.visibility = 'PLATFORM_PUBLIC';
    version.publishedAt = publishedAt;
    version.publishedBy = publisherAccountId;
    version.updatedAt = publishedAt;

    item.status = 'PUBLISHED';
    item.currentPublishedVersion = version.version;
    item.updatedAt = publishedAt;
  }

  private async persistPublishOutbox(
    params: PublishContentVersionParams,
    version: ContentVersionRecord,
    item: ContentItem,
    publishedAt: string
  ): Promise<void> {
    const pool = this.getPool();
    if (!pool) return;

    const payload = JSON.stringify({
      contentVersionId: version.id,
      contentItemId: item.id,
      version: version.version,
      title: version.title,
      publishedBy: params.publisherAccountId,
      publishedAt,
    });
    await ContentPublicationPersistence.executePostgresPublish(
      pool, version.id, params.expectedVersion, item.id, version.version, params.publisherAccountId, publishedAt, payload
    );
  }

  private savePublishMemory(version: ContentVersionRecord, item: ContentItem): void {
    this.memoryVersions.set(version.id, version);
    this.memoryItems.set(item.id, item);
  }

  private async executePublishCommit(
    params: PublishContentVersionParams,
    entities: { version: ContentVersionRecord; item: ContentItem; rights: ContentRightsRecord; review: ContentReviewRecord }
  ): Promise<ContentVersionRecord> {
    const nowMs = params.nowMs ? params.nowMs : Date.now();
    ContentPublicationPersistence.enforcePublicationPolicy(nowMs, params, entities.item, entities.version, entities.rights, entities.review);

    const publishedAt = new Date(nowMs).toISOString();
    await this.persistPublishOutbox(params, entities.version, entities.item, publishedAt);
    // Do not mutate cached entities until the PostgreSQL transaction commits.
    ContentPublicationPersistence.applyPublishState(entities.version, entities.item, params.publisherAccountId, publishedAt);
    this.savePublishMemory(entities.version, entities.item);
    return entities.version;
  }

  // --- Atomic Publication ---
  async publishContentVersionAtomic(params: PublishContentVersionParams): Promise<ContentVersionRecord> {
    const raw = await this.fetchPublishEntities(params.contentVersionId);
    const validated = ContentPublicationPersistence.assertPublishPreconditions(
      raw.version,
      raw.item,
      raw.rights,
      raw.review
    );
    return this.executePublishCommit(params, validated);
  }

  private static findRevokeError(
    actorGlobalRole: string,
    version: ContentVersionRecord | null,
  ): string | null {
    if (actorGlobalRole !== 'SUPER_ADMIN') return 'ACTOR_NOT_AUTHORIZED';
    if (!version) return 'VERSION_NOT_FOUND';
    if (version.state === 'REVOKED') return 'ALREADY_REVOKED';
    return null;
  }

  private static assertRevokePreconditions(
    actorGlobalRole: string,
    version: ContentVersionRecord | null,
    item: ContentItem | null,
  ): {
    version: ContentVersionRecord;
    item: ContentItem;
  } {
    const initialError = ContentPublicationPersistence.findRevokeError(actorGlobalRole, version);
    if (initialError) throw new Error(initialError);

    const isStateValid = version ? ['PUBLISHED', 'IN_REVIEW'].includes(version.state) : false;
    if (!isStateValid) throw new Error('CONCURRENT_STATE_CONFLICT');
    if (!item) throw new Error('CONTENT_ITEM_NOT_FOUND');

    return {
      version: version as ContentVersionRecord,
      item: item as ContentItem,
    };
  }

  private static async executePostgresRevoke(
    pool: Pool,
    versionId: string,
    actorAccountId: string,
    reason: string,
    revokedAt: string,
    item: ContentItem,
    versionNumber: number,
  ): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const revokeRes = await client.query(
        "UPDATE published_content_versions SET state = 'REVOKED', visibility = 'PRIVATE', revoked_at = $1, revoked_by = $2, revocation_reason = $3, updated_at = $1 WHERE id = $4 AND state IN ('PUBLISHED', 'IN_REVIEW')",
        [revokedAt, actorAccountId, reason, versionId]
      );
      if (revokeRes.rowCount === 0) throw new Error('CONCURRENT_STATE_CONFLICT');

      if (item.currentPublishedVersion === versionNumber) {
        await client.query("UPDATE published_content_items SET status = 'REVOKED', updated_at = $1 WHERE id = $2", [revokedAt, item.id]);
      }

      const jobId = `job_rev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const payload = JSON.stringify({ contentVersionId: versionId, contentItemId: item.id, reason, revokedBy: actorAccountId, revokedAt });
      await client.query('INSERT INTO outbox_jobs (id, type, payload, max_retries) VALUES ($1, $2, $3, $4)', [jobId, 'CONTENT_REVOCATION_NOTIFICATION', payload, 3]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // --- Revocation ---
  async revokeContentVersionAtomic(params: RevokeContentVersionParams): Promise<ContentVersionRecord> {
    const rawVersion = await this.getContentVersionById(params.contentVersionId);
    const rawItem = rawVersion ? await this.getContentItemById(rawVersion.contentItemId) : null;

    const { version, item } = ContentPublicationPersistence.assertRevokePreconditions(
      params.actorGlobalRole,
      rawVersion,
      rawItem
    );

    const revokedAt = new Date().toISOString();
    const pool = this.getPool();
    if (pool) {
      await ContentPublicationPersistence.executePostgresRevoke(pool, version.id, params.actorAccountId, params.reason, revokedAt, item, version.version);
    }

    version.state = 'REVOKED';
    version.visibility = 'PRIVATE';
    version.revokedAt = revokedAt;
    version.revokedBy = params.actorAccountId;
    version.revocationReason = params.reason;
    version.updatedAt = revokedAt;

    if (item.currentPublishedVersion === version.version) {
      item.status = 'REVOKED';
      item.updatedAt = revokedAt;
    }

    this.memoryVersions.set(version.id, version);
    this.memoryItems.set(item.id, item);
    return version;
  }

  // --- Public Learning Catalog Queries (No Org Requirement) ---
  async queryPublicCatalog(filters: {
    locale?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: CatalogItemSummary[]; total: number }> {
    const limit = Math.min(filters.limit ?? 20, 100);
    const offset = Math.max(filters.offset ?? 0, 0);

    const pool = this.getPool();
    if (pool) {
      return await ContentPublicationPersistence.queryCatalogPostgres(pool, filters, limit, offset);
    }
    // Never disguise a production database outage as an empty public catalog.
    if (process.env.NODE_ENV === 'production') throw new Error('PUBLIC_CATALOG_DATABASE_UNAVAILABLE');
    return this.queryCatalogMemory(filters, limit, offset);
  }

  private static mapCatalogItemSummaryRow(row: Record<string, unknown>): CatalogItemSummary {
    return {
      id: String(row.id),
      contentItemId: String(row.content_item_id),
      version: Number(row.version),
      locale: String(row.locale),
      title: String(row.title),
      summary: row.summary ? String(row.summary) : undefined,
      kind: String(row.kind) as ContentKind,
      licenseType: String(row.license_type),
      attribution: row.attribution ? String(row.attribution) : undefined,
      publishedAt: storedTimestamp(row.published_at as Date | string),
    };
  }

  private static buildPostgresCatalogQuery(filters: { locale?: string; search?: string }): { baseQuery: string; params: unknown[] } {
    let query =
      "SELECT v.id, v.content_item_id, v.version, v.locale, v.title, v.summary, i.kind, r.license_type, r.attribution, v.published_at FROM published_content_versions v JOIN published_content_items i ON v.content_item_id = i.id JOIN content_rights r ON v.rights_id = r.id WHERE v.visibility = 'PLATFORM_PUBLIC' AND v.state = 'PUBLISHED' AND (r.valid_until IS NULL OR r.valid_until > clock_timestamp()) AND r.review_state = 'VERIFIED' AND r.evidence_verified = true";
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filters.locale) {
      query += ` AND v.locale = $${paramIndex}`;
      paramIndex += 1;
      params.push(filters.locale);
    }
    if (filters.search) {
      query += ` AND (v.title ILIKE $${paramIndex} ESCAPE '!' OR v.summary ILIKE $${paramIndex} ESCAPE '!')`;
      params.push(`%${filters.search.replace(/[!%_]/g, character => `!${character}`)}%`);
    }

    return { baseQuery: query, params };
  }

  private static async queryCatalogPostgres(
    pool: Pool,
    filters: { locale?: string; search?: string },
    limit: number,
    offset: number
  ): Promise<{ items: CatalogItemSummary[]; total: number }> {
    const { baseQuery, params } = ContentPublicationPersistence.buildPostgresCatalogQuery(filters);

    const countRes = await pool.query(`SELECT COUNT(*) FROM (${baseQuery}) AS total_query`, params);
    const total = Number(countRes.rows[0].count);

    const pLen = params.length;
    const pageQuery = `${baseQuery} ORDER BY v.published_at DESC, v.id DESC LIMIT $${pLen + 1} OFFSET $${pLen + 2}`;
    const res = await pool.query(pageQuery, [...params, limit, offset]);
    const items: CatalogItemSummary[] = res.rows.map(ContentPublicationPersistence.mapCatalogItemSummaryRow);

    return { items, total };
  }

  private isVersionEligibleForCatalog(version: ContentVersionRecord, nowMs: number): boolean {
    if (version.visibility !== 'PLATFORM_PUBLIC') return false;
    if (version.state !== 'PUBLISHED') return false;
    return this.hasActiveCatalogRights(version.rightsId, nowMs);
  }

  private hasActiveCatalogRights(rightsId: string, nowMs: number): boolean {
    const rights = this.memoryRights.get(rightsId);
    if (!rights) return false;
    if (!rights.evidenceVerified) return false;
    return ContentPublicationPersistence.isRightsTermValid(rights, nowMs);
  }

  private static isRightsTermValid(rights: ContentRightsRecord, nowMs: number): boolean {
    if (rights.reviewState !== 'VERIFIED') return false;
    if (rights.validUntilMs === null) return true;
    return nowMs < rights.validUntilMs;
  }

  private static matchesCatalogSearch(version: ContentVersionRecord, query: string): boolean {
    if (version.title.toLowerCase().includes(query)) return true;
    return Boolean(version.summary?.toLowerCase().includes(query));
  }

  private mapMemoryCatalogSummary(version: ContentVersionRecord): CatalogItemSummary {
    const item = this.memoryItems.get(version.contentItemId);
    const rights = this.memoryRights.get(version.rightsId);
    return {
      id: version.id,
      contentItemId: version.contentItemId,
      version: version.version,
      locale: version.locale,
      title: version.title,
      summary: version.summary,
      kind: item?.kind ?? 'TEXT',
      licenseType: rights?.licenseType ?? 'CC_BY_4_0',
      attribution: rights?.attribution,
      publishedAt: version.publishedAt ?? version.createdAt,
    };
  }

  private queryCatalogMemory(
    filters: { locale?: string; search?: string },
    limit: number,
    offset: number
  ): { items: CatalogItemSummary[]; total: number } {
    const nowMs = Date.now();
    let candidates = Array.from(this.memoryVersions.values()).filter((version) =>
      this.isVersionEligibleForCatalog(version, nowMs)
    );

    if (filters.locale) {
      candidates = candidates.filter((version) => version.locale === filters.locale);
    }
    if (filters.search) {
      const query = filters.search.toLowerCase();
      candidates = candidates.filter((version) => ContentPublicationPersistence.matchesCatalogSearch(version, query));
    }

    const total = candidates.length;
    const sorted = candidates.sort((first, second) => {
      const dateDifference = new Date(second.publishedAt ?? 0).getTime() - new Date(first.publishedAt ?? 0).getTime();
      return dateDifference || second.id.localeCompare(first.id);
    });
    const page = sorted.slice(offset, offset + limit);

    const items: CatalogItemSummary[] = page.map((version) => this.mapMemoryCatalogSummary(version));
    return { items, total };
  }

  private static buildCatalogDetail(version: ContentVersionRecord, item: ContentItem | null, rights: ContentRightsRecord | null): CatalogItemDetail {
    const activity = parseLearningActivity(version.metadata?.personalLearningActivity);
    return {
      id: version.id,
      contentItemId: version.contentItemId,
      version: version.version,
      locale: version.locale,
      title: version.title,
      summary: version.summary,
      body: version.body,
      kind: item?.kind ?? 'TEXT',
      licenseType: rights?.licenseType ?? 'CC_BY_4_0',
      attribution: rights?.attribution,
      allowedMarkets: rights?.allowedMarketKeys ?? [],
      publishedAt: version.publishedAt ?? version.createdAt,
      metadata: publicLearningMetadata(version.metadata),
      activity: activity ? projectLearningActivity(activity) : undefined,
    };
  }

  private static isCatalogVisibilityValid(version: ContentVersionRecord): boolean {
    return version.visibility === 'PLATFORM_PUBLIC' && version.state === 'PUBLISHED';
  }

  private static isCatalogRightsValid(rights: ContentRightsRecord | null, nowMs: number): boolean {
    if (!rights) return false;
    if (!rights.evidenceVerified) return false;
    return ContentPublicationPersistence.isRightsTermValid(rights, nowMs);
  }

  private async loadCatalogDetail(version: ContentVersionRecord): Promise<CatalogItemDetail | null> {
    const [rights, item] = await Promise.all([
      this.getContentRightsById(version.rightsId),
      this.getContentItemById(version.contentItemId),
    ]);
    if (!ContentPublicationPersistence.isCatalogRightsValid(rights, Date.now())) {
      return null;
    }
    return ContentPublicationPersistence.buildCatalogDetail(version, item, rights);
  }

  async getPublicCatalogItemById(id: string): Promise<CatalogItemDetail | null> {
    if (!this.getPool() && process.env.NODE_ENV === 'production') {
      throw new Error('PUBLIC_CATALOG_DATABASE_UNAVAILABLE');
    }
    const version = await this.getContentVersionById(id);
    if (!version || !ContentPublicationPersistence.isCatalogVisibilityValid(version)) {
      return null;
    }
    return this.loadCatalogDetail(version);
  }
}

export const contentPublicationPersistence = new ContentPublicationPersistence();
