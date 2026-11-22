import { randomUUID } from 'node:crypto';
import { db } from './db.ts';
import { identity } from './identity/index.ts';
import type { IdentityConnection } from './identity/postgresRepository.ts';
import type { AuditLog } from './types.ts';

export interface AuditLogInput {
  organizationId: string;
  userId?: string;
  userEmail?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}

type AuditLogRow = {
  id: string;
  organization_id: string;
  user_id: string | null;
  user_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  timestamp: Date | string;
};

const mapRow = (row: AuditLogRow): AuditLog => ({
  id: row.id,
  organizationId: row.organization_id,
  userId: row.user_id ?? undefined,
  userEmail: row.user_email ?? undefined,
  action: row.action,
  resourceType: row.resource_type,
  resourceId: row.resource_id,
  details: row.details ?? undefined,
  ipAddress: row.ip_address ?? undefined,
  timestamp: new Date(row.timestamp).toISOString(),
});

const requireAuditRow = (row: AuditLogRow | undefined): AuditLogRow => {
  if (!row) throw new Error('AUDIT_LOG_CREATE_FAILED');
  return row;
};

/**
 * Write on the caller's tenant-scoped transaction connection when provided.
 * This keeps the audit event atomic with the membership mutation. Call sites
 * outside an active transaction keep the existing persistent behavior.
 */
export const recordAuditLog = (input: AuditLogInput, connection?: IdentityConnection): Promise<AuditLog> => {
  const memoryFallback = () => {
    if (process.env.NODE_ENV === 'production') throw new Error('AUDIT_DATABASE_UNAVAILABLE');
    return db.logAction(
      input.organizationId, input.userId, input.userEmail,
      input.action, input.resourceType, input.resourceId, input.details, input.ipAddress,
    );
  };

  const id = `log_${randomUUID()}`;
  const insert = (client: IdentityConnection) => client.query<AuditLogRow>(
    `INSERT INTO audit_logs (
      id, organization_id, user_id, user_email, action, resource_type, resource_id, details, ip_address, timestamp
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,CURRENT_TIMESTAMP)
    RETURNING *`,
    [id, input.organizationId, input.userId ?? null, input.userEmail ?? null, input.action, input.resourceType,
      input.resourceId, JSON.stringify(input.details ?? {}), input.ipAddress ?? null],
  ).then(result => mapRow(requireAuditRow(result.rows[0])));

  if (connection) return insert(connection);
  // Use the actual scoped identity adapter, not the process-global pool
  // presence: isolated Postgres tests and injected repositories need a
  // durable audit just as Production does.
  return identity.transaction(client => client ? insert(client) : Promise.resolve(memoryFallback()),
    input.organizationId, input.userId);
};

export const listAuditLogs = (organizationId: string, limit = 50, userId?: string): Promise<AuditLog[]> => {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 50));
  return identity.transaction(connection => {
    if (!connection) {
      if (process.env.NODE_ENV === 'production') throw new Error('AUDIT_DATABASE_UNAVAILABLE');
      return Promise.resolve(db.getAuditLogs(organizationId, safeLimit));
    }
    return connection.query<AuditLogRow>(
      `SELECT id, organization_id, user_id, user_email, action, resource_type, resource_id,
              details, ip_address, timestamp
         FROM audit_logs
        WHERE organization_id = $1
        ORDER BY timestamp DESC
        LIMIT $2`,
      [organizationId, safeLimit],
    ).then(result => result.rows.map(mapRow));
  }, organizationId, userId);
};
