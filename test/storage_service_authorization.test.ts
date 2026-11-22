import { it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../server/platform/db.ts';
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

const storageRecord = {
  id: 'object-owner-file',
  organizationId: 'school-a',
  objectKey: 'school-a/assignment_attachment/assignment-a/object-owner-file.pdf',
  originalFilename: 'file.pdf',
  contentType: 'application/pdf',
  sizeBytes: 100,
  resourceType: 'assignment_attachment' as const,
  resourceId: 'assignment-a',
  uploadedBy: 'teacher-owner',
  status: 'PENDING' as const,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

it('prevents another same-tenant teacher from finalizing or deleting an uploaded object', async () => {
  await withDbOverrides(
    {
      getStorageObjectById: (id: string, organizationId: string) =>
        id === storageRecord.id && organizationId === storageRecord.organizationId ? storageRecord : undefined,
      deleteStorageObject: () => {
        throw new Error('deleteStorageObject must not be called for an unauthorized user');
      },
    },
    async () => {
      const service = new StorageService({ provider: 'memory' });
      const otherTeacher = { id: 'teacher-other', role: 'TEACHER' } as User;

      await assert.rejects(
        service.finalizeUpload(storageRecord.id, 'school-a', otherTeacher),
        /UNAUTHORIZED_ACTION/,
      );
      await assert.rejects(
        service.deleteObject(storageRecord.id, 'school-a', otherTeacher),
        /UNAUTHORIZED_ACTION/,
      );
    },
  );
});
