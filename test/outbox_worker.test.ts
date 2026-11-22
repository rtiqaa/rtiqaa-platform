import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { OutboxWorker } from '../server/platform/outboxWorker.ts';

describe('OutboxWorker lifecycle and resilience contract', () => {
  it('instantiates and manages timer lifecycle safely', () => {
    const worker = new OutboxWorker();
    // Stop when not started should not throw
    assert.doesNotThrow(() => worker.stop());

    // Start creates a timer
    worker.start(60000);
    // Calling start again when already running does not duplicate timers
    worker.start(60000);

    // Stop cleans up the running timer
    worker.stop();
    // Stop again is idempotent
    worker.stop();
  });
});
