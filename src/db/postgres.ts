import pg from 'pg';
import type { Pool as PoolType, PoolClient, QueryResult, QueryResultRow } from 'pg';

const { Pool } = pg;
let pool: PoolType | null = null;
let isInitialized = false;
let initializationDiagnostic: PostgresDiagnosticCode | undefined;

export type PostgresDiagnosticCode =
  | 'DATABASE_CONFIG_MISSING'
  | 'DATABASE_URL_INVALID'
  | 'POOL_CONFIG_INVALID'
  | 'DATABASE_TLS_CA_UNTRUSTED'
  | 'DATABASE_TLS_HOSTNAME_MISMATCH'
  | 'DATABASE_TLS_VERIFICATION_FAILED'
  | 'DATABASE_CONNECTION_FAILED';

export interface PostgresStatus {
  connected: boolean;
  engine: 'POSTGRESQL' | 'MEMORY';
  connectionUrlConfigured: boolean;
  fallbackToMemory: boolean;
  version?: string;
  error?: string;
  diagnosticCode?: PostgresDiagnosticCode;
  message: string;
}

const readPoolMax = () => {
  const configuredPoolMax = process.env.PGMAX_POOL;
  const parsedPoolMax = configuredPoolMax ? Number(configuredPoolMax) : 5;
  if (!Number.isInteger(parsedPoolMax) || parsedPoolMax < 1 || parsedPoolMax > 50) {
    throw new Error('PGMAX_POOL must be an integer between 1 and 50');
  }
  return parsedPoolMax;
};

const stripTlsParameters = (connectionUrl: URL) => {
  for (const parameter of [...connectionUrl.searchParams.keys()]) {
    const key = parameter.toLowerCase();
    if (key.startsWith('ssl') || key === 'uselibpqcompat') {
      connectionUrl.searchParams.delete(parameter);
    }
  }
};

const configuredConnectionString = () => process.env.DATABASE_URL || process.env.POSTGRES_URL;

const readConnectionString = (connectionString: string | undefined, isProduction: boolean) => {
  if (!connectionString) return connectionString;
  const connectionUrl = new URL(connectionString);
  if (isProduction) stripTlsParameters(connectionUrl);
  return connectionUrl.toString();
};

const readSslConfig = (isProduction: boolean) => {
  if (!isProduction) return undefined;
  const caCertificate = process.env.POSTGRES_CA_CERT?.replace(/\\n/g, '\n').trim();
  return { ...(caCertificate ? { ca: caCertificate } : {}), rejectUnauthorized: true as const };
};

const hasPostgresConfiguration = (connectionString: string | undefined, isProduction: boolean) => {
  if (connectionString || (process.env.PGHOST && process.env.PGDATABASE)) return true;
  if (isProduction) {
    console.error('[FATAL PRODUCTION ERROR]: PostgreSQL configuration is missing in production environment.');
  }
  return false;
};

const createPoolConfig = (connectionString: string | undefined, isProduction: boolean) => {
  const max = readPoolMax();
  return {
    connectionString: readConnectionString(connectionString, isProduction) || undefined,
    host: process.env.PGHOST,
    port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : undefined,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
    ssl: readSslConfig(isProduction),
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  };
};

const classifyInitializationError = (err: unknown): PostgresDiagnosticCode => {
  if (err instanceof TypeError && err.message.includes('Invalid URL')) return 'DATABASE_URL_INVALID';
  return 'POOL_CONFIG_INVALID';
};

const connectionErrorMessage = (err: unknown) =>
  err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();

const connectionErrorCode = (err: unknown) => {
  if (!err || typeof err !== 'object' || !('code' in err)) return '';
  return String(err.code).toUpperCase();
};

const hostnameMismatchCodes = new Set(['ERR_TLS_CERT_ALTNAME_INVALID']);
const untrustedCaCodes = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
]);
const untrustedCaMessages = ['self signed', 'unable to verify', 'unable to get issuer'];

const isHostnameMismatch = (code: string, message: string) =>
  hostnameMismatchCodes.has(code) || message.includes('does not match certificate');

const isUntrustedCertificateAuthority = (code: string, message: string) =>
  untrustedCaCodes.has(code) || untrustedCaMessages.some(fragment => message.includes(fragment));

export const classifyPostgresConnectionError = (err: unknown): PostgresDiagnosticCode => {
  const code = connectionErrorCode(err);
  const message = connectionErrorMessage(err);

  if (isHostnameMismatch(code, message)) return 'DATABASE_TLS_HOSTNAME_MISMATCH';
  if (isUntrustedCertificateAuthority(code, message)) return 'DATABASE_TLS_CA_UNTRUSTED';
  if (code.includes('CERT') || message.includes('certificate')) return 'DATABASE_TLS_VERIFICATION_FAILED';
  return 'DATABASE_CONNECTION_FAILED';
};

const logUnavailableDiagnostic = (diagnosticCode: PostgresDiagnosticCode) => {
  console.error('[Identity Database Unavailable]:', diagnosticCode);
};

export const getPostgresInitializationDiagnostic = (): PostgresDiagnosticCode | undefined =>
  initializationDiagnostic;

export const getPostgresPool = (): PoolType | null => {
  if (pool) return pool;
  if (isInitialized) return null;

  const isProduction = process.env.NODE_ENV === 'production';
  const connectionString = configuredConnectionString();
  if (!hasPostgresConfiguration(connectionString, isProduction)) {
    initializationDiagnostic = 'DATABASE_CONFIG_MISSING';
    logUnavailableDiagnostic(initializationDiagnostic);
    isInitialized = true;
    return null;
  }

  try {
    pool = new Pool(createPoolConfig(connectionString, isProduction));
    pool.on('error', (err) => {
      console.error('[PostgreSQL Pool Error]:', err.message);
    });
    initializationDiagnostic = undefined;
    isInitialized = true;
    return pool;
  } catch (err) {
    initializationDiagnostic = classifyInitializationError(err);
    console.error('[PostgreSQL Init Error]:', initializationDiagnostic);
    logUnavailableDiagnostic(initializationDiagnostic);
    isInitialized = true;
    return null;
  }
};

const unavailablePostgresStatus = (hasConfig: boolean): PostgresStatus => {
  const diagnosticCode = initializationDiagnostic || (hasConfig ? 'POOL_CONFIG_INVALID' : 'DATABASE_CONFIG_MISSING');
  return {
    connected: false,
    engine: 'MEMORY',
    connectionUrlConfigured: hasConfig,
    fallbackToMemory: true,
    error: diagnosticCode,
    diagnosticCode,
    message: 'PostgreSQL connection is unavailable.',
  };
};

const connectedPostgresStatus = (version: unknown): PostgresStatus => ({
  connected: true,
  engine: 'POSTGRESQL',
  connectionUrlConfigured: true,
  fallbackToMemory: false,
  version: String(version || 'PostgreSQL').split(' on ')[0],
  message: 'Connected successfully to PostgreSQL database with Row-Level Security.',
});

const failedPostgresStatus = (err: unknown): PostgresStatus => {
  const diagnosticCode = classifyPostgresConnectionError(err);
  initializationDiagnostic = diagnosticCode;
  return {
    connected: false,
    engine: 'MEMORY',
    connectionUrlConfigured: true,
    fallbackToMemory: true,
    error: diagnosticCode,
    diagnosticCode,
    message: 'PostgreSQL connection failed.',
  };
};

export const checkPostgresConnection = async (): Promise<PostgresStatus> => {
  const currentPool = getPostgresPool();
  const hasConfig = Boolean(configuredConnectionString() || (process.env.PGHOST && process.env.PGDATABASE));
  if (!currentPool) return unavailablePostgresStatus(hasConfig);

  try {
    const client = await currentPool.connect();
    try {
      const res = await client.query('SELECT version();');
      return connectedPostgresStatus(res.rows[0]?.version);
    } finally {
      client.release();
    }
  } catch (err) {
    return failedPostgresStatus(err);
  }
};

export const assertProductionPostgres = async (): Promise<void> => {
  if (process.env.NODE_ENV !== 'production') return;

  const status = await checkPostgresConnection();
  if (!status.connected) {
    throw new Error(
      '[FATAL PRODUCTION CONFIGURATION ERROR]: Production startup failed because PostgreSQL is unavailable. ' +
      `Reason: ${status.diagnosticCode || 'DATABASE_CONNECTION_FAILED'}`
    );
  }
};

export async function withTenantClient<T>(
  tenantId: string | null | undefined,
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  const currentPool = getPostgresPool();
  if (!currentPool) {
    throw new Error('POSTGRES_POOL_UNAVAILABLE');
  }

  const client = await currentPool.connect();
  try {
    await client.query('BEGIN');
    if (tenantId) {
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
    } else {
      await client.query("SELECT set_config('app.current_tenant_id', '', true)");
    }
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function queryGlobal<R extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<QueryResult<R>> {
  const currentPool = getPostgresPool();
  if (!currentPool) {
    throw new Error('POSTGRES_POOL_UNAVAILABLE');
  }
  return currentPool.query<R>(text, params);
}

export const closePostgresPool = async (): Promise<void> => {
  if (pool) {
    await pool.end().catch(() => undefined);
    pool = null;
  }
  isInitialized = false;
  initializationDiagnostic = undefined;
};
