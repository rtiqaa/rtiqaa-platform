import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuizzesListPage } from '../src/platform/pages/QuizzesListPage.tsx';
import { QuizAttemptPage } from '../src/platform/pages/QuizAttemptPage.tsx';
import { isRouteAllowedForRole, parsePlatformRoute } from '../src/platform/router/platformRouter.ts';

describe('Student Quiz Attempt and List UI Component and Router Unit Tests', () => {
  it('QuizzesListPage renders page structure in loading state', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizzesListPage)
    );
    assert.match(html, /جاري تحميل الاختبارات الإلكترونية المتاحة/);
  });

  it('QuizAttemptPage renders loading state initially', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizAttemptPage, { attemptId: 'test-attempt-1' })
    );
    assert.match(html, /جاري تحميل أسئلة الاختبار ومحاولتك/);
  });

  it('routing permissions enforce student-only access to quiz-attempt and student/staff to quizzes', () => {
    assert.equal(isRouteAllowedForRole('quizzes', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('quizzes', 'TEACHER'), true);
    assert.equal(isRouteAllowedForRole('quizzes', 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('quizzes', 'PARENT'), false);

    assert.equal(isRouteAllowedForRole('quiz-attempt', 'STUDENT'), true);
    assert.equal(isRouteAllowedForRole('quiz-attempt', 'TEACHER'), false);
    assert.equal(isRouteAllowedForRole('quiz-attempt', 'ORG_ADMIN'), false);
    assert.equal(isRouteAllowedForRole('quiz-attempt', 'PARENT'), false);
  });

  it('parses /platform/quizzes and /platform/quiz-attempt/:id correctly', () => {
    const listRoute = parsePlatformRoute({
      pathname: '/platform/quizzes',
      hash: '',
      search: '',
    });
    assert.equal(listRoute.isPlatform, true);
    assert.equal(listRoute.page, 'quizzes');

    const attemptRoute = parsePlatformRoute({
      pathname: '/platform/quiz-attempt/attempt-abc-123',
      hash: '',
      search: '',
    });
    assert.equal(attemptRoute.isPlatform, true);
    assert.equal(attemptRoute.page, 'quiz-attempt');
    assert.equal(attemptRoute.id, 'attempt-abc-123');
  });
});
