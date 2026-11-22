import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorageRepository } from '../server/platform/memoryStorageRepository.ts';
import type { StorageObjectMetadata } from '../server/platform/types.ts';

describe('MemoryStorageRepository Isolated Domain Contract', () => {
  const setup = () => {
    const storageObjects = new Map<string, StorageObjectMetadata>();
    const repo = new MemoryStorageRepository({
      storageObjects,
      getPool: () => null, // Memory-only testing
    });
    return { repo, storageObjects };
  };

  it('creates, retrieves, and updates storage objects with tenant isolation', async () => {
    const { repo } = setup();

    const created = await repo.createStorageObject({
      organizationId: 'org_1',
      objectKey: 'tenants/org_1/file.pdf',
      originalFilename: 'file.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      resourceType: 'assignment_attachment',
      resourceId: 'assign_1',
      uploadedBy: 'teacher_1',
      status: 'UPLOADED',
      metadata: {},
    });

    assert.ok(created.id);
    assert.equal(repo.getStorageObjectById(created.id, 'org_1')?.originalFilename, 'file.pdf');
    assert.ok(repo.getStorageObjectById(created.id, 'org_2') === undefined);

    const byResource = repo.getStorageObjectsByResource('assignment_attachment', 'assign_1', 'org_1');
    assert.equal(byResource.length, 1);
    assert.equal(byResource[0].id, created.id);

    const updated = await repo.updateStorageObject(created.id, 'org_1', { status: 'DELETED' });
    assert.equal(updated?.status, 'DELETED');
  });

  it('supports soft-delete and hard-delete operations', async () => {
    const { repo, storageObjects } = setup();

    const created = await repo.createStorageObject({
      organizationId: 'org_1',
      objectKey: 'tenants/org_1/image.png',
      originalFilename: 'image.png',
      contentType: 'image/png',
      sizeBytes: 2048,
      resourceType: 'avatar',
      resourceId: 'user_1',
      uploadedBy: 'user_1',
      status: 'UPLOADED',
    });

    // Soft delete
    const softDeleted = await repo.deleteStorageObject(created.id, 'org_1', false);
    assert.equal(softDeleted, true);
    assert.equal(storageObjects.get(created.id)?.status, 'DELETED');
    assert.equal(repo.getStorageObjectsByOrg('org_1').length, 0); // Filtered out

    // Hard delete
    const hardDeleted = await repo.deleteStorageObject(created.id, 'org_1', true);
    assert.equal(hardDeleted, true);
    assert.equal(storageObjects.has(created.id), false);
  });
});
