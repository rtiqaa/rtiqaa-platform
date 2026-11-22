import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ContentPublicationPersistence,
  parseStringArray,
  safeParseJson,
} from '../server/platform/content/contentPublicationPersistence.ts';

describe('ContentPublicationPersistence & Public Catalog Suite (PK05-B)', () => {
  let persistence: ContentPublicationPersistence;

  beforeEach(() => {
    persistence = new ContentPublicationPersistence(() => null); // Isolated in-memory adapter
  });

  it('manages complete publication lifecycle from draft to verified publication', async () => {
    // 1. Create personal content item
    const item = await persistence.createContentItem({
      ownerAccountId: 'author_1',
      sourceScope: 'PERSONAL',
      kind: 'TEXT',
    });
    assert.equal(item.status, 'DRAFT');
    assert.equal(item.sourceScope, 'PERSONAL');

    // 2. Create rights
    const rights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_1',
      allowedMarketKeys: ['SA', 'EG', 'GLOBAL'],
      licenseType: 'CC_BY_4_0',
      attribution: 'By Author One',
    });
    assert.equal(rights.reviewState, 'PENDING');
    assert.equal(rights.evidenceVerified, false);

    // 3. Create version
    const version = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'مقدمة في الجبر الخطي',
      summary: 'ملخص شامل لأساسيات الجبر للمتعلمين المستقلين',
      body: 'هذا نص الدرس التعليمي المنشور للعامة...',
    });
    assert.equal(version.version, 1);
    assert.equal(version.state, 'DRAFT');

    // 4. Submit for review
    const submitted = await persistence.submitForReview(version.id);
    assert.equal(submitted.state, 'IN_REVIEW');

    // 5. Try to publish before rights verified and review recorded -> fails
    await assert.rejects(
      async () => {
        await persistence.publishContentVersionAtomic({
          contentVersionId: version.id,
          publisherAccountId: 'admin_1',
          publisherGlobalRole: 'SUPER_ADMIN',
          publisherIsActive: true,
          expectedVersion: 1,
          requestedMarketKeys: ['SA'],
        });
      },
      /REVIEW_STALE_OR_MISMATCHED/
    );

    // 6. Verify rights
    await persistence.verifyContentRights(rights.id);

    // 7. Record approval review by SUPER_ADMIN
    await persistence.createReview({
      contentVersionId: version.id,
      verdict: 'APPROVED',
      reviewerAccountId: 'reviewer_1',
      reviewNotes: 'Content satisfies educational quality standards.',
    });

    // 8. Attempt publish with mismatched expectedVersion -> VERSION_CONFLICT
    await assert.rejects(
      async () => {
        await persistence.publishContentVersionAtomic({
          contentVersionId: version.id,
          publisherAccountId: 'admin_1',
          publisherGlobalRole: 'SUPER_ADMIN',
          publisherIsActive: true,
          expectedVersion: 2, // Mismatch
          requestedMarketKeys: ['SA'],
        });
      },
      /VERSION_CONFLICT/
    );

    // 9. Atomic publication with correct expectedVersion
    const published = await persistence.publishContentVersionAtomic({
      contentVersionId: version.id,
      publisherAccountId: 'admin_1',
      publisherGlobalRole: 'SUPER_ADMIN',
      publisherIsActive: true,
      expectedVersion: 1,
      requestedMarketKeys: ['SA'],
    });

    assert.equal(published.state, 'PUBLISHED');
    assert.equal(published.visibility, 'PLATFORM_PUBLIC');
    assert.ok(published.publishedAt);

    const updatedItem = await persistence.getContentItemById(item.id);
    assert.equal(updatedItem?.status, 'PUBLISHED');
    assert.equal(updatedItem?.currentPublishedVersion, 1);
  });

  it('serves public catalog queries with secure projection and isolation', async () => {
    // Setup published item
    const item = await persistence.createContentItem({
      ownerAccountId: 'author_private_id',
      sourceScope: 'PERSONAL',
      kind: 'TEXT',
    });
    const rights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_private_id',
      allowedMarketKeys: ['SA', 'GLOBAL'],
      attribution: 'Open Education Foundation',
    });
    await persistence.verifyContentRights(rights.id);

    const version = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'علم الفلك الحديث للمبتدئين',
      summary: 'مقدمة في الكواكب والنجوم',
      body: 'الكون واسع وتسبح فيه مليارات المجرات...',
    });
    await persistence.submitForReview(version.id);
    await persistence.createReview({
      contentVersionId: version.id,
      verdict: 'APPROVED',
      reviewerAccountId: 'secret_reviewer_id',
    });

    // Before publish: Catalog must be empty!
    const beforePub = await persistence.queryPublicCatalog({});
    assert.equal(beforePub.total, 0);
    assert.equal(beforePub.items.length, 0);

    const detailBefore = await persistence.getPublicCatalogItemById(version.id);
    assert.equal(detailBefore, null);

    // Publish
    await persistence.publishContentVersionAtomic({
      contentVersionId: version.id,
      publisherAccountId: 'admin_1',
      publisherGlobalRole: 'SUPER_ADMIN',
      publisherIsActive: true,
      expectedVersion: 1,
      requestedMarketKeys: ['SA'],
    });

    // After publish: Catalog returns published summary
    const catalog = await persistence.queryPublicCatalog({});
    assert.equal(catalog.total, 1);
    const summary = catalog.items[0];
    assert.equal(summary.title, 'علم الفلك الحديث للمبتدئين');
    assert.equal(summary.attribution, 'Open Education Foundation');
    assert.equal(summary.licenseType, 'CC_BY_4_0');

    // CRITICAL SECURITY PROJECTION CHECK: Never leak author internal account or reviewer id
    const serialized = JSON.stringify(summary);
    assert.doesNotMatch(serialized, /author_private_id/);
    assert.doesNotMatch(serialized, /secret_reviewer_id/);

    // Detail fetch
    const detail = await persistence.getPublicCatalogItemById(version.id);
    assert.ok(detail);
    assert.equal(detail.body, 'الكون واسع وتسبح فيه مليارات المجرات...');
    assert.deepEqual(detail.allowedMarkets, ['SA', 'GLOBAL']);

    // Filter by locale: matching
    const arCatalog = await persistence.queryPublicCatalog({ locale: 'ar' });
    assert.equal(arCatalog.total, 1);

    // Filter by locale: non-matching
    const enCatalog = await persistence.queryPublicCatalog({ locale: 'en' });
    assert.equal(enCatalog.total, 0);

    // Search query
    const searchMatch = await persistence.queryPublicCatalog({ search: 'الفلك' });
    assert.equal(searchMatch.total, 1);
    const searchMiss = await persistence.queryPublicCatalog({ search: 'كيمياء' });
    assert.equal(searchMiss.total, 0);
  });

  it('escapes SQL LIKE wildcard characters consistently with in-memory catalog search', () => {
    const buildQuery = (ContentPublicationPersistence as unknown as {
      buildPostgresCatalogQuery: (filters: { search: string }) => { baseQuery: string; params: unknown[] };
    }).buildPostgresCatalogQuery;
    for (const [search, expected] of [
      ['100%', '%100!%%'],
      ['100_', '%100!_%'],
      ['a!b', '%a!!b%'],
    ]) {
      const query = buildQuery({ search });
      assert.match(query.baseQuery, /v\.title ILIKE \$1 ESCAPE '!'/);
      assert.match(query.baseQuery, /v\.summary ILIKE \$1 ESCAPE '!'/);
      assert.deepEqual(query.params, [expected]);
    }
  });

  it('paginates public catalog without duplicate or missing records and treats wildcard characters literally', async () => {
    const publishedIds: string[] = [];
    const titles = ['رياضيات 100%', 'رياضيات 100_مستوى', 'رياضيات 100 عادي', 'علوم أخرى'];
    for (const title of titles) {
      const item = await persistence.createContentItem({ ownerAccountId: 'author_1', sourceScope: 'PERSONAL', kind: 'TEXT' });
      const rights = await persistence.createContentRights({
        contentItemId: item.id,
        ownerAccountId: 'author_1',
        allowedMarketKeys: ['GLOBAL'],
      });
      await persistence.verifyContentRights(rights.id);
      const version = await persistence.createContentVersion({
        contentItemId: item.id,
        rightsId: rights.id,
        locale: 'ar',
        title,
        body: 'مادة تعليمية عامة',
      });
      await persistence.submitForReview(version.id);
      await persistence.createReview({
        contentVersionId: version.id,
        verdict: 'APPROVED',
        reviewerAccountId: 'reviewer_1',
      });
      await persistence.publishContentVersionAtomic({
        contentVersionId: version.id,
        publisherAccountId: 'admin_1',
        publisherGlobalRole: 'SUPER_ADMIN',
        publisherIsActive: true,
        expectedVersion: 1,
        requestedMarketKeys: ['GLOBAL'],
      });
      publishedIds.push(version.id);
    }

    const first = await persistence.queryPublicCatalog({ limit: 2, offset: 0 });
    const second = await persistence.queryPublicCatalog({ limit: 2, offset: 2 });
    const exhausted = await persistence.queryPublicCatalog({ limit: 2, offset: 4 });
    assert.equal(first.total, 4);
    assert.equal(second.total, 4);
    assert.equal(first.items.length, 2);
    assert.equal(second.items.length, 2);
    assert.equal(exhausted.items.length, 0);
    assert.deepEqual(new Set([...first.items, ...second.items].map(item => item.id)), new Set(publishedIds));

    const percent = await persistence.queryPublicCatalog({ search: '100%' });
    assert.equal(percent.total, 1);
    assert.equal(percent.items[0].title, 'رياضيات 100%');
    const underscore = await persistence.queryPublicCatalog({ search: '100_' });
    assert.equal(underscore.total, 1);
    assert.equal(underscore.items[0].title, 'رياضيات 100_مستوى');
    const arabic = await persistence.queryPublicCatalog({ search: 'رياضيات', limit: 2, offset: 0 });
    assert.equal(arabic.total, 3);
    assert.equal(arabic.items.length, 2);
  });

  it('revokes published content securely and immediately evicts it from public catalog', async () => {
    // Create and publish item
    const item = await persistence.createContentItem({
      ownerAccountId: 'author_1',
      sourceScope: 'PERSONAL',
    });
    const rights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_1',
      allowedMarketKeys: ['GLOBAL'],
    });
    await persistence.verifyContentRights(rights.id);
    const version = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'مادة قابلة للسحب',
      body: 'محتوى تجريبي تم نشره ثم إلغاؤه',
    });
    await persistence.submitForReview(version.id);
    await persistence.createReview({
      contentVersionId: version.id,
      verdict: 'APPROVED',
      reviewerAccountId: 'reviewer_1',
    });
    await persistence.publishContentVersionAtomic({
      contentVersionId: version.id,
      publisherAccountId: 'admin_1',
      publisherGlobalRole: 'SUPER_ADMIN',
      publisherIsActive: true,
      expectedVersion: 1,
      requestedMarketKeys: ['GLOBAL'],
    });

    // Unauthorized revocation attempt
    await assert.rejects(
      async () => {
        await persistence.revokeContentVersionAtomic({
          contentVersionId: version.id,
          actorAccountId: 'random_user',
          actorGlobalRole: 'TEACHER', // Not SUPER_ADMIN
          reason: 'DMCA claim',
        });
      },
      /ACTOR_NOT_AUTHORIZED/
    );

    // Authorized revocation
    const revoked = await persistence.revokeContentVersionAtomic({
      contentVersionId: version.id,
      actorAccountId: 'admin_1',
      actorGlobalRole: 'SUPER_ADMIN',
      reason: 'Copyright notice received',
    });

    assert.equal(revoked.state, 'REVOKED');
    assert.equal(revoked.visibility, 'PRIVATE');
    assert.equal(revoked.revocationReason, 'Copyright notice received');

    // Immediate catalog eviction verification
    const catalog = await persistence.queryPublicCatalog({});
    assert.equal(catalog.total, 0);

    const detail = await persistence.getPublicCatalogItemById(version.id);
    assert.equal(detail, null);
  });

  it('correctly increments version numbers across multiple drafts without collision', async () => {
    const item = await persistence.createContentItem({
      ownerAccountId: 'author_2',
      sourceScope: 'PERSONAL',
    });
    const rights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_2',
      allowedMarketKeys: ['GLOBAL'],
    });

    // Create Draft Version 1
    const draft1 = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'الإصدار الأول',
      body: 'نص المسودة الأولى',
    });
    assert.equal(draft1.version, 1);

    // Create Draft Version 2 for the same item before publishing version 1
    const draft2 = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'الإصدار الثاني',
      body: 'نص المسودة الثانية المحسنة',
    });
    assert.equal(draft2.version, 2);

    // Create Draft Version 3
    const draft3 = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'الإصدار الثالث',
      body: 'نص المسودة الثالثة',
    });
    assert.equal(draft3.version, 3);
  });

  it('rejects version creation when rightsId belongs to a different content item', async () => {
    const itemA = await persistence.createContentItem({ ownerAccountId: 'author_1', sourceScope: 'PERSONAL' });
    const itemB = await persistence.createContentItem({ ownerAccountId: 'author_1', sourceScope: 'PERSONAL' });

    const rightsA = await persistence.createContentRights({
      contentItemId: itemA.id,
      ownerAccountId: 'author_1',
      allowedMarketKeys: ['GLOBAL'],
    });

    await assert.rejects(
      async () => {
        await persistence.createContentVersion({
          contentItemId: itemB.id, // Mismatched item!
          rightsId: rightsA.id,
          locale: 'ar',
          title: 'عنوان غير متطابق',
          body: 'نص المحتوى',
        });
      },
      /RIGHTS_BINDING_MISMATCH/
    );
  });

  it('denies publication when license has expired', async () => {
    const item = await persistence.createContentItem({ ownerAccountId: 'author_1', sourceScope: 'PERSONAL' });
    const pastTime = Date.now() - 100000;
    const expiredRights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_1',
      allowedMarketKeys: ['GLOBAL'],
      validUntilMs: pastTime,
    });
    await persistence.verifyContentRights(expiredRights.id);

    const version = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: expiredRights.id,
      locale: 'ar',
      title: 'مادة ذات رخصة منتهية',
      body: 'نص المادة',
    });
    await persistence.submitForReview(version.id);
    await persistence.createReview({
      contentVersionId: version.id,
      verdict: 'APPROVED',
      reviewerAccountId: 'admin_reviewer',
    });

    await assert.rejects(
      async () => {
        await persistence.publishContentVersionAtomic({
          contentVersionId: version.id,
          publisherAccountId: 'admin_pub',
          publisherGlobalRole: 'SUPER_ADMIN',
          publisherIsActive: true,
          expectedVersion: 1,
          requestedMarketKeys: ['GLOBAL'],
        });
      },
      /RIGHTS_EXPIRED/
    );
  });

  it('evicts content from public catalog automatically once rights expire after publication', async () => {
    const item = await persistence.createContentItem({ ownerAccountId: 'author_1', sourceScope: 'PERSONAL' });
    const futureTime = Date.now() + 50; // Valid for 50ms
    const rights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_1',
      allowedMarketKeys: ['GLOBAL'],
      validUntilMs: futureTime,
    });
    await persistence.verifyContentRights(rights.id);

    const version = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'مادة مؤقتة تنتهي قريباً',
      body: 'نص مادة تعليمية صالحة لفترة وجيزة',
    });
    await persistence.submitForReview(version.id);
    await persistence.createReview({
      contentVersionId: version.id,
      verdict: 'APPROVED',
      reviewerAccountId: 'admin_reviewer',
    });

    // 1. Publish while valid
    await persistence.publishContentVersionAtomic({
      contentVersionId: version.id,
      publisherAccountId: 'admin_pub',
      publisherGlobalRole: 'SUPER_ADMIN',
      publisherIsActive: true,
      expectedVersion: 1,
      requestedMarketKeys: ['GLOBAL'],
    });

    // 2. Immediately visible in catalog
    const catalogActive = await persistence.queryPublicCatalog({});
    assert.equal(catalogActive.total, 1);
    const detailActive = await persistence.getPublicCatalogItemById(version.id);
    assert.ok(detailActive);

    // 3. Wait for rights to expire
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 4. Content is automatically excluded from catalog and detail returns null
    const catalogExpired = await persistence.queryPublicCatalog({});
    assert.equal(catalogExpired.total, 0);
    const detailExpired = await persistence.getPublicCatalogItemById(version.id);
    assert.equal(detailExpired, null);
  });

  it('guards against concurrency conflict between publish and revoke', async () => {
    const item = await persistence.createContentItem({ ownerAccountId: 'author_1', sourceScope: 'PERSONAL' });
    const rights = await persistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: 'author_1',
      allowedMarketKeys: ['GLOBAL'],
    });
    await persistence.verifyContentRights(rights.id);

    const version = await persistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'مادة فحص التزامن',
      body: 'نص اختبار السباق',
    });
    await persistence.submitForReview(version.id);
    await persistence.createReview({
      contentVersionId: version.id,
      verdict: 'APPROVED',
      reviewerAccountId: 'admin_reviewer',
    });

    // Simulate revoke happening first
    await persistence.revokeContentVersionAtomic({
      contentVersionId: version.id,
      actorAccountId: 'admin_revoker',
      actorGlobalRole: 'SUPER_ADMIN',
      reason: 'Concurrent revocation',
    });

    // Concurrent publish attempt must fail because version is already revoked
    await assert.rejects(
      async () => {
        await persistence.publishContentVersionAtomic({
          contentVersionId: version.id,
          publisherAccountId: 'admin_pub',
          publisherGlobalRole: 'SUPER_ADMIN',
          publisherIsActive: true,
          expectedVersion: 1,
          requestedMarketKeys: ['GLOBAL'],
        });
      },
      /STATE_NOT_REVIEWABLE|CONCURRENT_STATE_CONFLICT/
    );

    // Second revoke attempt must fail with ALREADY_REVOKED
    await assert.rejects(
      async () => {
        await persistence.revokeContentVersionAtomic({
          contentVersionId: version.id,
          actorAccountId: 'admin_revoker',
          actorGlobalRole: 'SUPER_ADMIN',
          reason: 'Duplicate revocation',
        });
      },
      /ALREADY_REVOKED/
    );
  });

  it('binds public catalog search values in both count and page SQL queries', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        return { rows: sql.startsWith('SELECT COUNT') ? [{ count: '0' }] : [] };
      },
    };
    const pgPersistence = new ContentPublicationPersistence(() => pool as never);
    const result = await pgPersistence.queryPublicCatalog({ locale: 'ar', search: '100%_!', limit: 10, offset: 5 });
    assert.equal(result.total, 0);
    assert.deepEqual(result.items, []);
    assert.equal(queries.length, 2);
    for (const { sql, params } of queries) {
      assert.match(sql, /v\.locale = \$1/);
      assert.match(sql, /v\.title ILIKE \$2 ESCAPE '!'/);
      assert.match(sql, /v\.summary ILIKE \$2 ESCAPE '!'/);
      assert.deepEqual(params.slice(0, 2), ['ar', '%100!%!_!!%']);
      assert.doesNotMatch(sql, /100%_!/);
    }
    assert.match(queries[1].sql, /LIMIT \$3 OFFSET \$4/);
    assert.deepEqual(queries[1].params.slice(2), [10, 5]);
  });

  it('safely parses string arrays from native Arrays, JSON strings, and handles malformed inputs', () => {
    // 1. Native arrays
    assert.deepEqual(parseStringArray(['SA', 'GLOBAL']), ['SA', 'GLOBAL']);
    assert.deepEqual(parseStringArray([123, 456]), ['123', '456']);
    assert.deepEqual(parseStringArray([]), []);

    // 2. Valid JSON string arrays (e.g. from PostgreSQL text queries or unparsed JSONB drivers)
    assert.deepEqual(parseStringArray('["SA", "AE", "GLOBAL"]'), ['SA', 'AE', 'GLOBAL']);
    assert.deepEqual(parseStringArray('["SINGLE_MARKET"]'), ['SINGLE_MARKET']);
    assert.deepEqual(parseStringArray('[]'), []);

    // 3. Malformed JSON strings
    assert.deepEqual(parseStringArray('["broken JSON'), []);
    assert.deepEqual(parseStringArray('{not valid json'), []);

    // 4. Non-array JSON strings (objects, numbers, booleans)
    assert.deepEqual(parseStringArray('{"market": "SA"}'), []);
    assert.deepEqual(parseStringArray('12345'), []);
    assert.deepEqual(parseStringArray('"just_a_string"'), []);

    // 5. Non-string, non-array inputs (null, empty, numbers)
    assert.deepEqual(parseStringArray(null), []);
    assert.deepEqual(parseStringArray(''), []);
    assert.deepEqual(parseStringArray(42), []);
    assert.deepEqual(parseStringArray(true), []);

    // 6. safeParseJson direct checks
    assert.deepEqual(safeParseJson('{"a":1}'), { a: 1 });
    assert.ok(safeParseJson('invalid') === undefined);
  });
});
