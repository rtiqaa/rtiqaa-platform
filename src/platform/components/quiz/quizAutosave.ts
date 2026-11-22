export type QuizAutosaveOutcome = 'saved' | 'failed' | 'conflict';

export interface QuizAutosaveController {
  markDirty(): void;
  saveStarted(): void;
  saveSettled(outcome: QuizAutosaveOutcome): void;
  dispose(): void;
}

export interface QuizAutosaveOptions {
  delayMs?: number;
  save(): void;
}

export function createQuizAutosaveController({
  delayMs = 1200,
  save,
}: QuizAutosaveOptions): QuizAutosaveController {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let saving = false;
  let conflicted = false;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const schedule = () => {
    clearTimer();
    if (disposed || conflicted || saving || !dirty) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed || conflicted || saving || !dirty) return;
      dirty = false;
      saving = true;
      save();
    }, delayMs);
  };

  return {
    markDirty() {
      if (disposed || conflicted) return;
      dirty = true;
      schedule();
    },
    saveStarted() {
      if (disposed || conflicted) return;
      clearTimer();
      dirty = false;
      saving = true;
    },
    saveSettled(outcome) {
      if (disposed) return;
      saving = false;
      if (outcome === 'conflict') {
        conflicted = true;
        clearTimer();
        return;
      }
      if (outcome === 'failed') {
        dirty = true;
        clearTimer();
        return;
      }
      schedule();
    },
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}
