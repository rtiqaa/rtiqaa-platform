import type { LearningActivityDefinition, LearningOption, PublicLearningActivity } from './personalLearningTypes.ts';

const invalid = (): never => { throw new Error('INVALID_LEARNING_ACTIVITY'); };
const objectValue = (value: unknown): Record<string, unknown> => {
  if (value === null) return invalid();
  if (typeof value !== 'object') return invalid();
  if (Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
};
const textValue = (value: unknown, maximum: number): string => {
  if (typeof value !== 'string') return invalid();
  const text = value.trim();
  if (!text) return invalid();
  if ([...text].length > maximum) return invalid();
  return text;
};
const optionId = (value: unknown): string => {
  const id = textValue(value, 64);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return invalid();
  return id;
};
const parseOption = (value: unknown): LearningOption => {
  const option = objectValue(value);
  return { id: optionId(option.id), text: textValue(option.text, 500) };
};
const parseOptions = (value: unknown): LearningOption[] => {
  if (!Array.isArray(value)) return invalid();
  if (value.length < 2) return invalid();
  if (value.length > 5) return invalid();
  const options = value.map(parseOption);
  if (new Set(options.map(option => option.id)).size !== options.length) return invalid();
  return options;
};

export const parseLearningActivity = (value: unknown): LearningActivityDefinition | undefined => {
  if (value === undefined) return undefined;
  const activity = objectValue(value);
  const options = parseOptions(activity.options);
  const correctAnswerId = optionId(activity.correctAnswerId);
  if (!options.some(option => option.id === correctAnswerId)) return invalid();
  return { prompt: textValue(activity.prompt, 500), options, correctAnswerId, feedback: textValue(activity.feedback, 1000) };
};

export const projectLearningActivity = (activity: LearningActivityDefinition): PublicLearningActivity => ({
  prompt: activity.prompt, options: activity.options.map(option => ({ ...option })),
});

export const publicLearningMetadata = (metadata?: Record<string, unknown>): Record<string, unknown> | undefined => {
  if (metadata === undefined) return undefined;
  return Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== 'personalLearningActivity'));
};
