import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('quiz author question bank UI', () => {
  it('wires the question bank panel into the authoring page', () => {
    const pagePath = path.resolve(process.cwd(), 'src/platform/pages/QuizAuthorPage.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');

    assert.match(source, /import \{ QuestionBankPanel \}/);
    assert.match(source, /<QuestionBankPanel/);
    assert.match(source, /draftRevision=\{draft\.draftRevision\}/);
    assert.match(source, /onImported=\{handleImportedQuestion\}/);
    assert.match(source, /setQuestions\(\(current\) => \[/);
    assert.match(source, /setHasUnsavedChanges\(true\)/);
  });

  it('loads, retries, and imports reusable questions through the panel', () => {
    const panelPath = path.resolve(process.cwd(), 'src/platform/components/quiz/QuestionBankPanel.tsx');
    const source = fs.readFileSync(panelPath, 'utf8');

    assert.match(source, /quizApi\.listQuestionBank\(\)/);
    assert.match(source, /quizApi\.importQuestionBankItem\(assessmentId, itemId, draftRevision\)/);
    assert.match(source, /await onImported\(imported\)/);
    assert.match(source, /تحميل بنك الأسئلة/);
    assert.match(source, /إعادة المحاولة/);
    assert.match(source, /لا توجد أسئلة محفوظة في بنك الأسئلة/);
    assert.match(source, /استيراد السؤال/);
    assert.match(source, /QUIZ_CHANGED/);
  });
});
