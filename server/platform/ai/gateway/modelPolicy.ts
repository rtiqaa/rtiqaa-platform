import type { AIFeatureType } from '../../types.ts';
import type { AIModelProfile } from './modelRouter.ts';

const FEATURE_MODEL_PROFILES: Record<AIFeatureType, AIModelProfile> = {
  chat: 'BALANCED',
  teacher_assistant: 'REASONING',
  lesson_summary: 'FAST',
  question_generator: 'REASONING',
  student_tutor: 'BALANCED',
  content_explainer: 'BALANCED',
  parent_assistant: 'BALANCED',
  feedback_generator: 'BALANCED',
  learning_recommendations: 'REASONING',
  lesson_planner: 'REASONING',
  quiz_generator: 'REASONING',
  diagnostic_intervention: 'REASONING',
};

/** Product features choose a capability profile, never a vendor/model name. */
export function profileForAIFeature(feature: AIFeatureType): AIModelProfile {
  return FEATURE_MODEL_PROFILES[feature];
}
