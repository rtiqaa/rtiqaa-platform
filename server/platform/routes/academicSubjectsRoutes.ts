import { academicText, academicUpdates, hasInvalidOptionalName, optionalAcademicText, suppliedAcademicText } from './academicInput.ts';
import { academicOrganization } from './academicRequestContext.ts';
import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';
import { permittedAcademicScope } from './academicScope.ts';

const academicSubjectColor = (color: string | undefined): string => color || '#10b981';
const hasInvalidSubjectFields = (name: unknown, code: unknown): boolean =>
  hasInvalidOptionalName(name) || hasInvalidOptionalName(code);

const sendSubjectPersistenceError = (error: unknown, res: express.Response): boolean => {
  const pg = error as { code?: string; constraint?: string };
  if (pg?.code === '23505' && pg.constraint === 'uq_subjects_org_code') {
    res.status(409).json({ success: false, error: 'SUBJECT_CODE_EXISTS', message: 'رمز المادة مستخدم بالفعل في المدرسة' });
    return true;
  }
  if (pg?.code === '23503') {
    res.status(409).json({ success: false, error: 'SUBJECT_IN_USE', message: 'لا يمكن حذف مادة مرتبطة بمقرر أو تكليف قائم' });
    return true;
  }
  return false;
};

export const academicSubjectsRoutes = express.Router();

// ==========================================
// 5. Subjects
// ==========================================

academicSubjectsRoutes.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    let subjects = await academicPersistence.getSubjects(academicOrganization(req).id);
    const scope = await permittedAcademicScope(req);
    if (scope) subjects = subjects.filter((subject) => scope.subjects.has(subject.id));
    return res.json({ success: true, data: subjects });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicSubjectsRoutes.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const subject = await academicPersistence.getSubjectById(req.params.id, academicOrganization(req).id);
    if (!subject) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'المادة غير موجودة' });
    }
    const scope = await permittedAcademicScope(req);
    if (scope && !scope.subjects.has(subject.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذه المادة' });
    }
    return res.json({ success: true, data: subject });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicSubjectsRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { name, code, color, description } = req.body;
    const normalizedName = academicText(name);
    const normalizedCode = academicText(code).toUpperCase();
    if (!normalizedName || !normalizedCode) {
      return res.status(400).json({ success: false, error: 'NAME_AND_CODE_REQUIRED', message: 'اسم المادة والرمز التعريفي مطلوبين' });
    }
    const subject = await academicPersistence.createSubject({
      organizationId: academicOrganization(req).id,
      name: normalizedName,
      code: normalizedCode,
      color: academicSubjectColor(color),
      description: optionalAcademicText(description),
    });
    return res.status(201).json({ success: true, data: subject });
  } catch (error) {
    if (sendSubjectPersistenceError(error, res)) return res;
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicSubjectsRoutes.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const existing = await academicPersistence.getSubjectById(req.params.id, academicOrganization(req).id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'المادة غير موجودة' });
    }
    const { name, code, color, description } = req.body;
    if (hasInvalidSubjectFields(name, code)) {
      return res.status(400).json({ success: false, error: 'NAME_AND_CODE_REQUIRED', message: 'اسم المادة والرمز التعريفي لا يمكن أن يكونا فارغين' });
    }
    const updated = await academicPersistence.updateSubject(req.params.id, academicOrganization(req).id, academicUpdates({
      name: optionalAcademicText(name),
      code: optionalAcademicText(code)?.toUpperCase(),
      color,
      description: suppliedAcademicText(description),
    }));
    return res.json({ success: true, data: updated });
  } catch (error) {
    if (sendSubjectPersistenceError(error, res)) return res;
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicSubjectsRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await academicPersistence.deleteSubject(req.params.id, academicOrganization(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'المادة غير موجودة' });
    }
    return res.json({ success: true, message: 'تم حذف المادة بنجاح' });
  } catch (error) {
    if (sendSubjectPersistenceError(error, res)) return res;
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
