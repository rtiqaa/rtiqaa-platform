import express from 'express';
import { requireAuth, requireRoles, globalRoleOf, type PlatformRequest } from '../auth.ts';
import { contentPublicationPersistence } from '../content/contentPublicationPersistence.ts';
import { personalLearningProgressStore } from '../content/personalLearningProgress.ts';
import { parseLearningActivity } from '../content/learningActivity.ts';
import type { ContentItem } from '../content/contentPublicationTypes.ts';
import { sanitizeString } from '../security.ts';
import type { User } from '../types.ts';
import type { LearningActivityDefinition } from '../content/learningActivity.ts';

export const catalogRouter = express.Router();

const resolveRequestUser = (req: PlatformRequest): User => {
  if (!req.user) throw new Error('UNAUTHORIZED');
  return req.user;
};

const extractString = (value: unknown, fallback = ''): string => {
  if (typeof value !== 'string') return fallback;
  return sanitizeString(value).trim();
};

const assertRequired = (value: string, message: string): void => {
  if (!value) throw new Error(message);
};

const assertLength = (value: string, min: number, max: number, message: string): void => {
  if (value.length < min || value.length > max) throw new Error(message);
};

const parseOptionalText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = sanitizeString(value).trim();
  if (!trimmed) return undefined;
  return trimmed;
};

const parseAssetIds = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => sanitizeString(String(item)).trim()).filter(Boolean);
};

interface VersionCreationInput {
  rightsId: string;
  locale: string;
  title: string;
  summary?: string;
  body: string;
  assetIds: string[];
  activity?: LearningActivityDefinition;
}

const validateVersionCreationInput = (body: Record<string, unknown>): VersionCreationInput => {
  const title = extractString(body.title);
  const bodyText = typeof body.body === 'string' ? body.body.trim() : '';
  const rightsId = extractString(body.rightsId);
  const locale = extractString(body.locale, 'ar');
  const summary = parseOptionalText(body.summary);
  const assetIds = parseAssetIds(body.assetIds);

  assertRequired(title, 'MISSING_FIELDS');
  assertRequired(bodyText, 'MISSING_FIELDS');
  assertRequired(rightsId, 'MISSING_FIELDS');
  assertLength(title, 1, 255, 'TITLE_TOO_LONG');
  assertLength(bodyText, 1, 20000, 'BODY_TOO_LONG');
  assertLength(locale, 2, 35, 'INVALID_LOCALE');

  return { rightsId, locale, title, summary, body: bodyText, assetIds, activity: parseLearningActivity(body.activity) };
};

interface CatalogQueryOptions {
  locale?: string;
  search?: string;
  limit: number;
  offset: number;
}

const parseBoundedInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
};

const parseCatalogQuery = (query: express.Request['query']): CatalogQueryOptions => ({
  locale: parseOptionalText(query.locale)?.slice(0, 35),
  search: parseOptionalText(query.search)?.slice(0, 200),
  limit: parseBoundedInt(query.limit, 20, 1, 100),
  offset: parseBoundedInt(query.offset, 0, 0, Number.MAX_SAFE_INTEGER),
});

const assertItemOwnerOrAdmin = (item: ContentItem | null, user: User): ContentItem => {
  if (!item) throw new Error('CONTENT_ITEM_NOT_FOUND');
  const isAdmin = globalRoleOf(user) === 'SUPER_ADMIN';
  if (!isAdmin && item.ownerAccountId !== user.id) throw new Error('FORBIDDEN');
  return item;
};

const assertReviewEligibility = (item: ContentItem | null, user: User, verdict: unknown): void => {
  if (verdict !== 'APPROVED' && verdict !== 'REJECTED') throw new Error('INVALID_VERDICT');
  if (item && item.ownerAccountId === user.id) throw new Error('SELF_REVIEW_FORBIDDEN');
};

const assertPublishPayload = (expectedVersion: unknown, requestedMarketKeys: unknown): { expectedVersion: number; requestedMarketKeys: string[] } => {
  const versionNum = Number(expectedVersion);
  if (!Number.isSafeInteger(versionNum) || versionNum <= 0) throw new Error('INVALID_EXPECTED_VERSION');
  if (!Array.isArray(requestedMarketKeys) || requestedMarketKeys.length === 0) throw new Error('MISSING_MARKET_KEYS');
  return { expectedVersion: versionNum, requestedMarketKeys: requestedMarketKeys.map(String) };
};

const assertRevokePayload = (reason: unknown): string => {
  if (!reason || typeof reason !== 'string') throw new Error('REASON_REQUIRED');
  const trimmed = sanitizeString(reason).trim();
  if (!trimmed) throw new Error('REASON_REQUIRED');
  return trimmed;
};

const assertRightsPayload = (allowedMarketKeys: unknown): string[] => {
  if (!Array.isArray(allowedMarketKeys) || allowedMarketKeys.length === 0) throw new Error('INVALID_MARKETS');
  return allowedMarketKeys.map(String);
};

const ERROR_STATUS_CODES: Record<string, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  ACTOR_NOT_AUTHORIZED: 403,
  CONTENT_ITEM_NOT_FOUND: 404,
  VERSION_NOT_FOUND: 404,
  CATALOG_ITEM_NOT_FOUND: 404,
  UNSUPPORTED_SCOPE: 400,
  UNSUPPORTED_KIND: 400,
  INVALID_MARKETS: 400,
  MISSING_FIELDS: 400,
  TITLE_TOO_LONG: 400,
  BODY_TOO_LONG: 400,
  INVALID_LOCALE: 400,
  INVALID_LEARNING_ACTIVITY: 400,
  RIGHTS_BINDING_MISMATCH: 400,
  STATE_NOT_DRAFT: 400,
  INVALID_VERDICT: 400,
  SELF_REVIEW_FORBIDDEN: 400,
  INVALID_EXPECTED_VERSION: 400,
  MISSING_MARKET_KEYS: 400,
  REASON_REQUIRED: 400,
  ALREADY_REVOKED: 400,
  CONCURRENT_STATE_CONFLICT: 409,
  VERSION_NOT_IN_REVIEW: 409,
  RIGHTS_NOT_FOUND: 404,
  REVIEW_STALE_OR_MISMATCHED: 409,
  PUBLIC_CATALOG_DATABASE_UNAVAILABLE: 503,
  LEARNING_PROGRESS_DATABASE_UNAVAILABLE: 503,
  INVALID_LEARNER_ACCOUNT: 400,
  INVALID_LEARNING_VERSION: 400,
  INVALID_PROGRESS_STATUS: 400,
  ACTIVITY_NOT_FOUND: 404,
  INVALID_SUBMISSION: 400,
  EVENT_CONFLICT: 409,
};

const resolveErrorPayload = (message: string): { status: number; error: string } => {
  const directStatus = ERROR_STATUS_CODES[message];
  if (directStatus) {
    return { status: directStatus, error: message };
  }
  if (message.startsWith('PUBLICATION_DENIED:')) {
    return { status: 422, error: message.slice(19) };
  }
  return { status: 500, error: 'SERVER_ERROR' };
};

const extractErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  return '';
};

const handleContentRouteError = (res: express.Response, error: unknown): express.Response => {
  const message = extractErrorMessage(error);
  const payload = resolveErrorPayload(message);
  return res.status(payload.status).json({ success: false, error: payload.error });
};

// ====================================================================
// PUBLIC LEARNING CATALOG READ APIS (NO ORG MEMBERSHIP REQUIRED)
// Open to personal space learners and public users
// ====================================================================

// GET /api/v1/learning/catalog
catalogRouter.get('/catalog', async (req: express.Request, res: express.Response) => {
  try {
    const filters = parseCatalogQuery(req.query);
    const { items, total } = await contentPublicationPersistence.queryPublicCatalog(filters);

    return res.json({
      success: true,
      data: items,
      total,
      limit: filters.limit,
      offset: filters.offset,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// GET /api/v1/learning/catalog/:id
catalogRouter.get('/catalog/:id', async (req: express.Request, res: express.Response) => {
  try {
    const item = await contentPublicationPersistence.getPublicCatalogItemById(req.params.id);
    if (!item) throw new Error('CATALOG_ITEM_NOT_FOUND');

    return res.json({
      success: true,
      data: item,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// Personal learning progress is authenticated and account-owned; no organization required.
catalogRouter.get('/me/progress', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const saved = await personalLearningProgressStore.list(user.id);
    // Do not expose retired or revoked content through the learner's history.
    // PostgreSQL returns the authorized lesson metadata in one bounded query.
    // The in-memory adapter resolves it here so both modes share the same public visibility policy.
    const data = (await Promise.all(saved.slice(0, 100).map(async progress => {
      const item = await contentPublicationPersistence.getPublicCatalogItemById(progress.contentVersionId);
      return item ? { ...progress, title: item.title, locale: item.locale, kind: item.kind } : null;
    }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    return res.json({ success: true, data });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

catalogRouter.get('/me/progress/:versionId', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const item = await contentPublicationPersistence.getPublicCatalogItemById(req.params.versionId);
    if (!item) return res.status(404).json({ success: false, error: 'CATALOG_ITEM_NOT_FOUND' });
    const data = await personalLearningProgressStore.get(user.id, item.id);
    return res.json({ success: true, data });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

catalogRouter.put('/me/progress/:versionId', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const { status } = req.body ?? {};
    if (status !== 'IN_PROGRESS' && status !== 'COMPLETED') {
      return res.status(400).json({ success: false, error: 'INVALID_PROGRESS_STATUS' });
    }
    const item = await contentPublicationPersistence.getPublicCatalogItemById(req.params.versionId);
    if (!item) return res.status(404).json({ success: false, error: 'CATALOG_ITEM_NOT_FOUND' });
    const data = await personalLearningProgressStore.save(user.id, item.id, status);
    return res.json({ success: true, data });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

catalogRouter.delete('/me/progress/:versionId', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    // Deletion remains possible after content is revoked, so learners can clear stale history.
    const removed = await personalLearningProgressStore.remove(user.id, req.params.versionId);
    return res.json({ success: true, removed });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// Self-check interactive practice attempt for a lesson; account-owned, no organization required
catalogRouter.post('/me/practice/:versionId', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const body = req.body ?? {};
    const { eventId, answerId, ...rest } = body;
    if (Object.keys(rest).length > 0) {
      return res.status(400).json({ success: false, error: 'INVALID_SUBMISSION' });
    }
    const identifierRegex = /^[A-Za-z0-9_-]{1,64}$/;
    if (typeof eventId !== 'string' || !identifierRegex.test(eventId) ||
        typeof answerId !== 'string' || !identifierRegex.test(answerId)) {
      return res.status(400).json({ success: false, error: 'INVALID_SUBMISSION' });
    }

    const item = await contentPublicationPersistence.getPublicCatalogItemById(req.params.versionId);
    if (!item) return res.status(404).json({ success: false, error: 'CATALOG_ITEM_NOT_FOUND' });

    const version = await contentPublicationPersistence.getContentVersionById(req.params.versionId);
    const activity = parseLearningActivity(version?.metadata?.personalLearningActivity);
    if (!activity) return res.status(404).json({ success: false, error: 'ACTIVITY_NOT_FOUND' });

    if (!activity.options.some((opt: { id: string }) => opt.id === answerId)) {
      return res.status(400).json({ success: false, error: 'INVALID_SUBMISSION' });
    }

    const isCorrect = answerId === activity.correctAnswerId;

    const { record, duplicate } = await personalLearningProgressStore.recordPracticeSubmission({
      accountId: user.id,
      versionId: item.id,
      eventId,
      answerId,
      isCorrect,
      feedback: activity.feedback,
    });

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      data: {
        correct: record.correct,
        feedback: record.feedback,
        answerId: record.answerId,
        ...(duplicate ? { duplicate: true } : {}),
      },
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// ====================================================================
// CONTENT AUTHORING, RIGHTS & PUBLICATION LIFECYCLE (AUTHENTICATED)
// ====================================================================

// GET /api/v1/learning/content/items
catalogRouter.get('/content/items', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const items = await contentPublicationPersistence.getContentItemsByOwnerAccountId(user.id);
    return res.json({
      success: true,
      data: items,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// GET /api/v1/learning/content/items/:id/versions
catalogRouter.get('/content/items/:id/versions', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const item = await contentPublicationPersistence.getContentItemById(req.params.id);
    assertItemOwnerOrAdmin(item, user);

    const versions = await contentPublicationPersistence.getContentVersionsByItemId(req.params.id);
    return res.json({
      success: true,
      data: versions,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// POST /api/v1/learning/content/items
catalogRouter.post('/content/items', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const { sourceScope = 'PERSONAL', kind = 'TEXT' } = req.body ?? {};
    if (sourceScope !== 'PERSONAL') throw new Error('UNSUPPORTED_SCOPE');
    if (kind !== 'TEXT') throw new Error('UNSUPPORTED_KIND');

    const item = await contentPublicationPersistence.createContentItem({
      ownerAccountId: user.id,
      sourceScope: 'PERSONAL',
      kind: 'TEXT',
    });

    return res.status(201).json({
      success: true,
      data: item,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// POST /api/v1/learning/content/items/:id/rights
catalogRouter.post('/content/items/:id/rights', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const item = await contentPublicationPersistence.getContentItemById(req.params.id);
    const verifiedItem = assertItemOwnerOrAdmin(item, user);

    const allowedMarketKeys = assertRightsPayload(req.body?.allowedMarketKeys);
    const { licenseType = 'CC_BY_4_0', attribution, validUntilMs } = req.body ?? {};

    const rights = await contentPublicationPersistence.createContentRights({
      contentItemId: verifiedItem.id,
      ownerAccountId: verifiedItem.ownerAccountId,
      allowedMarketKeys,
      licenseType: sanitizeString(licenseType),
      attribution: attribution ? sanitizeString(attribution) : undefined,
      validUntilMs: Number.isSafeInteger(validUntilMs) ? validUntilMs : null,
    });

    return res.status(201).json({
      success: true,
      data: rights,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// POST /api/v1/learning/content/items/:id/versions
catalogRouter.post('/content/items/:id/versions', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const item = await contentPublicationPersistence.getContentItemById(req.params.id);
    const verifiedItem = assertItemOwnerOrAdmin(item, user);

    const validated = validateVersionCreationInput((req.body as Record<string, unknown>) ?? {});
    const version = await contentPublicationPersistence.createContentVersion({
      contentItemId: verifiedItem.id,
      rightsId: validated.rightsId,
      locale: validated.locale,
      title: validated.title,
      summary: validated.summary,
      body: validated.body,
      assetIds: validated.assetIds,
      activity: validated.activity,
    });

    return res.status(201).json({
      success: true,
      data: version,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// POST /api/v1/learning/content/versions/:versionId/submit
catalogRouter.post('/content/versions/:versionId/submit', requireAuth, async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = resolveRequestUser(req);
    const version = await contentPublicationPersistence.getContentVersionById(req.params.versionId);
    if (!version) throw new Error('VERSION_NOT_FOUND');

    const item = await contentPublicationPersistence.getContentItemById(version.contentItemId);
    assertItemOwnerOrAdmin(item, user);

    const submitted = await contentPublicationPersistence.submitForReview(req.params.versionId);
    return res.json({
      success: true,
      data: submitted,
    });
  } catch (error) {
    return handleContentRouteError(res, error);
  }
});

// POST /api/v1/learning/content/versions/:versionId/review
catalogRouter.post(
  '/content/versions/:versionId/review',
  requireAuth,
  requireRoles(['SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const user = resolveRequestUser(req);
      const version = await contentPublicationPersistence.getContentVersionById(req.params.versionId);
      if (!version) throw new Error('VERSION_NOT_FOUND');

      const item = await contentPublicationPersistence.getContentItemById(version.contentItemId);
      if (!item) throw new Error('CONTENT_ITEM_NOT_FOUND');
      assertReviewEligibility(item, user, req.body?.verdict);

      const review = await contentPublicationPersistence.createReview({
        contentVersionId: version.id,
        verdict: req.body?.verdict,
        reviewerAccountId: user.id,
        reviewNotes: req.body?.reviewNotes ? sanitizeString(req.body.reviewNotes) : undefined,
      });

      return res.json({
        success: true,
        data: review,
      });
    } catch (error) {
      return handleContentRouteError(res, error);
    }
  }
);

// POST /api/v1/learning/content/versions/:versionId/publish
catalogRouter.post(
  '/content/versions/:versionId/publish',
  requireAuth,
  requireRoles(['SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const user = resolveRequestUser(req);
      const { expectedVersion, requestedMarketKeys } = assertPublishPayload(req.body?.expectedVersion, req.body?.requestedMarketKeys);

      const published = await contentPublicationPersistence.publishContentVersionAtomic({
        contentVersionId: req.params.versionId,
        publisherAccountId: user.id,
        publisherGlobalRole: globalRoleOf(user),
        publisherIsActive: user.isActive ?? true,
        expectedVersion,
        requestedMarketKeys,
      });

      return res.json({
        success: true,
        data: published,
        message: 'تم نشر المحتوى التعليمي العام بنجاح على مستوى المنصة',
      });
    } catch (error) {
      return handleContentRouteError(res, error);
    }
  }
);

// POST /api/v1/learning/content/versions/:versionId/revoke
catalogRouter.post(
  '/content/versions/:versionId/revoke',
  requireAuth,
  requireRoles(['SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const user = resolveRequestUser(req);
      const reason = assertRevokePayload(req.body?.reason);

      const revoked = await contentPublicationPersistence.revokeContentVersionAtomic({
        contentVersionId: req.params.versionId,
        actorAccountId: user.id,
        actorGlobalRole: globalRoleOf(user),
        reason,
      });

      return res.json({
        success: true,
        data: revoked,
        message: 'تم سحب المحتوى وإلغاء نشره من الكتالوج العام بنجاح',
      });
    } catch (error) {
      return handleContentRouteError(res, error);
    }
  }
);
