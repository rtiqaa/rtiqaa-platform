import type { AIFeatureType, UserRole } from '../types.ts';

const LEARNER_FEATURES = new Set<AIFeatureType>([
  'chat',
  'student_tutor',
  'lesson_summary',
  'content_explainer',
  'learning_recommendations',
]);

const PARENT_FEATURES = new Set<AIFeatureType>([
  'chat',
  'parent_assistant',
]);

const EDUCATOR_FEATURES = new Set<AIFeatureType>([
  'chat',
  'teacher_assistant',
  'parent_assistant',
  'lesson_summary',
  'question_generator',
  'content_explainer',
  'feedback_generator',
  'learning_recommendations',
  'lesson_planner',
  'quiz_generator',
  'diagnostic_intervention',
]);

export function isAIFeatureAuthorized(role: UserRole, feature: AIFeatureType): boolean {
  switch (role) {
    case 'STUDENT':
      return LEARNER_FEATURES.has(feature);
    case 'PARENT':
      return PARENT_FEATURES.has(feature);
    case 'TEACHER':
    case 'ORG_ADMIN':
    case 'SUPER_ADMIN':
      return EDUCATOR_FEATURES.has(feature);
    default:
      return false;
  }
}

export function assertAIFeatureAuthorized(role: UserRole, feature: AIFeatureType): void {
  if (isAIFeatureAuthorized(role, feature)) return;

  const error = new Error('AI_FEATURE_FORBIDDEN') as Error & { statusCode: number };
  error.statusCode = 403;
  throw error;
}
