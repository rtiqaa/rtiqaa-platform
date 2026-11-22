import { academicOrganization, academicUser } from './academicRequestContext.ts';
import express from 'express';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles, organizationRoleOf } from '../auth.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { identity } from '../identity/index.ts';
import { getStudentEnrollments } from '../studentPersistence.ts';
import { db } from '../db.ts';
import { listParentStudentLinks, createParentStudentLink, deleteParentStudentLink, ParentStudentLinkError } from '../parentLinkPersistence.ts';

const teacherVisibleParentLinks = async (req: PlatformRequest, res: express.Response, links: Awaited<ReturnType<typeof listParentStudentLinks>>): Promise<express.Response> => {
  const userId = academicUser(req).id;
  const orgId = academicOrganization(req).id;
  const { studentId } = req.query as Record<string, string>;
  const scope = await academicPersistence.getTeacherAcademicScope(orgId, userId);
  const teacherClassrooms = new Set(scope.classroomIds);
  const activeEnrollments = await identity.transaction(
    (tx) => (tx ? getStudentEnrollments(tx, orgId, { status: 'ACTIVE' }) : Promise.resolve(db.getStudentEnrollments(orgId, { status: 'ACTIVE' }))),
    orgId,
    userId,
  );
  const allowedStudents = new Set(
    activeEnrollments.filter((e) => teacherClassrooms.has(e.classroomId)).map((e) => e.studentId),
  );
  if (studentId && !allowedStudents.has(studentId)) {
    return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذا الطالب' });
  }
  return res.json({ success: true, data: links.filter((l) => allowedStudents.has(l.studentId)) });
};

const requestsOtherUser = (role: string | undefined, expectedRole: string, filter: string | undefined, userId: string): boolean =>
  role === expectedRole && Boolean(filter) && filter !== userId;

const parentLinkAccessError = (role: string | undefined, userId: string, parentId: string | undefined, studentId: string | undefined): string | undefined => {
  if (requestsOtherUser(role, 'STUDENT', studentId, userId)) return 'لا تملك صلاحية الوصول لهذا الطالب';
  if (requestsOtherUser(role, 'PARENT', parentId, userId)) return 'لا تملك صلاحية الوصول لولي أمر آخر';
  return undefined;
};

const parentLinkFilters = (role: string | undefined, userId: string, parentId: string | undefined, studentId: string | undefined) => ({
  parentId: role === 'PARENT' ? userId : parentId,
  studentId: role === 'STUDENT' ? userId : studentId,
});

const hasParentLinkFields = (parentId: unknown, studentId: unknown): boolean => Boolean(parentId && studentId);
const parentLinkDefaults = (relationship: Parameters<typeof createParentStudentLink>[0]['relationship'], isEmergencyContact: unknown) => ({
  relationship: relationship || 'FATHER',
  isEmergencyContact: isEmergencyContact !== undefined ? Boolean(isEmergencyContact) : true,
});

export const academicParentLinksRoutes = express.Router();

// ==========================================
// 8. Parent-Student Links
// ==========================================

academicParentLinksRoutes.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const userId = academicUser(req).id;
    const orgId = academicOrganization(req).id;
    const { parentId, studentId } = req.query as Record<string, string>;

    const role = organizationRoleOf(req);
    const deniedMessage = parentLinkAccessError(role, userId, parentId, studentId);
    if (deniedMessage) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: deniedMessage });
    const filters = parentLinkFilters(role, userId, parentId, studentId);
    const links = await listParentStudentLinks(orgId, filters, userId);
    if (role === 'TEACHER') return await teacherVisibleParentLinks(req, res, links);
    return res.json({ success: true, data: links });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicParentLinksRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { parentId, studentId, relationship, isEmergencyContact } = req.body;
    if (!hasParentLinkFields(parentId, studentId)) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'ولي الأمر والطالب مطلوبين' });
    }

    const link = await createParentStudentLink({
      organizationId: academicOrganization(req).id,
      parentId,
      studentId,
      ...parentLinkDefaults(relationship, isEmergencyContact),
    }, academicUser(req).id);
    return res.status(201).json({ success: true, data: link });
  } catch (error) {
    if (error instanceof ParentStudentLinkError) {
      return res.status(error.status).json({ success: false, error: error.code });
    }
    if (error) console.error('Parent-student link creation failed:', error);
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicParentLinksRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await deleteParentStudentLink(req.params.id, academicOrganization(req).id, academicUser(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الرابط غير موجود' });
    }
    return res.json({ success: true, message: 'تم فك ارتباط ولي الأمر بالطالب' });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
