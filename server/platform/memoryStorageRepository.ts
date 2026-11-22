import type {
  StorageObjectMetadata,
  StorageResourceType,
  StorageObjectStatus,
} from './types.ts';
import { sqlNullable, numericDefault, storedTimestamp } from './memoryReadModelSupport.ts';
import type { Pool } from 'pg';
import { matchesStorageStatus } from './storage/metadataPatch.ts';

export interface StoragePorts {
  storageObjects: Map<string, StorageObjectMetadata>;
  getPool: () => Pool | null;
}

export class MemoryStorageRepository {
  constructor(private readonly ports: StoragePorts) {}

  async createStorageObject(
    data: Omit<StorageObjectMetadata, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string; updatedAt?: string }
  ): Promise<StorageObjectMetadata> {
    const now = new Date().toISOString();
    const obj: StorageObjectMetadata = {
      ...data,
      id: data.id || `obj_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      createdAt: data.createdAt || now,
      updatedAt: data.updatedAt || now,
    };

    await this.persistStorageObjectToPostgres(obj);
    this.ports.storageObjects.set(obj.id, obj);
    return obj;
  }

  getStorageObjectById(id: string, organizationId: string): StorageObjectMetadata | undefined {
    const obj = this.ports.storageObjects.get(id);
    if (!obj || obj.organizationId !== organizationId) return undefined;
    return obj;
  }

  getStorageObjectsByResource(
    resourceType: StorageResourceType,
    resourceId: string,
    organizationId: string
  ): StorageObjectMetadata[] {
    return Array.from(this.ports.storageObjects.values())
      .filter(
        (item) =>
          item.organizationId === organizationId &&
          item.resourceType === resourceType &&
          item.resourceId === resourceId &&
          item.status !== 'DELETED'
      )
      .sort((first, second) => new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime());
  }

  getStorageObjectsByOrg(organizationId: string): StorageObjectMetadata[] {
    return Array.from(this.ports.storageObjects.values())
      .filter((item) => item.organizationId === organizationId && item.status !== 'DELETED')
      .sort((first, second) => new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime());
  }

  async updateStorageObject(
    id: string,
    organizationId: string,
    updates: Partial<StorageObjectMetadata>,
    expectedStatus?: StorageObjectMetadata['status']
  ): Promise<StorageObjectMetadata | undefined> {
    const obj = this.getStorageObjectById(id, organizationId);
    if (!obj || !matchesStorageStatus(obj, expectedStatus)) return undefined;

    const updated: StorageObjectMetadata = {
      ...obj,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await this.persistStorageObjectToPostgres(updated);
    // The memory fallback can yield during persistence; do not overwrite a winning transition.
    if (expectedStatus !== undefined && this.getStorageObjectById(id, organizationId) !== obj) return undefined;
    this.ports.storageObjects.set(id, updated);
    return updated;
  }

  async deleteStorageObject(id: string, organizationId: string, hardDelete = false): Promise<boolean> {
    const obj = this.getStorageObjectById(id, organizationId);
    if (!obj) return false;

    if (hardDelete) {
      await this.deleteStorageObjectFromPostgres(id, organizationId, true);
      this.ports.storageObjects.delete(id);
    } else {
      const now = new Date().toISOString();
      const updated: StorageObjectMetadata = {
        ...obj,
        status: 'DELETED',
        deletedAt: now,
        updatedAt: now,
      };
      await this.persistStorageObjectToPostgres(updated);
      this.ports.storageObjects.set(id, updated);
    }
    return true;
  }

  private async persistStorageObjectToPostgres(storageObject: StorageObjectMetadata): Promise<void> {
    const pool = this.ports.getPool();
    if (!pool) return;
    try {
      await pool.query(
        'INSERT INTO storage_objects (' +
          'id, organization_id, object_key, original_filename, content_type, size_bytes, ' +
          'checksum, resource_type, resource_id, uploaded_by, status, metadata, ' +
          'created_at, updated_at, deleted_at' +
        ') VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ' +
        'ON CONFLICT (id) DO UPDATE SET ' +
          'object_key = EXCLUDED.object_key, ' +
          'original_filename = EXCLUDED.original_filename, ' +
          'content_type = EXCLUDED.content_type, ' +
          'size_bytes = EXCLUDED.size_bytes, ' +
          'checksum = EXCLUDED.checksum, ' +
          'resource_type = EXCLUDED.resource_type, ' +
          'resource_id = EXCLUDED.resource_id, ' +
          'status = EXCLUDED.status, ' +
          'metadata = EXCLUDED.metadata, ' +
          'updated_at = EXCLUDED.updated_at, ' +
          'deleted_at = EXCLUDED.deleted_at;',
        [
          storageObject.id,
          storageObject.organizationId,
          storageObject.objectKey,
          storageObject.originalFilename,
          storageObject.contentType,
          storageObject.sizeBytes,
          sqlNullable(storageObject.checksum),
          storageObject.resourceType,
          storageObject.resourceId,
          storageObject.uploadedBy,
          storageObject.status,
          JSON.stringify(storageObject.metadata || {}),
          storageObject.createdAt,
          storageObject.updatedAt,
          sqlNullable(storageObject.deletedAt),
        ]
      );
    } catch (err: unknown) {
      MemoryStorageRepository.handleStorageError('Persist', err);
    }
  }

  private static handleStorageError(action: string, error: unknown): void {
    if (process.env.NODE_ENV === 'production') throw error;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[PostgreSQL ${action} Storage Object Warning]:`, message);
  }

  private static resolveDeleteQuery(hardDelete: boolean): string {
    if (hardDelete) {
      return 'DELETE FROM storage_objects WHERE id = $1 AND organization_id = $2';
    }
    return "UPDATE storage_objects SET status = 'DELETED', deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND organization_id = $2";
  }

  private static mapStorageRow(row: Record<string, unknown>): StorageObjectMetadata {
    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      objectKey: String(row.object_key),
      originalFilename: String(row.original_filename),
      contentType: String(row.content_type),
      sizeBytes: numericDefault(row.size_bytes, 0),
      checksum: row.checksum ? String(row.checksum) : undefined,
      resourceType: row.resource_type as StorageResourceType,
      resourceId: String(row.resource_id),
      uploadedBy: String(row.uploaded_by),
      status: row.status as StorageObjectStatus,
      metadata: (row.metadata as Record<string, unknown>) || {},
      createdAt: storedTimestamp(row.created_at as Date | string),
      updatedAt: storedTimestamp(row.updated_at as Date | string),
      deletedAt: row.deleted_at ? storedTimestamp(row.deleted_at as Date | string) : undefined,
    };
  }

  private static buildSyncQuery(organizationId?: string): { query: string; params: string[] } {
    if (!organizationId) {
      return { query: 'SELECT * FROM storage_objects', params: [] };
    }
    return { query: 'SELECT * FROM storage_objects WHERE organization_id = $1', params: [organizationId] };
  }

  private async deleteStorageObjectFromPostgres(id: string, organizationId: string, hardDelete = false): Promise<void> {
    const pool = this.ports.getPool();
    if (!pool) return;
    const query = MemoryStorageRepository.resolveDeleteQuery(hardDelete);
    try {
      await pool.query(query, [id, organizationId]);
    } catch (error: unknown) {
      MemoryStorageRepository.handleStorageError('Delete', error);
    }
  }

  private static handleSyncError(err: unknown): void {
    if (process.env.NODE_ENV === 'production') throw err;
    console.error('[PostgreSQL Storage Sync Warning]:', err instanceof Error ? err.message : String(err));
  }

  async syncStorageObjectsFromPostgres(organizationId?: string): Promise<void> {
    const pool = this.ports.getPool();
    if (!pool) return;

    try {
      const { query, params } = MemoryStorageRepository.buildSyncQuery(organizationId);
      const res = await pool.query(query, params);
      res.rows.forEach((row) => {
        const storageObj = MemoryStorageRepository.mapStorageRow(row);
        this.ports.storageObjects.set(storageObj.id, storageObj);
      });
    } catch (err) {
      MemoryStorageRepository.handleSyncError(err);
    }
  }
}
