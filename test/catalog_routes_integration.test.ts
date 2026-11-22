import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { platformApiRouter } from '../server/platform/index.ts';
import { generateToken } from '../server/platform/auth.ts';
import { identity } from '../server/platform/identity/index.ts';
import { contentPublicationPersistence } from '../server/platform/content/contentPublicationPersistence.ts';
import type { User } from '../server/platform/types.ts';

describe('Public Learning Catalog & Publication Engine API Integration Suite (PK05-B)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', platformApiRouter);

  let authorUser: User;
  let reviewerAdmin: User;
  let authorToken: string;
  let adminToken: string;
  let server: ReturnType<typeof app.listen>;
  let baseUrl: string;

  before(async () => {
    contentPublicationPersistence.reset();

    authorUser = await identity.createUser({
      email: 'author@learning.test',
      fullName: 'Author Test User',
      role: 'STUDENT',
      isActive: true,
      passwordHash: 'dummy_hash',
      authProviders: ['email'],
    });

    reviewerAdmin = await identity.createUser({
      email: 'admin@rtiqa.test',
      fullName: 'Platform Super Admin',
      role: 'SUPER_ADMIN',
      isActive: true,
      passwordHash: 'dummy_hash',
      authProviders: ['email'],
    });

    authorToken = generateToken(authorUser);
    adminToken = generateToken(reviewerAdmin);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (typeof addr === 'object' && addr !== null) {
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('allows unauthenticated and personal learners to query public catalog without requireOrg', async () => {
    // 1. Unauthenticated query
    const unauthRes = await fetch(`${baseUrl}/learning/catalog`);
    assert.equal(unauthRes.status, 200);
    const unauthData = await unauthRes.json();
    assert.equal(unauthData.success, true);
    assert.deepEqual(unauthData.data, []);

    // 2. Personal authenticated query
    const personalRes = await fetch(`${baseUrl}/learning/catalog`, {
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(personalRes.status, 200);
    const personalData = await personalRes.json();
    assert.equal(personalData.success, true);

    // 3. Strict Institutional Isolation: Personal learner CANNOT read school courses
    const courseRes = await fetch(`${baseUrl}/courses`, {
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(courseRes.status, 403); // requireOrg blocks personal context with 403 NO_ORGANIZATION_MEMBERSHIP!
  });

  it('executes full end-to-end publication flow with RBAC, concurrence lock, and catalog projection', async () => {
    // 1. Author creates draft content item
    const itemRes = await fetch(`${baseUrl}/learning/content/items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorToken}`,
      },
      body: JSON.stringify({ kind: 'TEXT', sourceScope: 'PERSONAL' }),
    });
    assert.equal(itemRes.status, 201);
    const itemData = await itemRes.json();
    const itemId = itemData.data.id;

    // 2. Author creates rights
    const rightsRes = await fetch(`${baseUrl}/learning/content/items/${itemId}/rights`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorToken}`,
      },
      body: JSON.stringify({
        allowedMarketKeys: ['GLOBAL', 'SA'],
        licenseType: 'CC_BY_4_0',
        attribution: 'Open Education Contributor',
      }),
    });
    assert.equal(rightsRes.status, 201);
    const rightsData = await rightsRes.json();
    const rightsId = rightsData.data.id;

    // Verify rights
    await contentPublicationPersistence.verifyContentRights(rightsId);

    // 3. Author creates version 1
    const verRes = await fetch(`${baseUrl}/learning/content/items/${itemId}/versions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorToken}`,
      },
      body: JSON.stringify({
        rightsId,
        locale: 'ar',
        title: 'الفيزياء الكونية',
        summary: 'رحلة في أعماق الكون والجاذبية',
        body: 'الجاذبية هي القوة التي تحكم حركة الأجرام السماوية...',
        activity: { prompt: 'اختر خطة تعلم محددة', options: [{ id: 'a', text: 'سأتعلم كل شيء' }, { id: 'b', text: 'سأحل ثلاث مسائل اليوم' }], correctAnswerId: 'b', feedback: 'المهمة المحددة يمكن التحقق من تنفيذها.' },
      }),
    });
    assert.equal(verRes.status, 201);
    const verData = await verRes.json();
    const versionId = verData.data.id;

    // 4. Author submits for review
    const submitRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/submit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authorToken}` },
    });
    assert.equal(submitRes.status, 200);

    // 5. Normal user cannot review (RBAC check)
    const badReviewRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorToken}`,
      },
      body: JSON.stringify({ verdict: 'APPROVED' }),
    });
    assert.equal(badReviewRes.status, 403);

    // 6. Admin reviews successfully
    const adminReviewRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ verdict: 'APPROVED', reviewNotes: 'Approved for global learning' }),
    });
    assert.equal(adminReviewRes.status, 200);

    // 7. Non-admin cannot publish (RBAC check)
    const badPubRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authorToken}`,
      },
      body: JSON.stringify({ expectedVersion: 1, requestedMarketKeys: ['GLOBAL'] }),
    });
    assert.equal(badPubRes.status, 403);

    // 8. Admin publishes with wrong version -> 422 VERSION_CONFLICT
    const conflictPubRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ expectedVersion: 99, requestedMarketKeys: ['GLOBAL'] }),
    });
    assert.equal(conflictPubRes.status, 422);

    // 9. Admin publishes with correct version -> 200 OK
    const goodPubRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ expectedVersion: 1, requestedMarketKeys: ['GLOBAL'] }),
    });
    assert.equal(goodPubRes.status, 200);

    // 10. Verify item now appears in public catalog
    const catalogRes = await fetch(`${baseUrl}/learning/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalogData = await catalogRes.json();
    assert.equal(catalogData.total, 1);
    assert.equal(catalogData.data[0].title, 'الفيزياء الكونية');

    // 11. Read detail
    const detailRes = await fetch(`${baseUrl}/learning/catalog/${versionId}`);
    assert.equal(detailRes.status, 200);
    const detailData = await detailRes.json();
    assert.equal(detailData.data.title, 'الفيزياء الكونية');
    assert.equal(detailData.data.body, 'الجاذبية هي القوة التي تحكم حركة الأجرام السماوية...');
    assert.doesNotMatch(JSON.stringify(detailData), /correctAnswerId|personalLearningActivity|المهمة المحددة/);

    const progressUrl = `${baseUrl}/learning/progress/${versionId}`;
    assert.equal((await fetch(progressUrl)).status, 401);
    const questionRes = await fetch(progressUrl, { headers: { Authorization: `Bearer ${authorToken}` } });
    assert.equal(questionRes.status, 200);
    const question = await questionRes.json();
    assert.equal(question.data.progress, null);
    assert.equal(question.data.activity.options.length, 2);
    assert.doesNotMatch(JSON.stringify(question), /correctAnswerId|المهمة المحددة/);
    const practice = (eventId: string, answerId: string) => fetch(progressUrl, { method: 'POST', headers: { Authorization: `Bearer ${authorToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, answerId }) });
    const wrong = await practice('integration-wrong', 'a');
    assert.equal(wrong.status, 200);
    assert.equal((await wrong.json()).data.progress.completed, false);
    const correct = await practice('integration-correct', 'b');
    assert.equal(correct.status, 200);
    const completed = await correct.json();
    assert.equal(completed.data.progress.completed, true);
    assert.equal(completed.data.progress.attempts, 2);
    const repeated = await practice('integration-correct', 'b');
    const replay = await repeated.json();
    assert.equal(replay.data.duplicate, true);
    assert.equal(replay.data.progress.attempts, 2);
    assert.equal((await practice('integration-correct', 'a')).status, 409);
    const resumed = await fetch(progressUrl, { headers: { Authorization: `Bearer ${authorToken}` } });
    assert.deepEqual((await resumed.json()).data.progress, completed.data.progress);

    // 12. Revoke content
    const revokeRes = await fetch(`${baseUrl}/learning/content/versions/${versionId}/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ reason: 'Legal review update' }),
    });
    assert.equal(revokeRes.status, 200);

    // 13. Verify item immediately absent from catalog
    const postRevokeCatalog = await fetch(`${baseUrl}/learning/catalog`);
    const postRevokeData = await postRevokeCatalog.json();
    assert.equal(postRevokeData.total, 0);

    const postRevokeDetail = await fetch(`${baseUrl}/learning/catalog/${versionId}`);
    assert.equal(postRevokeDetail.status, 404);
    assert.equal((await fetch(progressUrl, { headers: { Authorization: `Bearer ${authorToken}` } })).status, 404);
    assert.equal((await practice('integration-after-revoke', 'b')).status, 404);
  });
});
