import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AIService } from '../server/platform/ai/aiService.ts';
import { createAIConversationRepository } from '../server/platform/ai/conversationPersistence.ts';
import { db } from '../server/platform/db.ts';
import { closePostgresPool } from '../src/db/postgres.ts';

describe('Student Tutor session integrity', () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    PGHOST: process.env.PGHOST,
    PGDATABASE: process.env.PGDATABASE,
  };

  beforeEach(async () => {
    await closePostgresPool();
    process.env.NODE_ENV = 'test';
    delete process.env.DATABASE_URL;
    delete process.env.PGHOST;
    delete process.env.PGDATABASE;
    db.resetData();
  });

  after(async () => {
    await closePostgresPool();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('rejects changing an existing tutor conversation into another AI feature', async () => {
    const user = db.getUserById('usr_horizon_s_omar')!;
    const organization = db.getOrganizationBySlug('horizon')!;
    const repository = createAIConversationRepository();
    const conversation = await repository.createConversation(
      { organizationId: organization.id, userId: user.id },
      {
        title: 'جلسة مرشد',
        contextType: 'student_tutor',
        systemPromptType: 'student_tutor',
      },
    );

    await assert.rejects(
      AIService.execute({
        user,
        organization,
        feature: 'content_explainer',
        prompt: 'اشرح لي هذا المفهوم',
        conversationId: conversation.id,
      }),
      /AI_CONVERSATION_CONTEXT_MISMATCH/,
    );
  });
});
