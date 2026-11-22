import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';
import { RAGService } from '../server/platform/ai/rag/ragService.ts';

test('RAG scope filtering', async (t) => {
  db.resetData();

  const organization = db.createOrganization({
    name: 'Scope School',
    slug: `scope-school-${Date.now()}`,
    countryCode: 'YE',
    timezone: 'Asia/Aden',
    locale: 'ar',
    isActive: true,
  });
  const student = db.createUser({
    email: `scope-student-${Date.now()}@example.com`,
    fullName: 'Scope Student',
    role: 'STUDENT',
    isActive: true,
  });
  const membership = db.createMembership({
    userId: student.id,
    organizationId: organization.id,
    role: 'STUDENT',
    isDefault: true,
    status: 'ACTIVE',
  });

  await RAGService.indexDocument({
    organizationId: organization.id,
    documentId: 'lesson-a',
    sourceId: 'lesson-a',
    sourceType: 'DOCUMENT',
    title: 'Lesson A',
    content: 'shared-scope-keyword alpha curriculum content',
    courseIds: ['course-a'],
  });

  await RAGService.indexDocument({
    organizationId: organization.id,
    documentId: 'lesson-b',
    sourceId: 'lesson-b',
    sourceType: 'DOCUMENT',
    title: 'Lesson B',
    content: 'shared-scope-keyword beta curriculum content',
    courseIds: ['course-b'],
  });

  await t.test('documentId limits retrieval to the verified lesson document', async () => {
    const results = await RAGService.secureSearch(student, membership, {
      query: 'shared-scope-keyword curriculum',
      topK: 10,
      minScore: 0,
      documentId: 'lesson-a',
    });

    assert.ok(results.length > 0, 'expected at least one scoped result');
    assert.ok(
      results.every((result) => result.chunk.documentId === 'lesson-a'),
      `expected only lesson-a, got: ${results.map((result) => result.chunk.documentId).join(', ')}`,
    );
  });

  await t.test('courseIds excludes chunks belonging to another course in the same tenant', async () => {
    const results = await RAGService.secureSearch(student, membership, {
      query: 'shared-scope-keyword curriculum',
      topK: 10,
      minScore: 0,
      courseIds: ['course-a'],
    });

    assert.ok(results.some((result) => result.chunk.documentId === 'lesson-a'));
    assert.ok(!results.some((result) => result.chunk.documentId === 'lesson-b'));
  });
});
