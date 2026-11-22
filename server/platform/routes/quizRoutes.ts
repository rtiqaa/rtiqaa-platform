import express from 'express';
import { requireAuth, type PlatformRequest } from '../auth.ts';
import { quizAuthoring } from '../quiz/authoring.ts';
import { quizAttempts } from '../quiz/attempts.ts';
import { quizReview } from '../quiz/review.ts';
import { questionBankStore } from '../quiz/questionBankStore.ts';
import { questionBankImport } from '../quiz/questionBankImport.ts';
import { getQuizSchemaState } from '../quiz/schema.ts';
import { toQuizHttpError } from '../quiz/httpErrors.ts';
import { withTenantClient } from '../../../src/db/postgres.ts';
import { QuizError, type QuizActor } from '../quiz/types.ts';
import type { QuizCapabilitiesDto } from '../../../shared/quizContracts.ts';

export const quizRouter = express.Router();

quizRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  next();
});
quizRouter.use(requireAuth);

const actorOf = (req: PlatformRequest): QuizActor => {
  if (!req.user) throw new QuizError('UNAUTHENTICATED', 401);
  return { id: req.user.id, email: req.user.email, role: req.user.role };
};
const orgOf = (req: PlatformRequest): string => {
  const orgId = req.organization?.id;
  if (!orgId) throw new QuizError('UNAUTHENTICATED', 401);
  return orgId;
};
const handleError = (res: express.Response, error: unknown) => {
  const mapped = toQuizHttpError(error);
  return mapped ? res.status(mapped.status).json(mapped.body)
    : res.status(500).json({ success: false, error: 'SERVER_ERROR', message: 'تعذر تنفيذ الطلب' });
};

quizRouter.get('/capabilities', async (req: PlatformRequest, res) => {
  try {
    const actor = actorOf(req); const orgId = orgOf(req);
    const schemaReady = await withTenantClient(orgId, async client => (await getQuizSchemaState(client)) === 'READY');
    const flag = process.env.ONLINE_ASSESSMENTS_ENABLED === 'true';
    const data: QuizCapabilitiesDto = {
      schemaReady,
      canAuthor: schemaReady && flag && ['ORG_ADMIN','TEACHER','SUPER_ADMIN'].includes(actor.role),
      canStart: schemaReady && flag && actor.role === 'STUDENT',
      canResume: schemaReady && actor.role === 'STUDENT',
    };
    return res.json({ success: true, data });
  } catch (error) { return handleError(res, error); }
});

// Staff-only reusable question bank. Answer keys never pass through student attempt serializers/routes.
quizRouter.get('/question-bank', async (req: PlatformRequest, res) => {
  try {
    const includeArchived = req.query.includeArchived === 'true';
    const data = await questionBankStore.list(orgOf(req), actorOf(req), includeArchived);
    return res.json({ success: true, data });
  } catch (error) { return handleError(res, error); }
});
quizRouter.post('/question-bank', async (req: PlatformRequest, res) => {
  try {
    const data = await questionBankStore.create(orgOf(req), actorOf(req), req.body);
    return res.status(201).json({ success: true, data });
  } catch (error) { return handleError(res, error); }
});
quizRouter.put('/question-bank/:itemId', async (req: PlatformRequest, res) => {
  try {
    const expectedRevision = req.body?.expectedRevision;
    const item = req.body?.item;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || !item) throw new QuizError('INVALID_QUIZ_INPUT', 400);
    const data = await questionBankStore.update(orgOf(req), actorOf(req), req.params.itemId, expectedRevision, item);
    return res.json({ success: true, data });
  } catch (error) { return handleError(res, error); }
});
quizRouter.post('/question-bank/:itemId/archive', async (req: PlatformRequest, res) => {
  try {
    const expectedRevision = req.body?.expectedRevision;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new QuizError('INVALID_QUIZ_INPUT', 400);
    const data = await questionBankStore.archive(orgOf(req), actorOf(req), req.params.itemId, expectedRevision);
    return res.json({ success: true, data });
  } catch (error) { return handleError(res, error); }
});
quizRouter.post('/assessments/:assessmentId/question-bank/:itemId/import', async (req: PlatformRequest, res) => {
  try {
    const data = await questionBankImport.importQuestionBankItem(
      orgOf(req), actorOf(req), req.params.assessmentId, req.params.itemId, req.body?.expectedDraftRevision,
    );
    return res.json({ success: true, data });
  } catch (error) { return handleError(res, error); }
});

quizRouter.get('/assessments/:assessmentId/draft', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizAuthoring.getDraft(orgOf(req), actorOf(req), req.params.assessmentId) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.put('/assessments/:assessmentId/draft', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizAuthoring.saveDraft(orgOf(req), actorOf(req), req.params.assessmentId, req.body) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.post('/assessments/:assessmentId/publish', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizAuthoring.publish(orgOf(req), actorOf(req), req.params.assessmentId, req.body?.expectedDraftRevision) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.get('/available', async (req: PlatformRequest, res) => {
  try {
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    return res.json({ success: true, data: await quizAuthoring.listAvailable(orgOf(req), actorOf(req), cursor) });
  } catch (error) { return handleError(res, error); }
});
quizRouter.post('/assessments/:assessmentId/attempt', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizAttempts.start(orgOf(req), actorOf(req), req.params.assessmentId) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.get('/attempts/:attemptId', async (req: PlatformRequest, res) => {
  try {
    const actor = actorOf(req); const orgId = orgOf(req);
    if (actor.role === 'STUDENT') return res.json({ success: true, data: await quizAttempts.getStudentAttempt(orgId, actor, req.params.attemptId) });
    if (['ORG_ADMIN','TEACHER','SUPER_ADMIN'].includes(actor.role)) return res.json({ success: true, data: await quizReview.get(orgId, actor, req.params.attemptId) });
    throw new QuizError('FORBIDDEN', 403);
  } catch (error) { return handleError(res, error); }
});
quizRouter.put('/attempts/:attemptId/answers', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizAttempts.saveAnswers(orgOf(req), actorOf(req), req.params.attemptId, req.body) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.post('/attempts/:attemptId/submit', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizAttempts.submit(orgOf(req), actorOf(req), req.params.attemptId, req.body?.expectedAnswerRevision) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.get('/assessments/:assessmentId/review', async (req: PlatformRequest, res) => {
  try {
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    return res.json({ success: true, data: await quizReview.list(orgOf(req), actorOf(req), req.params.assessmentId, cursor) });
  } catch (error) { return handleError(res, error); }
});
quizRouter.get('/attempts/:attemptId/review', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizReview.get(orgOf(req), actorOf(req), req.params.attemptId) }); }
  catch (error) { return handleError(res, error); }
});
quizRouter.put('/attempts/:attemptId/review', async (req: PlatformRequest, res) => {
  try { return res.json({ success: true, data: await quizReview.save(orgOf(req), actorOf(req), req.params.attemptId, req.body) }); }
  catch (error) { return handleError(res, error); }
});
