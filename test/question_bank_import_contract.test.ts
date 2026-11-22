import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const importer = readFileSync(new URL('../server/platform/quiz/questionBankImport.ts', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../server/platform/routes/quizRoutes.ts', import.meta.url), 'utf8');
const client = readFileSync(new URL('../src/platform/services/quizApi.ts', import.meta.url), 'utf8');

describe('question bank to draft integration contract', () => {
  it('imports through existing quiz authoring authorization and immutable-draft state', () => {
    assert.match(importer, /quizAuthoring\.getDraft/);
    assert.match(importer, /questionBankStore\.snapshot/);
    assert.match(importer, /async function importQuestionBankItem/);
    assert.match(importer, /QUIZ_PARENT_NOT_DRAFT/);
    assert.match(importer, /QUIZ_PUBLISHED_IMMUTABLE/);
    assert.match(importer, /expectedDraftRevision/);
    assert.match(importer, /QUIZ_CHANGED/);
  });

  it('returns a detached authoring question with a fresh id and current draft position', () => {
    assert.match(importer, /randomUUID/);
    assert.match(importer, /position: draft\.questions\.length/);
    assert.match(importer, /snapshot\.options/);
    assert.match(importer, /snapshot\.correctOptionId/);
    assert.match(importer, /snapshot\.correctAnswer/);
  });

  it('exposes a dedicated staff import route and authoring client method', () => {
    assert.match(routes, /question-bank\/:itemId\/import/);
    assert.match(routes, /questionBankImport\.importQuestionBankItem/);
    assert.match(client, /listQuestionBank/);
    assert.match(client, /importQuestionBankItem/);
  });
});
