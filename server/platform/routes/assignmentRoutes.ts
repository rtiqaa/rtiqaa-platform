import express from 'express';
import { academicPersistence } from '../academicPersistence.ts';
import type { PlatformRequest } from '../auth.ts';
import { requireAuth, requireRoles } from '../auth.ts';
import { teacherCanAccessCourse, getTeacherCourseScope, getStudentCourseIds, gradeAuthorizedSubmission, createAuthorizedAssignment, submitAuthorizedAssignment, rbacError } from '../rbacPersistence.ts';

export const assignmentRouter = express.Router();

assignmentRouter.use(requireAuth);

function failure(res: express.Response, error: unknown): void {
  const domain = rbacError(error);
  res.status(domain?.status ?? 500).json({ success:false,error:domain?.code ?? 'SERVER_ERROR' });
}

function normalizeAssignmentAttachments(value: unknown): { name: string; url: string }[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return undefined;
  const normalized: { name: string; url: string }[] = [];
  for (const attachment of value) {
    if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) return undefined;
    const record = attachment as Record<string, unknown>;
    if (typeof record.name !== 'string' || typeof record.url !== 'string') return undefined;
    const name = record.name.trim();
    const url = record.url.trim();
    if (!name || !url) return undefined;
    normalized.push({ name, url });
  }
  return normalized;
}

assignmentRouter.use(requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER', 'STUDENT']));

// GET /api/v1/assignments (Filter by courseId or get all for user)
assignmentRouter.get('/', async (req: PlatformRequest, res: express.Response) => {
  try {
    const rawCourseId = req.query.courseId;
    if (rawCourseId !== undefined && (typeof rawCourseId !== 'string' || !rawCourseId.trim())) {
      return res.status(400).json({ success: false, error: 'INVALID_COURSE_ID', message: 'معرف المقرر غير صالح' });
    }
    const courseId = typeof rawCourseId === 'string' ? rawCourseId.trim() : undefined;
    let list = courseId
      ? await academicPersistence.getAssignmentsByCourse(courseId, req.organization!.id)
      : await academicPersistence.getAssignmentsByOrg(req.organization!.id);

    if (req.user!.role === 'STUDENT') {
      const studentCourseIds = await getStudentCourseIds(req.organization!.id, req.user!.id);
      list = list.filter((a) => studentCourseIds.has(a.courseId));

      const studentSubmissions = await academicPersistence.getSubmissionsByStudent(req.user!.id, req.organization!.id);
      const mapped = list.map((asg) => {
        const sub = studentSubmissions.find((s) => s.assignmentId === asg.id);
        return { ...asg, mySubmission: sub || null };
      });
      return res.json({ success: true, data: mapped });
    }

    if (req.user!.role === 'TEACHER') {
      const scope = await getTeacherCourseScope(req.organization!.id, req.user!.id);
      list = list.filter((a) => scope.courseIds.has(a.courseId));
    }

    const mapped = await Promise.all(list.map(async (asg) => {
      const subs = await academicPersistence.getSubmissionsByAssignment(asg.id, req.organization!.id);
      const gradedCount = subs.filter((s) => s.score !== undefined).length;
      return { ...asg, submissionsCount: subs.length, gradedCount };
    }));

    res.json({ success: true, data: mapped });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/assignments/:id
assignmentRouter.get('/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const asg = await academicPersistence.getAssignmentById(req.params.id, req.organization!.id);
    if (!asg) return res.status(404).json({ success: false, error: 'ASSIGNMENT_NOT_FOUND', message: 'الواجب غير موجود' });

    const course = await academicPersistence.getCourseById(asg.courseId, req.organization!.id);
    if (!course) return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND' });

    if (req.user!.role === 'STUDENT') {
      if (!(await getStudentCourseIds(req.organization!.id, req.user!.id)).has(course.id)) {
        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح لك بالوصول لهذا الواجب' });
      }
      const mySub = await academicPersistence.getSubmissionByStudent(asg.id, req.user!.id, req.organization!.id);
      return res.json({ success: true, data: { ...asg, mySubmission: mySub || null } });
    }

    if (req.user!.role === 'TEACHER' && !await teacherCanAccessCourse(req.organization!.id, req.user!.id, course.id)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'هذا الواجب يتبع لمقرر لا تدرسه' });
    }

    const submissions = await academicPersistence.getSubmissionsByAssignment(asg.id, req.organization!.id);
    res.json({ success: true, data: { ...asg, submissions } });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/assignments (Create assignment)
assignmentRouter.post('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { courseId, title, description, maxScore, dueDate, attachments } = req.body;
    if (courseId === undefined || title === undefined || maxScore === undefined || dueDate === undefined) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'المقرر وعنوان الواجب والدرجة وتاريخ التسليم مطلوبين' });
    }

    const normalizedCourseId = typeof courseId === 'string' ? courseId.trim() : '';
    if (!normalizedCourseId) {
      return res.status(400).json({ success: false, error: 'INVALID_COURSE_ID', message: 'معرف المقرر غير صالح' });
    }

    const normalizedTitle = typeof title === 'string' ? title.trim() : '';
    if (!normalizedTitle) {
      return res.status(400).json({ success: false, error: 'INVALID_TITLE', message: 'عنوان الواجب مطلوب' });
    }

    if (description !== undefined && typeof description !== 'string') {
      return res.status(400).json({ success: false, error: 'INVALID_DESCRIPTION', message: 'وصف الواجب يجب أن يكون نصاً' });
    }

    if (typeof dueDate !== 'string' || !dueDate.trim() || !Number.isFinite(Date.parse(dueDate))) {
      return res.status(400).json({ success: false, error: 'INVALID_DUE_DATE', message: 'تاريخ تسليم الواجب غير صالح' });
    }

    if (typeof maxScore !== 'number' || !Number.isFinite(maxScore) || maxScore <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_MAX_SCORE', message: 'درجة الواجب يجب أن تكون رقماً موجباً' });
    }

    const normalizedAttachments = normalizeAssignmentAttachments(attachments);
    if (!normalizedAttachments) {
      return res.status(400).json({ success: false, error: 'INVALID_ATTACHMENTS', message: 'صيغة مرفقات الواجب غير صالحة' });
    }

    const asg = await createAuthorizedAssignment(req.organization!.id, req.user!, {
      organizationId: req.organization!.id,
      courseId: normalizedCourseId,
      title: normalizedTitle,
      description: description?.trim() ?? '',
      maxScore,
      dueDate: dueDate.trim(),
      attachments: normalizedAttachments,
    });

    res.json({ success: true, data: asg });
  } catch (error) {
    failure(res, error);
  }
});

// POST /api/v1/assignments/:id/submit (Student submit)
assignmentRouter.post('/:id/submit', requireRoles(['STUDENT']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { submissionText, fileAttachmentUrl } = req.body;
    if ((submissionText !== undefined && typeof submissionText !== 'string') || (fileAttachmentUrl !== undefined && typeof fileAttachmentUrl !== 'string')) {
      return res.status(400).json({ success: false, error: 'INVALID_SUBMISSION_CONTENT', message: 'صيغة إجابة الواجب أو مرجع الملف غير صالحة' });
    }
    const normalizedSubmissionText = typeof submissionText === 'string' ? submissionText.trim() : '';
    const normalizedFileAttachmentUrl = typeof fileAttachmentUrl === 'string' ? fileAttachmentUrl.trim() : '';
    if (!normalizedSubmissionText && !normalizedFileAttachmentUrl) {
      return res.status(400).json({ success: false, error: 'CONTENT_REQUIRED', message: 'يرجى كتابة الإجابة أو إرفاق ملف' });
    }

    const submission = await submitAuthorizedAssignment(req.organization!.id, req.user!, {
      organizationId: req.organization!.id,
      assignmentId: req.params.id,
      studentId: req.user!.id,
      submissionText: normalizedSubmissionText,
      fileAttachmentUrl: normalizedFileAttachmentUrl,
    });

    res.json({ success: true, data: submission });
  } catch (error) {
    failure(res, error);
  }
});

// PUT /api/v1/assignments/submissions/:submissionId/grade (Teacher grade)
assignmentRouter.put('/submissions/:submissionId/grade', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const { score, teacherFeedback } = req.body;
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) {
      return res.status(400).json({ success: false, error: 'VALID_SCORE_REQUIRED', message: 'يرجى إدخال درجة صحيحة وغير سالبة' });
    }

    const graded = await gradeAuthorizedSubmission(req.organization!.id, req.user!, req.params.submissionId, score, teacherFeedback);

    res.json({ success: true, data: graded });
  } catch (error) {
    failure(res, error);
  }
});
