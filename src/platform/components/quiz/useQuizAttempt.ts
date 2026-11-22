import { useState, useEffect, useRef, useCallback } from 'react';
import { quizApi } from '../../services/quizApi.ts';
import type { AnswerValue, StudentAttemptDto } from '../../../../shared/quizContracts.ts';
import { createQuizAutosaveController, type QuizAutosaveOutcome } from './quizAutosave.ts';

export type SaveState = 'UNSAVED' | 'SAVING' | 'SAVED' | 'CONFLICT';

const SUBMISSION_BLOCKED_STATES = new Set<SaveState>(['SAVING', 'CONFLICT']);

const isInProgress = (attempt: StudentAttemptDto | null): attempt is StudentAttemptDto =>
  attempt?.status === 'IN_PROGRESS';

const submissionUnavailable = (attempt: StudentAttemptDto | null, submitting: boolean) =>
  !isInProgress(attempt) || submitting;

const saveBlocksSubmission = (saving: boolean, state: SaveState) =>
  saving || SUBMISSION_BLOCKED_STATES.has(state);

const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const saveFailure = (error: unknown): { state: SaveState; outcome: QuizAutosaveOutcome; message: string } => {
  const message = errorMessage(error, '');
  const conflict = ['409', 'QUIZ_CHANGED', 'تعارض'].some(marker => message.includes(marker));
  if (conflict) {
    return {
      state: 'CONFLICT',
      outcome: 'conflict',
      message: 'تعارض في إصدار الإجابات المحفوظة. يرجى إعادة التحميل لمزامنة أحدث إجابات معتمدة.',
    };
  }
  return { state: 'UNSAVED', outcome: 'failed', message: message || 'فشل حفظ الإجابات. يرجى إعادة المحاولة.' };
};

export const useQuizAttempt = (attemptId: string) => {
  const [attempt, setAttempt] = useState<StudentAttemptDto | null>(null);
  const [draftAnswers, setDraftAnswers] = useState<Map<string, AnswerValue>>(new Map());
  const [saveState, setSaveState] = useState<SaveState>('SAVED');
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const acknowledgedRevision = useRef(0);
  const draftMapRef = useRef(draftAnswers);
  const editRevision = useRef(0);
  const savedEditRevision = useRef(0);
  const savingRef = useRef(false);
  const submittingRef = useRef(false);
  const saveRef = useRef<() => Promise<StudentAttemptDto | null>>(() => Promise.resolve(null));
  const autosaveRef = useRef<ReturnType<typeof createQuizAutosaveController> | null>(null);
  draftMapRef.current = draftAnswers;

  const resetAutosave = useCallback(() => {
    autosaveRef.current?.dispose();
    autosaveRef.current = createQuizAutosaveController({
      save: () => { saveRef.current(); },
    });
  }, []);

  const reload = useCallback(async () => {
    if (!attemptId) return;
    autosaveRef.current?.dispose();
    submittingRef.current = false;
    setPending(true);
    setError(null);
    try {
      const data = await quizApi.getStudentAttempt(attemptId);
      setAttempt(data);
      acknowledgedRevision.current = data.answerRevision;
      editRevision.current = 0;
      savedEditRevision.current = 0;
      const initialMap = new Map<string, AnswerValue>();
      data.answers.forEach(a => initialMap.set(a.questionId, a.value));
      setDraftAnswers(initialMap);
      setSaveState('SAVED');
      if (data.status === 'IN_PROGRESS') resetAutosave();
    } catch (err: unknown) {
      setError(errorMessage(err, 'تعذر تحميل بيانات المحاولة'));
    } finally {
      setPending(false);
    }
  }, [attemptId, resetAutosave]);

  useEffect(() => {
    reload();
    return () => autosaveRef.current?.dispose();
  }, [reload]);

  const setAnswer = useCallback((questionId: string, value: AnswerValue) => {
    if (submittingRef.current || attempt?.status !== 'IN_PROGRESS') return;
    const next = new Map(draftMapRef.current);
    next.set(questionId, value);
    draftMapRef.current = next;
    editRevision.current += 1;
    setDraftAnswers(next);
    setSaveState('UNSAVED');
    autosaveRef.current?.markDirty();
  }, [attempt?.status]);

  const persistAnswers = useCallback(async (): Promise<StudentAttemptDto | null> => {
    if (!isInProgress(attempt) || savingRef.current) return null;
    savingRef.current = true;
    autosaveRef.current?.saveStarted();
    const savingEditRevision = editRevision.current;
    setSaveState('SAVING');
    setError(null);
    let outcome: QuizAutosaveOutcome = 'failed';
    try {
      const answersList = Array.from(draftMapRef.current.entries()).map(([questionId, value]) => ({
        questionId,
        value,
      }));
      const updated = await quizApi.saveAnswers(attemptId, {
        expectedAnswerRevision: acknowledgedRevision.current,
        answers: answersList,
      });
      setAttempt(updated);
      acknowledgedRevision.current = updated.answerRevision;
      savedEditRevision.current = savingEditRevision;
      const hasNewerEdits = editRevision.current !== savingEditRevision;
      setSaveState(hasNewerEdits ? 'UNSAVED' : 'SAVED');
      outcome = 'saved';
      return updated;
    } catch (err: unknown) {
      const failure = saveFailure(err);
      outcome = failure.outcome;
      setSaveState(failure.state);
      setError(failure.message);
      return null;
    } finally {
      savingRef.current = false;
      autosaveRef.current?.saveSettled(outcome);
    }
  }, [attempt, attemptId]);
  const save = useCallback((): Promise<StudentAttemptDto | null> => {
    if (submittingRef.current) return Promise.resolve(null);
    return persistAnswers();
  }, [persistAnswers]);
  saveRef.current = save;

  const saveAndSubmit = useCallback(async (): Promise<StudentAttemptDto | null> => {
    let revisionToSubmit = acknowledgedRevision.current;
    // Refs include edits made in this event turn before React has rendered.
    if (editRevision.current !== savedEditRevision.current) {
      const saved = await persistAnswers();
      if (!saved) return null;
      revisionToSubmit = saved.answerRevision;
    }
    return quizApi.submit(attemptId, revisionToSubmit);
  }, [attemptId, persistAnswers]);

  const finishSubmission = useCallback((submittedSuccessfully: boolean) => {
    if (!submittedSuccessfully) {
      submittingRef.current = false;
      resetAutosave();
    }
    setPending(false);
  }, [resetAutosave]);

  const submit = useCallback(async (): Promise<StudentAttemptDto | null> => {
    if (submissionUnavailable(attempt, submittingRef.current)) return null;
    if (saveBlocksSubmission(savingRef.current, saveState)) {
      setError('يجب حفظ جميع الإجابات والتأكد من اعتمادها قبل التسليم النهائي.');
      return null;
    }

    // Acquire the final-submit lock synchronously before the first await. This makes
    // the draft immutable for the whole save -> submit sequence and also prevents
    // a second submit from racing the first one.
    submittingRef.current = true;
    autosaveRef.current?.dispose();
    setPending(true);
    setError(null);
    let submittedSuccessfully = false;
    try {
      const submitted = await saveAndSubmit();
      if (!submitted) return null;
      submittedSuccessfully = true;
      setAttempt(submitted);
      acknowledgedRevision.current = submitted.answerRevision;
      setSaveState('SAVED');
      return submitted;
    } catch (err: unknown) {
      setError(errorMessage(err, 'فشل تسليم الاختبار. أعد المحاولة.'));
      return null;
    } finally {
      finishSubmission(submittedSuccessfully);
    }
  }, [attempt, saveState, saveAndSubmit, finishSubmission]);

  return {
    attempt,
    draftAnswers,
    saveState,
    pending,
    error,
    setAnswer,
    save,
    submit,
    reload,
  };
};
