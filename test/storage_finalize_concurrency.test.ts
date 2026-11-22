import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { db } from '../server/platform/db.ts';
import { storagePersistence } from '../server/platform/storage/persistence.ts';
import { StorageService } from '../server/platform/storage/service.ts';
import { MockStorageProvider } from '../server/platform/storage/mockProvider.ts';
import type { StorageObjectHeadResult } from '../server/platform/storage/types.ts';
import type { User } from '../server/platform/types.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

const actor = { id: 'race-uploader', role: 'STUDENT' } as User;
let sequence = 0;
const gate = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};
const fixture = async () => {
  const id = `race-object-${++sequence}`;
  const record = await storagePersistence.create({ id, organizationId: 'race-tenant', objectKey: id,
    originalFilename: 'avatar.png', contentType: 'image/png', sizeBytes: 1024,
    resourceType: 'avatar', resourceId: actor.id, uploadedBy: actor.id, status: 'PENDING' });
  const provider = new MockStorageProvider();
  provider.simulateUpload(id, 1024, 'image/png');
  const service = new StorageService({ provider: 'memory' }, provider);
  return { record, provider, service };
};

for (const backend of ['memory', 'postgres-sql'] as const) {
  describe(`finalization concurrency: ${backend}`, () => {
    let sql: PGlite | undefined;
    const saved = { ...process.env };
    const originalQuery = pg.Pool.prototype.query;
    const originalConnect = pg.Pool.prototype.connect;
    const originalEnd = pg.Pool.prototype.end;
    before(async () => {
      await closePostgresPool();
      for (const key of ['DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT']) Reflect.deleteProperty(process.env, key);
      process.env.NODE_ENV = 'test';
      db.resetData();
      if (backend === 'memory') return;
      const database = new PGlite();
      sql = database;
      await database.exec(`CREATE TABLE storage_objects (
        id text PRIMARY KEY, organization_id text, object_key text, original_filename text,
        content_type text, size_bytes bigint, checksum text, resource_type text, resource_id text,
        uploaded_by text, status text, metadata jsonb, created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
        updated_at timestamptz DEFAULT CURRENT_TIMESTAMP, deleted_at timestamptz)`);
      const query = async (text: string, values?: unknown[]) => {
        const result = await database.query(text, values);
        return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
      };
      pg.Pool.prototype.query = query as typeof pg.Pool.prototype.query;
      pg.Pool.prototype.connect = (() => Promise.resolve({ query, release: () => undefined })) as unknown as typeof pg.Pool.prototype.connect;
      pg.Pool.prototype.end = (() => Promise.resolve()) as typeof pg.Pool.prototype.end;
      process.env.DATABASE_URL = 'postgresql://local-pglite/storage_race';
    });
    after(async () => {
      await closePostgresPool();
      pg.Pool.prototype.query = originalQuery;
      pg.Pool.prototype.connect = originalConnect;
      pg.Pool.prototype.end = originalEnd;
      for (const key of ['NODE_ENV', 'DATABASE_URL', 'PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPORT']) {
        if (saved[key] === undefined) Reflect.deleteProperty(process.env, key); else process.env[key] = saved[key];
      }
      await sql?.close();
    });
    it('conditional empty updates respect tenant and expected status', async () => {
      const { record } = await fixture();
      assert.ok(await storagePersistence.update(record.id, 'foreign-tenant', {}, 'PENDING') === undefined);
      assert.ok(await storagePersistence.update(record.id, record.organizationId, {}, 'UPLOADED') === undefined);
      assert.equal((await storagePersistence.update(record.id, record.organizationId, {}, 'PENDING'))?.status, 'PENDING');
    });
    if (backend === 'memory') {
      it('only one simultaneous memory transition wins', async () => {
        const { record } = await fixture();
        const results = await Promise.all([
          storagePersistence.update(record.id, record.organizationId, { status: 'UPLOADED' }, 'PENDING'),
          storagePersistence.update(record.id, record.organizationId, { status: 'FAILED' }, 'PENDING'),
        ]);
        assert.equal(results.filter(Boolean).length, 1);
        assert.equal((await storagePersistence.getById(record.id, record.organizationId))?.status, results.find(Boolean)?.status);
      });
    }
    it('a stale invalid HEAD leaves deleted metadata and deletion timestamp intact', async () => {
      const { record, provider, service } = await fixture();
      const entered = gate<boolean>(); const release = gate<StorageObjectHeadResult>();
      let deletes = 0;
      provider.headObject = () => { entered.resolve(true); return release.promise; };
      provider.deleteObject = () => { deletes++; return Promise.resolve(true); };
      const rejected = assert.rejects(service.finalizeUpload(record.id, record.organizationId, actor), /UPLOAD_SIZE_VERIFICATION_FAILED/);
      await entered.promise;
      await service.deleteObject(record.id, record.organizationId, actor);
      const deleted = await storagePersistence.getById(record.id, record.organizationId);
      release.resolve({ exists: true, sizeBytes: 0 });
      await rejected;
      assert.deepEqual(await storagePersistence.getById(record.id, record.organizationId), deleted);
      assert.equal(deletes, 1);
    });
    for (const deleteSucceeds of [true, false]) {
      it(`delayed finalize cannot revive an object after deletion (provider success=${deleteSucceeds})`, async () => {
        const { record, provider, service } = await fixture();
        const entered = gate<boolean>(); const release = gate<StorageObjectHeadResult>();
        provider.headObject = () => { entered.resolve(true); return release.promise; };
        provider.deleteObject = () => Promise.resolve(deleteSucceeds);
        const pending = service.finalizeUpload(record.id, record.organizationId, actor);
        const rejected = assert.rejects(pending, /UPLOAD_NOT_PENDING/);
        await entered.promise;
        if (deleteSucceeds) await service.deleteObject(record.id, record.organizationId, actor);
        else await assert.rejects(service.deleteObject(record.id, record.organizationId, actor), /STORAGE_DELETE_FAILED/);
        release.resolve({ exists: true, sizeBytes: 1024 });
        await rejected;
        assert.equal((await storagePersistence.getById(record.id, record.organizationId))?.status, deleteSucceeds ? 'DELETED' : 'FAILED');
        await assert.rejects(service.createDownloadUrl({ organizationId: record.organizationId, storageObjectId: record.id }), /OBJECT_NOT_FOUND/);
      });
    }
    for (const staleHead of [{ exists: false }, { exists: true, sizeBytes: 0 }, { exists: true, sizeBytes: 6 * 1024 * 1024 }]) {
      it(`stale invalid verification cannot damage a successful finalize: ${JSON.stringify(staleHead)}`, async () => {
        const { record, provider, service } = await fixture();
        const entered = gate<boolean>(); const release = gate<StorageObjectHeadResult>();
        let calls = 0; let deletes = 0;
        provider.headObject = () => { if (++calls === 1) { entered.resolve(true); return release.promise; } return Promise.resolve({ exists: true, sizeBytes: 1024 }); };
        provider.deleteObject = () => { deletes++; return Promise.resolve(true); };
        const pending = service.finalizeUpload(record.id, record.organizationId, actor);
        const rejected = assert.rejects(pending, /UPLOAD_.*FAILED|FILE_SIZE_EXCEEDED/);
        await entered.promise;
        await service.finalizeUpload(record.id, record.organizationId, actor);
        release.resolve(staleHead);
        await rejected;
        assert.equal((await storagePersistence.getById(record.id, record.organizationId))?.status, 'UPLOADED');
        assert.equal(deletes, 0);
      });
    }
    it('concurrent successful finalize reuses the winning metadata', async () => {
      const { record, provider, service } = await fixture();
      const entered = gate<boolean>(); const release = gate<StorageObjectHeadResult>();
      let calls = 0;
      provider.headObject = () => { if (++calls === 1) { entered.resolve(true); return release.promise; } return Promise.resolve({ exists: true, sizeBytes: 1024, etag: 'winner' }); };
      const pending = service.finalizeUpload(record.id, record.organizationId, actor);
      await entered.promise;
      const winner = await service.finalizeUpload(record.id, record.organizationId, actor);
      release.resolve({ exists: true, sizeBytes: 2048, etag: 'stale' });
      assert.deepEqual(await pending, winner);
      assert.deepEqual(await storagePersistence.getById(record.id, record.organizationId), winner);
      assert.ok(await storagePersistence.getById(record.id, 'foreign-tenant') === undefined);
    });
  });
}
