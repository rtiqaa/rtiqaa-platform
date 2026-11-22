import { randomUUID } from 'node:crypto';
import { getPostgresPool } from '../../src/db/postgres.ts';
import { identity } from './identity/index.ts';
import { db } from './db.ts';
import type { NotificationItem } from './types.ts';

interface NotificationRow {
  id: string;
  organization_id: string;
  recipient_id: string;
  recipient_role?: NotificationItem['recipientRole'];
  type: NotificationItem['type'];
  title: string;
  body: string;
  data?: Record<string, unknown> | null;
  channels: NotificationItem['channels'];
  is_read: boolean;
  read_at?: Date | string | null;
  created_at: Date | string;
}

const notificationPool = () => {
  const pool = getPostgresPool();
  if (!pool && process.env.NODE_ENV === 'production') throw new Error('NOTIFICATIONS_DATABASE_UNAVAILABLE');
  return pool;
};

const mapRow = (row: NotificationRow): NotificationItem => ({
  id: row.id,
  organizationId: row.organization_id,
  recipientId: row.recipient_id,
  recipientRole: row.recipient_role,
  type: row.type,
  title: row.title,
  body: row.body,
  data: row.data ?? undefined,
  channels: row.channels,
  isRead: row.is_read,
  readAt: row.read_at ? new Date(row.read_at).toISOString() : undefined,
  createdAt: new Date(row.created_at).toISOString(),
});
export const notificationPersistence = {
  async create(data: Omit<NotificationItem, 'id' | 'createdAt' | 'isRead'>): Promise<NotificationItem> {
    const pool = notificationPool();
    if (!pool) {
      return db.createNotification(data);
    }
    const id = `notif_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
    return identity.transaction(async (client) => {
      if (!client) {
        throw new Error('POSTGRES_TRANSACTION_CLIENT_UNAVAILABLE');
      }
      const result = await client.query(
        `INSERT INTO notifications (
          id, organization_id, recipient_id, recipient_role, type, title, body, data, channels
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [
          id,
          data.organizationId,
          data.recipientId,
          data.recipientRole || null,
          data.type,
          data.title,
          data.body,
          data.data ? JSON.stringify(data.data) : null,
          JSON.stringify(data.channels || ['IN_APP'])
        ]
      );
      const created = result.rows[0] as NotificationRow | undefined;
      if (!created) throw new Error('NOTIFICATION_INSERT_RETURNED_NO_ROW');
      return mapRow(created);
    }, data.organizationId, data.recipientId); // Enforce RLS context
  },

  async getNotifications(
    organizationId: string,
    userId: string,
    options: { unreadOnly?: boolean; limit?: number } = {}
  ): Promise<NotificationItem[]> {
    const pool = notificationPool();
    if (!pool) {
      return db.getNotifications(organizationId, userId, options);
    }
    const requestedLimit = options.limit;
    const limit = typeof requestedLimit === 'number' && Number.isSafeInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 100) : 50;
    const conditions = ['organization_id = $1', 'recipient_id = $2'];
    const values: unknown[] = [organizationId, userId];
    if (options.unreadOnly) {
      conditions.push('is_read = false');
    }
    return identity.transaction(async (client) => {
      if (!client) {
        throw new Error('POSTGRES_TRANSACTION_CLIENT_UNAVAILABLE');
      }
      const result = await client.query(
        `SELECT * FROM notifications
         WHERE ${conditions.join(' AND ')}
         ORDER BY created_at DESC LIMIT $3`,
        [...values, limit]
      );
      return result.rows.map(mapRow);
    }, organizationId, userId);
  },

  async getUnreadCount(organizationId: string, userId: string): Promise<number> {
    const pool = notificationPool();
    if (!pool) {
      return db.getUnreadNotificationCount(organizationId, userId);
    }
    return identity.transaction(async (client) => {
      if (!client) {
        throw new Error('POSTGRES_TRANSACTION_CLIENT_UNAVAILABLE');
      }
      const result = await client.query(
        `SELECT COUNT(*)::int as count FROM notifications
         WHERE organization_id = $1 AND recipient_id = $2 AND is_read = false`,
        [organizationId, userId]
      );
      return result.rows[0].count;
    }, organizationId, userId);
  },

  async markAsRead(id: string, organizationId: string, userId: string): Promise<boolean> {
    const pool = notificationPool();
    if (!pool) {
      return db.markNotificationAsRead(id, organizationId, userId);
    }
    return identity.transaction(async (client) => {
      if (!client) {
        throw new Error('POSTGRES_TRANSACTION_CLIENT_UNAVAILABLE');
      }
      const result = await client.query(
        `UPDATE notifications SET is_read = true, read_at = clock_timestamp()
         WHERE id = $1 AND organization_id = $2 AND recipient_id = $3 AND is_read = false`,
        [id, organizationId, userId]
      );
      return (result.rowCount ?? 0) > 0;
    }, organizationId, userId);
  },

  async markAllAsRead(organizationId: string, userId: string): Promise<number> {
    const pool = notificationPool();
    if (!pool) {
      return db.markAllNotificationsAsRead(organizationId, userId);
    }
    return identity.transaction(async (client) => {
      if (!client) {
        throw new Error('POSTGRES_TRANSACTION_CLIENT_UNAVAILABLE');
      }
      const result = await client.query(
        `UPDATE notifications SET is_read = true, read_at = clock_timestamp()
         WHERE organization_id = $1 AND recipient_id = $2 AND is_read = false`,
        [organizationId, userId]
      );
      return result.rowCount ?? 0;
    }, organizationId, userId);
  }
};
