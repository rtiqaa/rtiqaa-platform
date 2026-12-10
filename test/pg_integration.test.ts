import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { PoolClient } from 'pg';
import fs from 'node:fs';
import type { AIDocumentChunk } from '../server/platform/types.ts';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

test('PostgreSQL Integration Test Harness', async (t) => {
    if (!TEST_DB_URL) {
        await t.test('NOT EXECUTED - TEST_DATABASE_URL is missing', { skip: true }, () => {});
        return;
    }

    // Only the disposable loopback database created by the isolated runner may
    // receive schema resets or test roles. Never accept a deployment URL.
    const url = new URL(TEST_DB_URL);
    assert.equal(process.env.NODE_ENV, 'test');
    assert.equal(TEST_DB_URL, process.env.RTIQA_IDENTITY_TEST_DATABASE_URL);
    assert.equal(url.protocol, 'postgresql:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.pathname, '/rtiqa_identity_test');
    assert.equal(url.username, 'postgres');
    assert.ok(url.port && url.password && !url.search && !url.hash);

    const pool = new pg.Pool({ connectionString: TEST_DB_URL });
    const role = 'rtiqa_vector_' + randomBytes(8).toString('hex');
    const password = randomBytes(32).toString('hex');
    const savedDatabaseUrl = process.env.DATABASE_URL;
    const savedEnablePgVector = process.env.ENABLE_PG_VECTOR;
    const { getPostgresPool, closePostgresPool } = await import('../src/db/postgres.ts');

    let roleCreated = false;
    t.after(async () => {
        try {
            await closePostgresPool();
            if (roleCreated) {
                await pool.query(`DROP OWNED BY ${role}; DROP ROLE ${role};`);
            }
        } finally {
            if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
            else process.env.DATABASE_URL = savedDatabaseUrl;
            if (savedEnablePgVector === undefined) delete process.env.ENABLE_PG_VECTOR;
            else process.env.ENABLE_PG_VECTOR = savedEnablePgVector;
            await pool.end();
        }
    });

    let setupComplete = false;
    await t.test('Setup Test Database Schema', async () => {
        const schema = fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
        await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
        await pool.query(schema);

        await pool.query("INSERT INTO organizations (id, name, slug) VALUES ('tenant-a', 'Tenant A', 'tenant-a'), ('tenant-b', 'Tenant B', 'tenant-b'), ('platform', 'Platform', 'platform')");
        await pool.query("INSERT INTO users (id, organization_id, full_name, email, role) VALUES ('user-a', 'tenant-a', 'User A', 'a@example.invalid', 'STUDENT'), ('user-b', 'tenant-a', 'User B', 'b@example.invalid', 'STUDENT')");

        // role/password contain only generated hexadecimal characters and a fixed prefix.
        await pool.query(`CREATE ROLE ${role} WITH LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
        roleCreated = true;
        await pool.query(`GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT, INSERT, UPDATE, DELETE ON ai_document_chunks TO ${role}`);
        await closePostgresPool();
        url.username = role;
        url.password = password;
        process.env.DATABASE_URL = url.toString();
        process.env.ENABLE_PG_VECTOR = 'true';

        const runtimePool = getPostgresPool();
        assert.ok(runtimePool);
        const result = await runtimePool.query(`
            SELECT current_user AS name, rolsuper, rolbypassrls,
                   row_security_active('public.ai_document_chunks'::regclass) AS rls_active
            FROM pg_roles WHERE rolname = current_user
        `);
        assert.deepEqual(result.rows[0], { name: role, rolsuper: false, rolbypassrls: false, rls_active: true });
        setupComplete = true;
    });
    assert.ok(setupComplete, 'Database setup must succeed before any isolation tests run');

    const { PgVectorStore } = await import('../server/platform/ai/rag/pgVectorStore.ts');
    const pgStore = new PgVectorStore();
    const runtimePool = getPostgresPool();
    assert.ok(runtimePool);

    // Actual application-role transactions: set_config is parameterized and
    // local to the transaction; rollback and release run on every path.
    const withContext = async <T>(tenant: string, user: string, fn: (client: PoolClient) => Promise<T>): Promise<T> => {
        const client = await runtimePool.connect();
        try {
            await client.query('BEGIN');
            await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenant]);
            await client.query("SELECT set_config('app.current_user_id', $1, true)", [user]);
            const value = await fn(client);
            await client.query('COMMIT');
            return value;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    };

    await t.test('A. pgvector availability', async (t2) => {
        await t2.test('CREATE EXTENSION vector capability', async () => {
            const res = await pool.query("SELECT extname FROM pg_extension WHERE extname = 'vector'");
            assert.equal(res.rows.length, 1);
        });
        await t2.test('vector(768) column compatibility', async () => {
            const res = await pool.query("SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = 'public.ai_document_chunks'::regclass AND attname = 'embedding'");
            assert.equal(res.rows[0]?.type, 'vector(768)');
        });
    });

    const createChunk = (id: string, orgId: string, overrides: Partial<AIDocumentChunk> = {}): AIDocumentChunk => ({
        id, organizationId: orgId, documentId: 'doc1', title: 'Title', content: 'Content',
        chunkIndex: 0, embeddingModel: 'test-model', embedding: new Array(768).fill(0.1),
        createdAt: new Date().toISOString(), ...overrides,
    });
    const search = (orgs: string[], userId?: string) => pgStore.search({
        queryEmbedding: new Array(768).fill(0.1),
        topK: 20,
        filter: { organizationIds: orgs, userId },
    });

    await t.test('B. PgVectorStore SQL behavior', async (t2) => {
        await t2.test('dimension mismatch rejection', async () => {
            await assert.rejects(pgStore.indexChunk(createChunk('inv1', 'tenant-a', { embedding: [0.1] })), /dimension mismatch/i);
        });
        await t2.test('insert/index chunk & cosine similarity search', async () => {
            await pgStore.indexChunk(createChunk('chunk1', 'tenant-a'));
            const results = await search(['tenant-a']);
            assert.equal(results.length, 1);
            assert.equal(results[0].chunk.id, 'chunk1');
            assert.ok(Number.isFinite(results[0].score));
        });
        await t2.test('delete by source', async () => {
            await pgStore.indexChunk(createChunk('chunk2', 'tenant-a', { sourceId: 'src1' }));
            await pgStore.indexChunk(createChunk('chunk-b', 'tenant-b', { sourceId: 'src1' }));
            await pgStore.deleteBySource('tenant-a', 'src1');
            const res = await pool.query("SELECT id FROM ai_document_chunks WHERE id IN ('chunk2', 'chunk-b') ORDER BY id");
            assert.deepEqual(res.rows.map(row => row.id), ['chunk-b']);
        });
        await t2.test('search respects the explicit organization allowlist', async () => {
            await pgStore.indexChunk(createChunk('chunk-platform', 'platform'));
            const tenantOnly = await search(['tenant-a']);
            assert.ok(tenantOnly.some(row => row.chunk.id === 'chunk1'));
            assert.ok(tenantOnly.every(row => row.chunk.organizationId === 'tenant-a'));
            const withPlatform = await search(['tenant-a', 'platform']);
            assert.ok(withPlatform.some(row => row.chunk.id === 'chunk-platform'));
            assert.ok(withPlatform.every(row => ['tenant-a', 'platform'].includes(row.chunk.organizationId)));
        });
    });

    await t.test('C. HNSW', async (t2) => {
        await t2.test('verify the HNSW index can actually be created', async () => {
            const res = await pool.query("SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'ai_document_chunks' AND indexname = 'idx_ai_chunks_embedding'");
            assert.equal(res.rows.length, 1);
            assert.match(res.rows[0].indexdef, /USING hnsw/i);
        });
    });

    const readChunk = (tenant: string, id: string, user = '') => withContext(tenant, user, client =>
        client.query('SELECT id FROM ai_document_chunks WHERE id = $1', [id]));
    const rlsDenied = { code: '42501' };

    await t.test('D. RLS cross-tenant isolation', async (t2) => {
        await pool.query("INSERT INTO ai_document_chunks (id, organization_id, document_id, title, content, embedding_model) VALUES ('rls1', 'tenant-a', 'd1', 't', 'c', 'm')");
        await t2.test('TEST 01: Tenant A can read its own private content', async () => {
            assert.equal((await readChunk('tenant-a', 'rls1')).rows.length, 1);
        });
        await t2.test('TEST 02: Tenant B cannot read Tenant A private content', async () => {
            assert.equal((await readChunk('tenant-b', 'rls1')).rows.length, 0);
        });
        await t2.test('TEST 03: Tenant B cannot insert content claiming Tenant A organization', async () => {
            await assert.rejects(withContext('tenant-b', '', client => client.query("INSERT INTO ai_document_chunks (id, organization_id, document_id, title, content, embedding_model) VALUES ('rls2', 'tenant-a', 'd1', 't', 'c', 'm')")), rlsDenied);
        });
        await t2.test('TEST 04: Tenant B cannot update Tenant A content', async () => {
            const res = await withContext('tenant-b', '', client => client.query("UPDATE ai_document_chunks SET title = 'changed' WHERE id = 'rls1' RETURNING id"));
            assert.equal(res.rows.length, 0);
        });
        await t2.test('TEST 05: Tenant B cannot delete Tenant A content', async () => {
            const res = await withContext('tenant-b', '', client => client.query("DELETE FROM ai_document_chunks WHERE id = 'rls1' RETURNING id"));
            assert.equal(res.rows.length, 0);
        });
    });

    await t.test('E. Platform/global content', async (t2) => {
        await pool.query("INSERT INTO ai_document_chunks (id, organization_id, document_id, title, content, embedding_model) VALUES ('plat1', 'platform', 'd1', 't', 'c', 'm')");
        await t2.test('TEST 06: Tenant A can access permitted platform/global content', async () => {
            assert.equal((await readChunk('tenant-a', 'plat1')).rows.length, 1);
        });
        await t2.test('TEST 07: Tenant B can access permitted platform/global content', async () => {
            assert.equal((await readChunk('tenant-b', 'plat1')).rows.length, 1);
        });
        const denyPlatformUpdate = async (tenant: string) => {
            // The reviewed policy permits reads but rejects updates at WITH CHECK.
            await assert.rejects(withContext(tenant, '', client => client.query("UPDATE ai_document_chunks SET title = 'changed' WHERE id = 'plat1' RETURNING id")), rlsDenied);
            assert.equal((await pool.query("SELECT title FROM ai_document_chunks WHERE id = 'plat1'")).rows[0]?.title, 't');
        };
        await t2.test('TEST 08: Tenant A cannot modify protected platform-owned content', () => denyPlatformUpdate('tenant-a'));
        await t2.test('TEST 09: Tenant B cannot modify protected platform-owned content', () => denyPlatformUpdate('tenant-b'));
        await t2.test('application deletion cannot remove platform content by a matching tenant source', async () => {
            await pgStore.indexChunk(createChunk('plat-source', 'platform', { sourceId: 'same-source' }));
            await pgStore.deleteBySource('tenant-a', 'same-source');
            assert.equal((await pool.query("SELECT id FROM ai_document_chunks WHERE id = 'plat-source'")).rows.length, 1);
        });
    });

    await t.test('F. AI conversation privacy', async (t2) => {
        await pool.query("INSERT INTO ai_document_chunks (id, organization_id, document_id, source_type, user_id, title, content, embedding_model) VALUES ('conv1', 'tenant-a', 'd1', 'AI_CONVERSATION', 'user-a', 't', 'c', 'm')");
        await t2.test('TEST 10: User A can retrieve their own AI conversation chunks', async () => {
            assert.equal((await readChunk('tenant-a', 'conv1', 'user-a')).rows.length, 1);
        });
        await t2.test('TEST 11: User B in the same organization cannot retrieve User A conversation chunks', async () => {
            assert.equal((await readChunk('tenant-a', 'conv1', 'user-b')).rows.length, 0);
        });
        await t2.test('TEST 12: Missing user_id for AI conversation content is rejected', async () => {
            await assert.rejects(pgStore.indexChunk(createChunk('conv2', 'tenant-a', { sourceType: 'AI_CONVERSATION', userId: undefined })), /mandatory userId/i);
            await assert.rejects(withContext('tenant-a', 'user-a', client => client.query("INSERT INTO ai_document_chunks (id, organization_id, document_id, source_type, user_id, title, content, embedding_model) VALUES ('conv3', 'tenant-a', 'd1', 'AI_CONVERSATION', NULL, 't', 'c', 'm')")), rlsDenied);
        });
        await t2.test('TEST 13: Cross-organization AI conversation access is rejected', async () => {
            assert.equal((await readChunk('tenant-b', 'conv1', 'user-a')).rows.length, 0);
        });
        await t2.test('vector searches isolate conversations between users and clear absent user context', async () => {
            await pgStore.indexChunk(createChunk('conv-vector', 'tenant-a', { sourceType: 'AI_CONVERSATION', userId: 'user-a' }));
            assert.ok((await search(['tenant-a'], 'user-a')).some(row => row.chunk.id === 'conv-vector'));
            assert.ok(!(await search(['tenant-a'], 'user-b')).some(row => row.chunk.id === 'conv-vector'));
            assert.ok(!(await search(['tenant-a'])).some(row => row.chunk.id === 'conv-vector'));
        });
    });

    await t.test('G. Session context isolation', async (t2) => {
        await t2.test('TEST 14: SET LOCAL tenant context does not leak after transaction completion', async () => {
            await withContext('tenant-a', 'user-a', async client => {
                assert.equal((await client.query("SELECT current_setting('app.current_tenant_id', true) AS tenant")).rows[0].tenant, 'tenant-a');
            });
            const result = await runtimePool.query("SELECT current_setting('app.current_tenant_id', true) AS tenant, current_setting('app.current_user_id', true) AS actor");
            assert.ok(!result.rows[0].tenant);
            assert.ok(!result.rows[0].actor);
        });
        await t2.test('TEST 15: sequential requests do not inherit another tenant context', async () => {
            await withContext('tenant-a', '', async () => {});
            await withContext('', '', async client => {
                assert.equal((await client.query("SELECT current_setting('app.current_tenant_id', true) AS tenant")).rows[0].tenant, '');
            });
        });
        await t2.test('TEST 16: concurrent/separate client transaction contexts remain isolated', async () => {
            let release!: () => void;
            const ready = new Promise<void>(resolve => { release = resolve; });
            const first = withContext('tenant-a', '', async client => {
                release();
                await withContext('tenant-b', '', async other => {
                    assert.equal((await other.query("SELECT current_setting('app.current_tenant_id', true) AS tenant")).rows[0].tenant, 'tenant-b');
                });
                assert.equal((await client.query("SELECT current_setting('app.current_tenant_id', true) AS tenant")).rows[0].tenant, 'tenant-a');
            });
            // Avoid a pending promise if the first transaction fails before entering its callback.
            await Promise.race([ready, first]);
            await first;
        });
    });
});
