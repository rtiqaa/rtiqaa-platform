export interface LearningOption { id: string; text: string }
export interface PublicLearningActivity { prompt: string; options: LearningOption[] }
export interface LearningActivityDefinition extends PublicLearningActivity {
  correctAnswerId: string;
  feedback: string;
}
export interface PersonalLearningAttempt {
  eventId: string;
  answerId: string;
  correct: boolean;
  feedback: string;
  submittedAt: string;
}
export interface PersonalLearningProgress {
  versionId: string;
  attempts: number;
  completed: boolean;
  completedAt: string | null;
  lastAttempt: PersonalLearningAttempt;
}
export interface PersonalLearningState {
  activity: PublicLearningActivity | null;
  progress: PersonalLearningProgress | null;
}
export interface PersonalLearningSubmission { eventId: string; answerId: string }
export interface PersonalLearningResult extends PersonalLearningState {
  attempt: PersonalLearningAttempt;
  duplicate: boolean;
}
export interface PublishedLearningSnapshot { activity: LearningActivityDefinition | null }
