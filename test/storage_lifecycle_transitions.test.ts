import { it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';
import { MockStorageProvider } from '../server/platform/storage/mockProvider.ts';
import { StorageService } from '../server/platform/storage/service.ts';
import type { User } from '../server/platform/types.ts';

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

function makeRecord(status: 'PENDING' | 'UPLOADED' | 'FAILED' | 'DELETED') {
  return {
    id: 'object-state-test',
    organizationId: 'school-a',
    objectKey: 'school-a/avatar/student-a/object-state-test.png',
    originalFilename: 'avatar.png',
    contentType: 'image/png',
    sizeBytes: 1024,
    resourceType: 'avatar' as const,
    resourceId: 'student-a',
    uploadedBy: 'student-a',
    status,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

const uploader = { id: 'student-a', role: 'STUDENT' } as User;

it('allows finalize retries only for already uploaded objects and rejects terminal states', async () => {
  const record = makeRecord('PENDING');
  let headCalls = 0;
  const provider = new MockStorageProvider();
  provider.headObject = async () => {
    headCalls += 1;
    return { exists: true, sizeBytes: 1024, contentType: 'image/png' };
  };

  await withDbOverrides(
    {
      getStorageObjectById: () => record,
    },
    async () => {
      const service = new StorageService({ provider: 'memory' }, provider);
      for (const status of ['FAILED', 'DELETED'] as const) {
        record.status = status;
        await assert.rejects(
          service.finalizeUpload(record.id, record.organizationId, uploader),
          /UPLOAD_NOT_PENDING/,
        );
      }

      record.status = 'UPLOADED';
      const result = await service.finalizeUpload(record.id, record.organizationId, uploader);
      assert.equal(result.status, 'UPLOADED');
      assert.equal(headCalls, 0);
    },
  );
});

it('blocks new downloads when storage deletion fails and permits a safe retry', async () => {
  const record = makeRecord('UPLOADED');
  const provider = new MockStorageProvider();
  provider.simulateUpload(record.objectKey, 1024, 'image/png');
  let failDelete = true;
  const deleteObject = provider.deleteObject.bind(provider);
  provider.deleteObject = async (key: string) => {
    if (failDelete) return false;
    return deleteObject(key);
  };

  await withDbOverrides(
    {
      getStorageObjectById: () => record,
      updateStorageObject: (_id: string, _organizationId: string, update: Record<string, unknown>) => {
        Object.assign(record, update);
        return record;
      },
      deleteStorageObject: () => {
        record.status = 'DELETED';
        return true;
      },
    },
    async () => {
      const service = new StorageService({ provider: 'memory' }, provider);

      await assert.rejects(
        service.deleteObject(record.id, record.organizationId, uploader),
        /STORAGE_DELETE_FAILED/,
      );
      assert.equal(record.status, 'FAILED');
      await assert.rejects(
        service.createDownloadUrl({ organizationId: record.organizationId, storageObjectId: record.id }),
        /OBJECT_NOT_FOUND/,
      );

      failDelete = false;
      assert.equal(await service.deleteObject(record.id, record.organizationId, uploader), true);
      assert.equal(record.status, 'DELETED');
    },
  );
});
