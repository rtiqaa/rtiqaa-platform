import { it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';
import { MockStorageProvider } from '../server/platform/storage/mockProvider.ts';
import { StorageService } from '../server/platform/storage/service.ts';

const mutableDb = db as unknown as Record<string, (...args: any[]) => any>;

async function withDbOverrides<T>(
  overrides: Record<string, (...args: any[]) => any>,
  work: () => T | Promise<T>,
): Promise<T> {
  const originals = new Map<string, (...args: any[]) => any>();
  for (const [key, replacement] of Object.entries(overrides)) {
    originals.set(key, mutableDb[key]);
    mutableDb[key] = replacement;
  }
  try {
    return await work();
  } finally {
    for (const [key, original] of originals) mutableDb[key] = original;
  }
}

const record = {
  id: 'object-size-check',
  organizationId: 'school-a',
  objectKey: 'school-a/avatar/student-a/object-size-check.png',
  originalFilename: 'avatar.png',
  contentType: 'image/png',
  sizeBytes: 1024,
  resourceType: 'avatar' as const,
  resourceId: 'student-a',
  uploadedBy: 'student-a',
  status: 'PENDING' as 'PENDING' | 'FAILED' | 'UPLOADED',
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

it('rejects an oversized object using the storage provider’s actual size and keeps it unavailable', async () => {
  const provider = new MockStorageProvider();
  provider.simulateUpload(record.objectKey, 5 * 1024 * 1024 + 1, 'image/png');

  await withDbOverrides(
    {
      getStorageObjectById: (id: string, organizationId: string) =>
        id === record.id && organizationId === record.organizationId ? record : undefined,
      updateStorageObject: (_id: string, _organizationId: string, update: Record<string, unknown>) => {
        Object.assign(record, update);
        return record;
      },
    },
    async () => {
      const service = new StorageService({ provider: 'memory' }, provider);
      await assert.rejects(
        service.finalizeUpload(record.id, record.organizationId, { id: 'student-a', role: 'STUDENT' } as any),
        /FILE_SIZE_EXCEEDED/,
      );
      assert.equal(record.status, 'FAILED');
      await assert.rejects(
        service.createDownloadUrl({ organizationId: record.organizationId, storageObjectId: record.id }),
        /OBJECT_NOT_FOUND/,
      );
    },
  );
});

it('does not issue download URLs for pending or failed objects', async () => {
  const provider = new MockStorageProvider();
  await withDbOverrides(
    {
      getStorageObjectById: (id: string, organizationId: string) =>
        id === record.id && organizationId === record.organizationId ? record : undefined,
    },
    async () => {
      const service = new StorageService({ provider: 'memory' }, provider);
      for (const status of ['PENDING', 'FAILED'] as const) {
        record.status = status;
        await assert.rejects(
          service.createDownloadUrl({ organizationId: record.organizationId, storageObjectId: record.id }),
          /OBJECT_NOT_FOUND/,
        );
      }
    },
  );
});
