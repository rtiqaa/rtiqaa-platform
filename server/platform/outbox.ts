import { randomUUID } from 'node:crypto';
import { getPostgresPool } from '../../src/db/postgres.ts';

export type OutboxJobType = 'EMAIL' | 'CONTENT_PUBLICATION_NOTIFICATION' | 'CONTENT_REVOCATION_NOTIFICATION';

export interface JobPayload {
  type: OutboxJobType;
  data: Record<string, unknown>;
  maxRetries?: number;
}

const validatedMaxRetries = (value: number | undefined): number => {
  const retries = value ?? 3;
  if (!Number.isSafeInteger(retries) || retries < 1 || retries > 100) {
    throw new Error('INVALID_OUTBOX_MAX_RETRIES');
  }
  return retries;
};

const VALID_JOB_TYPES = new Set<string>([
  'EMAIL',
  'CONTENT_PUBLICATION_NOTIFICATION',
  'CONTENT_REVOCATION_NOTIFICATION',
]);

export const outbox = {
  async enqueue(job: JobPayload): Promise<void> {
    const pool = getPostgresPool();
    if (!pool) {
      throw new Error('OUTBOX_REQUIRES_POSTGRES');
    }

    if (!VALID_JOB_TYPES.has(job.type)) {
      throw new Error('UNSUPPORTED_OUTBOX_JOB_TYPE');
    }
    const maxRetries = validatedMaxRetries(job.maxRetries);
    const id = `job_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
    await pool.query(
      'INSERT INTO outbox_jobs (id, type, payload, max_retries) VALUES ($1, $2, $3, $4)',
      [id, job.type, JSON.stringify(job.data), maxRetries]
    );
  }
};
