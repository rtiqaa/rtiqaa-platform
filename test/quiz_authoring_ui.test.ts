import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuestionEditor } from '../src/platform/components/quiz/QuestionEditor.tsx';
import { QuizAuthorPage } from '../src/platform/pages/QuizAuthorPage.tsx';
import { isRouteAllowedForRole, parsePlatformRoute } from '../src/platform/router/platformRouter.ts';
import type { AuthorQuestion } from '../shared/quizContracts.ts';

describe('Quiz Authoring UI Component and Router Unit Tests', () => {
  const mcqQuestion: AuthorQuestion = {
    id: 'q1',
    kind: 'MCQ',
    position: 0,
    prompt: 'ما هي عاصمة المملكة العربية السعودية؟',
    points: 2.5,
    options: [
      { id: 'opt_1', text: 'الرياض' },
      { id: 'opt_2', text: 'جدة' },
    ],
    correctOptionId: 'opt_1',
  };

  const tfQuestion: AuthorQuestion = {
    id: 'q2',
    kind: 'TRUE_FALSE',
    position: 1,
    prompt: 'الشمس تدور حول الأرض.',
    points: 1.5,
    correctAnswer: false,
  };

  const shortQuestion: AuthorQuestion = {
    id: 'q3',
    kind: 'SHORT_ANSWER',
    position: 2,
    prompt: 'اشرح باختصار دورة الماء في الطبيعة.',
    points: 5,
  };

  it('QuestionEditor renders MCQ with prompt, points, and option radios', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuestionEditor, {
        question: mcqQuestion,
        index: 0,
        totalQuestions: 3,
        editable: true,
        onChange: () => {},
        onRemove: () => {},
      })
    );
    assert.match(html, /السؤال 1/);
    assert.match(html, /اختيار من متعدد/);
    assert.match(html, /ما هي عاصمة المملكة العربية السعودية؟/);
    assert.match(html, /الرياض/);
    assert.match(html, /جدة/);
    assert.match(html, /value="2.5"/);
  });

  it('QuestionEditor renders TRUE_FALSE with correct radio selections', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuestionEditor, {
        question: tfQuestion,
        index: 1,
        totalQuestions: 3,
        editable: true,
        onChange: () => {},
        onRemove: () => {},
      })
    );
    assert.match(html, /السؤال 2/);
    assert.match(html, /صح \/ خطأ/);
    assert.match(html, /الشمس تدور حول الأرض/);
    assert.match(html, /صح \(True\)/);
    assert.match(html, /خطأ \(False\)/);
  });

  it('QuestionEditor renders SHORT_ANSWER with explanation notice', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuestionEditor, {
        question: shortQuestion,
        index: 2,
        totalQuestions: 3,
        editable: true,
        onChange: () => {},
        onRemove: () => {},
      })
    );
    assert.match(html, /إجابة قصيرة مقالية/);
    assert.match(html, /اشرح باختصار دورة الماء في الطبيعة/);
    assert.match(html, /السؤال المقالي لا يحتوي على مفتاح تصحيح آلي مسبق/);
  });

  it('QuestionEditor disables all inputs and hides remove buttons when editable is false', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuestionEditor, {
        question: mcqQuestion,
        index: 0,
        totalQuestions: 1,
        editable: false,
        onChange: () => {},
        onRemove: () => {},
      })
    );
    assert.doesNotMatch(html, /حذف السؤال/);
    assert.doesNotMatch(html, /\+ إضافة خيار/);
    assert.match(html, /disabled=""/);
  });

  it('escapes special characters and HTML tags safely', () => {
    const xssQuestion: AuthorQuestion = {
      id: 'q_xss',
      kind: 'SHORT_ANSWER',
      position: 0,
      prompt: '<script>alert("xss")</script> & <b>test</b>',
      points: 1,
    };
    const html = renderToStaticMarkup(
      React.createElement(QuestionEditor, {
        question: xssQuestion,
        index: 0,
        totalQuestions: 1,
        editable: true,
        onChange: () => {},
        onRemove: () => {},
      })
    );
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  });

  it('routing permissions enforce teacher/admin access to quiz-author', () => {
    assert.equal(isRouteAllowedForRole('quiz-author', 'TEACHER'), true);
    assert.equal(isRouteAllowedForRole('quiz-author', 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('quiz-author', 'SUPER_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('quiz-author', 'STUDENT'), false);
    assert.equal(isRouteAllowedForRole('quiz-author', 'PARENT'), false);
  });

  it('parses /platform/quiz-author/:id correctly', () => {
    const parsed = parsePlatformRoute({
      pathname: '/platform/quiz-author/assess-999',
      hash: '',
      search: '',
    });
    assert.equal(parsed.isPlatform, true);
    assert.equal(parsed.page, 'quiz-author');
    assert.equal(parsed.id, 'assess-999');
  });
});
