import { identity } from '../identity/index.ts';
import * as sis from '../studentPersistence.ts';
import express from 'express';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import type { PlatformRequest } from '../auth.ts';
import { organizationRoleOf, requireAuth, requireRoles, requireOrg } from '../auth.ts';
import { academicPersistence } from '../academicPersistence.ts';
import { db } from '../db.ts';
import { GradebookPersistenceError, gradebookPersistence } from '../gradebookPersistence.ts';
import { AIService } from '../ai/aiService.ts';
import { createAIConversationRepository } from '../ai/conversationPersistence.ts';
import { RAGService } from '../ai/rag/ragService.ts';
import { isParentLinkedToStudent } from '../parentLinkPersistence.ts';

export const aiRouter = express.Router();
const conversationRepository = createAIConversationRepository();

// Require platform authentication for all AI endpoints
aiRouter.use(requireAuth, requireOrg);

/**
 * POST /api/v1/ai/chat
 * Multi-turn conversational AI assistant with course/lesson context
 */
aiRouter.post('/chat', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { prompt, conversationId, courseId, lessonId, feature } = req.body;

    if (!prompt || typeof prompt !== 'string' || prompt.trim() === '') {
      return res.status(400).json({
        success: false,
        error: 'INVALID_PROMPT',
        message: 'Prompt is required.',
      });
    }

    const targetFeature = feature || (req.user!.role === 'STUDENT' ? 'student_tutor' : 'chat');

    const result = await AIService.execute({
      user: req.user!,
      organization: req.organization!,
      feature: targetFeature,
      prompt,
      conversationId,
      courseId,
      lessonId,
      includeRAG: true,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      error: err.message || 'AI_EXECUTION_ERROR',
    });
  }
});

/**
 * POST /api/v1/ai/teacher-assistant
 * Pedagogical assistance, lesson planning, rubrics (Teachers & Admins only)
 */
aiRouter.post(
  '/teacher-assistant',
  requireRoles(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { prompt, courseId, lessonId, topic } = req.body;

      if (!prompt || typeof prompt !== 'string' || prompt.trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'INVALID_PROMPT',
          message: 'Prompt or instructions required for teacher assistant.',
        });
      }

      const result = await AIService.execute({
        user: req.user!,
        organization: req.organization!,
        feature: 'teacher_assistant',
        prompt,
        courseId,
        lessonId,
        customTopic: topic,
      });

      res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        success: false,
        error: err.message || 'TEACHER_ASSISTANT_ERROR',
      });
    }
  }
);

/**
 * POST /api/v1/ai/summarize
 * Educational lesson and text summarization
 */
aiRouter.post('/summarize', async (req: PlatformRequest, res: express.Response) => {
  try {
    const { content, lessonId, courseId } = req.body;

    if (!content && !lessonId) {
      return res.status(400).json({
        success: false,
        error: 'CONTENT_OR_LESSON_REQUIRED',
        message: 'Provide text content or a lessonId to summarize.',
      });
    }

    const prompt = content ? `يرجى تلخيص هذا المحتوى التعليمي بدقة:\n\n${content}` : 'يرجى تلخيص محتوى هذا الدرس المحدد بدقة واستخراج المفاهيم الأساسية.';

    const result = await AIService.execute({
      user: req.user!,
      organization: req.organization!,
      feature: 'lesson_summary',
      prompt,
      lessonId,
      courseId,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      error: err.message || 'SUMMARIZATION_ERROR',
    });
  }
});

/**
 * POST /api/v1/ai/generate-questions
 * Assessment & Question Generator (Teachers & Admins only)
 */
aiRouter.post(
  '/generate-questions',
  requireRoles(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { topic, courseId, lessonId, questionCount, difficulty } = req.body;

      if (!topic && !lessonId && !courseId) {
        return res.status(400).json({
          success: false,
          error: 'TOPIC_REQUIRED',
          message: 'Topic, courseId, or lessonId is required to generate questions.',
        });
      }

      const prompt = `أنشئ أسئلة اختبار تقييمية معيارية حول: ${topic || 'محتوى الدرس'}.`;

      const result = await AIService.execute({
        user: req.user!,
        organization: req.organization!,
        feature: 'question_generator',
        prompt,
        courseId,
        lessonId,
        customTopic: topic,
        questionCount: questionCount || 5,
        difficulty: difficulty || 'intermediate',
      });

      // Parse JSON if returned
      let parsedQuestions = null;
      try {
        parsedQuestions = JSON.parse(result.text);
      } catch {
        parsedQuestions = { rawText: result.text };
      }

      res.json({
        success: true,
        data: {
          ...result,
          questions: parsedQuestions,
        },
      });
    } catch (err: any) {
      const statusCode = err.statusCode || 500;
      res.status(statusCode).json({
        success: false,
        error: err.message || 'QUESTION_GENERATION_ERROR',
      });
    }
  }
);

/**
 * GET /api/v1/ai/usage
 * Usage metrics & token limits
 */
aiRouter.get('/usage', async (req: PlatformRequest, res: express.Response) => {
  try {
    const summary = db.getAIUsageSummary(req.organization!.id);
    const userRecords = db.getAIUsage(req.organization!.id, req.user!.id);

    res.json({
      success: true,
      data: {
        summary,
        recentUserRequests: userRecords.slice(0, 20),
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err.message || 'USAGE_QUERY_ERROR',
    });
  }
});

/**
 * GET /api/v1/ai/conversations
 * Get user's conversation history
 */
aiRouter.get('/conversations', async (req: PlatformRequest, res: express.Response) => {
  try {
    const scope = { organizationId: req.organization!.id, userId: req.user!.id };
    const conversations = await conversationRepository.listConversations(scope);
    res.json({
      success: true,
      data: conversations,
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err.message || 'CONVERSATIONS_FETCH_ERROR',
    });
  }
});

/**
 * GET /api/v1/ai/conversations/:id
 * Get specific conversation messages
 */
aiRouter.get('/conversations/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const scope = { organizationId: req.organization!.id, userId: req.user!.id };
    const conversation = await conversationRepository.getConversationById(scope, req.params.id);
    if (!conversation) {
      return res.status(404).json({
        success: false,
        error: 'CONVERSATION_NOT_FOUND',
      });
    }

    const messages = await conversationRepository.listMessages(scope, req.params.id);
    res.json({
      success: true,
      data: {
        conversation,
        messages,
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err.message || 'CONVERSATION_FETCH_ERROR',
    });
  }
});

/**
 * DELETE /api/v1/ai/conversations/:id
 * Delete a conversation
 */
aiRouter.delete('/conversations/:id', async (req: PlatformRequest, res: express.Response) => {
  try {
    const scope = { organizationId: req.organization!.id, userId: req.user!.id };
    const deleted = await conversationRepository.deleteConversation(scope, req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        error: 'CONVERSATION_NOT_FOUND',
      });
    }

    res.json({
      success: true,
      message: 'Conversation deleted successfully.',
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err.message || 'DELETE_ERROR',
    });
  }
});

/**
 * POST /api/v1/ai/index-document
 * RAG Document Indexing (Teachers and Admins only)
 */
aiRouter.post(
  '/index-document',
  requireRoles(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { documentId, title, content, metadata } = req.body;

      if (!documentId || !title || !content) {
        return res.status(400).json({
          success: false,
          error: 'MISSING_FIELDS',
          message: 'documentId, title, and content are required.',
        });
      }

      const chunks = await RAGService.indexDocument({
        organizationId: req.organization!.id,
        documentId,
        title,
        content,
        metadata,
      });

      res.json({
        success: true,
        data: {
          chunksCount: chunks.length,
          chunks,
        },
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err.message || 'INDEXING_ERROR',
      });
    }
  }
);

async function isTeacherAllowedForStudent(
  orgId: string,
  teacherId: string,
  studentId: string,
  studentClassroomId?: string,
): Promise<boolean> {
  const scope = await academicPersistence.getTeacherAcademicScope(orgId, teacherId);
  const enrollments = await identity.transaction(
    async (client) =>
      client
        ? sis.getStudentEnrollments(client, orgId, { studentId })
        : db.getStudentEnrollments(orgId, { studentId }),
    orgId,
    teacherId,
  );
  const activeEnrollments = enrollments.filter((e) => e.status === 'ACTIVE');
  return (
    activeEnrollments.some((e) => scope.classroomIds.includes(e.classroomId)) ||
    (studentClassroomId ? scope.classroomIds.includes(studentClassroomId) : false)
  );
}

async function resolveStudentPerformanceForAI(
  req: PlatformRequest,
  student: { id: string; fullName: string; classroomId?: string },
) {
  const orgId = req.organization!.id;
  const role = organizationRoleOf(req) ?? req.user!.role;

  if (getPostgresPool()) {
    try {
      return {
        allowed: true as const,
        perf: await gradebookPersistence.getStudentPerformance(student.id, orgId, {
          id: req.user!.id,
          email: req.user!.email,
          role,
        }),
      };
    } catch (error) {
      if (error instanceof GradebookPersistenceError) {
        if (error.code === 'FORBIDDEN') {
          return { allowed: false as const, status: 403, error: 'ACCESS_DENIED' };
        }
        if (error.code === 'STUDENT_NOT_FOUND') {
          if (
            role === 'TEACHER' &&
            !(await isTeacherAllowedForStudent(orgId, req.user!.id, student.id, student.classroomId))
          ) {
            return { allowed: false as const, status: 403, error: 'ACCESS_DENIED' };
          }
          return {
            allowed: true as const,
            perf: {
              studentId: student.id,
              studentName: student.fullName,
              enrolledCoursesCount: 0,
              totalAssessmentsCount: 0,
              completedAssessmentsCount: 0,
              pendingAssessmentsCount: 0,
              overallGpaPercent: 0,
              letterGrade: 'N/A',
              courses: [],
            },
          };
        }
      }
      throw error;
    }
  }

  if (
    role === 'TEACHER' &&
    !(await isTeacherAllowedForStudent(orgId, req.user!.id, student.id, student.classroomId))
  ) {
    return { allowed: false as const, status: 403, error: 'ACCESS_DENIED' };
  }

  return {
    allowed: true as const,
    perf: db.getStudentAcademicPerformance(student.id, orgId),
  };
}

/**
 * POST /api/v1/ai/parent-advisor
 * Smart Parent Advisory & Progress Interpretation (Parents, Teachers, Admins)
 */
aiRouter.post(
  '/parent-advisor',
  requireRoles(['PARENT', 'TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { studentId, question, includePerformance } = req.body;

      if (!question || typeof question !== 'string' || question.trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'QUESTION_REQUIRED',
          message: 'Question or inquiry is required.',
        });
      }

      let extraContext = '';
      if (studentId) {
        if (typeof studentId !== 'string') {
          return res.status(400).json({
            success: false,
            error: 'INVALID_STUDENT_ID',
          });
        }

        // Validate that parent is actually linked to this student if role is PARENT
        if (organizationRoleOf(req) === 'PARENT') {
          if (!(await isParentLinkedToStudent(req.organization!.id, req.user!.id, studentId, req.user!.id))) {
            return res.status(403).json({
              success: false,
              error: 'ACCESS_DENIED',
              message: 'You are not linked to this student.',
            });
          }
        }

        const student = await identity.getUserById(studentId, req.organization!.id);
        if (!student || student.role !== 'STUDENT' || !student.isActive) {
          return res.status(404).json({
            success: false,
            error: 'STUDENT_NOT_FOUND',
          });
        }

        const resolved = await resolveStudentPerformanceForAI(req, student);
        if (!resolved.allowed) {
          return res.status(resolved.status).json({
            success: false,
            error: resolved.error,
          });
        }

        if (includePerformance !== false) {
          const perf = resolved.perf;
          const att = await academicPersistence.getAttendanceSummaryForStudent(studentId, req.organization!.id);
          const behavior = await identity.transaction(
            async (client) => client
              ? sis.getStudentBehaviorRecords(client, req.organization!.id, { studentId })
              : db.getStudentBehaviorRecords(req.organization!.id, { studentId }),
            req.organization!.id,
            req.user!.id,
          );

          extraContext = `بيانات أداء الطالب الحالي:\n- اسم الطالب: ${student.fullName}\n- المعدل العام: ${perf.overallGpaPercent}% (التقدير: ${perf.letterGrade})\n- نسبة الحضور: ${att.attendanceRate}%\n- عدد المواد المسجل بها: ${perf.enrolledCoursesCount}\n- نقاط السلوك التراكمية: ${behavior.reduce((s, b) => s + b.points, 0)}`;
        }
      }

      const fullPrompt = extraContext
        ? `[معلومات وسياق الطالب]:\n${extraContext}\n\n[استفسار ولي الأمر]:\n${question}`
        : question;

      const result = await AIService.execute({
        user: req.user!,
        organization: req.organization!,
        feature: 'parent_assistant',
        prompt: fullPrompt,
      });

      res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'PARENT_ADVISOR_ERROR',
      });
    }
  },
);

/**
 * POST /api/v1/ai/lesson-plan
 * Structured 5-Stage Lesson Planner (Teachers & Admins)
 */
aiRouter.post(
  '/lesson-plan',
  requireRoles(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { topic, courseId, gradeLevel, durationMinutes, learningObjectives } = req.body;

      if (!topic) {
        return res.status(400).json({
          success: false,
          error: 'TOPIC_REQUIRED',
          message: 'Lesson topic is required.',
        });
      }

      const prompt = `يرجى إعداد خطة درس نموذجية واحترافية حول موضوع: "${topic}".\n${
        gradeLevel ? `المرحلة الدراسية: ${gradeLevel}\n` : ''
      }${durationMinutes ? `مدة الحصة: ${durationMinutes} دقيقة\n` : ''}${
        learningObjectives ? `الأهداف المقترحة:\n${learningObjectives}` : ''
      }`;

      const result = await AIService.execute({
        user: req.user!,
        organization: req.organization!,
        feature: 'lesson_planner',
        prompt,
        courseId,
        customTopic: topic,
      });

      res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'LESSON_PLANNER_ERROR',
      });
    }
  }
);

/**
 * POST /api/v1/ai/assignment-feedback
 * Rubric-based Student Assignment Feedback Generator (Teachers & Admins)
 */
aiRouter.post(
  '/assignment-feedback',
  requireRoles(['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER']),
  async (req: PlatformRequest, res: express.Response) => {
    try {
      const { assignmentTitle, studentAnswer, score, maxScore, rubricCriteria } = req.body;

      if (!studentAnswer) {
        return res.status(400).json({
          success: false,
          error: 'ANSWER_REQUIRED',
          message: 'Student answer/submission is required to generate feedback.',
        });
      }

      const prompt = `صغ تغذية راجعة تربوية بناءة لعمل الطالب:\n- عنوان التكليف: ${
        assignmentTitle || 'واجب دراسي'
      }\n- إجابة الطالب:\n${studentAnswer}\n${
        score !== undefined && maxScore ? `- الدرجة المرصودة: ${score} من ${maxScore}\n` : ''
      }${rubricCriteria ? `- معايير التقييم:\n${rubricCriteria}` : ''}`;

      const result = await AIService.execute({
        user: req.user!,
        organization: req.organization!,
        feature: 'feedback_generator',
        prompt,
      });

      res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'FEEDBACK_GENERATION_ERROR',
      });
    }
  }
);

/**
 * POST /api/v1/ai/recommendations
 * Personalized Learning Path & Recommendations Engine
 */
aiRouter.post('/recommendations', async (req: PlatformRequest, res: express.Response) => {
  try {
    const role = organizationRoleOf(req);
    const targetStudentId = req.body.studentId || (role === 'STUDENT' ? req.user!.id : undefined);

    if (!targetStudentId) {
      return res.status(400).json({
        success: false,
        error: 'STUDENT_ID_REQUIRED',
        message: 'Student ID is required.',
      });
    }

    // Role checks
    if (role === 'STUDENT' && targetStudentId !== req.user!.id) {
      return res.status(403).json({ success: false, error: 'ACCESS_DENIED' });
    }
    if (role === 'PARENT') {
      if (!(await isParentLinkedToStudent(req.organization!.id, req.user!.id, targetStudentId, req.user!.id))) {
        return res.status(403).json({ success: false, error: 'ACCESS_DENIED' });
      }
    }

    if (typeof targetStudentId !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'INVALID_STUDENT_ID',
      });
    }

    const student = await identity.getUserById(targetStudentId, req.organization!.id);
    if (!student || student.role !== 'STUDENT' || !student.isActive) {
      return res.status(404).json({
        success: false,
        error: 'STUDENT_NOT_FOUND',
      });
    }

    const resolved = await resolveStudentPerformanceForAI(req, student);
    if (!resolved.allowed) {
      return res.status(resolved.status).json({
        success: false,
        error: resolved.error,
      });
    }

    const perf = resolved.perf;
    const att = await academicPersistence.getAttendanceSummaryForStudent(targetStudentId, req.organization!.id);

    const prompt = `حلل هذا السجل الأكاديمي وقدم توصيات مخصصة للطالب: ${student?.fullName || 'الطالب'}\n- المعدل العام: ${
      perf.overallGpaPercent
    }%\n- نسبة الحضور: ${att.attendanceRate}%\n- المواد والدرجات:\n${perf.courses
      .map((c) => `  * ${c.courseTitle}: ${c.percentage}% (${c.letterGrade})`)
      .join('\n')}`;

    const result = await AIService.execute({
      user: req.user!,
      organization: req.organization!,
      feature: 'learning_recommendations',
      prompt,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    res.status(err.statusCode || 500).json({
      success: false,
      error: err.message || 'RECOMMENDATIONS_ERROR',
    });
  }
});
