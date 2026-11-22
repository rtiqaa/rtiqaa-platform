import { getPostgresPool } from '../../src/db/postgres.ts';
import { emailService } from './emailService.ts';

interface OutboxJobRow {
  id: string;
  type: string;
  payload: Parameters<typeof emailService.sendMail>[0];
  retry_count: number;
  max_retries: number;
}

export class OutboxWorker {
  private timer: NodeJS.Timeout | null = null;
  private isProcessing = false;

  start(intervalMs = 5000) {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => this.processJobs(), intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private static async markJobCompleted(pool: NonNullable<ReturnType<typeof getPostgresPool>>, jobId: string): Promise<void> {
    await pool.query(
      'UPDATE outbox_jobs SET status = \'COMPLETED\', updated_at = clock_timestamp() WHERE id = $1',
      [jobId]
    );
  }

  private static async failJobPermanently(
    pool: NonNullable<ReturnType<typeof getPostgresPool>>,
    jobId: string,
    errorCode: string,
    logMessage: string
  ): Promise<void> {
    console.error(logMessage);
    await pool.query(
      "UPDATE outbox_jobs SET status = 'FAILED', last_error = $1, updated_at = clock_timestamp() WHERE id = $2",
      [errorCode, jobId]
    );
  }

  private static isValidRetryConfig(retryCount: number, maxRetries: number): boolean {
    return Number.isSafeInteger(retryCount) && retryCount >= 0 && Number.isSafeInteger(maxRetries) && maxRetries > 0;
  }

  private static extractErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'Unknown error';
  }

  private static computeNextRetry(retryCount: number): number | null {
    const PG_MAX_INT = 2_147_483_647;
    const nextRetry = retryCount + 1;
    return Number.isSafeInteger(nextRetry) && nextRetry <= PG_MAX_INT ? nextRetry : null;
  }

  private static computeBackoffMinutes(newRetry: number): number | null {
    const PG_MAX_INT = 2_147_483_647;
    const computedBackoff = newRetry * 5;
    return Number.isSafeInteger(computedBackoff) && computedBackoff > 0 && computedBackoff <= PG_MAX_INT
      ? computedBackoff
      : null;
  }

  private static async recordJobOutcome(
    pool: NonNullable<ReturnType<typeof getPostgresPool>>,
    jobId: string,
    status: 'FAILED' | 'PENDING',
    newRetry: number,
    message: string,
    backoffMinutes: number
  ): Promise<void> {
    await pool.query(
      'UPDATE outbox_jobs ' +
      'SET status = $1, ' +
      'retry_count = $2, ' +
      'last_error = $3, ' +
      'run_at = CASE WHEN $1 = \'PENDING\' THEN clock_timestamp() + ($5::integer * interval \'1 minute\') ELSE run_at END, ' +
      'updated_at = clock_timestamp() ' +
      'WHERE id = $4',
      [status, newRetry, message, jobId, backoffMinutes],
    );
  }

  private static async markJobFailedOrRetry(
    pool: NonNullable<ReturnType<typeof getPostgresPool>>,
    job: OutboxJobRow,
    error: unknown,
  ): Promise<void> {
    if (!OutboxWorker.isValidRetryConfig(job.retry_count, job.max_retries)) {
      await OutboxWorker.failJobPermanently(
        pool, job.id, 'INVALID_RETRY_CONFIGURATION',
        `[OutboxWorker] Invalid retry configuration for job ${job.id}: retry_count=${job.retry_count}, max_retries=${job.max_retries}`
      );
      return;
    }

    const newRetry = OutboxWorker.computeNextRetry(job.retry_count);
    if (newRetry === null) {
      await OutboxWorker.failJobPermanently(
        pool, job.id, 'RETRY_COUNT_INTEGER_OVERFLOW',
        `[OutboxWorker] Retry count integer overflow for job ${job.id}: newRetry=${job.retry_count + 1}`
      );
      return;
    }

    const message = OutboxWorker.extractErrorMessage(error);
    if (newRetry >= job.max_retries) {
      await OutboxWorker.recordJobOutcome(pool, job.id, 'FAILED', newRetry, message, 0);
      return;
    }

    const backoffMinutes = OutboxWorker.computeBackoffMinutes(newRetry);
    if (backoffMinutes === null) {
      await OutboxWorker.failJobPermanently(
        pool, job.id, 'BACKOFF_MINUTES_INTEGER_OVERFLOW',
        `[OutboxWorker] Backoff minutes integer overflow for job ${job.id}: backoffMinutes=${newRetry * 5}`
      );
      return;
    }

    await OutboxWorker.recordJobOutcome(pool, job.id, 'PENDING', newRetry, message, backoffMinutes);
  }

  private static async processEmailJob(pool: NonNullable<ReturnType<typeof getPostgresPool>>, job: OutboxJobRow): Promise<void> {
    const delivery = await emailService.sendMail(job.payload);
    if (!delivery.success) {
      throw new Error(delivery.error || 'EMAIL_DELIVERY_FAILED');
    }
    await OutboxWorker.markJobCompleted(pool, job.id);
  }

  private static isNotificationJob(type: string): boolean {
    return type === 'CONTENT_PUBLICATION_NOTIFICATION' || type === 'CONTENT_REVOCATION_NOTIFICATION';
  }

  private static async dispatchJob(pool: NonNullable<ReturnType<typeof getPostgresPool>>, job: OutboxJobRow): Promise<void> {
    try {
      if (job.type === 'EMAIL') {
        await OutboxWorker.processEmailJob(pool, job);
        return;
      }

      if (OutboxWorker.isNotificationJob(job.type)) {
        await OutboxWorker.markJobCompleted(pool, job.id);
        return;
      }

      // Unsupported job types cannot be retried into a successful delivery.
      await pool.query(
        "UPDATE outbox_jobs SET status = 'FAILED', last_error = 'UNSUPPORTED_OUTBOX_JOB_TYPE', updated_at = clock_timestamp() WHERE id = $1",
        [job.id],
      );
    } catch (error: unknown) {
      await OutboxWorker.markJobFailedOrRetry(pool, job, error);
    }
  }

  private async processJobs(): Promise<void> {
    if (this.isProcessing) {
      return;
    }
    this.isProcessing = true;
    try {
      const pool = getPostgresPool();
      if (!pool) {
        return; // No durable queue is available without PostgreSQL.
      }

      // A delivery in PROCESSING has an unknown outcome after a crash.
      // Quarantine stale claims for operator reconciliation; never resend blindly.
      await pool.query(`
        UPDATE outbox_jobs
        SET status = 'FAILED',
            last_error = 'DELIVERY_OUTCOME_UNKNOWN_REQUIRES_RECONCILIATION',
            updated_at = clock_timestamp()
        WHERE status = 'PROCESSING'
          AND updated_at < clock_timestamp() - interval '10 minutes'
      `);

      // Fetch up to 10 pending jobs, locking them
      const result = await pool.query(`
        UPDATE outbox_jobs
        SET status = 'PROCESSING', updated_at = clock_timestamp()
        WHERE id IN (
          SELECT id FROM outbox_jobs
          WHERE status = 'PENDING' AND run_at <= clock_timestamp()
          ORDER BY run_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 10
        )
        RETURNING *;
      `);

      for (const job of result.rows as OutboxJobRow[]) {
        await OutboxWorker.dispatchJob(pool, job);
      }
    } catch (err: unknown) {
      console.error('[OutboxWorker] Error processing jobs:', err);
    } finally {
      this.isProcessing = false;
    }
  }
}

export const outboxWorker = new OutboxWorker();
