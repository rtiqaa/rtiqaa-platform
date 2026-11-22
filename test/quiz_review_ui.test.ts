import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuizReviewPage } from '../src/platform/pages/QuizReviewPage.tsx';
import { isRouteAllowedForRole, parsePlatformRoute } from '../src/platform/router/platformRouter.ts';
import type { StaffReviewDto } from '../shared/quizContracts.ts';

describe('Quiz Teacher Review UI Component and Router Unit Tests (Task 10)', () => {
  const sampleReviewNeedingReview: StaffReviewDto = {
    attemptId: 'att-123',
    studentId: 'stud-1',
    studentName: 'أحمد محمود',
    status: 'NEEDS_REVIEW',
    reviewRevision: 1,
    answers: [
      { questionId: 'mcq-1', value: 'opt-a' },
      { questionId: 'short-1', value: 'هذه إجابة الطالب المقالية المفصلة.' },
    ],
    requiredManualIds: ['short-1'],
    marks: [{ questionId: 'short-1', score: 3.5 }],
  };

  const sampleReviewGraded: StaffReviewDto = {
    attemptId: 'att-456',
    studentId: 'stud-2',
    studentName: 'فاطمة علي',
    status: 'GRADED',
    reviewRevision: 2,
    answers: [
      { questionId: 'short-1', value: 'إجابة مكتملة وصحيحة.' },
    ],
    requiredManualIds: ['short-1'],
    marks: [{ questionId: 'short-1', score: 5.0 }],
    result: {
      score: 9.5,
      maxScore: 10,
      gradingSource: 'QUIZ_REVIEW',
      gradedAt: '2026-10-22T10:00:00Z',
    },
  };

  it('QuizReviewPage renders loading state initially when mounted without cached queue', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, { assessmentId: 'test-assessment-1' })
    );
    assert.match(html, /جاري تحميل قائمة تصحيح ومراجعة الاختبار/);
  });

  it('QuizReviewPage renders review container with assessmentId', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, { assessmentId: 'ass-99' })
    );
    assert.ok(html.length > 0);
  });

  it('routing permissions enforce staff-only access for quiz-review', () => {
    assert.equal(isRouteAllowedForRole('quiz-review', 'SUPER_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('quiz-review', 'ORG_ADMIN'), true);
    assert.equal(isRouteAllowedForRole('quiz-review', 'TEACHER'), true);
    assert.equal(isRouteAllowedForRole('quiz-review', 'STUDENT'), false);
    assert.equal(isRouteAllowedForRole('quiz-review', 'PARENT'), false);
    assert.equal(isRouteAllowedForRole('quiz-review', 'PENDING'), false);
    assert.equal(isRouteAllowedForRole('quiz-review', 'GUEST'), false);
  });

  it('parses /platform/quiz-review/:assessmentId and /platform/quiz-review/attempt/:attemptId correctly', () => {
    const queueRoute = parsePlatformRoute({
      pathname: '/platform/quiz-review/assessment-xyz',
      hash: '',
      search: '',
    });
    assert.equal(queueRoute.isPlatform, true);
    assert.equal(queueRoute.page, 'quiz-review');
    assert.equal(queueRoute.id, 'assessment-xyz');

    const attemptRoute = parsePlatformRoute({
      pathname: '/platform/quiz-review/attempt/att-abc-456',
      hash: '',
      search: '',
    });
    assert.equal(attemptRoute.isPlatform, true);
    assert.equal(attemptRoute.page, 'quiz-review');
    assert.equal(attemptRoute.subPage, 'attempt');
    assert.equal(attemptRoute.id, 'att-abc-456');
  });

  it('renders queue items with student names, attempt statuses, and load-more button when paginated', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, {
        assessmentId: 'ass-1',
        initialQueue: [sampleReviewNeedingReview, sampleReviewGraded],
        initialNextCursor: 'cursor_page_2',
      })
    );

    assert.match(html, /أحمد محمود/);
    assert.match(html, /بانتظار التصحيح/);
    assert.match(html, /فاطمة علي/);
    assert.match(html, /تم الاعتماد/);
    assert.match(html, /9\.5 \/ 10/);
    assert.match(html, /تحميل المزيد من المحاولات/);
  });

  it('renders empty queue message when no attempts require review', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, {
        assessmentId: 'ass-empty',
        initialQueue: [],
      })
    );
    assert.match(html, /لا توجد محاولات مقدمة بانتظار المراجعة أو التصحيح/);
  });

  it('renders single attempt review with student answer text and required manual question mark input', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, {
        assessmentId: 'ass-1',
        attemptId: 'att-123',
        initialReview: sampleReviewNeedingReview,
      })
    );

    assert.match(html, /مراجعة وتصحيح محاولة الطالب: أحمد محمود/);
    assert.match(html, /هذه إجابة الطالب المقالية المفصلة\./);
    assert.match(html, /السؤال المقالي 1/);
    assert.match(html, /قيد المراجعة \(إصدار المراجعة: 1\)/);
    assert.match(html, /حفظ كمسودة مراجعة/);
    assert.match(html, /اعتماد النتيجة النهائية/);
    // MCQ question is not rendered as a manual mark input
    assert.doesNotMatch(html, /السؤال المقالي 2/);
  });

  it('renders GRADED attempt in read-only mode with final score badge and no save/finalize buttons', () => {
    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, {
        assessmentId: 'ass-1',
        attemptId: 'att-456',
        initialReview: sampleReviewGraded,
      })
    );

    assert.match(html, /تم الاعتماد النهائي \(الدرجة: 9\.5 \/ 10\)/);
    assert.match(html, /disabled=""/);
    assert.doesNotMatch(html, /حفظ كمسودة مراجعة/);
    assert.doesNotMatch(html, /اعتماد النتيجة النهائية/);
  });

  it('renders conflict resolution interface with canonical server marks when revision conflict occurs', () => {
    const canonical: StaffReviewDto = {
      ...sampleReviewNeedingReview,
      reviewRevision: 2,
      marks: [{ questionId: 'short-1', score: 4.5 }],
    };

    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, {
        assessmentId: 'ass-1',
        attemptId: 'att-123',
        initialReview: sampleReviewNeedingReview,
        initialConflict: true,
        initialCanonicalReview: canonical,
      })
    );

    assert.match(html, /تعارض في إصدار المراجعة/);
    assert.match(html, /4\.5/);
    assert.match(html, /قبول درجات الخادم/);
    assert.match(html, /الاحتفاظ بمسودتي/);
  });

  it('escapes student answers and prompts safely against XSS', () => {
    const xssReview: StaffReviewDto = {
      attemptId: 'att-xss',
      studentId: 'stud-xss',
      studentName: 'الطالب <script>alert("hack")</script>',
      status: 'NEEDS_REVIEW',
      reviewRevision: 0,
      answers: [
        { questionId: 'short-xss', value: '<img src=x onerror=alert(1)> & malicious' },
      ],
      requiredManualIds: ['short-xss'],
      marks: [],
    };

    const html = renderToStaticMarkup(
      React.createElement(QuizReviewPage, {
        assessmentId: 'ass-1',
        attemptId: 'att-xss',
        initialReview: xssReview,
      })
    );

    assert.doesNotMatch(html, /<script>/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x/);
  });
});
