import { platformApi } from './api';
import type { PersonalLearningState, PersonalLearningResult, PersonalLearningSubmission } from '../../../server/platform/learning/personalLearningTypes';
export type { PersonalLearningState, PersonalLearningResult, PersonalLearningSubmission };

export class PersonalLearningError extends Error {
  constructor(public readonly status: number) { super('PRACTICE_REQUEST_FAILED'); }
}

const requestOptions = (token: string, signal?: AbortSignal, submission?: PersonalLearningSubmission): RequestInit => {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (submission) headers['Content-Type'] = 'application/json';
  return {
    method: submission ? 'POST' : 'GET', headers, credentials: 'omit', cache: 'no-store', signal,
    body: submission ? JSON.stringify(submission) : undefined,
  };
};
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
const texts = (value: Record<string, unknown>, fields: string[]) => fields.every(field => typeof value[field] === 'string');
const validActivity = (value: unknown): boolean => {
  if (value === null) return true;
  if (!object(value) || !texts(value, ['prompt'])) return false;
  if (!Array.isArray(value.options)) return false;
  return value.options.every(option => object(option) && texts(option, ['id', 'text']));
};
const validAttempt = (value: unknown): boolean => {
  if (!object(value)) return false;
  return texts(value, ['eventId', 'answerId', 'feedback', 'submittedAt']) && typeof value.correct === 'boolean';
};
const validProgressDetails = (value: Record<string, unknown>): boolean => {
  if (!Number.isSafeInteger(value.attempts) || Number(value.attempts) < 1) return false;
  if (value.completedAt !== null && typeof value.completedAt !== 'string') return false;
  return validAttempt(value.lastAttempt);
};
const validProgress = (value: unknown): boolean => {
  if (value === null) return true;
  if (!object(value)) return false;
  if (!texts(value, ['versionId']) || typeof value.completed !== 'boolean') return false;
  return validProgressDetails(value);
};
const hasResult = (value: unknown): boolean => object(value) && validAttempt(value.attempt) && typeof value.duplicate === 'boolean';
const validData = (value: unknown): boolean => {
  if (!object(value)) return false;
  if (!validActivity(value.activity)) return false;
  if (!validProgress(value.progress)) return false;
  return !('attempt' in value) || hasResult(value);
};
const validateData = (value: unknown, requireAttempt: boolean): void => {
  if (!validData(value)) throw new PersonalLearningError(502);
  if (requireAttempt && !hasResult(value)) throw new PersonalLearningError(502);
};
const unwrap = <T,>(response: Response, envelope: {success?: boolean; data?: T}, requireAttempt: boolean): T => {
  if (!response.ok || envelope.success !== true) throw new PersonalLearningError(response.status);
  validateData(envelope.data, requireAttempt);
  return envelope.data as T;
};
const request = async <T,>(versionId: string, signal?: AbortSignal, submission?: PersonalLearningSubmission): Promise<T> => {
  const generation = platformApi.getSessionGeneration();
  const token = platformApi.getToken();
  if (!token) throw new PersonalLearningError(401);
  const response = await fetch(`/api/v1/learning/progress/${encodeURIComponent(versionId)}`, requestOptions(token, signal, submission));
  const envelope: { success?: boolean; data?: T } = await response.json().catch(() => ({}));
  if (!platformApi.isCurrentSession(generation)) throw new Error('SESSION_CHANGED');
  return unwrap(response, envelope, Boolean(submission));
};

export const personalLearningClient = {
  get: (versionId: string, signal?: AbortSignal) => request<PersonalLearningState>(versionId, signal),
  submit: (versionId: string, submission: PersonalLearningSubmission, signal?: AbortSignal) =>
    request<PersonalLearningResult>(versionId, signal, submission),
};
