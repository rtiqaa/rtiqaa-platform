import { academicUpdates, isValidAcademicBoolean, hasInvalidOptionalName, optionalAcademicText, suppliedAcademicBoolean, suppliedAcademicValue } from './academicInput.ts';
import { academicOrganization } from './academicRequestContext.ts';
import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';
import { hasAcademicDateRange, hasCalendarFields, isOutsideAcademicYear } from './academicYearsRoutes.ts';

const hasRequiredTermFields = (yearId: unknown, name: unknown, startDate: unknown, endDate: unknown): boolean =>
  Boolean(yearId) && hasCalendarFields(name, startDate, endDate);

const validateTermDates = (res: express.Response, startDate: string, endDate: string, academicYear: { startDate: string; endDate: string }): express.Response | undefined => {
  if (!hasAcademicDateRange(startDate, endDate)) {
    return res.status(400).json({ success: false, error: 'INVALID_TERM_DATES', message: 'تواريخ الفصل الدراسي غير صالحة أو النهاية تسبق البداية' });
  }
  if (isOutsideAcademicYear(startDate, endDate, academicYear)) {
    return res.status(400).json({
      success: false,
      error: 'TERM_OUTSIDE_ACADEMIC_YEAR',
      message: 'يجب أن تقع تواريخ الفصل الدراسي ضمن حدود السنة الأكاديمية',
    });
  }

  return undefined;
};

const validateTermUpdate = (res: express.Response, name: unknown, startDate: string, endDate: string, academicYear: { startDate: string; endDate: string }): express.Response | undefined => {
  if (hasInvalidOptionalName(name)) {
    return res.status(400).json({ success: false, error: 'NAME_REQUIRED', message: 'اسم الفصل الدراسي مطلوب' });
  }
  return validateTermDates(res, startDate, endDate, academicYear);
};

export const academicTermsRoutes = express.Router();

// ==========================================
// 2. Terms
// ==========================================

academicTermsRoutes.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const yearId = req.query.yearId as string | undefined;
    const terms = await academicPersistence.getTerms(academicOrganization(req).id, yearId);
    return res.json({ success: true, data: terms });
  } catch (error) {
    if (error instanceof Error && error.message === 'TERM_HAS_COURSES') return res.status(409).json({ success: false, error: 'TERM_HAS_COURSES' });
    if (error instanceof Error && error.message === 'TERM_HAS_ASSESSMENTS') return res.status(409).json({ success: false, error: 'TERM_HAS_ASSESSMENTS' });
    if (error instanceof Error && error.message === 'TERM_OUTSIDE_ACADEMIC_YEAR') return res.status(409).json({ success: false, error: 'TERM_OUTSIDE_ACADEMIC_YEAR' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_NOT_FOUND') return res.status(400).json({ success: false, error: 'INVALID_YEAR' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTermsRoutes.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const term = await academicPersistence.getTermById(req.params.id, academicOrganization(req).id);
    if (!term) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الفصل الدراسي غير موجود' });
    }
    return res.json({ success: true, data: term });
  } catch (error) {
    if (error instanceof Error && error.message === 'TERM_HAS_COURSES') return res.status(409).json({ success: false, error: 'TERM_HAS_COURSES' });
    if (error instanceof Error && error.message === 'TERM_HAS_ASSESSMENTS') return res.status(409).json({ success: false, error: 'TERM_HAS_ASSESSMENTS' });
    if (error instanceof Error && error.message === 'TERM_OUTSIDE_ACADEMIC_YEAR') return res.status(409).json({ success: false, error: 'TERM_OUTSIDE_ACADEMIC_YEAR' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_NOT_FOUND') return res.status(400).json({ success: false, error: 'INVALID_YEAR' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTermsRoutes.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { academicYearId, name, startDate, endDate, isCurrent } = req.body ?? {};
    if (!isValidAcademicBoolean(isCurrent)) return res.status(400).json({ success: false, error: 'INVALID_IS_CURRENT' });
    if (!hasRequiredTermFields(academicYearId, name, startDate, endDate)) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'جميع بيانات الفصل الدراسي مطلوبة' });
    }

    const academicYear = await academicPersistence.getAcademicYearById(academicYearId, academicOrganization(req).id);
    if (!academicYear) {
      return res.status(400).json({ success: false, error: 'INVALID_YEAR', message: 'السنة الأكاديمية غير موجودة في المؤسسة' });
    }

    const dateError = validateTermDates(res, startDate, endDate, academicYear);
    if (dateError) return dateError;

    const term = await academicPersistence.createTerm({
      organizationId: academicOrganization(req).id,
      academicYearId,
      name: String(name).trim(),
      startDate,
      endDate,
      isCurrent: isCurrent === true,
    });
    return res.status(201).json({ success: true, data: term });
  } catch (error) {
    if (error instanceof Error && error.message === 'TERM_HAS_COURSES') return res.status(409).json({ success: false, error: 'TERM_HAS_COURSES' });
    if (error instanceof Error && error.message === 'TERM_HAS_ASSESSMENTS') return res.status(409).json({ success: false, error: 'TERM_HAS_ASSESSMENTS' });
    if (error instanceof Error && error.message === 'TERM_OUTSIDE_ACADEMIC_YEAR') return res.status(409).json({ success: false, error: 'TERM_OUTSIDE_ACADEMIC_YEAR' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_NOT_FOUND') return res.status(400).json({ success: false, error: 'INVALID_YEAR' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTermsRoutes.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const existing = await academicPersistence.getTermById(req.params.id, academicOrganization(req).id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الفصل الدراسي غير موجود' });
    }
    const { name, startDate, endDate, isCurrent, academicYearId } = req.body ?? {};
    if (!isValidAcademicBoolean(isCurrent)) return res.status(400).json({ success: false, error: 'INVALID_IS_CURRENT' });
    const nextAcademicYearId = suppliedAcademicValue(academicYearId, existing.academicYearId);
    const academicYear = await academicPersistence.getAcademicYearById(nextAcademicYearId, academicOrganization(req).id);
    if (!academicYear) {
      return res.status(400).json({ success: false, error: 'INVALID_YEAR', message: 'السنة الأكاديمية غير صالحة' });
    }
    const nextStartDate = suppliedAcademicValue(startDate, existing.startDate);
    const nextEndDate = suppliedAcademicValue(endDate, existing.endDate);
    const dateError = validateTermUpdate(res, name, nextStartDate, nextEndDate, academicYear);
    if (dateError) return dateError;

    const updated = await academicPersistence.updateTerm(req.params.id, academicOrganization(req).id, academicUpdates({
      name: optionalAcademicText(name),
      startDate,
      endDate,
      isCurrent: suppliedAcademicBoolean(isCurrent),
      academicYearId,
    }));
    return res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof Error && error.message === 'TERM_HAS_COURSES') return res.status(409).json({ success: false, error: 'TERM_HAS_COURSES' });
    if (error instanceof Error && error.message === 'TERM_HAS_ASSESSMENTS') return res.status(409).json({ success: false, error: 'TERM_HAS_ASSESSMENTS' });
    if (error instanceof Error && error.message === 'TERM_OUTSIDE_ACADEMIC_YEAR') return res.status(409).json({ success: false, error: 'TERM_OUTSIDE_ACADEMIC_YEAR' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_NOT_FOUND') return res.status(400).json({ success: false, error: 'INVALID_YEAR' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicTermsRoutes.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await academicPersistence.deleteTerm(req.params.id, academicOrganization(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'الفصل الدراسي غير موجود' });
    }
    return res.json({ success: true, message: 'تم حذف الفصل الدراسي بنجاح' });
  } catch (error) {
    if (error instanceof Error && error.message === 'TERM_HAS_COURSES') return res.status(409).json({ success: false, error: 'TERM_HAS_COURSES' });
    if (error instanceof Error && error.message === 'TERM_HAS_ASSESSMENTS') return res.status(409).json({ success: false, error: 'TERM_HAS_ASSESSMENTS' });
    if (error instanceof Error && error.message === 'TERM_OUTSIDE_ACADEMIC_YEAR') return res.status(409).json({ success: false, error: 'TERM_OUTSIDE_ACADEMIC_YEAR' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_NOT_FOUND') return res.status(400).json({ success: false, error: 'INVALID_YEAR' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
