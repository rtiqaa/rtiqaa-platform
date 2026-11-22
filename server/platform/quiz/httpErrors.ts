import { QuizError } from './types.ts';
import { GradebookPersistenceError } from '../gradebookPersistence.ts';

const QUIZ_ERROR_MESSAGES: Record<string, string> = {
  FORBIDDEN: 'غير مصرح لك بتنفيذ هذه العملية على الاختبار الإلكتروني.',
  QUIZ_SCHEMA_NOT_READY: 'مخطط قاعدة بيانات الاختبارات الإلكترونية غير مهيأ حالياً.',
  QUIZ_AUTHORING_DISABLED: 'ميزة تأليف ونشر الاختبارات الإلكترونية غير مفعلة حالياً.',
  QUIZ_START_DISABLED: 'بدء محاولات الاختبارات الإلكترونية الجديدة متوقف حالياً.',
  QUIZ_ASSESSMENT_NOT_FOUND: 'لم يتم العثور على التقييم أو الاختبار المطلوب.',
  QUIZ_NOT_PUBLISHED: 'الاختبار غير منشور للطلاب بعد.',
  QUIZ_ARCHIVED: 'هذا الاختبار مؤرشف ولا يقبل عمليات جديدة.',
  QUIZ_PARENT_NOT_DRAFT: 'لا يمكن تعديل أسئلة الاختبار إلا عندما يكون التقييم في حالة مسودة (DRAFT).',
  QUIZ_PUBLISHED_IMMUTABLE: 'تم نشر هذا الاختبار وتجميد أسئلته ولا يمكن تعديلها.',
  QUIZ_CHANGED: 'تعارض في الإصدار: تم تحديث بيانات الاختبار أو المحاولة من جلسة أخرى. يرجى إعادة التحميل.',
  QUIZ_DRAFT_NOT_FOUND: 'لم يتم حفظ مسودة الأسئلة بعد. يرجى حفظ المسودة أولاً قبل النشر.',
  INVALID_QUIZ_QUESTIONS: 'بيانات الأسئلة غير صالحة أو أن مجموع درجات الأسئلة لا يطابق الدرجة العظمى للتقييم.',
  INVALID_QUIZ_DEADLINE: 'الموعد النهائي للاختبار غير صالح أو قد انتهى بالفعل.',
  INVALID_QUIZ_ANSWERS: 'إجابات الأسئلة المدخلة غير صالحة.',
  INVALID_QUIZ_REVIEW: 'درجات المراجعة المدخلة غير صالحة أو تتجاوز درجة السؤال.',
  INVALID_QUIZ_CURSOR: 'مؤشر تصفح القائمة غير صالح.',
  QUIZ_MANUAL_GRADES_EXIST: 'لا يمكن تحويل التقييم إلى اختبار إلكتروني لوجود درجات يدوية مرصودة مسبقاً.',
  QUIZ_MANAGED_ASSESSMENT: 'هذا التقييم مرتبط باختبار إلكتروني ولا يمكن تعديل درجاته أو إعداداته المجمدة يدوياً.',
  QUIZ_PUBLISH_REQUIRED: 'يجب نشر الاختبار من شاشة تأليف الأسئلة أولاً قبل فتحه.',
  QUIZ_REVIEW_PENDING: 'توجد محاولات طلابية قيد الإجراء أو بانتظار المراجعة؛ لا يمكن إغلاق أو أرشفة الاختبار الآن.',
  QUIZ_RECORD_RETAINED: 'لا يمكن حذف التقييم لوجود سجل اختبار إلكتروني أو محاولات مرتبطة به.',
  QUIZ_ATTEMPT_NOT_FOUND: 'لم يتم العثور على محاولة الاختبار المطلوبة.',
  QUIZ_ATTEMPT_NOT_EDITABLE: 'هذه المحاولة تم تسليمها مسبقاً ولا تقبل تعديل الإجابات.',
  QUIZ_ATTEMPT_NOT_REVIEWABLE: 'هذه المحاولة ليست في حالة مراجعة يدوية.',
  QUIZ_ALREADY_GRADED: 'تم رصد واعتماد نتيجة هذه المحاولة مسبقاً.',
  QUIZ_CLOSED: 'الاختبار مغلق حالياً ولا يقبل بدء أو تسليم محاولات.',
  QUIZ_DEADLINE_PASSED: 'انتهى الموعد النهائي المحدد لتسليم هذا الاختبار.',
  QUIZ_FROZEN: 'تم تجميد محتوى وإعدادات الاختبار بعد نشره.',
  QUESTION_BANK_ITEM_NOT_FOUND: 'لم يتم العثور على سؤال بنك الأسئلة المطلوب.',
  QUESTION_BANK_ITEM_ARCHIVED: 'هذا السؤال مؤرشف ولا يمكن تعديله أو استخدامه في اختبار جديد.',
  QUESTION_BANK_CHANGED: 'تعارض في الإصدار: تم تعديل سؤال بنك الأسئلة من جلسة أخرى. أعد تحميل البيانات قبل الحفظ.',
};

export function toQuizHttpError(error: unknown): { status: number; body: object } | undefined {
  if (error instanceof QuizError) {
    const message = QUIZ_ERROR_MESSAGES[error.code] || 'تعذر تنفيذ طلب الاختبار. أعد تحميل البيانات وتحقق من الصلاحيات.';
    return {
      status: error.httpStatus,
      body: { success: false, error: error.code, message },
    };
  }
  if (error instanceof GradebookPersistenceError) {
    const message = error.code === 'ASSESSMENT_HAS_GRADES'
      ? 'لا يمكن حذف التقييم أو تغيير نطاقه أو درجته القصوى بعد رصد درجاته.'
      : 'تعذر تنفيذ طلب الاختبار.';
    return {
      status: error.httpStatus,
      body: { success: false, error: error.code, message },
    };
  }
  const pg = error as { code?: string; constraint?: string } | undefined;
  if (pg?.code === '23503' && (pg.constraint?.startsWith('fk_quiz_') || pg.constraint === 'fk_grade_quiz_attempt')) {
    return { status: 409, body: { success: false, error: 'QUIZ_RECORD_RETAINED', message: QUIZ_ERROR_MESSAGES.QUIZ_RECORD_RETAINED } };
  }
  if (pg?.code === '40P01') return { status: 409, body: { success: false, error: 'QUIZ_CHANGED', message: QUIZ_ERROR_MESSAGES.QUIZ_CHANGED } };
  return undefined;
}
