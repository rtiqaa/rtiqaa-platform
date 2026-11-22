import { matchesStorageStatus, storageMetadataPatch } from './metadataPatch.ts';
import { db } from '../db.ts';
import type { StorageObjectMetadata, StorageResourceType } from '../types.ts';
import { getPostgresPool, withTenantClient } from '../../../src/db/postgres.ts';

type StorageObjectInput = Omit<StorageObjectMetadata, 'createdAt' | 'updatedAt'> & {
  createdAt?: string;
  updatedAt?: string;
};

const hasPostgres = (): boolean => {
  if (getPostgresPool()) return true;
  if (process.env.NODE_ENV === 'production') throw new Error('POSTGRES_REQUIRED');
  return false;
};

function storageObjectFromRow(row: Record<string, unknown>): StorageObjectMetadata {
  const metadata = row.metadata;
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    objectKey: String(row.object_key),
    originalFilename: String(row.original_filename),
    contentType: String(row.content_type),
    sizeBytes: Number(row.size_bytes),
    checksum: row.checksum == null ? undefined : String(row.checksum),
    resourceType: String(row.resource_type) as StorageResourceType,
    resourceId: String(row.resource_id),
    uploadedBy: String(row.uploaded_by),
    status: String(row.status) as StorageObjectMetadata['status'],
    metadata: typeof metadata === 'string' ? JSON.parse(metadata) as Record<string, unknown> : metadata as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
    deletedAt: row.deleted_at == null ? undefined : new Date(String(row.deleted_at)).toISOString(),
  };
}

export const storagePersistence = {
  async create(data: StorageObjectInput): Promise<StorageObjectMetadata> {
    if (!hasPostgres()) return db.createStorageObject(data);
    return withTenantClient(data.organizationId, async (client) => {
      const result = await client.query(
        `INSERT INTO storage_objects (
          id, organization_id, object_key, original_filename, content_type, size_bytes,
          checksum, resource_type, resource_id, uploaded_by, status, metadata,
          created_at, updated_at, deleted_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, COALESCE($13, CURRENT_TIMESTAMP), COALESCE($14, CURRENT_TIMESTAMP), $15)
        RETURNING *`,
        [
          data.id,
          data.organizationId,
          data.objectKey,
          data.originalFilename,
          data.contentType,
          data.sizeBytes,
          data.checksum ?? null,
          data.resourceType,
          data.resourceId,
          data.uploadedBy,
          data.status,
          JSON.stringify(data.metadata ?? {}),
          data.createdAt ?? null,
          data.updatedAt ?? null,
          data.deletedAt ?? null,
        ],
      );
      return storageObjectFromRow(result.rows[0]);
    });
  },

  async getById(id: string, organizationId: string): Promise<StorageObjectMetadata | undefined> {
    if (!hasPostgres()) return db.getStorageObjectById(id, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        'SELECT * FROM storage_objects WHERE id = $1 AND organization_id = $2',
        [id, organizationId],
      );
      return result.rows[0] ? storageObjectFromRow(result.rows[0]) : undefined;
    });
  },

  async claimForDeletion(
    id: string,
    organizationId: string,
    canDelete: (record: StorageObjectMetadata) => boolean,
  ): Promise<
    | { status: 'not_found' }
    | { status: 'unauthorized' }
    | { status: 'in_use' }
    | { status: 'already_deleted' }
    | { status: 'ready'; record: StorageObjectMetadata }
  > {
    if (!hasPostgres()) {
      const record = db.getStorageObjectById(id, organizationId);
      if (!record) return { status: 'not_found' };
      if (!canDelete(record)) return { status: 'unauthorized' };
      const fileAttachmentUrl = `/api/v1/storage/download-url/${id}`;
      if (
        record.resourceType === 'assignment_submission' &&
        db.hasSubmissionReferencingFile(fileAttachmentUrl, organizationId)
      ) {
        return { status: 'in_use' };
      }
      if (record.resourceType === 'curriculum_document' &&
          db.getLibraryResources(organizationId).some((resource) => resource.storageObjectId === id)) {
        return { status: 'in_use' };
      }
      if (record.status === 'DELETED') return { status: 'already_deleted' };
      const unavailable = await db.updateStorageObject(id, organizationId, { status: 'FAILED' });
      return unavailable ? { status: 'ready', record: unavailable } : { status: 'not_found' };
    }

    return withTenantClient(organizationId, async (client) => {
      const selected = await client.query(
        'SELECT * FROM storage_objects WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId],
      );
      if (!selected.rows[0]) return { status: 'not_found' };
      const record = storageObjectFromRow(selected.rows[0]);
      if (!canDelete(record)) return { status: 'unauthorized' };
      if (record.resourceType === 'assignment_submission') {
        const reference = await client.query(
          `SELECT 1 FROM submissions
           WHERE organization_id = $1 AND file_attachment_url = $2
           LIMIT 1`,
          [organizationId, `/api/v1/storage/download-url/${id}`],
        );
        if (reference.rows[0]) return { status: 'in_use' };
      }
      // The row lock serializes this check with library attachment, which also locks the object.
      if (record.resourceType === 'curriculum_document') {
        const linked = await client.query(
          'SELECT 1 FROM library_resources WHERE organization_id = $1 AND storage_object_id = $2 LIMIT 1',
          [organizationId, id],
        );
        if (linked.rows[0]) return { status: 'in_use' };
      }
      if (record.status === 'DELETED') return { status: 'already_deleted' };
      const unavailable = await client.query(
        `UPDATE storage_objects
         SET status = 'FAILED', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organization_id = $2 AND status <> 'DELETED'
         RETURNING *`,
        [id, organizationId],
      );
      return unavailable.rows[0]
        ? { status: 'ready', record: storageObjectFromRow(unavailable.rows[0]) }
        : { status: 'not_found' };
    });
  },

  async getByResource(
    resourceType: StorageResourceType,
    resourceId: string,
    organizationId: string,
  ): Promise<StorageObjectMetadata[]> {
    if (!hasPostgres()) return db.getStorageObjectsByResource(resourceType, resourceId, organizationId);
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `SELECT * FROM storage_objects
         WHERE organization_id = $1 AND resource_type = $2 AND resource_id = $3 AND status <> 'DELETED'
         ORDER BY created_at DESC, id ASC`,
        [organizationId, resourceType, resourceId],
      );
      return result.rows.map(storageObjectFromRow);
    });
  },

  async update(
    id: string,
    organizationId: string,
    updates: Partial<StorageObjectMetadata>,
    expectedStatus?: StorageObjectMetadata['status'],
  ): Promise<StorageObjectMetadata | undefined> {
    if (!hasPostgres()) return db.updateStorageObject(id, organizationId, updates, expectedStatus);
    const { assignments, values } = storageMetadataPatch(id, organizationId, updates);
    if (assignments.length === 0) {
      const current = await this.getById(id, organizationId);
      return matchesStorageStatus(current, expectedStatus) ? current : undefined;
    }
    assignments.push('updated_at = CURRENT_TIMESTAMP');
    let statusPredicate = '';
    if (expectedStatus !== undefined) {
      values.push(expectedStatus);
      statusPredicate = ` AND status = $${values.length}`;
    }
    return withTenantClient(organizationId, async (client) => {
      const result = await client.query(
        `UPDATE storage_objects SET ${assignments.join(', ')} WHERE id = $1 AND organization_id = $2${statusPredicate} RETURNING *`,
        values,
      );
      return result.rows[0] ? storageObjectFromRow(result.rows[0]) : undefined;
    });
  },

  async delete(id: string, organizationId: string, hardDelete = false): Promise<boolean> {
    if (!hasPostgres()) return db.deleteStorageObject(id, organizationId, hardDelete);
    return withTenantClient(organizationId, async (client) => {
      const result = hardDelete
        ? await client.query('DELETE FROM storage_objects WHERE id = $1 AND organization_id = $2', [id, organizationId])
        : await client.query(
            "UPDATE storage_objects SET status = 'DELETED', deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND organization_id = $2 AND status <> 'DELETED'",
            [id, organizationId],
          );
      return (result.rowCount ?? 0) > 0;
    });
  },
};
