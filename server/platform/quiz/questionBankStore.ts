import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTenantClient } from '../../../src/db/postgres.ts';
import { assertQuestionBankRevision, normalizeQuestionBankItem, snapshotQuestionBankItem, type NormalizedQuestionBankItem, type QuestionBankItemInput } from './questionBank.ts';
import { QuizError, type QuizActor } from './types.ts';

export type QuestionBankRecord = NormalizedQuestionBankItem & {
  id: string;
  revision: number;
  archived: boolean;
};

const staffRoles = new Set(['ORG_ADMIN', 'SUPER_ADMIN', 'TEACHER']);

async function assertStaff(client: PoolClient, orgId: string, actor: QuizActor): Promise<void> {
  if (!staffRoles.has(actor.role)) throw new QuizError('FORBIDDEN', 403);
  if (actor.role === 'SUPER_ADMIN') {
    const row = await client.query(`SELECT u.id FROM users u JOIN organizations o ON o.id=$2
      WHERE u.id=$1 AND u.role='SUPER_ADMIN' AND u.is_active=TRUE AND o.is_active=TRUE FOR SHARE OF u,o`, [actor.id, orgId]);
    if (!row.rows[0]) throw new QuizError('FORBIDDEN', 403);
    return;
  }
  const row = await client.query(`SELECT m.id FROM organization_memberships m
    JOIN users u ON u.id=m.user_id JOIN organizations o ON o.id=m.organization_id
    WHERE m.organization_id=$1 AND m.user_id=$2 AND m.role=$3 AND m.status='ACTIVE'
      AND u.is_active=TRUE AND o.is_active=TRUE FOR SHARE OF m,u,o`, [orgId, actor.id, actor.role]);
  if (!row.rows[0]) throw new QuizError('FORBIDDEN', 403);
}

function fromRow(row: Record<string, any>): QuestionBankRecord {
  const common = { id: String(row.id), prompt: String(row.prompt), points: Number(row.points), revision: Number(row.revision), archived: row.archived_at != null };
  if (row.kind === 'MCQ') return { ...common, kind: 'MCQ', options: row.options, correctOptionId: String(row.answer_key) };
  if (row.kind === 'TRUE_FALSE') return { ...common, kind: 'TRUE_FALSE', correctAnswer: row.answer_key === true };
  if (row.kind === 'SHORT_ANSWER') return { ...common, kind: 'SHORT_ANSWER' };
  throw new QuizError('QUIZ_SCHEMA_UNAVAILABLE', 503);
}

function persistence(item: NormalizedQuestionBankItem) {
  return {
    options: item.kind === 'MCQ' ? JSON.stringify(item.options) : null,
    answerKey: item.kind === 'MCQ' ? JSON.stringify(item.correctOptionId)
      : item.kind === 'TRUE_FALSE' ? JSON.stringify(item.correctAnswer) : null,
  };
}

async function create(orgId: string, actor: QuizActor, raw: QuestionBankItemInput): Promise<QuestionBankRecord> {
  const item = normalizeQuestionBankItem(raw);
  return withTenantClient(orgId, async client => {
    await assertStaff(client, orgId, actor);
    const id = randomUUID();
    const { options, answerKey } = persistence(item);
    const result = await client.query(`INSERT INTO question_bank_items(
      organization_id,id,created_by,kind,prompt,points,options,answer_key
    ) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)
    RETURNING id,kind,prompt,points,options,answer_key,revision,archived_at`,
    [orgId, id, actor.id, item.kind, item.prompt, item.points, options, answerKey]);
    return fromRow(result.rows[0]);
  });
}

async function list(orgId: string, actor: QuizActor, includeArchived = false): Promise<QuestionBankRecord[]> {
  return withTenantClient(orgId, async client => {
    await assertStaff(client, orgId, actor);
    const result = await client.query(`SELECT id,kind,prompt,points,options,answer_key,revision,archived_at
      FROM question_bank_items WHERE organization_id=$1 AND ($2::boolean OR archived_at IS NULL)
      ORDER BY updated_at DESC,id LIMIT 500`, [orgId, includeArchived]);
    return result.rows.map(fromRow);
  });
}

async function update(orgId: string, actor: QuizActor, id: string, expectedRevision: number, raw: QuestionBankItemInput): Promise<QuestionBankRecord> {
  const item = normalizeQuestionBankItem(raw);
  return withTenantClient(orgId, async client => {
    await assertStaff(client, orgId, actor);
    const current = (await client.query(`SELECT revision,archived_at FROM question_bank_items
      WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [orgId, id])).rows[0];
    if (!current) throw new QuizError('QUESTION_BANK_ITEM_NOT_FOUND', 404);
    if (current.archived_at != null) throw new QuizError('QUESTION_BANK_ITEM_ARCHIVED', 409);
    assertQuestionBankRevision(Number(current.revision), expectedRevision);
    const { options, answerKey } = persistence(item);
    const result = await client.query(`UPDATE question_bank_items SET kind=$3,prompt=$4,points=$5,
      options=$6::jsonb,answer_key=$7::jsonb,revision=revision+1,updated_at=clock_timestamp()
      WHERE organization_id=$1 AND id=$2
      RETURNING id,kind,prompt,points,options,answer_key,revision,archived_at`,
    [orgId, id, item.kind, item.prompt, item.points, options, answerKey]);
    return fromRow(result.rows[0]);
  });
}

async function archive(orgId: string, actor: QuizActor, id: string, expectedRevision: number): Promise<QuestionBankRecord> {
  return withTenantClient(orgId, async client => {
    await assertStaff(client, orgId, actor);
    const current = (await client.query(`SELECT revision FROM question_bank_items
      WHERE organization_id=$1 AND id=$2 FOR UPDATE`, [orgId, id])).rows[0];
    if (!current) throw new QuizError('QUESTION_BANK_ITEM_NOT_FOUND', 404);
    assertQuestionBankRevision(Number(current.revision), expectedRevision);
    const result = await client.query(`UPDATE question_bank_items SET archived_at=COALESCE(archived_at,clock_timestamp()),
      revision=revision+1,updated_at=clock_timestamp() WHERE organization_id=$1 AND id=$2
      RETURNING id,kind,prompt,points,options,answer_key,revision,archived_at`, [orgId, id]);
    return fromRow(result.rows[0]);
  });
}

async function snapshot(orgId: string, actor: QuizActor, id: string): Promise<NormalizedQuestionBankItem> {
  return withTenantClient(orgId, async client => {
    await assertStaff(client, orgId, actor);
    const row = (await client.query(`SELECT id,kind,prompt,points,options,answer_key,revision,archived_at
      FROM question_bank_items WHERE organization_id=$1 AND id=$2 FOR SHARE`, [orgId, id])).rows[0];
    if (!row) throw new QuizError('QUESTION_BANK_ITEM_NOT_FOUND', 404);
    if (row.archived_at != null) throw new QuizError('QUESTION_BANK_ITEM_ARCHIVED', 409);
    const record = fromRow(row);
    const { id: _id, revision: _revision, archived: _archived, ...item } = record;
    return snapshotQuestionBankItem(item);
  });
}

export const questionBankStore = { create, list, update, archive, snapshot };
