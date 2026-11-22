import { academicUpdates, hasAcademicName, hasInvalidOptionalName, isAcademicInteger, optionalAcademicNumber, optionalAcademicText } from './academicInput.ts';
import { academicOrganization } from './academicRequestContext.ts';
import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';

const academicSequenceOrder = (value: unknown): number => value === undefined ? 1 : Number(value);

export const academicGradeLevelsRoutes = express.Router();

// ==========================================
// 3. Grade Levels
// ==========================================

academicGradeLevelsRoutes.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const grades = await academicPersistence.getGradeLevels(academicOrganization(req).id);
    return res.json({ success: true, data: grades });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicGradeLevelsRoutes.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const grade = await academicPersistence.getGradeLevelById(req.params.id, academicOrganization(req).id);
    if (!grade) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'المرحلة الدراسية غير موجودة' });
    }
    return res.json({ success: true, data: grade });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicGradeLevelsRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { name, sequenceOrder } = req.body;
    if (!hasAcademicName(name)) return res.status(400).json({ success: false, error: 'NAME_REQUIRED', message: 'اسم المرحلة/الصف مطلوب' });
    if (!isAcademicInteger(sequenceOrder)) {
      return res.status(400).json({ success: false, error: 'INVALID_SEQUENCE_ORDER', message: 'ترتيب الصف يجب أن يكون عددًا صحيحًا موجبًا' });
    }

    const grade = await academicPersistence.createGradeLevel({
      organizationId: academicOrganization(req).id,
      name: String(name).trim(),
      sequenceOrder: academicSequenceOrder(sequenceOrder),
    });
    return res.status(201).json({ success: true, data: grade });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicGradeLevelsRoutes.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const existing = await academicPersistence.getGradeLevelById(req.params.id, academicOrganization(req).id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'المرحلة الدراسية غير موجودة' });
    }
    const { name, sequenceOrder } = req.body;
    if (hasInvalidOptionalName(name)) {
      return res.status(400).json({ success: false, error: 'NAME_REQUIRED', message: 'اسم المرحلة/الصف مطلوب' });
    }
    if (!isAcademicInteger(sequenceOrder)) {
      return res.status(400).json({ success: false, error: 'INVALID_SEQUENCE_ORDER', message: 'ترتيب الصف يجب أن يكون عددًا صحيحًا موجبًا' });
    }
    const updated = await academicPersistence.updateGradeLevel(req.params.id, academicOrganization(req).id, academicUpdates({
      name: optionalAcademicText(name),
      sequenceOrder: optionalAcademicNumber(sequenceOrder),
    }));
    return res.json({ success: true, data: updated });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicGradeLevelsRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await academicPersistence.deleteGradeLevel(req.params.id, academicOrganization(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'المرحلة الدراسية غير موجودة' });
    }
    return res.json({ success: true, message: 'تم حذف المرحلة الدراسية بنجاح' });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
