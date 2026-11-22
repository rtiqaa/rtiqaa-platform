import { academicUpdates, hasAcademicName, hasInvalidOptionalName, isAcademicInteger, optionalAcademicNumber, optionalAcademicText } from './academicInput.ts';
import { academicOrganization } from './academicRequestContext.ts';
import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';
import { permittedAcademicScope } from './academicScope.ts';

const hasClassroomFields = (gradeLevelId: unknown, name: unknown): boolean =>
  Boolean(gradeLevelId) && hasAcademicName(name);

const hasInvalidClassroomGrade = async (gradeLevelId: string | undefined, req: PlatformRequest): Promise<boolean> => {
  if (!gradeLevelId) return false;
  return !(await academicPersistence.isGradeLevelInOrg(gradeLevelId, academicOrganization(req).id));
};

const validateClassroomUpdate = async (req: PlatformRequest, res: express.Response): Promise<express.Response | undefined> => {
  const { name, gradeLevelId, capacity } = req.body;
  if (hasInvalidOptionalName(name)) {
    return res.status(400).json({ success: false, error: 'NAME_REQUIRED', message: 'اسم الشعبة مطلوب' });
  }
  if (!isAcademicInteger(capacity)) {
    return res.status(400).json({ success: false, error: 'INVALID_CAPACITY', message: 'سعة الشعبة يجب أن تكون عددًا صحيحًا موجبًا' });
  }

  if (await hasInvalidClassroomGrade(gradeLevelId, req)) {
    return res.status(400).json({ success: false, error: 'INVALID_GRADE_LEVEL', message: 'المرحلة الدراسية غير صالحة' });
  }
  return undefined;
};

export const academicClassroomsRoutes = express.Router();

// ==========================================
// 4. Classrooms / Sections
// ==========================================

academicClassroomsRoutes.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const gradeLevelId = req.query.gradeLevelId as string | undefined;
    let classrooms = await academicPersistence.getClassrooms(academicOrganization(req).id, gradeLevelId);
    const scope = await permittedAcademicScope(req);
    if (scope) classrooms = classrooms.filter((classroom) => scope.classrooms.has(classroom.id));
    return res.json({ success: true, data: classrooms });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicClassroomsRoutes.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const classroom = await academicPersistence.getClassroomById(req.params.id, academicOrganization(req).id);
    if (!classroom) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الشعبة غير موجودة' });
    }
    const scope = await permittedAcademicScope(req);
    if (scope && !scope.classrooms.has(classroom.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'لا تملك صلاحية الوصول لهذه الشعبة' });
    }
    return res.json({ success: true, data: classroom });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicClassroomsRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { gradeLevelId, name, capacity } = req.body;
    if (!hasClassroomFields(gradeLevelId, name)) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'الصف والمرحلة مطلوبة' });
    }

    if (!isAcademicInteger(capacity)) {
      return res.status(400).json({ success: false, error: 'INVALID_CAPACITY', message: 'سعة الشعبة يجب أن تكون عددًا صحيحًا موجبًا' });
    }

    if (!(await academicPersistence.isGradeLevelInOrg(gradeLevelId, academicOrganization(req).id))) {
      return res.status(400).json({ success: false, error: 'INVALID_GRADE_LEVEL', message: 'المرحلة الدراسية غير صالحة' });
    }

    const classroom = await academicPersistence.createClassroom({
      organizationId: academicOrganization(req).id,
      gradeLevelId,
      name: String(name).trim(),
      capacity: optionalAcademicNumber(capacity),
    });
    return res.status(201).json({ success: true, data: classroom });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicClassroomsRoutes.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const existing = await academicPersistence.getClassroomById(req.params.id, academicOrganization(req).id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الشعبة غير موجودة' });
    }
    const { name, gradeLevelId, capacity } = req.body;
    const validationResponse = await validateClassroomUpdate(req, res);
    if (validationResponse) return validationResponse;
    const updated = await academicPersistence.updateClassroom(req.params.id, academicOrganization(req).id, academicUpdates({
      name: optionalAcademicText(name),
      gradeLevelId,
      capacity: optionalAcademicNumber(capacity),
    }));
    return res.json({ success: true, data: updated });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicClassroomsRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await academicPersistence.deleteClassroom(req.params.id, academicOrganization(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الشعبة غير موجودة' });
    }
    return res.json({ success: true, message: 'تم حذف الشعبة بنجاح' });
  } catch {
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
