import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';

export const academicGradeClassroomGuards = express.Router();

const MAX_POSTGRES_INT = 2147483647;

const isAdmin = (req: PlatformRequest): boolean =>
  req.user?.role === 'ORG_ADMIN' || req.user?.role === 'SUPER_ADMIN';

const isPositiveInt32 = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_POSTGRES_INT;

const isCollectionCreate = (req: PlatformRequest, collectionPath: string): boolean =>
  req.method === 'POST' && req.path === collectionPath;

const isCollectionUpdate = (req: PlatformRequest, collectionPath: string): boolean => {
  if (req.method !== 'PUT' || !req.path.startsWith(`${collectionPath}/`)) return false;
  const resourcePath = req.path.slice(collectionPath.length + 1);
  return Boolean(resourcePath) && !resourcePath.includes('/');
};

const isResourceMutation = (req: PlatformRequest, collectionPath: string): boolean =>
  isCollectionCreate(req, collectionPath) || isCollectionUpdate(req, collectionPath);

const hasInvalidPositiveInt32 = (value: unknown): boolean =>
  value !== undefined && !isPositiveInt32(value);

const sendValidationError = (res: express.Response, error: string, message: string): false => {
  res.status(400).json({ success: false, error, message });
  return false;
};

const validateGradeMutation = (req: PlatformRequest, res: express.Response): boolean => {
  if (!isResourceMutation(req, '/grades')) return true;
  if (!hasInvalidPositiveInt32(req.body?.sequenceOrder)) return true;
  return sendValidationError(
    res,
    'INVALID_SEQUENCE_ORDER',
    'ترتيب المرحلة الدراسية يجب أن يكون عدداً صحيحاً موجباً',
  );
};

const validateClassroomMutation = (req: PlatformRequest, res: express.Response): boolean => {
  if (!isResourceMutation(req, '/classrooms')) return true;
  if (!hasInvalidPositiveInt32(req.body?.capacity)) return true;
  return sendValidationError(
    res,
    'INVALID_CAPACITY',
    'سعة الشعبة يجب أن تكون عدداً صحيحاً موجباً',
  );
};

const validateMutation = (req: PlatformRequest, res: express.Response): boolean =>
  validateGradeMutation(req, res) && validateClassroomMutation(req, res);

const getResourceId = (req: PlatformRequest, collectionPath: string, method: string): string | null => {
  if (req.method !== method || !req.path.startsWith(`${collectionPath}/`)) return null;
  const resourceId = req.path.slice(collectionPath.length + 1);
  return resourceId && !resourceId.includes('/') ? resourceId : null;
};

const guardGradeDeletion = async (
  req: PlatformRequest,
  res: express.Response,
  gradeId: string,
): Promise<boolean> => {
  const organizationId = req.organization?.id;
  if (!organizationId) {
    res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    return false;
  }

  try {
    const classrooms = await academicPersistence.getClassrooms(organizationId, gradeId);
    if (classrooms.length === 0) return true;

    res.status(409).json({
      success: false,
      error: 'GRADE_HAS_CLASSROOMS',
      message: 'لا يمكن حذف المرحلة الدراسية قبل نقل أو حذف الشعب المرتبطة بها',
    });
    return false;
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    return false;
  }
};

const normalizedSubjectCode = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null;

const getSubjectMutationCode = (req: PlatformRequest): string | null => {
  if (!isResourceMutation(req, '/subjects')) return null;
  return normalizedSubjectCode(req.body?.code);
};

const isDuplicateSubjectCode = async (
  organizationId: string,
  code: string,
  subjectId: string | null,
): Promise<boolean> => {
  const subjects = await academicPersistence.getSubjects(organizationId);
  return subjects.some((subject) => subject.id !== subjectId && subject.code.trim().toUpperCase() === code);
};

const sendSubjectCodeConflict = (res: express.Response): false => {
  res.status(409).json({
    success: false,
    error: 'SUBJECT_CODE_EXISTS',
    message: 'رمز المادة مستخدم بالفعل في المدرسة',
  });
  return false;
};

const checkSubjectCodeUniqueness = async (
  organizationId: string,
  code: string,
  subjectId: string | null,
  res: express.Response,
): Promise<boolean> => {
  const isDuplicate = await isDuplicateSubjectCode(organizationId, code, subjectId);
  if (isDuplicate) return sendSubjectCodeConflict(res);
  return true;
};

const guardSubjectCodeUniqueness = async (
  req: PlatformRequest,
  res: express.Response,
): Promise<boolean> => {
  const code = getSubjectMutationCode(req);
  if (!code) return true;

  const organizationId = req.organization?.id;
  if (!organizationId) {
    res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    return false;
  }

  try {
    const subjectId = getResourceId(req, '/subjects', 'PUT');
    return await checkSubjectCodeUniqueness(organizationId, code, subjectId, res);
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    return false;
  }
};

const guardSubjectDeletion = async (
  req: PlatformRequest,
  res: express.Response,
  subjectId: string,
): Promise<boolean> => {
  const organizationId = req.organization?.id;
  if (!organizationId) {
    res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    return false;
  }

  try {
    const [courses, assignments] = await Promise.all([
      academicPersistence.getCourses(organizationId),
      academicPersistence.getTeacherAssignments(organizationId, { subjectId }),
    ]);
    const inUse = courses.some((course) => course.subjectId === subjectId) || assignments.length > 0;
    if (!inUse) return true;

    res.status(409).json({
      success: false,
      error: 'SUBJECT_IN_USE',
      message: 'لا يمكن حذف مادة مرتبطة بمقرر أو تكليف قائم',
    });
    return false;
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    return false;
  }
};

const guardGradeDeleteRequest = (
  req: PlatformRequest,
  res: express.Response,
): Promise<boolean> => {
  const gradeId = getResourceId(req, '/grades', 'DELETE');
  if (!gradeId) return Promise.resolve(true);
  return guardGradeDeletion(req, res, gradeId);
};

const guardSubjectDeleteRequest = (
  req: PlatformRequest,
  res: express.Response,
): Promise<boolean> => {
  const subjectId = getResourceId(req, '/subjects', 'DELETE');
  if (!subjectId) return Promise.resolve(true);
  return guardSubjectDeletion(req, res, subjectId);
};

const guardResourceMutations = (
  req: PlatformRequest,
  res: express.Response,
): Promise<boolean> => {
  if (!validateMutation(req, res)) return Promise.resolve(false);
  return guardSubjectCodeUniqueness(req, res);
};

const guardResourceDeletions = async (
  req: PlatformRequest,
  res: express.Response,
): Promise<boolean> => {
  if (!(await guardGradeDeleteRequest(req, res))) return false;
  return guardSubjectDeleteRequest(req, res);
};

academicGradeClassroomGuards.use(async (req: PlatformRequest, res: express.Response, next: express.NextFunction) => {
  if (!isAdmin(req)) return next();
  if (!(await guardResourceMutations(req, res))) return null;
  if (!(await guardResourceDeletions(req, res))) return null;

  return next();
});
