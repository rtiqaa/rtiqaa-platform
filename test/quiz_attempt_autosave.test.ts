import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createQuizAutosaveController } from '../src/platform/components/quiz/quizAutosave.ts';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('quiz attempt autosave controller', () => {
  it('debounces rapid edits and saves the latest dirty draft once', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 15, save: () => { saves += 1; } });
    controller.markDirty();
    await wait(5);
    controller.markDirty();
    await wait(5);
    controller.markDirty();
    await wait(25);
    assert.equal(saves, 1);
    controller.dispose();
  });

  it('schedules a follow-up save when an edit arrives during an in-flight save', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 10, save: () => { saves += 1; } });
    controller.markDirty();
    await wait(15);
    assert.equal(saves, 1);
    controller.markDirty();
    await wait(15);
    assert.equal(saves, 1, 'a second request must not start while the first save is unresolved');
    controller.saveSettled('saved');
    await wait(15);
    assert.equal(saves, 2);
    controller.dispose();
  });

  it('cancels a pending autosave when a manual save starts', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 15, save: () => { saves += 1; } });
    controller.markDirty();
    controller.saveStarted();
    await wait(25);
    assert.equal(saves, 0, 'manual save must prevent a duplicate automatic request');
    controller.saveSettled('saved');
    controller.dispose();
  });

  it('queues one follow-up autosave for edits made during a manual save', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 10, save: () => { saves += 1; } });
    controller.markDirty();
    controller.saveStarted();
    controller.markDirty();
    await wait(15);
    assert.equal(saves, 0);
    controller.saveSettled('saved');
    await wait(15);
    assert.equal(saves, 1);
    controller.dispose();
  });

  it('does not enter an automatic retry loop after a transient failure', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 10, save: () => { saves += 1; } });
    controller.markDirty();
    await wait(15);
    assert.equal(saves, 1);
    controller.saveSettled('failed');
    await wait(30);
    assert.equal(saves, 1, 'a failed request must not hammer the server in a retry loop');
    controller.markDirty();
    await wait(15);
    assert.equal(saves, 2, 'a later edit may trigger a fresh autosave attempt');
    controller.dispose();
  });

  it('stops automatic retries after a revision conflict', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 10, save: () => { saves += 1; } });
    controller.markDirty();
    await wait(15);
    assert.equal(saves, 1);
    controller.saveSettled('conflict');
    controller.markDirty();
    await wait(20);
    assert.equal(saves, 1);
    controller.dispose();
  });

  it('cancels pending autosave work when disposed', async () => {
    let saves = 0;
    const controller = createQuizAutosaveController({ delayMs: 15, save: () => { saves += 1; } });
    controller.markDirty();
    controller.dispose();
    await wait(25);
    assert.equal(saves, 0);
  });
});
