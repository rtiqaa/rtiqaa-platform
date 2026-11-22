import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { platformApiRouter } from '../server/platform/index.ts';
import { generateToken } from '../server/platform/auth.ts';
import { identity } from '../server/platform/identity/index.ts';
import { contentPublicationPersistence } from '../server/platform/content/contentPublicationPersistence.ts';
import { personalLearningProgressStore } from '../server/platform/content/personalLearningProgress.ts';
import type { User } from '../server/platform/types.ts';

describe('Public Learning Catalog Practice & Self-Check Integration (PK06)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', platformApiRouter);

  let learnerUser: User;
  let adminUser: User;
  let learnerToken: string;
  let server: ReturnType<typeof app.listen>;
  let baseUrl: string;
  let publishedVersionId: string;
  let lessonWithoutActivityId: string;

  before(async () => {
    contentPublicationPersistence.reset();
    personalLearningProgressStore.reset();

    learnerUser = await identity.createUser({
      email: 'learner@practice.test',
      fullName: 'Learner User',
      role: 'STUDENT',
      isActive: true,
      passwordHash: 'dummy_hash',
      authProviders: ['email'],
    });

    adminUser = await identity.createUser({
      email: 'admin@practice.test',
      fullName: 'Admin User',
      role: 'SUPER_ADMIN',
      isActive: true,
      passwordHash: 'dummy_hash',
      authProviders: ['email'],
    });

    learnerToken = generateToken(learnerUser);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (typeof addr === 'object' && addr !== null) {
          baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
        }
        resolve();
      });
    });

    // Create item with interactive practice
    const item = await contentPublicationPersistence.createContentItem({
      ownerAccountId: learnerUser.id,
      sourceScope: 'PERSONAL',
      kind: 'TEXT',
    });

    const rights = await contentPublicationPersistence.createContentRights({
      contentItemId: item.id,
      ownerAccountId: learnerUser.id,
      allowedMarketKeys: ['GLOBAL', 'SA'],
      licenseType: 'CC_BY_4_0',
    });
    await contentPublicationPersistence.verifyContentRights(rights.id);

    const versionWithActivity = await contentPublicationPersistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'درس في علم الفلك',
      summary: 'مقدمة عن كواكب المجموعة الشمسية',
      body: 'كوكب الأرض هو الكوكب الثالث بعداً عن الشمس في المجموعة الشمسية...',
    });

    // Attach valid practice activity to version metadata
    const versionRecord = await contentPublicationPersistence.getContentVersionById(versionWithActivity.id);
    if (versionRecord) {
      versionRecord.metadata = {
        sourceLabel: 'مكتبة الفلك',
        personalLearningActivity: {
          prompt: 'ما هو ترتيب كوكب الأرض بعداً عن الشمس؟',
          options: [
            { id: 'opt_first', text: 'الكوكب الأول' },
            { id: 'opt_third', text: 'الكوكب الثالث' },
            { id: 'opt_fifth', text: 'الكوكب الخامس' },
          ],
          correctAnswerId: 'opt_third',
          feedback: 'أحسنت! الأرض هي الكوكب الثالث بعد عطارد والزهرة.',
        },
      };
    }

    await contentPublicationPersistence.submitForReview(versionWithActivity.id);
    await contentPublicationPersistence.createReview({
      contentVersionId: versionWithActivity.id,
      reviewerAccountId: adminUser.id,
      verdict: 'APPROVED',
    });
    await contentPublicationPersistence.publishContentVersionAtomic({
      contentVersionId: versionWithActivity.id,
      publisherAccountId: adminUser.id,
      publisherGlobalRole: 'SUPER_ADMIN',
      publisherIsActive: true,
      expectedVersion: versionWithActivity.version,
      requestedMarketKeys: ['GLOBAL'],
    });
    publishedVersionId = versionWithActivity.id;

    // Create a second lesson WITHOUT activity
    const versionNoActivity = await contentPublicationPersistence.createContentVersion({
      contentItemId: item.id,
      rightsId: rights.id,
      locale: 'ar',
      title: 'درس بدون تدريب',
      body: 'محتوى نصي فقط دون أسئلة تدريبية.',
    });
    await contentPublicationPersistence.submitForReview(versionNoActivity.id);
    await contentPublicationPersistence.createReview({
      contentVersionId: versionNoActivity.id,
      reviewerAccountId: adminUser.id,
      verdict: 'APPROVED',
    });
    await contentPublicationPersistence.publishContentVersionAtomic({
      contentVersionId: versionNoActivity.id,
      publisherAccountId: adminUser.id,
      publisherGlobalRole: 'SUPER_ADMIN',
      publisherIsActive: true,
      expectedVersion: versionNoActivity.version,
      requestedMarketKeys: ['GLOBAL'],
    });
    lessonWithoutActivityId = versionNoActivity.id;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('safely projects learning activity in public catalog item without exposing answer key or feedback', async () => {
    const res = await fetch(`${baseUrl}/learning/catalog/${publishedVersionId}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);

    const item = body.data;
    assert.ok(item.activity);
    assert.equal(item.activity.prompt, 'ما هو ترتيب كوكب الأرض بعداً عن الشمس؟');
    assert.equal(item.activity.options.length, 3);
    assert.equal(item.activity.options[1].id, 'opt_third');

    // Strict security check: answer key and feedback must NEVER be present in public catalog response
    const rawString = JSON.stringify(body);
    assert.doesNotMatch(rawString, /correctAnswerId/);
    assert.doesNotMatch(rawString, /feedback/);
    assert.doesNotMatch(rawString, /عطارد والزهرة/);

    // Verify raw metadata does not leak personalLearningActivity
    assert.equal(item.metadata?.sourceLabel, 'مكتبة الفلك');
    assert.equal(item.metadata?.personalLearningActivity, undefined);
  });

  it('rejects unauthenticated practice attempts with 401', async () => {
    const res = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'evt_test_1',
        answerId: 'opt_third',
      }),
    });
    assert.equal(res.status, 401);
  });

  it('rejects malformed practice submission or forged payload with 400', async () => {
    // Forged extra properties
    const forgedRes = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_valid',
        answerId: 'opt_third',
        isCorrect: true, // Forged property!
      }),
    });
    assert.equal(forgedRes.status, 400);
    const forgedData = await forgedRes.json();
    assert.equal(forgedData.error, 'INVALID_SUBMISSION');

    // Invalid answerId not among options
    const invalidOptRes = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_valid_2',
        answerId: 'non_existent_option',
      }),
    });
    assert.equal(invalidOptRes.status, 400);
    const invalidOptData = await invalidOptRes.json();
    assert.equal(invalidOptData.error, 'INVALID_SUBMISSION');
  });

  it('returns 404 when submitting practice on a lesson without practice activity', async () => {
    const res = await fetch(`${baseUrl}/learning/me/practice/${lessonWithoutActivityId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_no_act',
        answerId: 'opt_1',
      }),
    });
    assert.equal(res.status, 404);
    const data = await res.json();
    assert.equal(data.error, 'ACTIVITY_NOT_FOUND');
  });

  it('evaluates incorrect answer, provides feedback, and keeps lesson status incomplete', async () => {
    const res = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_attempt_wrong',
        answerId: 'opt_first', // Wrong answer
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.data.correct, false);
    assert.equal(data.data.answerId, 'opt_first');
    assert.ok(data.data.feedback);

    // Progress should NOT be completed
    const progressRes = await fetch(`${baseUrl}/learning/me/progress/${publishedVersionId}`, {
      headers: { Authorization: `Bearer ${learnerToken}` },
    });
    const progressData = await progressRes.json();
    assert.notEqual(progressData.data?.status, 'COMPLETED');
  });

  it('evaluates correct answer, provides feedback, and automatically marks lesson COMPLETED', async () => {
    const res = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_attempt_correct',
        answerId: 'opt_third', // Correct answer!
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.data.correct, true);
    assert.equal(data.data.answerId, 'opt_third');
    assert.equal(data.data.feedback, 'أحسنت! الأرض هي الكوكب الثالث بعد عطارد والزهرة.');

    // Progress MUST now be recorded as COMPLETED automatically
    const progressRes = await fetch(`${baseUrl}/learning/me/progress/${publishedVersionId}`, {
      headers: { Authorization: `Bearer ${learnerToken}` },
    });
    assert.equal(progressRes.status, 200);
    const progressData = await progressRes.json();
    assert.equal(progressData.data?.status, 'COMPLETED');
    assert.ok(progressData.data?.completedAt);
  });

  it('replays identical practice submission idempotently with same eventId', async () => {
    const replayRes = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_attempt_correct',
        answerId: 'opt_third',
      }),
    });
    assert.equal(replayRes.status, 200);
    const replayData = await replayRes.json();
    assert.equal(replayData.success, true);
    assert.equal(replayData.data.correct, true);
    assert.equal(replayData.data.duplicate, true);
  });

  it('rejects conflicting practice submission with same eventId and different answerId with 409 EVENT_CONFLICT', async () => {
    const conflictRes = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_attempt_correct', // Same eventId
        answerId: 'opt_first', // Conflicting answerId!
      }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictData = await conflictRes.json();
    assert.equal(conflictData.error, 'EVENT_CONFLICT');
  });

  it('strictly preserves COMPLETED status and completion timestamp against practice retry regressions', async () => {
    // 1. Initial completed state check
    const beforeRes = await fetch(`${baseUrl}/learning/me/progress/${publishedVersionId}`, {
      headers: { Authorization: `Bearer ${learnerToken}` },
    });
    const beforeData = await beforeRes.json();
    assert.equal(beforeData.data.status, 'COMPLETED');
    const originalCompletedAt = beforeData.data.completedAt;
    assert.ok(originalCompletedAt);

    // 2. An incorrect practice retry must not downgrade status
    const retryWrongRes = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_new_wrong_retry',
        answerId: 'opt_first',
      }),
    });
    assert.equal(retryWrongRes.status, 200);
    assert.equal((await retryWrongRes.json()).data.correct, false);

    // 3. Status must remain COMPLETED and timestamp preserved
    const afterRes = await fetch(`${baseUrl}/learning/me/progress/${publishedVersionId}`, {
      headers: { Authorization: `Bearer ${learnerToken}` },
    });
    const afterData = await afterRes.json();
    assert.equal(afterData.data.status, 'COMPLETED');
    assert.equal(afterData.data.completedAt, originalCompletedAt);
  });

  it('immediately evicts revoked lesson from practice submissions and catalog queries', async () => {
    // Revoke the published lesson
    await contentPublicationPersistence.revokeContentVersionAtomic({
      contentVersionId: publishedVersionId,
      actorAccountId: adminUser.id,
      actorGlobalRole: 'SUPER_ADMIN',
      reason: 'Revoked for testing eviction and safety boundaries',
    });

    // 1. Public catalog read fails with 404
    const getRes = await fetch(`${baseUrl}/learning/catalog/${publishedVersionId}`);
    assert.equal(getRes.status, 404);

    // 2. Practice submission fails with 404
    const practiceRes = await fetch(`${baseUrl}/learning/me/practice/${publishedVersionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${learnerToken}`,
      },
      body: JSON.stringify({
        eventId: 'evt_after_revocation',
        answerId: 'opt_third',
      }),
    });
    assert.equal(practiceRes.status, 404);
    assert.equal((await practiceRes.json()).error, 'CATALOG_ITEM_NOT_FOUND');
  });
});
