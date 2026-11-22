import { academicUpdates, isValidAcademicBoolean, hasAcademicName, hasInvalidOptionalName, optionalAcademicText, suppliedAcademicBoolean, suppliedAcademicValue } from './academicInput.ts';
import { academicOrganization } from './academicRequestContext.ts';
import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireRoles } from '../auth.ts';

export const isValidAcademicDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const hasAcademicDateRange = (startDate: unknown, endDate: unknown): boolean =>
  isValidAcademicDate(startDate) && isValidAcademicDate(endDate) && endDate >= startDate;

const validateYearUpdate = (res: express.Response, name: unknown, nextStartDate: string, nextEndDate: string): express.Response | undefined => {
  if (hasInvalidOptionalName(name)) {
    return res.status(400).json({ success: false, error: 'NAME_REQUIRED', message: 'اسم السنة الدراسية مطلوب' });
  }
  if (!hasAcademicDateRange(nextStartDate, nextEndDate)) {
    return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES', message: 'تواريخ السنة الدراسية غير صالحة أو النهاية تسبق البداية' });
  }
  return undefined;
};

export const academicYearsRouter = express.Router();





export const hasCalendarFields = (name: unknown, startDate: unknown, endDate: unknown): boolean =>
  hasAcademicName(name) && Boolean(startDate) && Boolean(endDate);

export const isOutsideAcademicYear = (startDate: string, endDate: string, year: { startDate: string; endDate: string }): boolean =>
  startDate < year.startDate || endDate > year.endDate;

// ==========================================
// 1. Academic Years
// ==========================================

academicYearsRouter.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const years = await academicPersistence.getAcademicYears(academicOrganization(req).id);
    return res.json({ success: true, data: years });
  } catch (error) {
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_TERMS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_TERMS' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_ENROLLMENTS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_ENROLLMENTS' });
    if (error instanceof Error && error.message === 'YEAR_CONTAINS_TERMS') return res.status(409).json({ success: false, error: 'YEAR_CONTAINS_TERMS' });
    if (error instanceof Error && error.message === 'INVALID_YEAR_DATES') return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicYearsRouter.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const year = await academicPersistence.getAcademicYearById(req.params.id, academicOrganization(req).id);
    if (!year) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'السنة الأكاديمية غير موجودة' });
    }
    return res.json({ success: true, data: year });
  } catch (error) {
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_TERMS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_TERMS' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_ENROLLMENTS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_ENROLLMENTS' });
    if (error instanceof Error && error.message === 'YEAR_CONTAINS_TERMS') return res.status(409).json({ success: false, error: 'YEAR_CONTAINS_TERMS' });
    if (error instanceof Error && error.message === 'INVALID_YEAR_DATES') return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicYearsRouter.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { name, startDate, endDate, isCurrent } = req.body ?? {};
    if (!isValidAcademicBoolean(isCurrent)) return res.status(400).json({ success: false, error: 'INVALID_IS_CURRENT' });
    if (!hasCalendarFields(name, startDate, endDate)) {
      return res.status(400).json({
        success: false,
        error: 'MISSING_FIELDS',
        message: 'اسم السنة الأكاديمية وتواريخ البداية والنهاية مطلوبة',
      });
    }
    if (!hasAcademicDateRange(startDate, endDate)) {
      return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES', message: 'تواريخ السنة الدراسية غير صالحة أو النهاية تسبق البداية' });
    }
    const year = await academicPersistence.createAcademicYear({
      organizationId: academicOrganization(req).id,
      name: String(name).trim(),
      startDate,
      endDate,
      isCurrent: isCurrent === true,
    });
    return res.status(201).json({ success: true, data: year });
  } catch (error) {
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_TERMS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_TERMS' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_ENROLLMENTS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_ENROLLMENTS' });
    if (error instanceof Error && error.message === 'YEAR_CONTAINS_TERMS') return res.status(409).json({ success: false, error: 'YEAR_CONTAINS_TERMS' });
    if (error instanceof Error && error.message === 'INVALID_YEAR_DATES') return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicYearsRouter.put('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const existing = await academicPersistence.getAcademicYearById(req.params.id, academicOrganization(req).id);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'السنة الأكاديمية غير موجودة' });
    }
    const { name, startDate, endDate, isCurrent } = req.body ?? {};
    if (!isValidAcademicBoolean(isCurrent)) return res.status(400).json({ success: false, error: 'INVALID_IS_CURRENT' });
    const nextStartDate = suppliedAcademicValue(startDate, existing.startDate);
    const nextEndDate = suppliedAcademicValue(endDate, existing.endDate);
    const validationError = validateYearUpdate(res, name, nextStartDate, nextEndDate);
    if (validationError) return validationError;
    const existingTerms = await academicPersistence.getTerms(academicOrganization(req).id, req.params.id);
    if (existingTerms.some((term) => isOutsideAcademicYear(term.startDate, term.endDate, { startDate: nextStartDate, endDate: nextEndDate }))) {
      return res.status(400).json({
        success: false,
        error: 'YEAR_CONTAINS_TERMS',
        message: 'لا يمكن تعديل حدود السنة الدراسية بحيث يقع فصل دراسي خارجها',
      });
    }
    const updated = await academicPersistence.updateAcademicYear(req.params.id, academicOrganization(req).id, academicUpdates({
      name: optionalAcademicText(name),
      startDate,
      endDate,
      isCurrent: suppliedAcademicBoolean(isCurrent),
    }));
    return res.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_TERMS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_TERMS' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_ENROLLMENTS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_ENROLLMENTS' });
    if (error instanceof Error && error.message === 'YEAR_CONTAINS_TERMS') return res.status(409).json({ success: false, error: 'YEAR_CONTAINS_TERMS' });
    if (error instanceof Error && error.message === 'INVALID_YEAR_DATES') return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

academicYearsRouter.delete('/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const success = await academicPersistence.deleteAcademicYear(req.params.id, academicOrganization(req).id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'السنة الأكاديمية غير موجودة' });
    }
    return res.json({ success: true, message: 'تم حذف السنة الأكاديمية بنجاح' });
  } catch (error) {
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_TERMS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_TERMS' });
    if (error instanceof Error && error.message === 'ACADEMIC_YEAR_HAS_ENROLLMENTS') return res.status(409).json({ success: false, error: 'ACADEMIC_YEAR_HAS_ENROLLMENTS' });
    if (error instanceof Error && error.message === 'YEAR_CONTAINS_TERMS') return res.status(409).json({ success: false, error: 'YEAR_CONTAINS_TERMS' });
    if (error instanceof Error && error.message === 'INVALID_YEAR_DATES') return res.status(400).json({ success: false, error: 'INVALID_YEAR_DATES' });
    return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
