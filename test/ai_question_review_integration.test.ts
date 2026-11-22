import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuizAuthorPage } from '../src/platform/pages/QuizAuthorPage.tsx';
import type { Assessment } from '../src/platform/types.ts';

it('makes AI review available inside an editable assessment question bank, but not a locked draft', () => {
  const assessment = { id: 'assessment-a', courseId: 'course-a', title: 'Quiz', category: 'QUIZ', maxScore: 10 } as Assessment;
  const render = (editable: boolean) => renderToStaticMarkup(React.createElement(QuizAuthorPage, {
    assessmentId: assessment.id, initialAssessment: assessment,
    initialDraft: { assessmentId: assessment.id, draftRevision: 1, publishedRevision: null, editable, questions: [] },
  }));
  assert.match(render(true), /مراجعة أسئلة الذكاء الاصطناعي/);
  assert.match(render(true), /توليد مقترحات للمراجعة/);
  assert.doesNotMatch(render(false), /مراجعة أسئلة الذكاء الاصطناعي/);
});
