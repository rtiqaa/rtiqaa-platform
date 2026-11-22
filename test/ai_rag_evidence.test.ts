import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { AIDocumentChunk } from '../server/platform/types';
import { buildRAGEvidence } from '../server/platform/ai/rag/evidence';

function chunk(overrides: Partial<AIDocumentChunk> = {}): AIDocumentChunk {
  return {
    id: 'chunk-1',
    organizationId: 'org-1',
    documentId: 'doc-1',
    sourceId: 'source-1',
    sourceType: 'LESSON',
    sourceVisibility: 'COURSE',
    courseIds: ['course-1'],
    title: 'قوانين نيوتن',
    content: 'القوة تساوي الكتلة مضروبة في التسارع.',
    chunkIndex: 2,
    embeddingModel: 'gemini:gemini-embedding-2',
    embedding: new Array(768).fill(0),
    metadata: {
      sourceUrl: 'https://example.invalid/lesson/newton',
      page: 7,
    },
    createdAt: '2026-10-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('RAG evidence contract', () => {
  it('builds a client-safe citation from an authorized retrieved chunk', () => {
    const evidence = buildRAGEvidence({ chunk: chunk(), score: 0.91 }, 0);

    assert.deepStrictEqual(evidence, {
      id: 'rag-1',
      title: 'قوانين نيوتن',
      documentId: 'doc-1',
      sourceId: 'source-1',
      sourceType: 'LESSON',
      chunkIndex: 2,
      score: 0.91,
      locator: {
        page: 7,
        url: 'https://example.invalid/lesson/newton',
      },
    });
  });

  it('does not expose tenant, user, embedding, or arbitrary metadata fields', () => {
    const evidence = buildRAGEvidence({
      chunk: chunk({
        userId: 'private-user',
        metadata: {
          sourceUrl: 'https://example.invalid/source',
          secret: 'must-not-leak',
          embeddingProvider: 'gemini',
          embeddingSpaceId: 'private-space',
        },
      }),
      score: 0.75,
    }, 1);

    const serialized = JSON.stringify(evidence);
    assert.strictEqual(serialized.includes('org-1'), false);
    assert.strictEqual(serialized.includes('private-user'), false);
    assert.strictEqual(serialized.includes('must-not-leak'), false);
    assert.strictEqual(serialized.includes('private-space'), false);
    assert.strictEqual(serialized.includes('gemini'), false);
    assert.strictEqual(evidence.id, 'rag-2');
  });

  it('normalizes missing optional source metadata without inventing a locator', () => {
    const evidence = buildRAGEvidence({
      chunk: chunk({ sourceId: undefined, sourceType: undefined, metadata: {} }),
      score: 0.5,
    }, 0);

    assert.strictEqual(evidence.sourceId, undefined);
    assert.strictEqual(evidence.sourceType, undefined);
    assert.strictEqual(evidence.locator, undefined);
  });
});
