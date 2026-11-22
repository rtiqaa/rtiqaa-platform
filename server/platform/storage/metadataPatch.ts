import type { StorageObjectMetadata } from '../types.ts';

const storageColumnValue = (key: keyof StorageObjectMetadata, value: unknown): unknown => key === 'metadata' ? JSON.stringify(value) : value;
const storageColumnCast = (key: keyof StorageObjectMetadata): string => key === 'metadata' ? '::jsonb' : '';

export const matchesStorageStatus = (record: StorageObjectMetadata | undefined, expected?: StorageObjectMetadata['status']): boolean =>
  expected === undefined || record?.status === expected;

export const storageMetadataPatch = (id: string, organizationId: string, updates: Partial<StorageObjectMetadata>) => {
  const columns: Partial<Record<keyof StorageObjectMetadata, string>> = {
    objectKey: 'object_key',
    originalFilename: 'original_filename',
    contentType: 'content_type',
    sizeBytes: 'size_bytes',
    checksum: 'checksum',
    resourceType: 'resource_type',
    resourceId: 'resource_id',
    status: 'status',
    metadata: 'metadata',
    deletedAt: 'deleted_at',
  };
  const assignments: string[] = [];
  const values: unknown[] = [id, organizationId];
  for (const [key, value] of Object.entries(updates) as [keyof StorageObjectMetadata, unknown][]) {
    const column = columns[key];
    if (!column || value === undefined) continue;
    values.push(storageColumnValue(key, value));
    assignments.push(`${column} = $${values.length}${storageColumnCast(key)}`);
  }
  return { assignments, values };
};
