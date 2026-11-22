import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';
import { NotificationService } from '../notificationService.ts';
import { notificationPersistence } from '../notificationPersistence.ts';
import { withAuthorizedBroadcast, rbacError } from '../rbacPersistence.ts';
import type { UserRole } from '../types.ts';

export const notificationRouter = express.Router();

// All notification routes require authenticated session
notificationRouter.use(requireAuth);

const ALLOWED_TARGET_ROLES = new Set(['STUDENT', 'TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN', 'PARENT']);
const ALLOWED_CHANNELS = new Set(['IN_APP', 'EMAIL', 'SMS', 'WHATSAPP']);

const validateBroadcastContent = (title: unknown, body: unknown): boolean =>
  typeof title === 'string' && Boolean(title.trim()) && typeof body === 'string' && Boolean(body.trim());

const validateClassroomId = (classroomId: unknown): boolean =>
  classroomId === undefined || (typeof classroomId === 'string' && Boolean(classroomId.trim()));

const validateTargetRole = (targetRole: unknown): boolean =>
  targetRole === undefined || (typeof targetRole === 'string' && ALLOWED_TARGET_ROLES.has(targetRole));

const validateChannels = (channels: unknown): boolean =>
  channels === undefined || (Array.isArray(channels) && channels.length > 0 && channels.every(ch => typeof ch === 'string' && ALLOWED_CHANNELS.has(ch)));

const isValidNotificationLimit = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) return false;
  return Number(value) <= 100;
};

/**
 * GET /api/v1/notifications
 * Get notifications for current user with optional filters
 */
notificationRouter.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
    }

    const orgId = req.organization?.id;
    if (!orgId) {
      return res.json({
        success: true,
        data: [],
        meta: { total: 0, unreadCount: 0 },
      });
    }

    const unreadOnly = req.query.unreadOnly === 'true';
    const rawLimit = req.query.limit;
    if (!isValidNotificationLimit(rawLimit)) {
      return res.status(400).json({ success: false, error: 'INVALID_LIMIT' });
    }
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);

    const items = await notificationPersistence.getNotifications(orgId, user.id, {
      unreadOnly,
      limit,
    });

    const unreadCount = await notificationPersistence.getUnreadCount(orgId, user.id);

    return res.json({
      success: true,
      data: items,
      meta: {
        total: items.length,
        unreadCount,
      },
    });
  } catch {
    const message = 'NOTIFICATIONS_FETCH_ERROR';
    return res.status(500).json({
      success: false,
      error: message,
    });
  }
});

/**
 * GET /api/v1/notifications/unread-count
 * Fast endpoint for UI badge
 */
notificationRouter.get('/unread-count', async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
    }

    const orgId = req.organization?.id;
    if (!orgId) {
      return res.json({
        success: true,
        data: { unreadCount: 0 },
      });
    }

    const count = await notificationPersistence.getUnreadCount(orgId, user.id);
    return res.json({
      success: true,
      data: { unreadCount: count },
    });
  } catch {
    const message = 'COUNT_FETCH_ERROR';
    return res.status(500).json({
      success: false,
      error: message,
    });
  }
});

/**
 * POST /api/v1/notifications/:id/read
 * Mark a single notification as read
 */
notificationRouter.post('/:id/read', async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
    }

    const orgId = req.organization?.id;
    if (!orgId) {
      return res.status(404).json({
        success: false,
        error: 'NOTIFICATION_NOT_FOUND',
      });
    }

    const updated = await notificationPersistence.markAsRead(req.params.id, orgId, user.id);
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: 'NOTIFICATION_NOT_FOUND',
      });
    }

    const unreadCount = await notificationPersistence.getUnreadCount(orgId, user.id);
    return res.json({
      success: true,
      data: { unreadCount },
    });
  } catch {
    const message = 'MARK_READ_ERROR';
    return res.status(500).json({
      success: false,
      error: message,
    });
  }
});

/**
 * POST /api/v1/notifications/read-all
 * Mark all notifications as read for current user
 */
notificationRouter.post('/read-all', async (req: PlatformRequest, res: express.Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
    }

    const orgId = req.organization?.id;
    if (!orgId) {
      return res.json({
        success: true,
        data: { updatedCount: 0, unreadCount: 0 },
      });
    }

    const count = await notificationPersistence.markAllAsRead(orgId, user.id);
    return res.json({
      success: true,
      data: { updatedCount: count, unreadCount: 0 },
    });
  } catch {
    const message = 'MARK_ALL_READ_ERROR';
    return res.status(500).json({
      success: false,
      error: message,
    });
  }
});

/**
 * POST /api/v1/notifications/broadcast
 * Send announcement or notice to targeted audience (School Admins & Teachers)
 */
notificationRouter.post(
  '/broadcast',
  requireRoles(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
      }

      const { title, body, targetRole, classroomId, channels } = req.body;

      if (!validateBroadcastContent(title, body)) {
        return res.status(400).json({
          success: false,
          error: 'MISSING_FIELDS',
          message: 'Title and body are required for broadcast.',
        });
      }

      if (!validateClassroomId(classroomId)) {
        return res.status(400).json({ success: false, error: 'INVALID_CLASSROOM' });
      }
      if (!validateTargetRole(targetRole)) {
        return res.status(400).json({ success: false, error: 'INVALID_TARGET_ROLE' });
      }
      if (!validateChannels(channels)) {
        return res.status(400).json({ success: false, error: 'INVALID_CHANNELS' });
      }

      const organization = req.organization;
      if (!organization) {
        return res.status(400).json({
          success: false,
          error: 'ORGANIZATION_REQUIRED',
          message: 'An active school organization context is required for broadcast announcements.',
        });
      }

      const role: UserRole | undefined = user.role === 'TEACHER' ? 'STUDENT' : targetRole;
      const result = await withAuthorizedBroadcast(organization.id, user, classroomId, targetRole, recipients => NotificationService.broadcast({
        organizationId: organization.id,
        targetRole: role,
        classroomId,
        title: (title as string).trim(),
        body: (body as string).trim(),
        channels: channels || ['IN_APP'],
        recipients,
      }));

      return res.json({
        success: true,
        data: {
          recipientsCount: result.count,
          message: `تم إرسال الإشعار بنجاح إلى ${result.count} مستلم.`,
        },
      });
    } catch (err: unknown) {
      const domain = rbacError(err);
      return res.status(domain?.status ?? 500).json({
        success: false,
        error: domain?.code ?? 'BROADCAST_ERROR',
      });
    }
  }
);
