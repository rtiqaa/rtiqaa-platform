import { randomUUID } from 'node:crypto';
import { db } from '../db.ts';
import type { AIConversation, AIMessage } from '../types.ts';
import { getPostgresPool, withTenantClient } from '../../../src/db/postgres.ts';

/** Supply the current authenticated user and organization, never body fields. */
export interface AIConversationScope {
  organizationId: string;
  userId: string;
}

export type AIConversationCreateInput = Pick<AIConversation, 'title' | 'contextType' | 'contextId' | 'systemPromptType'>;
export type AIConversationUpdates = Partial<Pick<AIConversation, 'title' | 'contextType' | 'systemPromptType'>> & {
  contextId?: string | null;
};
export type AIMessageCreateInput = Pick<AIMessage, 'conversationId' | 'role' | 'content' | 'inputTokens' | 'outputTokens' | 'metadata'>;

function snapshotScope(scope: AIConversationScope): AIConversationScope {
  if (!scope || typeof scope.organizationId !== 'string' || !scope.organizationId.trim() ||
      typeof scope.userId !== 'string' || !scope.userId.trim()) throw new Error('AI_SCOPE_REQUIRED');
  return { organizationId: scope.organizationId, userId: scope.userId };
}

function assertPayloadScope(scope: AIConversationScope, input: object): void {
  const payload = input as { organizationId?: unknown; userId?: unknown };
  if ((Object.hasOwn(payload, 'organizationId') && payload.organizationId !== scope.organizationId) ||
      (Object.hasOwn(payload, 'userId') && payload.userId !== scope.userId)) throw new Error('AI_SCOPE_MISMATCH');
}

function usePostgres(): boolean {
  const configured = Boolean(process.env.DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE));
  const intentionalMemory = !process.env.NODE_ENV || process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (!configured && intentionalMemory) return false;
  if (!getPostgresPool()) throw new Error('AI_POSTGRES_REQUIRED');
  // Connection, query and transaction failures propagate; they never select memory.
  return true;
}

const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : String(value);
const conversationFields = 'id, organization_id, user_id, title, context_type, context_id, system_prompt_type, created_at, updated_at';
const messageFields = 'id, conversation_id, organization_id, user_id, role, content, input_tokens, output_tokens, metadata, created_at';

function conversationFromRow(row: Record<string, any>): AIConversation {
  return {
    id: row.id, organizationId: row.organization_id, userId: row.user_id,
    title: row.title, contextType: row.context_type, contextId: row.context_id ?? undefined,
    systemPromptType: row.system_prompt_type, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  };
}

function messageFromRow(row: Record<string, any>): AIMessage {
  return {
    id: row.id, conversationId: row.conversation_id, organizationId: row.organization_id, userId: row.user_id,
    role: row.role, content: row.content, inputTokens: row.input_tokens, outputTokens: row.output_tokens,
    metadata: row.metadata ?? undefined, createdAt: iso(row.created_at),
  };
}

/** Shared conversation/message persistence for AIService and the HTTP routes. */
export function createAIConversationRepository() {
  return {
    async createConversation(scope: AIConversationScope, input: AIConversationCreateInput): Promise<AIConversation> {
      scope = snapshotScope(scope);
      assertPayloadScope(scope, input);
      input = structuredClone(input);
      const postgres = usePostgres();
      const id = `conv_${randomUUID().replaceAll('-', '')}`;
      if (!postgres) {
        const now = new Date().toISOString();
        return structuredClone(db.createAIConversation({
          id, organizationId: scope.organizationId, userId: scope.userId,
          title: input.title, contextType: input.contextType, contextId: input.contextId,
          systemPromptType: input.systemPromptType, createdAt: now, updatedAt: now,
        }));
      }
      return withTenantClient(scope.organizationId, async client => {
        const result = await client.query(
          `INSERT INTO ai_conversations(id, organization_id, user_id, title, context_type, context_id, system_prompt_type)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${conversationFields}`,
          [id, scope.organizationId, scope.userId, input.title, input.contextType, input.contextId ?? null, input.systemPromptType],
        );
        return conversationFromRow(result.rows[0]);
      });
    },

    async getConversationById(scope: AIConversationScope, id: string): Promise<AIConversation | null> {
      scope = snapshotScope(scope);
      if (!usePostgres()) return structuredClone(db.getAIConversationById(id, scope.organizationId, scope.userId));
      return withTenantClient(scope.organizationId, async client => {
        const result = await client.query(
          `SELECT ${conversationFields} FROM ai_conversations WHERE id=$1 AND organization_id=$2 AND user_id=$3`,
          [id, scope.organizationId, scope.userId],
        );
        return result.rows[0] ? conversationFromRow(result.rows[0]) : null;
      });
    },

    async listConversations(scope: AIConversationScope): Promise<AIConversation[]> {
      scope = snapshotScope(scope);
      if (!usePostgres()) return structuredClone(db.getAIConversations(scope.organizationId, scope.userId));
      return withTenantClient(scope.organizationId, async client => {
        const result = await client.query(
          `SELECT ${conversationFields} FROM ai_conversations WHERE organization_id=$1 AND user_id=$2 ORDER BY updated_at DESC, id DESC`,
          [scope.organizationId, scope.userId],
        );
        return result.rows.map(conversationFromRow);
      });
    },

    async updateConversation(scope: AIConversationScope, id: string, updates: AIConversationUpdates): Promise<AIConversation | null> {
      scope = snapshotScope(scope);
      // Never spread caller updates into an entity: identity and ownership are immutable.
      const selected: Partial<AIConversation> = {};
      const values: unknown[] = [id, scope.organizationId, scope.userId];
      const assignments: string[] = [];
      for (const [key, column] of [
        ['title', 'title'], ['contextType', 'context_type'], ['contextId', 'context_id'], ['systemPromptType', 'system_prompt_type'],
      ] as const) {
        if (updates[key] === undefined) continue;
        Object.assign(selected, { [key]: updates[key] ?? undefined });
        values.push(updates[key]);
        assignments.push(`${column}=$${values.length}`);
      }
      if (!usePostgres()) {
        if (!db.getAIConversationById(id, scope.organizationId, scope.userId)) return null;
        return structuredClone(db.updateAIConversation(id, scope.organizationId, selected));
      }
      return withTenantClient(scope.organizationId, async client => {
        const result = await client.query(
          `UPDATE ai_conversations SET ${[...assignments, 'updated_at=clock_timestamp()'].join(', ')}
           WHERE id=$1 AND organization_id=$2 AND user_id=$3 RETURNING ${conversationFields}`,
          values,
        );
        return result.rows[0] ? conversationFromRow(result.rows[0]) : null;
      });
    },

    async deleteConversation(scope: AIConversationScope, id: string): Promise<boolean> {
      scope = snapshotScope(scope);
      if (!usePostgres()) return db.deleteAIConversation(id, scope.organizationId, scope.userId);
      return withTenantClient(scope.organizationId, async client => {
        // The existing conversation_id FK owns message deletion (ON DELETE CASCADE).
        const result = await client.query('DELETE FROM ai_conversations WHERE id=$1 AND organization_id=$2 AND user_id=$3', [id, scope.organizationId, scope.userId]);
        return result.rowCount === 1;
      });
    },

    async createMessage(scope: AIConversationScope, input: AIMessageCreateInput): Promise<AIMessage> {
      scope = snapshotScope(scope);
      assertPayloadScope(scope, input);
      input = structuredClone(input);
      const postgres = usePostgres();
      const id = `msg_${randomUUID().replaceAll('-', '')}`;
      if (!postgres) {
        if (!db.getAIConversationById(input.conversationId, scope.organizationId, scope.userId)) throw new Error('AI_CONVERSATION_NOT_FOUND');
        return structuredClone(db.createAIMessage({
          id, organizationId: scope.organizationId, userId: scope.userId,
          conversationId: input.conversationId, role: input.role, content: input.content,
          inputTokens: input.inputTokens, outputTokens: input.outputTokens,
          metadata: input.metadata === undefined ? undefined : structuredClone(input.metadata), createdAt: new Date().toISOString(),
        }));
      }
      return withTenantClient(scope.organizationId, async client => {
        // Hold ownership stable against concurrent deletion until insert + parent touch commit.
        const parent = await client.query('SELECT id FROM ai_conversations WHERE id=$1 AND organization_id=$2 AND user_id=$3 FOR UPDATE', [input.conversationId, scope.organizationId, scope.userId]);
        if (parent.rowCount !== 1) throw new Error('AI_CONVERSATION_NOT_FOUND');
        const result = await client.query(
          `INSERT INTO ai_messages(id, conversation_id, organization_id, user_id, role, content, input_tokens, output_tokens, metadata)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING ${messageFields}`,
          [id, input.conversationId, scope.organizationId, scope.userId, input.role, input.content, input.inputTokens, input.outputTokens, JSON.stringify(input.metadata ?? {})],
        );
        await client.query('UPDATE ai_conversations SET updated_at=clock_timestamp() WHERE id=$1 AND organization_id=$2 AND user_id=$3', [input.conversationId, scope.organizationId, scope.userId]);
        return messageFromRow(result.rows[0]);
      });
    },

    async listMessages(scope: AIConversationScope, conversationId: string): Promise<AIMessage[]> {
      scope = snapshotScope(scope);
      if (!usePostgres()) {
        if (!db.getAIConversationById(conversationId, scope.organizationId, scope.userId)) return [];
        return structuredClone(db.getAIMessages(conversationId, scope.organizationId).filter(message => message.userId === scope.userId));
      }
      return withTenantClient(scope.organizationId, async client => {
        const result = await client.query(
          `SELECT ${messageFields.split(', ').map(field => `m.${field}`).join(', ')} FROM ai_messages m
           JOIN ai_conversations c ON c.id=m.conversation_id AND c.organization_id=m.organization_id AND c.user_id=m.user_id
           WHERE c.id=$1 AND c.organization_id=$2 AND c.user_id=$3 ORDER BY m.created_at ASC, m.id ASC`,
          [conversationId, scope.organizationId, scope.userId],
        );
        return result.rows.map(messageFromRow);
      });
    },
  };
}

export type AIConversationRepository = ReturnType<typeof createAIConversationRepository>;
