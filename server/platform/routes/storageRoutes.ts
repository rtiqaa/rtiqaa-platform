import express from 'express';
import { db } from '../db.ts';
import type { PlatformRequest } from '../auth.ts';
import { organizationRoleOf, requireAuth } from '../auth.ts';
import { getStorageService } from '../storage/service.ts';
import type { StorageResourceType } from '../types.ts';
import { listParentStudentLinks } from '../parentLinkPersistence.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { getStudentCourseIds, teacherCanAccessCourse } from '../rbacPersistence.ts';
import { canViewLibraryResource, getLibraryViewerScope } from '../libraryResourceSecurity.ts';
import { libraryPersistence } from '../libraryPersistence.ts';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import { recordAuditLog } from '../auditLogPersistence.ts';

export const storageRouter = express.Router();

function teacherHasCourseAccess(orgId: string, teacherId: string, courseId: string): boolean {
  const course = db.getCourseById(courseId, orgId);
  if (!course) return false;
  if (course.teacherId === teacherId) return true;
  return db.getTeacherAssignments(orgId, { teacherId, courseId }).some((assignment) => assignment.status === 'ACTIVE');
}

function teacherHasClassroomAccess(orgId: string, teacherId: string, classroomId: string): boolean {
  if (db.getTeacherAssignments(orgId, { teacherId, classroomId }).some((assignment) => assignment.status === 'ACTIVE')) {
    return true;
  }
  return db.getCourses(orgId).some(
    (course) => course.classroomId === classroomId && teacherHasCourseAccess(orgId, teacherId, course.id)
  );
}

function studentClassroomIds(orgId: string, studentId: string): Set<string> {
  const classroomIds = new Set<string>();
  const addStudentUser = (userId: string | undefined) => {
    if (!userId) return;
    const student = db.getUserById(userId, orgId);
    if (student?.role !== 'STUDENT') return;
    if (student.classroomId) classroomIds.add(student.classroomId);
    for (const enrollment of db.getStudentEnrollments(orgId, { studentId: userId, status: 'ACTIVE' })) {
      classroomIds.add(enrollment.classroomId);
    }
  };

  addStudentUser(studentId);
  const profile = db.getStudentProfileById(studentId, orgId);
  if (profile?.classroomId) classroomIds.add(profile.classroomId);
  if (profile?.claimedByUserId) addStudentUser(profile.claimedByUserId);

  const record = db.getStudentRecordById(studentId, orgId);
  if (record) {
    addStudentUser(record.studentId);
    const linkedProfile = db.getStudentProfileById(record.studentId, orgId);
    if (linkedProfile?.classroomId) classroomIds.add(linkedProfile.classroomId);
    if (linkedProfile?.claimedByUserId) addStudentUser(linkedProfile.claimedByUserId);
  }
  return classroomIds;
}

function teacherCanAccessStudent(orgId: string, teacherId: string, studentId: string): boolean {
  return Array.from(studentClassroomIds(orgId, studentId))
    .some((classroomId) => teacherHasClassroomAccess(orgId, teacherId, classroomId));
}

async function parentHasStudentInCourse(orgId: string, parentId: string, classroomId: string): Promise<boolean> {
  const linkedIds = new Set((await listParentStudentLinks(orgId, { parentId }, parentId)).map((link) => link.studentId));
  if (db.getStudentsByClassroom(classroomId, orgId).some((student) => linkedIds.has(student.id))) return true;
  return Array.from(linkedIds).some(
    (studentId) => db.getStudentProfileById(studentId, orgId)?.classroomId === classroomId
  );
}

function studentCanAccessCourse(user: NonNullable<PlatformRequest['user']>, role: string | undefined, orgId: string, classroomId: string): boolean {
  if (role !== 'STUDENT') return false;
  if (user.classroomId === classroomId) return true;
  return db.getStudentEnrollments(orgId, { studentId: user.id, status: 'ACTIVE' })
    .some((enrollment) => enrollment.classroomId === classroomId);
}

async function assignmentCourse(orgId: string, assignmentId: string) {
  const assignment = await academicPersistence.getAssignmentById(assignmentId, orgId);
  if (!assignment) return undefined;
  const course = await academicPersistence.getCourseById(assignment.courseId, orgId);
  return course ? { assignment, course } : undefined;
}

async function assignedTeacherCanAccessCourse(orgId: string, teacherId: string, courseId: string): Promise<boolean> {
  if (process.env.NODE_ENV !== 'production' && !getPostgresPool()) {
    return teacherHasCourseAccess(orgId, teacherId, courseId);
  }
  return teacherCanAccessCourse(orgId, teacherId, courseId);
}


// Require valid authentication for all storage routes
storageRouter.use(requireAuth);

/**
 * Authorization helper: verifies if current user has permission to upload for a given resource.
 */
async function checkUploadAuthorization(
  req: PlatformRequest,
  resourceType: StorageResourceType,
  resourceId: string
): Promise<{ allowed: boolean; reason?: string }> {
  const user = req.user!;
  const orgId = req.organization!.id;
  const role = organizationRoleOf(req);

  if (resourceType === 'assignment_attachment') {
    const related = await assignmentCourse(orgId, resourceId);
    if (!related) return { allowed: false, reason: 'ASSIGNMENT_NOT_FOUND' };
    if (role === 'SUPER_ADMIN' || role === 'ORG_ADMIN') return { allowed: true };
    if (role === 'TEACHER' && await assignedTeacherCanAccessCourse(orgId, user.id, related.course.id)) return { allowed: true };
    return { allowed: false, reason: 'FORBIDDEN_ASSIGNMENT_ATTACHMENT' };
  }

  // Super Admin & Org Admin have full access across the tenant
  if (role === 'SUPER_ADMIN' || role === 'ORG_ADMIN') {
    return { allowed: true };
  }

  switch (resourceType) {
    case 'avatar': {
      // Users can upload their own avatar, or parents for their linked children
      if (resourceId === user.id) return { allowed: true };
      if (role === 'PARENT') {
        const links = await listParentStudentLinks(orgId, { parentId: user.id }, user.id);
        const isChild = links.some((l) => l.studentId === resourceId);
        if (isChild) return { allowed: true };
      }
      return { allowed: false, reason: 'FORBIDDEN_AVATAR_UPLOAD' };
    }

    case 'student_document': {
      // Student themselves, parent of student, or teacher
      if (role === 'TEACHER' && teacherCanAccessStudent(orgId, user.id, resourceId)) return { allowed: true };
      if (role === 'STUDENT' && resourceId === user.id) return { allowed: true };
      if (role === 'PARENT') {
        const links = await listParentStudentLinks(orgId, { parentId: user.id }, user.id);
        if (links.some((l) => l.studentId === resourceId)) return { allowed: true };
      }
      return { allowed: false, reason: 'FORBIDDEN_STUDENT_DOC_UPLOAD' };
    }

    case 'assignment_submission': {
      const related = await assignmentCourse(orgId, resourceId);
      if (!related) return { allowed: false, reason: 'ASSIGNMENT_NOT_FOUND' };
      if (role === 'STUDENT' && (await getStudentCourseIds(orgId, user.id)).has(related.course.id)) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'FORBIDDEN_SUBMISSION_UPLOAD' };
    }

    case 'curriculum_document': {
      // Curriculum documents may be uploaded by school teachers within their authorized scope.
      if (role !== 'TEACHER') {
        return { allowed: false, reason: 'FORBIDDEN_TEACHER_RESOURCE_UPLOAD' };
      }
      const metaCourseId =
        req.body?.customMetadata && typeof req.body.customMetadata.courseId === 'string'
          ? req.body.customMetadata.courseId.trim()
          : '';
      if (metaCourseId) {
        if (!(await assignedTeacherCanAccessCourse(orgId, user.id, metaCourseId))) {
          return { allowed: false, reason: 'FORBIDDEN_TEACHER_COURSE_SCOPE' };
        }
      }
      const existingResource = await libraryPersistence.getResource(resourceId, orgId);
      if (existingResource) {
        if (existingResource.uploadedBy !== user.id) {
          return { allowed: false, reason: 'FORBIDDEN_RESOURCE_OWNER' };
        }
        if (existingResource.courseId && !(await assignedTeacherCanAccessCourse(orgId, user.id, existingResource.courseId))) {
          return { allowed: false, reason: 'FORBIDDEN_TEACHER_COURSE_SCOPE' };
        }
      }
      return { allowed: true };
    }

    case 'report_card': {
      if (role === 'TEACHER' && teacherCanAccessStudent(orgId, user.id, resourceId)) return { allowed: true };
      return { allowed: false, reason: 'FORBIDDEN_STUDENT_DATA_UPLOAD' };
    }

    case 'general_asset': {
      // Only Org Admins / Super Admins can upload general assets
      return { allowed: false, reason: 'FORBIDDEN_GENERAL_ASSET_UPLOAD' };
    }

    default:
      return { allowed: false, reason: 'UNKNOWN_RESOURCE_TYPE' };
  }
}

/**
 * Authorization helper: verifies if current user has permission to download/view a storage object.
 */
export async function checkDownloadAuthorization(
  req: PlatformRequest,
  record: any
): Promise<{ allowed: boolean; reason?: string }> {
  const user = req.user!;
  const orgId = req.organization!.id;
  const role = organizationRoleOf(req);

  // Tenant match is strictly required
  if (record.organizationId !== orgId) {
    return { allowed: false, reason: 'TENANT_MISMATCH' };
  }

  // Admins have full read access within their tenant
  if (role === 'SUPER_ADMIN' || role === 'ORG_ADMIN') {
    return { allowed: true };
  }

  if (record.resourceType === 'curriculum_document') {
    const resource = await libraryPersistence.getResourceByStorageObjectId(record.id, orgId);
    if (resource) {
      const viewerScope = await getLibraryViewerScope(orgId, user);
      return canViewLibraryResource(resource, user, viewerScope)
        ? { allowed: true }
        : { allowed: false, reason: 'LIBRARY_RESOURCE_FORBIDDEN' };
    }
    // A marked library upload must not fall back to public curriculum access.
    if (record.metadata?.purpose === 'library_resource') {
      return { allowed: false, reason: 'LIBRARY_RESOURCE_NOT_FOUND' };
    }
  }

  // Parent access follows current family links even for files they uploaded.
  if (record.uploadedBy === user.id && role !== 'PARENT') {
    return { allowed: true };
  }

  switch (record.resourceType) {
    case 'avatar':
    case 'general_asset':
      // Public to all authenticated users within the school
      return { allowed: true };

    case 'curriculum_document':
      // Unlinked school curriculum keeps the legacy school-community rule.
      return { allowed: ['TEACHER', 'STUDENT', 'PARENT'].includes(role ?? '') };

    case 'assignment_submission': {
      // Accessible to teacher, uploader student, or uploader's parent
      const related = await assignmentCourse(orgId, record.resourceId);
      if (role === 'TEACHER' && related && await assignedTeacherCanAccessCourse(orgId, user.id, related.course.id)) {
        return { allowed: true };
      }
      if (role === 'STUDENT' && record.uploadedBy === user.id) return { allowed: true };
      if (role === 'PARENT') {
        const links = await listParentStudentLinks(orgId, { parentId: user.id }, user.id);
        if (links.some((l) => l.studentId === record.uploadedBy)) {
          return { allowed: true };
        }
      }
      return { allowed: false, reason: 'FORBIDDEN_SUBMISSION_ACCESS' };
    }

    case 'assignment_attachment': {
      const related = await assignmentCourse(orgId, record.resourceId);
      if (!related) return { allowed: false, reason: 'ASSIGNMENT_NOT_FOUND' };
      if (role === 'TEACHER' && await assignedTeacherCanAccessCourse(orgId, user.id, related.course.id)) {
        return { allowed: true };
      }
      if (role === 'STUDENT' && (await getStudentCourseIds(orgId, user.id)).has(related.course.id)) return { allowed: true };
      if (role === 'PARENT' && await parentHasStudentInCourse(orgId, user.id, related.course.classroomId)) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'FORBIDDEN_ASSIGNMENT_ATTACHMENT_ACCESS' };
    }

    case 'student_document':
    case 'report_card': {
      if (role === 'TEACHER' && teacherCanAccessStudent(orgId, user.id, record.resourceId)) {
        return { allowed: true };
      }
      if (role === 'STUDENT' && record.resourceId === user.id) return { allowed: true };
      if (role === 'PARENT') {
        const links = await listParentStudentLinks(orgId, { parentId: user.id }, user.id);
        if (links.some((l) => l.studentId === record.resourceId)) return { allowed: true };
      }
      return { allowed: false, reason: 'FORBIDDEN_STUDENT_DATA_ACCESS' };
    }

    default:
      return { allowed: false, reason: 'UNKNOWN_RESOURCE_TYPE' };
  }
}

/**
 * POST /api/v1/storage/upload-url
 * Step 1: Initiates secure upload flow and generates a presigned PUT URL.
 */
storageRouter.post('/upload-url', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { resourceType, resourceId, filename, contentType, sizeBytes, customMetadata } = req.body;

    if (!resourceType || !resourceId || !filename || !contentType || !sizeBytes) {
      return res.status(400).json({
        success: false,
        error: 'MISSING_FIELDS',
        message: 'الحقول المطلوبة: resourceType, resourceId, filename, contentType, sizeBytes',
      });
    }

    const orgId = req.organization!.id;
    const authCheck = await checkUploadAuthorization(req, resourceType as StorageResourceType, resourceId);
    if (!authCheck.allowed) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: authCheck.reason || 'لا تملك الصلاحية لرفع ملفات لهذا المورد',
      });
    }

    const storageService = getStorageService();
    const result = await storageService.createUploadUrl({
      organizationId: orgId,
      resourceType: resourceType as StorageResourceType,
      resourceId,
      filename,
      contentType,
      sizeBytes: Number(sizeBytes),
      uploadedBy: req.user!.id,
      customMetadata,
    });

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'STORAGE_UPLOAD_URL_REQUESTED',
      resourceType,
      result.storageObjectId,
      { filename, contentType, sizeBytes }
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const status = err.message?.startsWith('INVALID_CONTENT_TYPE') || err.message?.startsWith('FILE_SIZE_EXCEEDED') ? 400 : 500;
    res.status(status).json({
      success: false,
      error: err.message?.split(':')[0] || 'STORAGE_ERROR',
      message: err.message,
    });
  }
});

/**
 * POST /api/v1/storage/finalize/:id
 * Step 2: Finalizes upload, verifies object presence in bucket, and updates status to UPLOADED.
 */
storageRouter.post('/finalize/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const storageObjectId = req.params.id;
    const orgId = req.organization!.id;

    const storageService = getStorageService();
    const updated = await storageService.finalizeUpload(storageObjectId, orgId, req.user!);

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'STORAGE_OBJECT_UPLOAD_FINALIZED',
      updated.resourceType,
      updated.id,
      { sizeBytes: updated.sizeBytes, checksum: updated.checksum }
    );

    res.json({
      success: true,
      data: updated,
    });
  } catch (err: any) {
    const status = err.message?.startsWith('OBJECT_NOT_FOUND')
      ? 404
      : err.message?.startsWith('UNAUTHORIZED')
      ? 403
      : 400;
    res.status(status).json({
      success: false,
      error: err.message?.split(':')[0] || 'FINALIZE_ERROR',
      message: err.message,
    });
  }
});

const respondToDownloadFailure = (res: express.Response, error: unknown): void => {
  const notFound = error instanceof Error && error.message.startsWith('OBJECT_NOT_FOUND');
  res.status(notFound ? 404 : 500).json({
    success: false,
    error: notFound ? 'OBJECT_NOT_FOUND' : 'DOWNLOAD_ERROR',
    message: notFound ? 'الملف غير متاح للتنزيل.' : 'تعذر توفير رابط التنزيل.',
  });
};

const getAuthorizedDownloadMetadata = async (
  req: PlatformRequest,
  res: express.Response,
  storageService: ReturnType<typeof getStorageService>,
  organizationId: string,
  storageObjectId: string
) => {
  const metadata = await storageService.getMetadataPersisted(storageObjectId, organizationId);
  if (!metadata) {
    res.status(404).json({
      success: false,
      error: 'OBJECT_NOT_FOUND',
      message: 'الملف غير موجود أو تم حذفه',
    });
    return null;
  }

  const authCheck = await checkDownloadAuthorization(req, metadata);
  if (!authCheck.allowed) {
    res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      message: 'لا تملك صلاحية الوصول لهذا الملف',
    });
    return null;
  }

  return metadata;
};

/**
 * GET /api/v1/storage/download-url/:id
 * Generates a secure, short-lived presigned GET URL for downloading or viewing an object.
 */
storageRouter.get('/download-url/:id', async (req: PlatformRequest, res: express.Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  try {
    const storageObjectId = req.params.id;
    const orgId = req.organization!.id;
    const dispositionFilename = req.query.filename as string | undefined;

    const storageService = getStorageService();
    const metadata = await getAuthorizedDownloadMetadata(req, res, storageService, orgId, storageObjectId);
    if (!metadata) return;

    const result = await storageService.createDownloadUrl({
      organizationId: orgId,
      storageObjectId,
      dispositionFilename,
    });

    await recordAuditLog({
      organizationId: orgId,
      userId: req.user?.id,
      userEmail: req.user?.email,
      action: 'STORAGE_DOWNLOAD_URL_REQUESTED',
      resourceType: metadata.resourceType,
      resourceId: metadata.id,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    respondToDownloadFailure(res, error);
  }
});

/**
 * GET /api/v1/storage/metadata/:id
 * Retrieves metadata for a specific storage object.
 */
storageRouter.get('/metadata/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const storageObjectId = req.params.id;
    const orgId = req.organization!.id;

    const storageService = getStorageService();
    const metadata = await storageService.getMetadataPersisted(storageObjectId, orgId);
    if (!metadata) {
      return res.status(404).json({
        success: false,
        error: 'OBJECT_NOT_FOUND',
        message: 'الملف غير موجود',
      });
    }

    const authCheck = await checkDownloadAuthorization(req, metadata);
    if (!authCheck.allowed) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: 'لا تملك صلاحية الاطلاع على بيانات هذا الملف',
      });
    }

    res.json({
      success: true,
      data: metadata,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'SERVER_ERROR', message: err.message });
  }
});

/**
 * GET /api/v1/storage/resource/:resourceType/:resourceId
 * Lists storage objects associated with a specific business entity.
 */
storageRouter.get('/resource/:resourceType/:resourceId', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { resourceType, resourceId } = req.params;
    const orgId = req.organization!.id;

    const storageService = getStorageService();
    const objects = await storageService.getObjectsForResourcePersisted(
      resourceType as StorageResourceType,
      resourceId,
      orgId
    );

    // Filter objects user has access to
    const allowed = await Promise.all(objects.map(async (object) => ({
      object,
      authorization: await checkDownloadAuthorization(req, object),
    })));
    const accessible = allowed.filter(({ authorization }) => authorization.allowed).map(({ object }) => object);

    res.json({
      success: true,
      data: accessible,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'SERVER_ERROR', message: err.message });
  }
});

/**
 * DELETE /api/v1/storage/:id
 * Deletes an object from storage bucket and marks metadata as DELETED.
 */
storageRouter.delete('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const storageObjectId = req.params.id;
    const orgId = req.organization!.id;

    const linkedLibraryResource = await libraryPersistence.getResourceByStorageObjectId(storageObjectId, orgId);
    if (linkedLibraryResource) {
      return res.status(409).json({
        success: false,
        error: 'STORAGE_OBJECT_IN_USE',
        message: 'لا يمكن حذف ملف مرتبط بمورد في المكتبة. احذف المورد أولاً.',
      });
    }

    const storageService = getStorageService();
    const success = await storageService.deleteObject(storageObjectId, orgId, req.user!);
    if (!success) {
      return res.status(404).json({
        success: false,
        error: 'OBJECT_NOT_FOUND',
        message: 'الملف غير موجود أو تعذر حذفه',
      });
    }

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'STORAGE_OBJECT_DELETED',
      'storage_object',
      storageObjectId
    );

    res.json({
      success: true,
      message: 'تم حذف الملف بنجاح',
    });
  } catch (err: any) {
    const code = err.message?.split(':')[0] || 'DELETE_ERROR';
    const status = code === 'STORAGE_OBJECT_IN_USE' ? 409 : code === 'UNAUTHORIZED_ACTION' ? 403 : 500;
    res.status(status).json({
      success: false,
      error: code,
      message: err.message,
    });
  }
});
