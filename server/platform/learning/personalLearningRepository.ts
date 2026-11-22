import type { Pool, PoolClient } from 'pg';
import { getPostgresPool } from '../../../src/db/postgres.ts';
import { contentPublicationPersistence } from '../content/contentPublicationPersistence.ts';
import { parseLearningActivity, projectLearningActivity } from './learningActivity.ts';
import type { LearningActivityDefinition, PersonalLearningAttempt, PersonalLearningProgress, PersonalLearningResult, PersonalLearningState, PersonalLearningSubmission, PublishedLearningSnapshot } from './personalLearningTypes.ts';

const identifier = /^[A-Za-z0-9_-]{1,64}$/;
export const validateLearningSubmission = (value: PersonalLearningSubmission): void => {
  if (!identifier.test(value.eventId)) throw new Error('INVALID_SUBMISSION');
  if (!identifier.test(value.answerId)) throw new Error('INVALID_SUBMISSION');
};
const loadMemory = async (versionId: string): Promise<PublishedLearningSnapshot | null> => {
  const visible = await contentPublicationPersistence.getPublicCatalogItemById(versionId);
  if (!visible) return null;
  const version = await contentPublicationPersistence.getContentVersionById(versionId);
  return { activity: parseLearningActivity(version?.metadata?.personalLearningActivity) ?? null };
};
const requireActivity = (snapshot: PublishedLearningSnapshot | null): PublishedLearningSnapshot => {
  if (!snapshot) throw new Error('CONTENT_NOT_FOUND');
  return snapshot;
};
const grade = (activity: LearningActivityDefinition | null, input: PersonalLearningSubmission): PersonalLearningAttempt => {
  if (!activity) throw new Error('ACTIVITY_NOT_FOUND');
  if (!activity.options.some(option => option.id === input.answerId)) throw new Error('INVALID_SUBMISSION');
  return { ...input, correct: input.answerId === activity.correctAnswerId, feedback: activity.feedback, submittedAt: new Date().toISOString() };
};
const initialProgress = (versionId: string, attempt: PersonalLearningAttempt): PersonalLearningProgress => ({
  versionId, attempts: 1, completed: attempt.correct,
  completedAt: attempt.correct ? attempt.submittedAt : null, lastAttempt: attempt,
});
const advance = (versionId: string, previous: PersonalLearningProgress | null, attempt: PersonalLearningAttempt): PersonalLearningProgress => {
  if (!previous) return initialProgress(versionId, attempt);
  const completedAt = previous.completedAt ?? (attempt.correct ? attempt.submittedAt : null);
  return { versionId, attempts: previous.attempts + 1, completed: previous.completed || attempt.correct, completedAt, lastAttempt: attempt };
};
const assertReplay = (versionId: string, input: PersonalLearningSubmission, saved: { versionId: string; attempt: PersonalLearningAttempt }): void => {
  if (saved.versionId !== versionId) throw new Error('EVENT_CONFLICT');
  if (saved.attempt.answerId !== input.answerId) throw new Error('EVENT_CONFLICT');
};
const state = (activity: LearningActivityDefinition | null, progress: PersonalLearningProgress | null): PersonalLearningState => {
  return { activity: activity ? projectLearningActivity(activity) : null, progress };
};

export class PersonalLearningRepository {
  private readonly progress = new Map<string, PersonalLearningProgress>();
  private readonly events = new Map<string, { versionId: string; attempt: PersonalLearningAttempt }>();
  constructor(private readonly poolProvider: () => Pool | null = getPostgresPool, private readonly memoryPublishedLoader = loadMemory) {}

  private pool(): Pool | null {
    const pool = this.poolProvider();
    if (!pool && process.env.NODE_ENV === 'production') throw new Error('PERSISTENCE_UNAVAILABLE');
    return pool;
  }
  async get(accountId: string, versionId: string): Promise<PersonalLearningState> {
    const pool = this.pool();
    if (pool) return PersonalLearningRepository.transaction(pool, accountId, client => PersonalLearningRepository.readSql(client, versionId));
    const snapshot = requireActivity(await this.memoryPublishedLoader(versionId));
    return structuredClone(state(snapshot.activity, this.progress.get(`${accountId}:${versionId}`) ?? null));
  }
  async submit(accountId: string, versionId: string, input: PersonalLearningSubmission): Promise<PersonalLearningResult> {
    validateLearningSubmission(input);
    const pool = this.pool();
    if (pool) return PersonalLearningRepository.transaction(pool, accountId, client => PersonalLearningRepository.submitSql(client, accountId, versionId, input));
    const snapshot = requireActivity(await this.memoryPublishedLoader(versionId));
    return this.submitMemory(accountId, versionId, input, snapshot);
  }
  private submitMemory(accountId: string, versionId: string, input: PersonalLearningSubmission, snapshot: PublishedLearningSnapshot): PersonalLearningResult {
    const key = `${accountId}:${versionId}`;
    const eventKey = `${accountId}:${input.eventId}`;
    const saved = this.events.get(eventKey);
    if (saved) {
      assertReplay(versionId, input, saved);
      return structuredClone({ ...state(snapshot.activity, this.progress.get(key) ?? null), attempt: saved.attempt, duplicate: true });
    }
    const attempt = grade(snapshot.activity, input);
    const progress = advance(versionId, this.progress.get(key) ?? null, attempt);
    this.events.set(eventKey, { versionId, attempt });
    this.progress.set(key, progress);
    return structuredClone({ ...state(snapshot.activity, progress), attempt, duplicate: false });
  }
  private static async transaction<T>(pool: Pool, accountId: string, action: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_account_id', $1, true)", [accountId]);
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  private static async activitySql(client: PoolClient, versionId: string): Promise<LearningActivityDefinition | null> {
    const result = await client.query(`SELECT v.metadata FROM published_content_versions v
      JOIN content_rights r ON r.id=v.rights_id JOIN published_content_items i ON i.id=v.content_item_id
      WHERE v.id=$1 AND v.visibility='PLATFORM_PUBLIC' AND v.state='PUBLISHED'
      AND r.review_state='VERIFIED' AND r.evidence_verified=true
      AND (r.valid_until IS NULL OR r.valid_until>clock_timestamp()) FOR SHARE OF v,r,i`, [versionId]);
    if (!result.rows[0]) throw new Error('CONTENT_NOT_FOUND');
    await PersonalLearningRepository.recheckRightsSql(client, versionId);
    return parseLearningActivity(result.rows[0].metadata?.personalLearningActivity) ?? null;
  }
  private static async recheckRightsSql(client: PoolClient, versionId: string): Promise<void> {
    // A locking SELECT may evaluate its clock predicate before waiting for locks.
    // Recheck time in a fresh statement after v/r/i share locks are held.
    const result = await client.query(`SELECT v.id FROM published_content_versions v
      JOIN content_rights r ON r.id=v.rights_id
      WHERE v.id=$1 AND v.visibility='PLATFORM_PUBLIC' AND v.state='PUBLISHED'
      AND r.review_state='VERIFIED' AND r.evidence_verified=true
      AND (r.valid_until IS NULL OR r.valid_until>clock_timestamp())`, [versionId]);
    if (!result.rows[0]) throw new Error('CONTENT_NOT_FOUND');
  }
  private static async progressSql(client: PoolClient, versionId: string): Promise<PersonalLearningProgress | null> {
    const result = await client.query('SELECT progress FROM personal_learning_activity_progress WHERE account_id=current_setting(\'app.current_account_id\') AND version_id=$1', [versionId]);
    return result.rows[0]?.progress ?? null;
  }
  private static async readSql(client: PoolClient, versionId: string): Promise<PersonalLearningState> {
    const activity = await PersonalLearningRepository.activitySql(client, versionId);
    if (!activity) return state(null, null);
    return state(activity, await PersonalLearningRepository.progressSql(client, versionId));
  }
  private static async submitSql(client: PoolClient, accountId: string, versionId: string, input: PersonalLearningSubmission): Promise<PersonalLearningResult> {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [accountId]);
    const activity = await PersonalLearningRepository.activitySql(client, versionId);
    const prior = await client.query('SELECT version_id,attempt FROM personal_learning_attempts WHERE account_id=$1 AND event_id=$2', [accountId, input.eventId]);
    const previous = await PersonalLearningRepository.progressSql(client, versionId);
    if (prior.rows[0]) return PersonalLearningRepository.replaySql(versionId, input, activity, previous, prior.rows[0]);
    const attempt = grade(activity, input);
    const progress = advance(versionId, previous, attempt);
    await client.query('INSERT INTO personal_learning_attempts(account_id,version_id,event_id,attempt) VALUES($1,$2,$3,$4)', [accountId, versionId, input.eventId, attempt]);
    await client.query(`INSERT INTO personal_learning_activity_progress(account_id,version_id,progress) VALUES($1,$2,$3)
      ON CONFLICT(account_id,version_id) DO UPDATE SET progress=EXCLUDED.progress`, [accountId, versionId, progress]);
    return { ...state(activity, progress), attempt, duplicate: false };
  }
  private static replaySql(versionId: string, input: PersonalLearningSubmission, activity: LearningActivityDefinition | null, progress: PersonalLearningProgress | null, row: {version_id: string; attempt: PersonalLearningAttempt}): PersonalLearningResult {
    assertReplay(versionId, input, { versionId: row.version_id, attempt: row.attempt });
    return { ...state(activity, progress), attempt: row.attempt, duplicate: true };
  }
}
export const personalLearningRepository = new PersonalLearningRepository();
