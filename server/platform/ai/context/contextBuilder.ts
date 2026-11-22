import { academicPersistence } from '../../academicPersistence.ts';
import { lessonPersistence } from '../../lessonPersistence.ts';
import { getPostgresPool } from '../../../../src/db/postgres.ts';
import type { User, Organization, Course, Lesson, AIFeatureType } from '../../types.ts';
import { AIPromptTemplates } from '../prompts/templates.ts';
import type { PromptTemplateOptions } from '../prompts/templates.ts';

export interface BuiltAIContext {
  systemInstruction: string;
  course?: Course;
  lesson?: Lesson;
  formattedContextText: string;
}

function denied(code: string): never {
  throw Object.assign(new Error(code), { statusCode: 403 });
}

// Match the current course/lesson read policy. Teacher assignments (including
// academic-year matching) are resolved by the existing persistence layer.
async function canReadCourse(user: User, organizationId: string, course: Course): Promise<boolean> {
  if (course.organizationId !== organizationId) return false;
  if (user.role === 'STUDENT') return Boolean(user.classroomId) && course.classroomId === user.classroomId;
  if (user.role === 'TEACHER') return academicPersistence.isTeacherAssignedToCourse(organizationId, user.id, course.id);
  return user.role === 'ORG_ADMIN' || user.role === 'SUPER_ADMIN';
}

export class AIContextBuilder {
  public static async buildContext(params: {
    user: User;
    organization: Organization;
    feature: AIFeatureType;
    courseId?: string;
    lessonId?: string;
    customTopic?: string;
    questionCount?: number;
    difficulty?: 'beginner' | 'intermediate' | 'advanced';
  }): Promise<BuiltAIContext> {
    const { user, organization, feature, courseId, lessonId, customTopic, questionCount, difficulty } = params;

    // These are server-resolved auth objects, not client-supplied role/tenant
    // fields. requireAuth already resolves current active membership context.
    if (!user.isActive || !organization.isActive || user.organizationId !== organization.id ||
        user.role === 'GUEST' || user.role === 'PENDING') denied('ACADEMIC_CONTEXT_ACCESS_DENIED');

    // The persistence adapters intentionally support unconfigured dev/test
    // memory. A configured or production database must never silently use it.
    const requiresPostgres = process.env.NODE_ENV === 'production' || Boolean(
      process.env.DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE),
    );
    if (requiresPostgres && !getPostgresPool()) {
      throw Object.assign(new Error('AI_ACADEMIC_STORAGE_UNAVAILABLE'), { statusCode: 503 });
    }

    // Parents retain general support chat; lesson read policy grants them no
    // course/lesson access. Do not infer access from a child's data or grades.
    if ((courseId || lessonId) && user.role === 'PARENT') denied('ACADEMIC_CONTEXT_ACCESS_DENIED');

    let targetCourse: Course | undefined;
    let targetLesson: Lesson | undefined;
    let subjectName: string | undefined;
    let gradeLevelName: string | undefined;

    // 1. Load the tenant-scoped durable course and enforce current read access.
    if (courseId) {
      const course = await academicPersistence.getCourseById(courseId, organization.id);
      if (!course || !await canReadCourse(user, organization.id, course)) denied('COURSE_NOT_FOUND_OR_ACCESS_DENIED');
      targetCourse = course;
      subjectName = course.subjectName;
    }

    // 2. Load a lesson separately; course summaries do not contain lessons.
    if (lessonId) {
      const lesson = await lessonPersistence.getById(lessonId, organization.id);
      if (!lesson || lesson.organizationId !== organization.id ||
          (courseId && lesson.courseId !== courseId) ||
          (user.role === 'STUDENT' && !lesson.isPublished)) denied('LESSON_NOT_FOUND_OR_ACCESS_DENIED');
      const course = targetCourse || await academicPersistence.getCourseById(lesson.courseId, organization.id);
      if (!course || !await canReadCourse(user, organization.id, course)) denied('COURSE_NOT_FOUND_OR_ACCESS_DENIED');
      targetCourse = course;
      subjectName = course.subjectName;
      targetLesson = lesson;
    }

    // 3. Resolve student classroom & grade level if available
    if (user.role === 'STUDENT' && user.classroomId) {
      const classroom = await academicPersistence.getClassroomById(user.classroomId, organization.id);
      if (classroom?.organizationId === organization.id) {
        const gradeLevel = await academicPersistence.getGradeLevelById(classroom.gradeLevelId, organization.id);
        if (gradeLevel?.organizationId === organization.id) {
          gradeLevelName = `${gradeLevel.name} (${classroom.name})`;
        }
      }
    }

    // 4. Generate scoped system instruction
    const promptOptions: PromptTemplateOptions = {
      userRole: user.role,
      userName: user.fullName,
      orgName: organization.name,
      courseTitle: targetCourse?.title,
      lessonTitle: targetLesson?.title,
      subjectName: subjectName,
      gradeLevel: gradeLevelName,
      topic: customTopic || targetLesson?.title || targetCourse?.title,
      questionCount,
      difficulty,
    };

    const systemInstruction = AIPromptTemplates.getSystemInstruction(feature, promptOptions);

    // 5. Build structured context text
    let formattedContextText = `[سياق الجلسة الأكاديمية: المؤسسة: ${organization.name} | المستخدم: ${user.fullName} (${user.role})]`;
    if (targetCourse) {
      formattedContextText += `\n[المقرر: ${targetCourse.title}]`;
    }
    if (targetLesson) {
      // Strip HTML tags for clean AI prompt injection
      const cleanContent = targetLesson.contentHtml.replace(/<[^>]*>?/gm, ' ').substring(0, 4000);
      formattedContextText += `\n[عنوان الدرس: ${targetLesson.title}]\n[محتوى الدرس: ${cleanContent}]`;
    }

    return {
      systemInstruction,
      course: targetCourse,
      lesson: targetLesson,
      formattedContextText,
    };
  }
}
