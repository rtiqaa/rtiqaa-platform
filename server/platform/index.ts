import { withoutPasswordHashes } from './security.ts';
import express from 'express';
import { platformAuthMiddleware, requireOrg } from './auth.ts';
import { db } from './db.ts';
import { authRouter } from './routes/authRoutes.ts';
import { academicRouter } from './routes/academicRoutes.ts';
import { academicGradeClassroomGuards } from './routes/academicGradeClassroomGuards.ts';
import { academicIntegrityGuards } from './routes/academicIntegrityGuards.ts';
import { userRouter } from './routes/userRoutes.ts';
import { courseRouter } from './routes/courseRoutes.ts';
import { lessonRouter } from './routes/lessonRoutes.ts';
import { assignmentRouter } from './routes/assignmentRoutes.ts';
import { attendanceRouter } from './routes/attendanceRoutes.ts';
import { gradebookRouter } from './routes/gradebookRoutes.ts';
import { dashboardRouter } from './routes/dashboardRoutes.ts';
import { durableAuditRouter } from './routes/durableAuditRoutes.ts';
import { aiRouter } from './routes/aiRoutes.ts';
import { studentBehaviorUpdateRouter } from './routes/studentBehaviorUpdateRoutes.ts';
import { studentRouter } from './routes/studentRoutes.ts';
import { storageRouter } from './routes/storageRoutes.ts';
import { notificationRouter } from './routes/notificationRoutes.ts';
import { libraryRouter } from './routes/libraryRoutes.ts';
import { quizRouter } from './routes/quizRoutes.ts';
import { catalogRouter } from './routes/catalogRoutes.ts';
import { personalLearningRouter } from './routes/personalLearningRoutes.ts';
import { getStorageService } from './storage/service.ts';
import { getMigrationStatus } from '../../src/db/migrate.ts';

const evaluatePlatformHealth = (dbConnected: boolean, migrated: boolean, storageStatus: string): boolean =>
  process.env.NODE_ENV !== 'production' || (dbConnected && migrated && storageStatus === 'READY');

export const platformApiRouter = express.Router();
platformApiRouter.use((_req, res, next) => {
  const json = res.json.bind(res);
  res.json = body => json(withoutPasswordHashes(body));
  next();
});

platformApiRouter.get('/health', async (_req, res) => {
  try {
    const dbStatus = await db.getEngineStatus();
    const migrationStatus = dbStatus.connected ? await getMigrationStatus() : { migrated: false };
    const storageHealth = getStorageService().getHealth();
    const isHealthy = evaluatePlatformHealth(dbStatus.connected, migrationStatus.migrated, storageHealth.status);
    const statusCode = isHealthy ? 200 : 503;
    res.status(statusCode).json({
      status: isHealthy ? 'ok' : 'degraded',
      service: 'rtiqa-platform-api',
      version: '1.0.0',
      database: { ...dbStatus, migration: migrationStatus },
      storage: storageHealth,
      timestamp: new Date().toISOString(),
    });
  } catch {
    // Public health responses must not expose DB/provider exception details.
    res.status(500).json({ status: 'error', error: 'HEALTH_STATUS_UNAVAILABLE' });
  }
});

// The public catalog is readable without an identity lookup or tenant resolution.
// All personal progress, publication, and institutional endpoints retain authentication.
platformApiRouter.use((req, res, next) => {
  if (req.method === 'GET' && /^\/learning\/catalog(?:\/[^/]+)?\/?$/.test(req.path)) return next();
  return platformAuthMiddleware(req, res, next);
});

// authRouter owns OTP delivery so every entry point uses the same failure handling.
platformApiRouter.use('/auth', authRouter);

platformApiRouter.use('/academic', requireOrg, academicGradeClassroomGuards, academicIntegrityGuards, academicRouter);
platformApiRouter.use('/users', requireOrg, userRouter);
platformApiRouter.use('/courses', requireOrg, courseRouter);
platformApiRouter.use('/lessons', requireOrg, lessonRouter);
platformApiRouter.use('/assignments', requireOrg, assignmentRouter);
platformApiRouter.use('/attendance', requireOrg, attendanceRouter);
platformApiRouter.use('/gradebook', requireOrg, gradebookRouter);
platformApiRouter.use('/dashboard', requireOrg, durableAuditRouter);
platformApiRouter.use('/dashboard', requireOrg, dashboardRouter);
platformApiRouter.use('/ai', requireOrg, aiRouter);
platformApiRouter.use('/students', requireOrg, studentBehaviorUpdateRouter);
platformApiRouter.use('/students', requireOrg, studentRouter);
platformApiRouter.use('/storage', requireOrg, storageRouter);
platformApiRouter.use('/notifications', requireOrg, notificationRouter);
platformApiRouter.use('/library', requireOrg, libraryRouter);
platformApiRouter.use('/quizzes', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  next();
}, requireOrg, quizRouter);

// Public Learning Catalog and Licensed Content Publication Engine (PK05-B)
// Does not enforce requireOrg so personal space learners and public users can read catalog
platformApiRouter.use('/learning/progress', personalLearningRouter);
platformApiRouter.use('/learning', (req, res, next) => {
  // Personal progress and authoring endpoints must never enter shared caches.
  if (req.path.startsWith('/me/') || req.path.startsWith('/content/')) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  next();
}, catalogRouter);
