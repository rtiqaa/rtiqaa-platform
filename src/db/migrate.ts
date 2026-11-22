import fs from 'fs';
import path from 'path';
import pg from 'pg';
import type { ClientConfig } from 'pg';
import { getPostgresPool, checkPostgresConnection } from './postgres';
import { runIdentityMigrationPreflight } from './identityPreflight';
import { getMissingMigrations, REQUIRED_MIGRATION_VERSION } from './migrationRequirements';

type MigrationConnectionEnvironment = {
  NODE_ENV?: string;
  PGSSLMODE?: string;
  POSTGRES_CA_CERT?: string;
};

const TLS_REQUIRED_MODES = new Set(['require', 'verify-ca', 'verify-full', 'no-verify', 'prefer']);

const urlRequestsTls = (url: URL): boolean => [...url.searchParams].some(([key, value]) => {
  const name = key.toLowerCase();
  const mode = value.toLowerCase();
  return name === 'sslmode'
    ? TLS_REQUIRED_MODES.has(mode)
    : name === 'ssl' && (mode === 'true' || mode === '1');
});

const stripTlsOverrides = (url: URL): void => {
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('ssl') || key.toLowerCase() === 'uselibpqcompat') {
      url.searchParams.delete(key);
    }
  }
};

const requiresVerifiedTls = (
  url: URL,
  environment: MigrationConnectionEnvironment,
  customCa: string | undefined,
): boolean => environment.NODE_ENV === 'production'
  || Boolean(customCa)
  || TLS_REQUIRED_MODES.has(environment.PGSSLMODE?.toLowerCase() || '')
  || urlRequestsTls(url);

/** Build a verified TLS configuration independent of libpq URL parsing overrides. */
export const createMigrationClientConfig = (
  directUrl: string,
  environment: MigrationConnectionEnvironment = process.env,
): ClientConfig => {
  const url = new URL(directUrl);
  const ca = environment.POSTGRES_CA_CERT?.replace(/\\n/g, '\n').trim();
  const ssl = requiresVerifiedTls(url, environment, ca)
    ? { ...(ca ? { ca } : {}), rejectUnauthorized: true }
    : undefined;
  stripTlsOverrides(url);
  return { connectionString: url.toString(), ssl };
};


// معرف فريد ثابت لقفل ترحيلات ارتقاء لمنع التنفيذ المتزامن
const RTIQA_MIGRATION_ADVISORY_LOCK_ID = 8274619;

export async function runMigrations(): Promise<{
  success: boolean;
  message: string;
  tablesCount?: number;
  appliedMigrations?: string[];
}> {
  const runMigrationsFlag = process.env.RUN_MIGRATIONS === 'true';
  const directUrl = process.env.DIRECT_DATABASE_URL;

  // 1. Explicit Migration Execution Flag
  if (!runMigrationsFlag) {
    return {
      success: true,
      message: `[Migration]: Skipped. RUN_MIGRATIONS is not "true". Preview environments and local development do not run migrations automatically.`,
    };
  }

  // 2. Validate Direct Database Connection String
  if (!directUrl) {
    return {
      success: false,
      message: `Cannot run migrations: RUN_MIGRATIONS is true but DIRECT_DATABASE_URL is missing. Migrations require a direct database connection.`,
    };
  }

  // 3. Create a dedicated client for migrations using DIRECT_DATABASE_URL
  const client = new pg.Client(createMigrationClientConfig(directUrl));

  let lockAcquired = false;
  const appliedMigrations: string[] = [];

  try {
    await client.connect();

    // 4. الحصول على Advisory Lock على مستوى الـ Session
    console.log('[Migration]: Acquiring PostgreSQL advisory lock...');
    await client.query('SELECT pg_advisory_lock($1);', [RTIQA_MIGRATION_ADVISORY_LOCK_ID]);
    lockAcquired = true;
    console.log('[Migration]: Advisory lock acquired successfully.');

    // 5. كتلة المعاملة البرمجية (Transaction Block)
    try {
      await client.query('BEGIN');

      // إنشاء جدول تتبع الترحيلات
      await client.query(`
        CREATE TABLE IF NOT EXISTS _schema_migrations (
          id SERIAL PRIMARY KEY,
          version VARCHAR(64) UNIQUE NOT NULL,
          executed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
        );
      `);

      // جلب الترحيلات المطبقة مسبقاً
      const appliedRes = await client.query<{ version: string }>(
        `SELECT version FROM _schema_migrations;`
      );
      const appliedSet = new Set(appliedRes.rows.map((r) => r.version));

      // تطبيق الـ Schema الأساسي (001) إذا لم يسبق تسجيله
      const schemaPath = path.join(process.cwd(), 'src', 'db', 'schema.sql');
      if (!appliedSet.has('001_initial_schema') && fs.existsSync(schemaPath)) {
        console.log('[Migration]: Applying 001_initial_schema from schema.sql...');
        const schemaSql = fs.readFileSync(schemaPath, 'utf8');
        await client.query(schemaSql);
        await client.query(
          `INSERT INTO _schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;`,
          ['001_initial_schema']
        );
        appliedMigrations.push('001_initial_schema');
        console.log('[Migration]: 001_initial_schema applied successfully.');
      }

      // تطبيق الترحيلات التتابعية من مجلد migrations (مثل 002)
      const migrationsDir = path.join(process.cwd(), 'src', 'db', 'migrations');
      if (fs.existsSync(migrationsDir)) {
        const migrationFiles = fs
          .readdirSync(migrationsDir)
          .filter((f) => f.endsWith('.sql'))
          .sort();

        for (const file of migrationFiles) {
          const version = path.basename(file, '.sql');
          if (!appliedSet.has(version) && !appliedMigrations.includes(version)) {
            if (version === '003_durable_identity') {
              const preflight = await runIdentityMigrationPreflight(client, { manageTransaction: false });
              if (!preflight.ok) {
                const failures = preflight.checks
                  .filter((check) => !check.ok)
                  .map((check) => `${check.name}: ${check.detail}`)
                  .join('; ');
                throw new Error(`Identity migration preflight failed: ${failures}`);
              }
            }
            console.log(`[Migration]: Applying ${file}...`);
            const filePath = path.join(migrationsDir, file);
            const sql = fs.readFileSync(filePath, 'utf8');
            if (sql.trim()) {
              await client.query(sql);
            }
            await client.query(
              `INSERT INTO _schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING;`,
              [version]
            );
            appliedMigrations.push(version);
            console.log(`[Migration]: ${file} applied successfully.`);
          }
        }
      }

      // تثبيت المعاملة نهائياً
      await client.query('COMMIT');
      console.log('[Migration]: Transaction committed successfully.');
    } catch (txError) {
      try {
        await client.query('ROLLBACK');
      } catch {
        console.error('[Migration Fatal]: Failed to rollback transaction. Error details were suppressed.');
      }
      console.error('[Migration Error]: Transaction failed and was rolled back. Database error details were suppressed.');
      return {
        success: false,
        message: 'Migration failed and was rolled back. No changes were committed.',
      };
    }

    // 6. فحص ما بعد التثبيت (Post-Commit Verification - منفصل تماماً عن الـ Transaction)
    let tablesCount = 0;
    try {
      const tablesRes = await client.query(`
        SELECT COUNT(*)::int as count
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE';
      `);
      tablesCount = tablesRes.rows[0]?.count || 0;
    } catch (verifyErr) {
      console.warn('[Migration Warning]: Post-commit table count check failed, but migrations are committed successfully.');
    }

    return {
      success: true,
      message: `PostgreSQL schema and migrations committed successfully. (${tablesCount} tables in public schema)`,
      tablesCount,
      appliedMigrations,
    };
  } finally {
    // 7. تحرير القفل وإغلاق الاتصال المباشر
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1);', [RTIQA_MIGRATION_ADVISORY_LOCK_ID]);
        console.log('[Migration]: Advisory lock released successfully.');
      } catch {
        console.error('[Migration Fatal]: Failed to release advisory lock. Error details were suppressed.');
      }
    }

    try {
      await client.end();
      console.log('[Migration]: Client connection closed safely.');
    } catch {
      console.error('[Migration Error]: Failed to close client connection. Error details were suppressed.');
    }
  }
}

/**
 * Checks the current migration status and latest applied version.
 */
export const getMigrationStatus = async (): Promise<{
  migrated: boolean;
  requiredVersion: string;
  missingMigrations?: string[];
  version?: string;
  tablesCount?: number;
  error?: string;
}> => {
  const status = await checkPostgresConnection();
  if (!status.connected) {
    return { migrated: false, requiredVersion: REQUIRED_MIGRATION_VERSION, error: 'Database not connected' };
  }

  const pool = getPostgresPool();
  if (!pool) {
    return { migrated: false, requiredVersion: REQUIRED_MIGRATION_VERSION, error: 'PostgreSQL connection pool unavailable' };
  }

  try {
    const migRes = await pool.query<{ version: string }>(
      'SELECT version FROM public._schema_migrations ORDER BY id DESC;'
    );
    const countRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';`
    );

    const missingMigrations = getMissingMigrations(migRes.rows.map(row => row.version));
    const latestVersion = migRes.rows[0]?.version;
    const count = parseInt(countRes.rows[0]?.count || '0', 10);

    return {
      migrated: missingMigrations.length === 0,
      requiredVersion: REQUIRED_MIGRATION_VERSION,
      missingMigrations,
      version: latestVersion,
      tablesCount: count,
    };
  } catch {
    return {
      migrated: false,
      requiredVersion: REQUIRED_MIGRATION_VERSION,
      error: 'MIGRATION_STATUS_UNAVAILABLE',
    };
  }
};

// CLI execution check
if (process.argv[1] && process.argv[1].endsWith('migrate.ts')) {
  runMigrations()
    .then((res) => {
      console.log('[Migration Result]:', res);
      if (!res.success) {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch(() => {
      console.error('[Migration Fatal]: Migration runner could not complete. Error details were suppressed.');
      process.exit(1);
    });
}
