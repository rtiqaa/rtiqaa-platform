import pg from 'pg';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { getCACertificates, type ConnectionOptions } from 'node:tls';

export function createAttendancePreflightClient(connectionString: string): pg.Client {
  try {
    // NODE_EXTRA_CA_CERTS must be set before Node starts, not assigned at runtime.
    const caFile = process.env.NODE_EXTRA_CA_CERTS;
    if (!caFile || process.env.NODE_TLS_REJECT_UNAUTHORIZED !== undefined) throw new Error();
    const pem = readFileSync(caFile, 'utf8');
    const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
    if (!certificates?.length || pem.replace(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, '').trim()) throw new Error();
    const loaded = new Set(getCACertificates('extra').map(value => new X509Certificate(value).fingerprint256));
    for (const value of certificates) {
      const certificate = new X509Certificate(value);
      if (!certificate.ca || !loaded.has(certificate.fingerprint256)) throw new Error();
    }

    const url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error();
    // URL SSL settings override pg's explicit ssl configuration. Reject unsafe
    // overrides and remove accepted aliases so the reviewed CA policy wins.
    for (const [key, value] of url.searchParams) {
      if (key === 'sslmode' && ['require', 'verify-full'].includes(value)) continue;
      if (key === 'ssl' && ['true', '1'].includes(value)) continue;
      if (key.toLowerCase().startsWith('ssl') || key.toLowerCase() === 'uselibpqcompat') throw new Error();
    }
    url.searchParams.delete('sslmode');
    url.searchParams.delete('ssl');
    const client = new pg.Client({ connectionString: url.toString(), ssl: { ca: certificates, rejectUnauthorized: true } });
    const ssl = client.ssl as unknown as boolean | ConnectionOptions;
    // Also guard the effective configuration against future pg parser changes.
    if (!ssl || typeof ssl !== 'object' || ssl.rejectUnauthorized !== true || ssl.checkServerIdentity || ssl.ca !== certificates) throw new Error();
    return client;
  } catch {
    // Parser/filesystem errors can contain URL credentials or certificate paths.
    throw Object.assign(new Error('Attendance preflight TLS configuration is invalid; verified CA and secure connection settings are required.'), {
      code: 'ATTENDANCE_TLS_CONFIGURATION_INVALID',
    });
  }
}

export function safeAttendancePreflightDiagnostic(error: unknown) {
  const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';
  const allowed = new Set([
    'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED',
    'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ENETUNREACH', 'ETIMEDOUT',
    'ATTENDANCE_TLS_CONFIGURATION_INVALID', 'ATTENDANCE_PREFLIGHT_CONFIGURATION_INVALID',
    '42883', '42P01', '42703', '42501', '28P01', '28000', '3D000', '57014', '25006', '25P02', '08001', '08006',
  ]);
  return {
    name: 'Error',
    message: code === 'ATTENDANCE_TLS_CONFIGURATION_INVALID'
      ? 'Attendance preflight TLS configuration is invalid; verified CA and secure connection settings are required.'
      : 'PostgreSQL connection or read-only attendance integrity check failed.',
    // Only known TLS/network/SQLSTATE codes; never log arbitrary driver fields.
    code: allowed.has(code) ? code : 'ATTENDANCE_PREFLIGHT_FAILED',
  };
}
