import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';
import { listAuditLogs } from '../auditLogPersistence.ts';

export const durableAuditRouter = express.Router();

durableAuditRouter.use(requireAuth);

durableAuditRouter.get('/audit-logs', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res) => {
  const organizationId = req.organization?.id;
  const userId = req.user?.id;
  if (!organizationId || !userId) {
    res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    return;
  }

  try {
    const logs = await listAuditLogs(organizationId, 50, userId);
    res.json({ success: true, data: logs });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
