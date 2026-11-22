import express from 'express';
import { requireAuth, type PlatformRequest } from '../auth.ts';
import { personalLearningRepository, validateLearningSubmission } from '../learning/personalLearningRepository.ts';
import type { PersonalLearningSubmission } from '../learning/personalLearningTypes.ts';

export const personalLearningRouter = express.Router();
const statuses: Record<string, number> = { FORBIDDEN: 403, INVALID_SUBMISSION: 400, CONTENT_NOT_FOUND: 404, ACTIVITY_NOT_FOUND: 404, EVENT_CONFLICT: 409, PERSISTENCE_UNAVAILABLE: 503 };
const actor = (req: PlatformRequest): string => {
  if (req.activeContext?.type !== 'PERSONAL') throw new Error('FORBIDDEN');
  if (req.organization) throw new Error('FORBIDDEN');
  if (!req.user) throw new Error('FORBIDDEN');
  return req.user.id;
};
const submissionFields = (data: Record<string, unknown>): PersonalLearningSubmission => {
  if (typeof data.eventId !== 'string') throw new Error('INVALID_SUBMISSION');
  if (typeof data.answerId !== 'string') throw new Error('INVALID_SUBMISSION');
  const value = { eventId: data.eventId, answerId: data.answerId };
  validateLearningSubmission(value);
  return value;
};
const submission = (body: unknown): PersonalLearningSubmission => {
  if (!body || typeof body !== 'object') throw new Error('INVALID_SUBMISSION');
  const data = body as Record<string, unknown>;
  if (Object.keys(data).some(key => !['eventId','answerId'].includes(key))) throw new Error('INVALID_SUBMISSION');
  return submissionFields(data);
};
const failure = (res: express.Response, error: unknown): express.Response => {
  const message = error instanceof Error ? error.message : '';
  const status = statuses[message] ?? 500;
  return res.status(status).json({ success: false, error: status === 500 ? 'SERVER_ERROR' : message });
};
personalLearningRouter.get('/:versionId', requireAuth, async (req: PlatformRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { return res.json({ success: true, data: await personalLearningRepository.get(actor(req), req.params.versionId) }); }
  catch (error) { return failure(res, error); }
});
personalLearningRouter.post('/:versionId', requireAuth, async (req: PlatformRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const accountId = actor(req);
    return res.json({ success: true, data: await personalLearningRepository.submit(accountId, req.params.versionId, submission(req.body)) });
  } catch (error) { return failure(res, error); }
});
