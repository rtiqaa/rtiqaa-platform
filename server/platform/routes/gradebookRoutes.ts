import { toQuizHttpError } from '../quiz/httpErrors.ts';
import { identity } from '../identity/index.ts';
import express from 'express';
import { db } from '../db.ts';
import type { PlatformRequest } from '../auth.ts';
import { organizationRoleOf, requireAuth, requireRoles } from '../auth.ts';
import type { AssessmentCategory, AssessmentStatus } from '../types.ts';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import { gradebookPersistence, getGradebookPersistenceError, type GradebookActor } from '../gradebookPersistence.ts';
import { isParentLinkedToStudent, listParentStudentLinks } from '../parentLinkPersistence.ts';

export const gradebookRouter = express.Router();

gradebookRouter.use(requireAuth);

const durableRouter = express.Router();
const managers = requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']);
const actor = (req: PlatformRequest): GradebookActor => ({ id: req.user!.id, email: req.user!.email, role: req.user!.role });
const messages: Record<string, string> = {
  INVALID_SCORE: 'الدرجة يجب أن تكون رقمًا صالحًا بين صفر والدرجة القصوى، بمنزلتين عشريتين كحد أقصى.',
  INVALID_MAX_SCORE: 'الدرجة القصوى يجب أن تكون رقمًا موجبًا صالحًا.',
  INVALID_WEIGHT: 'وزن التقييم يجب أن يكون بين صفر و100.',
  STUDENT_NOT_ELIGIBLE: 'الطالب غير مؤهل للرصد في شعبة المقرر وسنته الدراسية.',
  INELIGIBLE_STUDENT: 'الطالب غير مؤهل للرصد في شعبة المقرر وسنته الدراسية.',
  ASSESSMENT_CLOSED: 'التقييم مغلق. يجب أن يعيد مسؤول المؤسسة فتحه صراحةً قبل التعديل.',
  ASSESSMENT_NOT_PUBLISHED: 'انشر التقييم قبل رصد الدرجات.',
  INVALID_COURSE: 'المقرر غير موجود في المؤسسة أو بياناته غير صالحة.',
  COURSE_NOT_FOUND: 'المقرر غير موجود في المؤسسة.',
  CROSS_TENANT_REFERENCE: 'المراجع الدراسية يجب أن تتبع المؤسسة نفسها.',
  INVALID_REFERENCE: 'المادة والشعبة والفصل والسنة يجب أن تطابق بيانات المقرر.',
  INVALID_ASSESSMENT_REFERENCE: 'المادة والشعبة والفصل والسنة يجب أن تطابق بيانات المقرر في المؤسسة نفسها.',
  FORBIDDEN: 'ليست لديك صلاحية لهذا المقرر أو الطالب.',
  NOT_FOUND: 'التقييم أو الطالب غير موجود في المؤسسة.',
  ASSESSMENT_NOT_FOUND: 'التقييم غير موجود في المؤسسة.',
  STUDENT_NOT_FOUND: 'الطالب غير موجود في المؤسسة.',
  DUPLICATE_STUDENT: 'لا تكرر الطالب في دفعة رصد الدرجات.',
  NO_GRADES: 'قائمة الدرجات فارغة.',
  ASSESSMENT_HAS_GRADES: 'لا يمكن حذف التقييم أو تغيير نطاقه أو درجته القصوى بعد رصد درجاته.',
  ASSESSMENT_REFERENCE_CHANGED: 'بيانات التقييم لم تعد تطابق شعبة المقرر أو سنته. راجع مسؤول المؤسسة لتصحيح التعارض قبل الرصد.',
  ASSESSMENT_COURSE_IMMUTABLE: 'لا يمكن نقل تقييم موجود إلى مقرر آخر. أنشئ تقييمًا جديدًا في المقرر المقصود.',
  ASSESSMENT_CHANGED: 'تغير نطاق التقييم أثناء الطلب. أعد تحميل البيانات وحاول مجددًا.',
  ASSESSMENT_EXISTS: 'يوجد تقييم بالعنوان نفسه في المقرر.',
  INVALID_FIELDS: 'بعض الحقول المرسلة غير قابلة للتعديل.',
  INVALID_ASSESSMENT_FIELD: 'بعض الحقول المرسلة غير قابلة للتعديل.',
  INVALID_ASSESSMENT: 'تحقق من بيانات التقييم ونوع الحقول المرسلة.',
  INVALID_ASSESSMENT_STATUS: 'حالة التقييم غير صالحة.',
  INVALID_GRADE: 'تحقق من معرف الطالب والدرجة والملاحظات.',
  INVALID_DATE: 'أدخل تاريخًا صالحًا.',
  NO_UPDATES: 'أرسل الحقول المطلوب تعديلها.',
  MISSING_FIELDS: 'أدخل عنوان التقييم والمقرر.',
};

const durable = (work: (req: PlatformRequest, res: express.Response) => Promise<unknown>): express.RequestHandler => async (req, res) => {
  try {
    await work(req as PlatformRequest, res);
  } catch (error) {
    const quiz = toQuizHttpError(error);
    if(quiz) {res.status(quiz.status).json(quiz.body);return;}
    const domain = getGradebookPersistenceError(error);
    if (domain) {
      res.status(domain.httpStatus).json({ success: false, error: domain.code, message: messages[domain.code] ?? 'تعذر تنفيذ الطلب؛ تحقق من البيانات والصلاحيات.' });
    } else {
      res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
  }
};

function queryString(req: PlatformRequest, field: string): string | undefined {
  const value = req.query[field];
  return typeof value === 'string' ? value : undefined;
}

durableRouter.get('/assessments', durable(async (req, res) => {
  const filters = Object.fromEntries(['courseId', 'classroomId', 'termId', 'category', 'status'].map((key) => [key, queryString(req, key)]));
  res.json({ success: true, data: await gradebookPersistence.getAssessments(req.organization!.id, actor(req), filters) });
}));
durableRouter.post('/assessments', managers, durable(async (req, res) => {
  res.status(201).json({ success: true, data: await gradebookPersistence.createAssessment(req.organization!.id, actor(req), req.body) });
}));
durableRouter.get('/assessments/:id', durable(async (req, res) => {
  res.json({ success: true, data: await gradebookPersistence.getAssessment(req.params.id, req.organization!.id, actor(req)) });
}));
durableRouter.patch('/assessments/:id', managers, durable(async (req, res) => {
  res.json({ success: true, data: await gradebookPersistence.updateAssessment(req.params.id, req.organization!.id, actor(req), req.body) });
}));
durableRouter.delete('/assessments/:id', managers, durable(async (req, res) => {
  await gradebookPersistence.deleteAssessment(req.params.id, req.organization!.id, actor(req));
  res.json({ success: true, message: 'تم حذف التقييم بنجاح' });
}));
durableRouter.get('/assessments/:id/grades', managers, durable(async (req, res) => {
  res.json({ success: true, data: await gradebookPersistence.getAssessmentGrades(req.params.id, req.organization!.id, actor(req)) });
}));
durableRouter.post('/assessments/:id/grades', managers, durable(async (req, res) => {
  const saved = await gradebookPersistence.recordGrades(req.params.id, req.organization!.id, actor(req), req.body?.grades);
  res.json({ success: true, data: saved, message: 'تم رصد وحفظ الدرجات بنجاح' });
}));
durableRouter.get('/', managers, durable(async (req, res) => {
  const courseId = queryString(req, 'courseId');
  if (!courseId) return res.status(400).json({ success: false, error: 'COURSE_ID_REQUIRED', message: 'معرف المقرر مطلوب لعرض سجل الدرجات' });
  res.json({ success: true, data: await gradebookPersistence.getMatrix(courseId, req.organization!.id, actor(req)) });
}));
durableRouter.get('/export-csv', managers, durable(async (req, res) => {
  const courseId = queryString(req, 'courseId');
  if (!courseId) return res.status(400).json({ success: false, error: 'COURSE_ID_REQUIRED' });
  const matrix = await gradebookPersistence.getMatrix(courseId, req.organization!.id, actor(req));
  const cell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
  const header = ['اسم الطالب (Student Name)', 'الرقم الأكاديمي (Student ID)', ...matrix.assessments.map((item) => `${item.title} [${item.category}] (Max: ${item.maxScore})`), 'المجموع المكتسب (Total Earned)', 'المجموع الكلي (Total Max)', 'النسبة المئوية (%)', 'التقدير (Letter Grade)'];
  const rows = matrix.students.map((student) => [student.studentName, student.studentIdNumber ?? '', ...matrix.assessments.map((item) => student.scores[item.id]?.score ?? 'N/A'), student.totalEarned, student.totalMax, `${student.percentage}%`, student.letterGrade]);
  res.json({ success: true, csv: [header, ...rows].map((row) => row.map(cell).join(',')).join('\n'), fileName: `gradebook_${matrix.course.title}.csv` });
}));
durableRouter.get('/student/:studentId/performance', durable(async (req, res) => {
  res.json({ success: true, data: await gradebookPersistence.getStudentPerformance(req.params.studentId, req.organization!.id, actor(req)) });
}));
durableRouter.get('/my-grades', durable(async (req, res) => {
  // A student's query parameter never switches the target identity; a parent never falls back to parent.id.
  const studentId = req.user!.role === 'STUDENT'
    ? req.user!.id
    : req.user!.role === 'PARENT'
      ? (queryString(req, 'studentId') ?? '')
      : (queryString(req, 'studentId') ?? req.user!.id);
  const performance = await gradebookPersistence.getStudentPerformance(studentId, req.organization!.id, actor(req));
  const resolvedStudentId = performance.studentId;
  const student = await identity.getUserById(resolvedStudentId, req.organization!.id);
  res.json({ success: true, data: { ...performance, student: student ? { id: student.id, fullName: student.fullName, email: student.email, role: student.role, studentIdNumber: student.studentIdNumber } : { id: resolvedStudentId, fullName: performance.studentName } } });
}));

// Configured PostgreSQL always owns the whole slice, including reads and errors.
// The existing memory handlers below remain a development-only compatibility adapter.
gradebookRouter.use((req: PlatformRequest, res, next) => {
  if (!req.organization) return res.status(403).json({ success: false, error: 'ORGANIZATION_CONTEXT_REQUIRED' });
  if (getPostgresPool()) return durableRouter(req, res, (error?: unknown) => error ? next(error) : res.status(404).json({ success: false, error: 'NOT_FOUND' }));
  if (process.env.NODE_ENV === 'production') return res.status(503).json({ success: false, error: 'POSTGRES_REQUIRED' });
  next();
});

function memoryTeacherCanAccess(req: PlatformRequest, courseId: string): boolean {
  if (req.user!.role !== 'TEACHER') return ['ORG_ADMIN', 'SUPER_ADMIN'].includes(req.user!.role);
  const course = db.getCourseById(courseId, req.organization!.id);
  if (!course) return false;
  return course.teacherId === req.user!.id || db.getTeacherAssignments(req.organization!.id, { teacherId: req.user!.id, courseId }).some((assignment) =>
    assignment.status === 'ACTIVE' && assignment.classroomId === course.classroomId && assignment.subjectId === course.subjectId);
}

async function memoryPerformance(req: PlatformRequest, studentId: string) {
  const orgId = req.organization!.id;
  const role = organizationRoleOf(req);
  const student = await identity.getUserById(studentId, orgId);
  if (!student || student.role !== 'STUDENT') return undefined;
  if (role === 'STUDENT' && studentId !== req.user!.id) return false;
  if (role === 'PARENT' && !(await isParentLinkedToStudent(orgId, req.user!.id, studentId, req.user!.id))) return false;
  if (!['STUDENT', 'PARENT', 'TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN'].includes(role ?? '')) return false;
  const raw = db.getStudentAcademicPerformance(studentId, orgId);
  const courses = raw.courses.filter((entry) => {
    const course = db.getCourseById(entry.courseId, orgId);
    return !!course && course.classroomId === student.classroomId && (role !== 'TEACHER' || memoryTeacherCanAccess(req, course.id));
  }).map((course) => {
    const assessments = course.assessments.filter((item) => {
      const assessment = db.getAssessmentById(item.assessmentId, orgId);
      return !assessment || ['PUBLISHED', 'CLOSED'].includes(assessment.status);
    });
    const graded = assessments.filter((item) => item.status === 'GRADED');
    const earned = graded.reduce((total, item) => total + (item.score ?? 0), 0);
    const max = graded.reduce((total, item) => total + item.maxScore, 0);
    const percentage = max ? Number((100 * earned / max).toFixed(1)) : 0;
    return { ...course, assessments, totalAssessments: assessments.length, gradedAssessments: graded.length, pendingAssessments: assessments.length - graded.length, earnedPoints: earned, earned, maxPossiblePoints: max, max, percentage, average: percentage, letterGrade: db.computeLetterGrade(percentage) };
  });
  if (req.user!.role === 'TEACHER' && !courses.length) return false;
  const earned = courses.reduce((total, course) => total + course.earnedPoints, 0);
  const max = courses.reduce((total, course) => total + course.maxPossiblePoints, 0);
  const overallGpaPercent = max ? Number((100 * earned / max).toFixed(1)) : 0;
  return { ...raw, studentName: student.fullName, studentIdNumber: student.studentIdNumber, courses, breakdown: courses, enrolledCoursesCount: courses.length, totalAssessmentsCount: courses.reduce((total, course) => total + course.totalAssessments, 0), completedAssessmentsCount: courses.reduce((total, course) => total + course.gradedAssessments, 0), pendingAssessmentsCount: courses.reduce((total, course) => total + course.pendingAssessments, 0), overallGpaPercent, letterGrade: db.computeLetterGrade(overallGpaPercent) };
}

// ========================================================
// Assessments Management (Quizzes, Midterms, Finals, HW, etc.)
// ========================================================

// GET /api/v1/gradebook/assessments
gradebookRouter.get('/assessments', async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const courseId = req.query.courseId as string | undefined;
    const classroomId = req.query.classroomId as string | undefined;
    const termId = req.query.termId as string | undefined;
    const category = req.query.category as AssessmentCategory | undefined;
    const status = req.query.status as AssessmentStatus | undefined;

    let assessments = db.getAssessments(orgId, { courseId, classroomId, termId, category, status });

    // Scoping for teachers: only show assessments for courses assigned to them
    if (req.user!.role === 'TEACHER') {
      assessments = assessments.filter((assessment) => memoryTeacherCanAccess(req, assessment.courseId));
    } else if (req.user!.role === 'STUDENT') {
      // Students only see PUBLISHED or CLOSED assessments for their classroom
      const student = (await identity.getUserById(req.user!.id, orgId));
      assessments = student?.classroomId ? assessments.filter((assessment) =>
        assessment.classroomId === student.classroomId && ['PUBLISHED', 'CLOSED'].includes(assessment.status)) : [];
    } else if (!['ORG_ADMIN', 'SUPER_ADMIN'].includes(req.user!.role)) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    }

    res.json({ success: true, data: assessments });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/gradebook/assessments
gradebookRouter.post('/assessments', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const { title, courseId, subjectId, classroomId, termId, category, maxScore, weightPercentage, dueDate, description, status } = req.body;

    if (!title || !courseId) {
      return res.status(400).json({ success: false, error: 'MISSING_FIELDS', message: 'عنوان التقييم ومعرف المقرر مطلوبان' });
    }

    const course = db.getCourseById(courseId, orgId);
    if (!course) {
      return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود في المؤسسة' });
    }

    if (!memoryTeacherCanAccess(req, courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    if (maxScore !== undefined && (typeof maxScore !== 'number' || !Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 9999.99)) return res.status(400).json({ success: false, error: 'INVALID_MAX_SCORE' });
    if (weightPercentage !== undefined && (typeof weightPercentage !== 'number' || !Number.isFinite(weightPercentage) || weightPercentage < 0 || weightPercentage > 100)) return res.status(400).json({ success: false, error: 'INVALID_WEIGHT' });
    if (status !== undefined && !['DRAFT', 'PUBLISHED', 'CLOSED', 'ARCHIVED'].includes(status)) return res.status(400).json({ success: false, error: 'INVALID_STATUS' });
    if ((subjectId && subjectId !== course.subjectId) || (classroomId && classroomId !== course.classroomId) || (termId && termId !== course.termId)) return res.status(400).json({ success: false, error: 'INVALID_REFERENCE' });

    const assessment = await db.createAssessment({
      organizationId: orgId,
      title: String(title).trim(),
      courseId,
      subjectId: subjectId || course.subjectId,
      classroomId: classroomId || course.classroomId,
      termId: termId || course.termId,
      category: category || 'HOMEWORK',
      maxScore: maxScore ?? 100,
      weightPercentage: weightPercentage !== undefined ? Number(weightPercentage) : undefined,
      dueDate: dueDate || undefined,
      description: description ? String(description).trim() : undefined,
      status: status || 'PUBLISHED',
      createdBy: req.user!.id,
    });

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'CREATE_ASSESSMENT',
      'Assessment',
      assessment.id,
      { title: assessment.title, courseId, maxScore: assessment.maxScore }
    );

    res.status(201).json({ success: true, data: assessment });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/gradebook/assessments/:id
gradebookRouter.get('/assessments/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const assessment = db.getAssessmentById(req.params.id, orgId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'التقييم غير موجود' });
    }

    if (req.user!.role === 'STUDENT') {
      const student = await identity.getUserById(req.user!.id, orgId);
      if (!student?.classroomId || student.classroomId !== assessment.classroomId || !['PUBLISHED', 'CLOSED'].includes(assessment.status)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    } else if (!memoryTeacherCanAccess(req, assessment.courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    res.json({ success: true, data: assessment });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// PATCH /api/v1/gradebook/assessments/:id
gradebookRouter.patch('/assessments/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const assessment = db.getAssessmentById(req.params.id, orgId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: messages.ASSESSMENT_NOT_FOUND });
    }

    if (!memoryTeacherCanAccess(req, assessment.courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: messages.FORBIDDEN });
    if (['CLOSED', 'ARCHIVED'].includes(assessment.status) && (req.user!.role === 'TEACHER' || !['PUBLISHED', 'DRAFT'].includes(req.body?.status))) return res.status(409).json({ success: false, error: 'ASSESSMENT_CLOSED', message: messages.ASSESSMENT_CLOSED });
    const fields = new Set(['title', 'description', 'category', 'maxScore', 'weightPercentage', 'dueDate', 'assessmentDate', 'status']);
    if (!req.body || Object.keys(req.body).some((key) => !fields.has(key))) return res.status(400).json({ success: false, error: 'INVALID_FIELDS', message: messages.INVALID_FIELDS });
    if (req.body.maxScore !== undefined && (typeof req.body.maxScore !== 'number' || !Number.isFinite(req.body.maxScore) || req.body.maxScore <= 0 || req.body.maxScore > 9999.99)) return res.status(400).json({ success: false, error: 'INVALID_MAX_SCORE', message: messages.INVALID_MAX_SCORE });
    if (req.body.maxScore !== undefined && req.body.maxScore !== assessment.maxScore && db.getAssessmentGrades(orgId, { assessmentId: assessment.id }).length) return res.status(409).json({ success: false, error: 'ASSESSMENT_HAS_GRADES', message: messages.ASSESSMENT_HAS_GRADES });

    const updated = await db.updateAssessment(req.params.id, orgId, req.body);

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'UPDATE_ASSESSMENT',
      'Assessment',
      assessment.id,
      { updates: req.body }
    );

    res.json({ success: true, data: updated });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// DELETE /api/v1/gradebook/assessments/:id
gradebookRouter.delete('/assessments/:id', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const assessment = db.getAssessmentById(req.params.id, orgId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: messages.ASSESSMENT_NOT_FOUND });
    }

    if (!memoryTeacherCanAccess(req, assessment.courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN', message: messages.FORBIDDEN });
    if (['CLOSED', 'ARCHIVED'].includes(assessment.status)) return res.status(409).json({ success: false, error: 'ASSESSMENT_CLOSED', message: messages.ASSESSMENT_CLOSED });
    if (db.getAssessmentGrades(orgId, { assessmentId: assessment.id }).length) {
      return res.status(409).json({ success: false, error: 'ASSESSMENT_HAS_GRADES', message: messages.ASSESSMENT_HAS_GRADES });
    }

    const deleted = await db.deleteAssessment(req.params.id, orgId);
    if (!deleted) return res.status(409).json({ success: false, error: 'ASSESSMENT_HAS_GRADES', message: messages.ASSESSMENT_HAS_GRADES });

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'DELETE_ASSESSMENT',
      'Assessment',
      assessment.id
    );

    res.json({ success: true, message: 'تم حذف التقييم بنجاح' });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ========================================================
// Assessment Grades & Roster Scoring
// ========================================================

// GET /api/v1/gradebook/assessments/:id/grades (All student scores for this assessment)
gradebookRouter.get('/assessments/:id/grades', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const assessment = db.getAssessmentById(req.params.id, orgId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'التقييم غير موجود' });
    }

    if (!memoryTeacherCanAccess(req, assessment.courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const course = db.getCourseById(assessment.courseId, orgId);
    const students = course?.classroomId
      ? db.getStudentsByClassroom(course.classroomId, orgId)
      : (await identity.getUsersByOrg(orgId, 'STUDENT'));

    const grades = db.getAssessmentGrades(orgId, { assessmentId: assessment.id });
    const gradesMap = new Map(grades.map((g) => [g.studentId, g]));

    const roster = students.filter((student) => {
      const record = db.getStudentRecordByStudentId(student.id, orgId);
      return student.isActive && (!record || ['ACTIVE', 'PROBATION'].includes(record.status));
    }).map((std) => {
      const g = gradesMap.get(std.id);
      return {
        studentId: std.id,
        studentName: std.fullName,
        studentIdNumber: std.studentIdNumber,
        score: g?.score,
        percentage: g?.percentage,
        feedback: g?.feedback,
        gradedAt: g?.gradedAt,
        gradedByName: g?.gradedByName,
        status: g ? 'GRADED' : 'UNGRADED',
      };
    });

    res.json({
      success: true,
      data: {
        assessment,
        roster,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// POST /api/v1/gradebook/assessments/:id/grades (Batch save grades for an assessment)
gradebookRouter.post('/assessments/:id/grades', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const assessment = db.getAssessmentById(req.params.id, orgId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'التقييم غير موجود' });
    }

    if (!memoryTeacherCanAccess(req, assessment.courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    if (assessment.status !== 'PUBLISHED') return res.status(409).json({ success: false, error: assessment.status === 'CLOSED' ? 'ASSESSMENT_CLOSED' : 'ASSESSMENT_NOT_PUBLISHED' });
    const { grades } = req.body;
    if (!Array.isArray(grades) || grades.length === 0) {
      return res.status(400).json({ success: false, error: 'NO_GRADES', message: 'قائمة الدرجات فارغة' });
    }

    const seen = new Set<string>();
    const course = db.getCourseById(assessment.courseId, orgId);
    for (const grade of grades) {
      if (!grade || typeof grade.score !== 'number' || !Number.isFinite(grade.score) || grade.score < 0 || grade.score > assessment.maxScore || Math.abs(grade.score * 100 - Math.round(grade.score * 100)) > 1e-7) return res.status(400).json({ success: false, error: 'INVALID_SCORE' });
      if (typeof grade.studentId !== 'string' || seen.has(grade.studentId)) return res.status(400).json({ success: false, error: 'DUPLICATE_STUDENT' });
      seen.add(grade.studentId);
      const student = await identity.getUserById(grade.studentId, orgId);
      const record = db.getStudentRecordByStudentId(grade.studentId, orgId);
      if (!student?.isActive || student.role !== 'STUDENT' || student.classroomId !== course?.classroomId || (record && !['ACTIVE', 'PROBATION'].includes(record.status))) return res.status(400).json({ success: false, error: 'STUDENT_NOT_ELIGIBLE' });
    }
    const preparedGrades = grades.map((g: { studentId: string; score: number; feedback?: string }) => ({
      organizationId: orgId,
      assessmentId: assessment.id,
      studentId: g.studentId,
      score: g.score,
      maxScore: assessment.maxScore,
      feedback: g.feedback ? String(g.feedback).trim() : undefined,
      gradedBy: req.user!.id,
    }));

    const saved = await db.recordAssessmentGradesBatch(orgId, preparedGrades);

    db.logAction(
      orgId,
      req.user!.id,
      req.user!.email,
      'RECORD_ASSESSMENT_GRADES',
      'Assessment',
      assessment.id,
      { count: saved.length }
    );

    res.json({ success: true, data: saved, message: 'تم رصد وحفظ الدرجات بنجاح' });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// ========================================================
// Gradebook Matrix & Summaries
// ========================================================

// GET /api/v1/gradebook (Holistic matrix view for a course)
gradebookRouter.get('/', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const courseId = req.query.courseId as string | undefined;

    if (!courseId) {
      return res.status(400).json({ success: false, error: 'COURSE_ID_REQUIRED', message: 'معرف المقرر مطلوب لعرض سجل الدرجات' });
    }

    const matrix = db.getGradebookMatrix(courseId, orgId);
    if (!matrix) {
      return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND', message: 'المقرر غير موجود في المؤسسة' });
    }

    // Role check for teachers
    if (!memoryTeacherCanAccess(req, courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });

    res.json({
      success: true,
      data: matrix,
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/gradebook/export-csv (Export holistic assessment matrix)
gradebookRouter.get('/export-csv', requireRoles(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']), async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const courseId = req.query.courseId as string | undefined;

    if (!courseId) {
      return res.status(400).json({ success: false, error: 'COURSE_ID_REQUIRED' });
    }

    const matrix = db.getGradebookMatrix(courseId, orgId);
    if (!matrix) {
      return res.status(404).json({ success: false, error: 'COURSE_NOT_FOUND' });
    }

    if (!memoryTeacherCanAccess(req, courseId)) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const headers = [
      'اسم الطالب (Student Name)',
      'الرقم الأكاديمي (Student ID)',
      ...matrix.assessments.map((a) => `${a.title} [${a.category}] (Max: ${a.maxScore})`),
      'المجموع المكتسب (Total Earned)',
      'المجموع الكلي (Total Max)',
      'النسبة المئوية (%)',
      'التقدير (Letter Grade)',
    ];

    const rows = [headers.join(',')];

    matrix.students.forEach((std) => {
      const scores = matrix.assessments.map((a) => {
        const item = std.scores[a.id];
        return item?.score !== undefined ? String(item.score) : 'N/A';
      });

      rows.push(
        [
          `"${std.studentName}"`,
          std.studentIdNumber || '',
          ...scores,
          std.totalEarned,
          std.totalMax,
          `${std.percentage}%`,
          std.letterGrade,
        ].join(',')
      );
    });

    const csvContent = rows.join('\n');
    res.json({ success: true, csv: csvContent, fileName: `gradebook_${matrix.course.title}.csv` });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/gradebook/student/:studentId/performance (Holistic student performance summary)
gradebookRouter.get('/student/:studentId/performance', async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    const targetStudentId = req.params.studentId;

    // RBAC & Tenant Privacy Scoping
    const role = organizationRoleOf(req);
    if (role === 'STUDENT' && req.user!.id !== targetStudentId) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بالاطلاع على أداء طالب آخر' });
    }

    if (role === 'PARENT') {
      if (!(await isParentLinkedToStudent(orgId, req.user!.id, targetStudentId, req.user!.id))) {
        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'غير مصرح بالاطلاع على أداء هذا الطالب' });
      }
    }

    const performance = await memoryPerformance(req, targetStudentId);
    if (performance === undefined) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
    if (performance === false) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    res.json({ success: true, data: performance });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});

// GET /api/v1/gradebook/my-grades (Direct student view for current student)
gradebookRouter.get('/my-grades', async (req: PlatformRequest, res: express.Response) => {
  try {
    const orgId = req.organization!.id;
    let targetStudentId = req.user!.id;

    if (req.user!.role === 'PARENT') {
      const requestedId = typeof req.query.studentId === 'string' ? req.query.studentId : '';
      if (requestedId) {
        if (requestedId === req.user!.id) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
        targetStudentId = requestedId;
      } else {
        const links = await listParentStudentLinks(orgId, { parentId: req.user!.id }, req.user!.id);
        if (!links.length) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
        targetStudentId = links[0].studentId;
      }
    } else if (req.user!.role !== 'STUDENT' && req.query.studentId) {
      targetStudentId = req.query.studentId as string;
    }

    const studentUser = (await identity.getUserById(targetStudentId, orgId));
    const performance = await memoryPerformance(req, targetStudentId);
    if (performance === undefined) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
    if (performance === false) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    res.json({
      success: true,
      data: {
        ...performance,
        student: studentUser
          ? {
              id: studentUser.id,
              fullName: studentUser.fullName,
              email: studentUser.email,
              role: studentUser.role,
              studentIdNumber: studentUser.studentIdNumber,
            }
          : { id: targetStudentId, fullName: performance.studentName },
      },
    });
  } catch {
    res.status(500).json({ success: false, error: 'SERVER_ERROR' });
  }
});
