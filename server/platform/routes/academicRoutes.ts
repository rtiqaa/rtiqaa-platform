import express from 'express';
import { requireAuth } from '../auth.ts';
import type { PlatformRequest } from '../auth.ts';

import { academicYearsRouter } from './academicYearsRoutes.ts';
import { academicParentLinksRoutes } from './academicParentLinksRoutes.ts';
import { academicEnrollmentsRoutes } from './academicEnrollmentsRoutes.ts';
import { academicTeacherAssignmentsRoutes } from './academicTeacherAssignmentsRoutes.ts';
import { academicSubjectsRoutes } from './academicSubjectsRoutes.ts';
import { academicClassroomsRoutes } from './academicClassroomsRoutes.ts';
import { academicGradeLevelsRoutes } from './academicGradeLevelsRoutes.ts';
import { academicTermsRoutes } from './academicTermsRoutes.ts';

export const academicRouter = express.Router();



academicRouter.use(requireAuth);
const hasInvalidAcademicMembership = (req: PlatformRequest): boolean => {
  if (!req.user?.organizationId) return true;
  return req.user.role === 'PENDING' || req.user.role === 'GUEST';
};
// Enforce the tenant boundary for every academic route, including read-only routes.
academicRouter.use((req: PlatformRequest, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, error: 'UNAUTHORIZED', message: 'Authentication required. Please sign in.' });
  if (!req.organization) {
    return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP', message: 'يتطلب هذا الإجراء الانضمام إلى مدرسة أو مؤسسة تعليمية أولاً.' });
  }
  if (req.user.organizationId !== req.organization.id || hasInvalidAcademicMembership(req)) {
    return res.status(403).json({ success: false, error: 'NO_ORGANIZATION_MEMBERSHIP', message: 'يتطلب هذا الإجراء الانضمام إلى مدرسة أو مؤسسة تعليمية أولاً.' });
  }
  return next();
});

// Academic year routes are mounted here to preserve the existing /academic/years API.
academicRouter.use('/years', academicYearsRouter);

// terms routes remain mounted after authentication and in their original order.
academicRouter.use('/terms', academicTermsRoutes);

// grades routes remain mounted after authentication and in their original order.
academicRouter.use('/grades', academicGradeLevelsRoutes);

// classrooms routes remain mounted after authentication and in their original order.
academicRouter.use('/classrooms', academicClassroomsRoutes);

// subjects routes remain mounted after authentication and in their original order.
academicRouter.use('/subjects', academicSubjectsRoutes);

// 6. Teacher Assignments: preserve original order and parent authentication.
academicRouter.use('/teacher-assignments', academicTeacherAssignmentsRoutes);

// 7. Student Enrollments: preserve original order and parent authentication.
academicRouter.use('/enrollments', academicEnrollmentsRoutes);

// 8. Parent-Student Links: preserve original order and parent authentication.
academicRouter.use('/parent-links', academicParentLinksRoutes);
