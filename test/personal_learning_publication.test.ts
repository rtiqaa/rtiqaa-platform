import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ContentPublicationPersistence } from '../server/platform/content/contentPublicationPersistence.ts';

const activity = { prompt: 'Choose a specific plan', options: [{ id: 'a', text: 'Improve everything' }, { id: 'b', text: 'Solve three problems' }], correctAnswerId: 'b', feedback: 'The task is specific and observable.' };

it('binds private practice to a reviewed content version without exposing its solution in the catalog', async () => {
  const content = new ContentPublicationPersistence(() => null);
  const item = await content.createContentItem({ ownerAccountId: 'practice-author', sourceScope: 'PERSONAL' });
  const rights = await content.createContentRights({ contentItemId: item.id, ownerAccountId: 'practice-author', allowedMarketKeys: ['TEST_ONLY'] });
  const version = await content.createContentVersion({ contentItemId: item.id, rightsId: rights.id, locale: 'en', title: 'Practice fixture', body: 'Original fixture text', activity });
  assert.deepEqual(version.metadata?.personalLearningActivity, activity);
  assert.equal(await content.getPublicCatalogItemById(version.id), null);
  await content.verifyContentRights(rights.id);
  await content.submitForReview(version.id);
  await content.createReview({ contentVersionId: version.id, reviewerAccountId: 'practice-reviewer', verdict: 'APPROVED' });
  await content.publishContentVersionAtomic({ contentVersionId: version.id, publisherAccountId: 'practice-reviewer', publisherGlobalRole: 'SUPER_ADMIN', publisherIsActive: true, expectedVersion: 1, requestedMarketKeys: ['TEST_ONLY'] });
  const detail = await content.getPublicCatalogItemById(version.id);
  assert.ok(detail);
  assert.doesNotMatch(JSON.stringify(detail), /correctAnswerId|observable|personalLearningActivity/);
  assert.deepEqual((await content.getContentVersionById(version.id))?.metadata?.personalLearningActivity, activity);
  const next = await content.createContentVersion({ contentItemId: item.id, rightsId: rights.id, locale: 'en', title: 'A new version', body: 'Different text', activity: { ...activity, correctAnswerId: 'a' } });
  assert.equal(next.version, 2);
  assert.equal(await content.getPublicCatalogItemById(next.id), null);
  assert.deepEqual((await content.getContentVersionById(version.id))?.metadata?.personalLearningActivity, activity);
});

it('rejects an invalid activity before creating any content version', async () => {
  const content = new ContentPublicationPersistence(() => null);
  const item = await content.createContentItem({ ownerAccountId: 'practice-author', sourceScope: 'PERSONAL' });
  const rights = await content.createContentRights({ contentItemId: item.id, ownerAccountId: 'practice-author', allowedMarketKeys: ['TEST_ONLY'] });
  await assert.rejects(content.createContentVersion({ contentItemId: item.id, rightsId: rights.id, locale: 'en', title: 'Invalid fixture', body: 'Original', activity: { ...activity, correctAnswerId: 'missing' } }), /INVALID_LEARNING_ACTIVITY/);
  assert.deepEqual(await content.getContentVersionsByItemId(item.id), []);
});
