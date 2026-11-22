import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db';
import { InMemoryVectorStore } from '../server/platform/ai/rag/inMemoryVectorStore';
import type { AIDocumentChunk } from '../server/platform/types';

const SPACE = 'test-provider:test-model:768';
const VECTOR = Array.from({ length: 768 }, (_, index) => (index === 0 ? 1 : 0));

function chunk(overrides: Partial<AIDocumentChunk> = {}): AIDocumentChunk {
  return {
    id: `chunk-${Math.random().toString(36).slice(2)}`,
    organizationId: 'org-a',
    documentId: 'doc-1',
    sourceId: 'source-1',
    sourceType: 'LESSON',
    sourceVisibility: 'PUBLIC',
    courseIds: ['course-a'],
    title: 'Authorized evidence',
    content: 'authorized evidence content',
    chunkIndex: 0,
    embeddingModel: SPACE,
    embedding: VECTOR,
    metadata: {},
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function searchParams(overrides: Record<string, unknown> = {}) {
  return {
    queryEmbedding: VECTOR,
    queryText: 'authorized evidence',
    topK: 20,
    filter: {
      organizationIds: ['org-a'],
      courseIds: ['course-a'],
      userId: 'user-a',
      embeddingModel: SPACE,
      ...overrides,
    },
  };
}

describe('RAG retrieval isolation regression', () => {
  beforeEach(() => db.resetData());

  it('fails closed for course-scoped retrieval when a chunk has no course scope', async () => {
    const store = new InMemoryVectorStore();
    await store.indexChunk(chunk({ id: 'scoped', courseIds: ['course-a'] }));
    await store.indexChunk(chunk({ id: 'unscoped', courseIds: undefined }));
    await store.indexChunk(chunk({ id: 'other-course', courseIds: ['course-b'] }));

    const results = await store.search(searchParams());
    assert.deepStrictEqual(results.map((result) => result.chunk.id), ['scoped']);
  });

  it('excludes private AI conversation chunks owned by another user', async () => {
    const store = new InMemoryVectorStore();
    await store.indexChunk(chunk({ id: 'mine', sourceType: 'AI_CONVERSATION', userId: 'user-a' }));
    await store.indexChunk(chunk({ id: 'theirs', sourceType: 'AI_CONVERSATION', userId: 'user-b' }));

    const results = await store.search(searchParams());
    assert.deepStrictEqual(results.map((result) => result.chunk.id), ['mine']);
  });

  it('excludes untagged and mismatched embedding semantic spaces', async () => {
    const store = new InMemoryVectorStore();
    await store.indexChunk(chunk({ id: 'matching-space' }));
    await store.indexChunk(chunk({ id: 'legacy-untagged', embeddingModel: undefined }));
    await store.indexChunk(chunk({ id: 'other-space', embeddingModel: 'other-provider:other-model:768' }));

    const results = await store.search(searchParams());
    assert.deepStrictEqual(results.map((result) => result.chunk.id), ['matching-space']);
  });

  it('keeps source deletion tenant-scoped', async () => {
    const store = new InMemoryVectorStore();
    await store.indexChunk(chunk({ id: 'org-a-source', organizationId: 'org-a', sourceId: 'shared-source' }));
    await store.indexChunk(chunk({ id: 'org-b-source', organizationId: 'org-b', sourceId: 'shared-source' }));

    await store.deleteBySource('org-a', 'shared-source');

    assert.deepStrictEqual(db.getAIDocumentChunks('org-a').map((item) => item.id), []);
    assert.deepStrictEqual(db.getAIDocumentChunks('org-b').map((item) => item.id), ['org-b-source']);
  });
});
