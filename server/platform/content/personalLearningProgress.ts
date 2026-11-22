import type { Pool, PoolClient } from 'pg';
import { getPostgresPool } from '../../../src/db/postgres.ts';

export type LearningStatus = 'IN_PROGRESS' | 'COMPLETED';

export interface PracticeEventRecord {
  versionId: string;
  answerId: string;
  correct: boolean;
  feedback: string;
  submittedAt: string;
}

export interface LearningProgress {
  accountId: string;
  contentVersionId: string;
  status: LearningStatus;
  updatedAt: string;
  completedAt: string | null;
  title?: string;
  locale?: string;
  kind?: string;
}

/** Personal progress is owned by an account, never by a tenant or organization. */
export class PersonalLearningProgressStore {
  private readonly memory = new Map<string, LearningProgress>();
  private readonly events = new Map<string, PracticeEventRecord>();

  constructor(private readonly getPool: () => Pool | null = getPostgresPool) {}

  reset(): void {
    this.memory.clear();
    this.events.clear();
  }

  async getPracticeEvent(accountId: string, eventId: string): Promise<PracticeEventRecord | null> {
    this.validateAccountId(accountId);
    if (!eventId || typeof eventId !== 'string' || eventId.length > 64) {
      throw new Error('INVALID_EVENT_ID');
    }
    const pool = this.database();
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_account_id', $1, true)", [accountId]);
        const result = await client.query(
          `SELECT content_version_id, answer_id, correct, feedback, submitted_at
           FROM personal_learning_events
           WHERE account_id = $1 AND event_id = $2`,
          [accountId, eventId]
        );
        await client.query('COMMIT');
        if (result.rows.length > 0) {
          const row = result.rows[0];
          return {
            versionId: String(row.content_version_id),
            answerId: String(row.answer_id),
            correct: Boolean(row.correct),
            feedback: String(row.feedback),
            submittedAt: new Date(row.submitted_at as string | Date).toISOString(),
          };
        }
        return null;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
    return this.events.get(`${accountId}:${eventId}`) ?? null;
  }

  async savePracticeEvent(
    accountId: string,
    versionId: string,
    eventId: string,
    answerId: string,
    correct: boolean,
    feedback: string
  ): Promise<PracticeEventRecord> {
    const { record } = await this.recordPracticeSubmission({
      accountId,
      versionId,
      eventId,
      answerId,
      isCorrect: correct,
      feedback,
    });
    return record;
  }

  async recordPracticeSubmission(params: {
    accountId: string;
    versionId: string;
    eventId: string;
    answerId: string;
    isCorrect: boolean;
    feedback: string;
  }): Promise<{ record: PracticeEventRecord; duplicate: boolean }> {
    const { accountId, versionId, eventId, answerId, isCorrect, feedback } = params;
    this.validateAccountId(accountId);
    this.validateVersionId(versionId);
    if (!eventId || typeof eventId !== 'string' || eventId.length > 64) {
      throw new Error('INVALID_EVENT_ID');
    }
    if (!answerId || typeof answerId !== 'string' || answerId.length > 64) {
      throw new Error('INVALID_ANSWER_ID');
    }

    const pool = this.database();
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_account_id', $1, true)", [accountId]);
        const insertRes = await client.query(
          `INSERT INTO personal_learning_events (account_id, event_id, content_version_id, answer_id, correct, feedback)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (account_id, event_id) DO NOTHING
           RETURNING content_version_id, answer_id, correct, feedback, submitted_at`,
          [accountId, eventId, versionId, answerId, isCorrect, feedback]
        );

        if (insertRes.rowCount === 1) {
          const row = insertRes.rows[0];
          const record: PracticeEventRecord = {
            versionId: String(row.content_version_id),
            answerId: String(row.answer_id),
            correct: Boolean(row.correct),
            feedback: String(row.feedback),
            submittedAt: new Date(row.submitted_at as string | Date).toISOString(),
          };

          if (isCorrect) {
            await client.query(
              `INSERT INTO personal_learning_progress (account_id, content_version_id, status, completed_at)
               VALUES ($1, $2, 'COMPLETED', clock_timestamp())
               ON CONFLICT (account_id, content_version_id) DO UPDATE
               SET status = 'COMPLETED', updated_at = clock_timestamp(),
                   completed_at = COALESCE(personal_learning_progress.completed_at, clock_timestamp())`,
              [accountId, versionId]
            );
          }

          await client.query('COMMIT');
          this.events.set(`${accountId}:${eventId}`, record);
          return { record, duplicate: false };
        }

        // Conflict: eventId was already submitted
        const existingRes = await client.query(
          `SELECT content_version_id, answer_id, correct, feedback, submitted_at
           FROM personal_learning_events
           WHERE account_id = $1 AND event_id = $2`,
          [accountId, eventId]
        );
        await client.query('COMMIT');

        if (existingRes.rows.length === 0) {
          throw new Error('CONCURRENT_STATE_CONFLICT');
        }

        const existingRow = existingRes.rows[0];
        const existingVersionId = String(existingRow.content_version_id);
        const existingAnswerId = String(existingRow.answer_id);

        if (existingVersionId !== versionId || existingAnswerId !== answerId) {
          throw new Error('EVENT_CONFLICT');
        }

        const record: PracticeEventRecord = {
          versionId: existingVersionId,
          answerId: existingAnswerId,
          correct: Boolean(existingRow.correct),
          feedback: String(existingRow.feedback),
          submittedAt: new Date(existingRow.submitted_at as string | Date).toISOString(),
        };
        this.events.set(`${accountId}:${eventId}`, record);
        return { record, duplicate: true };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }

    // In-memory mode
    const key = `${accountId}:${eventId}`;
    const existing = this.events.get(key);
    if (existing) {
      if (existing.versionId !== versionId || existing.answerId !== answerId) {
        throw new Error('EVENT_CONFLICT');
      }
      return { record: existing, duplicate: true };
    }

    const now = new Date().toISOString();
    const record: PracticeEventRecord = {
      versionId,
      answerId,
      correct: isCorrect,
      feedback,
      submittedAt: now,
    };
    this.events.set(key, record);
    if (isCorrect) {
      await this.save(accountId, versionId, 'COMPLETED');
    }
    return { record, duplicate: false };
  }

  private static async withAccountTransaction<T>(
    pool: Pool,
    accountId: string,
    operation: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_account_id', $1, true)", [accountId]);
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private database(): Pool | null {
    const pool = this.getPool();
    if (!pool && process.env.NODE_ENV === 'production') {
      // A missing production database must not silently create ephemeral learner records.
      throw new Error('LEARNING_PROGRESS_DATABASE_UNAVAILABLE');
    }
    return pool;
  }



  private validateAccountId(accountId: string): void {
    if (typeof accountId !== 'string' || accountId.length < 1 || accountId.length > 64) {
      throw new Error('INVALID_LEARNER_ACCOUNT');
    }
  }

  private validateVersionId(versionId: string): void {
    if (typeof versionId !== 'string' || versionId.length < 1 || versionId.length > 64) {
      throw new Error('INVALID_LEARNING_VERSION');
    }
  }

  private key(accountId: string, versionId: string): string {
    return JSON.stringify([accountId, versionId]);
  }

  private static mapRow(row: Record<string, unknown>): LearningProgress {
    return {
      accountId: String(row.account_id),
      contentVersionId: String(row.content_version_id),
      status: String(row.status) as LearningStatus,
      updatedAt: new Date(row.updated_at as string | Date).toISOString(),
      completedAt: row.completed_at ? new Date(row.completed_at as string | Date).toISOString() : null,
    };
  }

  async list(accountId: string): Promise<LearningProgress[]> {
    this.validateAccountId(accountId);
    const pool = this.database();
    if (pool) {
      const result = await PersonalLearningProgressStore.withAccountTransaction(pool, accountId, client => client.query(
        `SELECT p.account_id, p.content_version_id, p.status, p.updated_at, p.completed_at,
                v.title, v.locale, i.kind
         FROM personal_learning_progress p
         JOIN published_content_versions v ON v.id = p.content_version_id
         JOIN published_content_items i ON i.id = v.content_item_id
         JOIN content_rights r ON r.id = v.rights_id
         WHERE p.account_id = $1
           AND v.visibility = 'PLATFORM_PUBLIC'
           AND v.state = 'PUBLISHED'
           AND r.review_state = 'VERIFIED'
           AND r.evidence_verified = TRUE
           AND (r.valid_until IS NULL OR r.valid_until > clock_timestamp())
         ORDER BY p.updated_at DESC, p.content_version_id DESC
         LIMIT 100`,
        [accountId]
      ));
      return result.rows.map(row => ({
        ...PersonalLearningProgressStore.mapRow(row),
        title: String(row.title),
        locale: String(row.locale),
        kind: String(row.kind),
      }));
    }
    return [...this.memory.values()]
      .filter(progress => progress.accountId === accountId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.contentVersionId.localeCompare(a.contentVersionId))
      .slice(0, 100);
  }

  async get(accountId: string, versionId: string): Promise<LearningProgress | null> {
    this.validateAccountId(accountId);
    this.validateVersionId(versionId);
    const pool = this.database();
    if (pool) {
      const result = await PersonalLearningProgressStore.withAccountTransaction(pool, accountId, client => client.query(
        'SELECT account_id, content_version_id, status, updated_at, completed_at FROM personal_learning_progress WHERE account_id = $1 AND content_version_id = $2',
        [accountId, versionId]
      ));
      return result.rows.length ? PersonalLearningProgressStore.mapRow(result.rows[0]) : null;
    }
    return this.memory.get(this.key(accountId, versionId)) ?? null;
  }

  async save(accountId: string, versionId: string, status: LearningStatus): Promise<LearningProgress> {
    this.validateAccountId(accountId);
    this.validateVersionId(versionId);
    if (status !== 'IN_PROGRESS' && status !== 'COMPLETED') throw new Error('INVALID_PROGRESS_STATUS');
    const pool = this.database();
    if (pool) {
      const result = await PersonalLearningProgressStore.withAccountTransaction(pool, accountId, client => client.query(
        `INSERT INTO personal_learning_progress (account_id, content_version_id, status, completed_at)
         VALUES ($1, $2, $3, CASE WHEN $3::varchar(24) = 'COMPLETED' THEN clock_timestamp() ELSE NULL END)
         ON CONFLICT (account_id, content_version_id) DO UPDATE
         SET status = EXCLUDED.status, updated_at = clock_timestamp(),
             completed_at = CASE
               WHEN EXCLUDED.status = 'COMPLETED' THEN COALESCE(personal_learning_progress.completed_at, clock_timestamp())
               ELSE NULL END
         RETURNING account_id, content_version_id, status, updated_at, completed_at`,
        [accountId, versionId, status]
      ));
      return PersonalLearningProgressStore.mapRow(result.rows[0]);
    }
    const previous = this.memory.get(this.key(accountId, versionId));
    const now = new Date().toISOString();
    const progress: LearningProgress = {
      accountId,
      contentVersionId: versionId,
      status,
      updatedAt: now,
      completedAt: status === 'COMPLETED' ? previous?.completedAt ?? now : null,
    };
    this.memory.set(this.key(accountId, versionId), progress);
    return progress;
  }

  async remove(accountId: string, versionId: string): Promise<boolean> {
    this.validateAccountId(accountId);
    this.validateVersionId(versionId);
    const pool = this.database();
    if (pool) {
      const result = await PersonalLearningProgressStore.withAccountTransaction(pool, accountId, client => client.query(
        'DELETE FROM personal_learning_progress WHERE account_id = $1 AND content_version_id = $2',
        [accountId, versionId]
      ));
      return (result.rowCount ?? 0) > 0;
    }
    return this.memory.delete(this.key(accountId, versionId));
  }

}

export const personalLearningProgressStore = new PersonalLearningProgressStore();
