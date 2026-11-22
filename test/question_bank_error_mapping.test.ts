import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertQuestionBankRevision } from '../server/platform/quiz/questionBank.ts';
import { toQuizHttpError } from '../server/platform/quiz/httpErrors.ts';
import { QuizError } from '../server/platform/quiz/types.ts';

describe('question bank API error contract', () => {
  it('uses a stable 409 QuizError for stale optimistic revisions', () => {
    assert.throws(
      () => assertQuestionBankRevision(4, 3),
      (error: unknown) => {
        assert.ok(error instanceof QuizError);
        assert.equal(error.code, 'QUESTION_BANK_CHANGED');
        assert.equal(error.httpStatus, 409);
        return true;
      },
    );
  });

  it('maps question bank not-found, archived, and conflict errors to explicit Arabic API messages', () => {
    for (const [code, status] of [
      ['QUESTION_BANK_ITEM_NOT_FOUND', 404],
      ['QUESTION_BANK_ITEM_ARCHIVED', 409],
      ['QUESTION_BANK_CHANGED', 409],
    ] as const) {
      const mapped = toQuizHttpError(new QuizError(code, status));
      assert.equal(mapped?.status, status);
      assert.equal((mapped?.body as { error?: string }).error, code);
      const message = (mapped?.body as { message?: string }).message;
      assert.equal(typeof message, 'string');
      assert.ok(message && !message.includes('تعذر تنفيذ طلب الاختبار'));
    }
  });
});
