import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import type { AnswerBatchInput, StudentAttemptDto } from '../shared/quizContracts.ts';
import type { useQuizAttempt } from '../src/platform/components/quiz/useQuizAttempt.ts';

// Run the real hook/page with deterministic React scheduling and a deferred API.
// No wall-clock sleeps, browser, database, or provider calls are needed.
const hooksHost = () => {
  const slots: unknown[] = [];
  const cleanups: (() => void)[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const hooks = {
    useState<T>(initial: T) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value: T) => { slots[index] = value; }];
    },
    useRef<T>(initial: T) {
      const index = cursor++;
      slots[index] ??= { current: initial };
      return slots[index];
    },
    useCallback<T>(callback: T, deps: unknown[]) {
      const index = cursor++;
      const previous = slots[index] as { callback: T; deps: unknown[] } | undefined;
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) slots[index] = { callback, deps };
      return (slots[index] as { callback: T }).callback;
    },
    useEffect(effect: () => undefined | (() => void), deps: unknown[]) {
      const index = cursor++;
      const previous = slots[index] as unknown[] | undefined;
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) effects.push(() => {
        const cleanup = effect();
        if (cleanup) cleanups.push(cleanup);
      });
      slots[index] = deps;
    },
  };
  return { hooks, render<T>(render: () => T) {
    cursor = 0; effects = [];
    const result = render();
    effects.forEach(effect => effect());
    return result;
  }, dispose: () => cleanups.forEach(cleanup => cleanup()) };
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const initial: StudentAttemptDto = {
  id: 'attempt', assessmentId: 'quiz', publishedRevision: 1, status: 'IN_PROGRESS', answerRevision: 4,
  questions: [{ id: 'q', kind: 'SHORT_ANSWER', position: 0, prompt: 'Question', points: 1 }],
  answers: [{ questionId: 'q', value: 'old' }], deadline: null, startedAt: '2026-10-30T00:00:00Z', submittedAt: null,
};

const fixture = async (testContext: TestContext, page = false) => {
  const host = hooksHost();
  testContext.after(host.dispose);
  const saves: { input: AnswerBatchInput; response: ReturnType<typeof deferred<StudentAttemptDto>> }[] = [];
  const submits: { revision: number; response: ReturnType<typeof deferred<StudentAttemptDto>> }[] = [];
  const api = {
    getStudentAttempt: () => Promise.resolve(structuredClone(initial)),
    saveAnswers: (_id: string, input: AnswerBatchInput) => {
      const response = deferred<StudentAttemptDto>(); saves.push({ input, response }); return response.promise;
    },
    submit: (_id: string, revision: number) => {
      const response = deferred<StudentAttemptDto>(); submits.push({ revision, response }); return response.promise;
    },
  };
  const bundle = await build({
    entryPoints: [page ? 'src/platform/pages/QuizAttemptPage.tsx' : 'src/platform/components/quiz/useQuizAttempt.ts'],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'quiz-boundaries', setup(builder) {
      builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'fixture' }));
      builder.onResolve({ filter: /services\/quizApi\.ts$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'api'
        ? "export const quizApi = require('quiz-boundary').api;"
        : "import React from 'react-real'; export default React; const h = require('quiz-boundary').hooks; export const useState = h.useState; export const useRef = h.useRef; export const useEffect = h.useEffect; export const useCallback = h.useCallback;" }));
      builder.onResolve({ filter: /^(quiz-boundary|react-real)$/ }, args => ({ path: args.path, external: true }));
    } }],
  });
  const module = { exports: {} as { useQuizAttempt: typeof useQuizAttempt; QuizAttemptPage: (props: { attemptId: string }) => React.ReactNode } };
  const nativeRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(
    (name: string) => name === 'quiz-boundary' ? { api, hooks: host.hooks } : name === 'react-real' ? React : nativeRequire(name), module, module.exports,
  );
  const render = () => host.render(() => module.exports.useQuizAttempt('attempt'));
  const renderPage = () => host.render(() => module.exports.QuizAttemptPage({ attemptId: 'attempt' }));
  if (page) renderPage(); else render();
  await Promise.resolve();
  return { render, renderPage, saves, submits,
    saved: (index = 0) => ({ ...initial, answers: saves[index].input.answers, answerRevision: 5 + index }),
    submitted: { ...initial, status: 'NEEDS_REVIEW' as const, answerRevision: 5 },
  };
}

it('saves the latest edit even when submit runs before React renders again', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  const view = environment.render();
  view.setAnswer('q', 'latest');
  const pending = view.submit();
  assert.equal(environment.saves.length, 1);
  assert.equal(environment.submits.length, 0);
  assert.equal(environment.saves[0].input.answers[0].value, 'latest');
  environment.saves[0].response.resolve(environment.saved()); await Promise.resolve(); await Promise.resolve();
  assert.equal(environment.submits[0].revision, 5);
  environment.submits[0].response.resolve(environment.submitted); await pending;
});

it('locks edits, manual saves and duplicate submits throughout delayed save and submit', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.render().setAnswer('q', 'latest');
  const view = environment.render();
  const pending = view.submit();
  view.setAnswer('q', 'discarded');
  assert.equal(await view.submit(), null);
  assert.equal(await view.save(), null);
  assert.equal(environment.saves.length, 1);
  assert.equal(environment.render().draftAnswers.get('q'), 'latest');
  environment.saves[0].response.resolve(environment.saved()); await Promise.resolve(); await Promise.resolve();
  assert.equal(environment.submits.length, 1);
  assert.equal(await environment.render().submit(), null);
  assert.equal(await environment.render().save(), null);
  environment.submits[0].response.resolve(environment.submitted); await pending;
  assert.equal(await view.submit(), null, 'old callbacks cannot resubmit a successful attempt');
});

it('does not submit over an in-flight save after a newer edit, then saves that edit', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  const view = environment.render();
  view.setAnswer('q', 'first');
  const saving = view.save();
  view.setAnswer('q', 'newer');
  assert.equal(await environment.render().submit(), null);
  assert.equal(environment.submits.length, 0);
  assert.equal(await environment.render().save(), null, 'parallel saves must not race the revision');
  environment.saves[0].response.resolve(environment.saved()); await saving;
  assert.equal(environment.render().saveState, 'UNSAVED');
  const pending = environment.render().submit();
  assert.equal(environment.saves[1].input.answers[0].value, 'newer');
  assert.equal(environment.saves[1].input.expectedAnswerRevision, 5);
  environment.saves[1].response.resolve(environment.saved(1)); await Promise.resolve(); await Promise.resolve();
  assert.equal(environment.submits[0].revision, 6);
  environment.submits[0].response.resolve({ ...environment.submitted, answerRevision: 6 }); await pending;
});

it('keeps a failed save unsaved, never submits it, and allows editing and retry', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.render().setAnswer('q', 'latest');
  const pending = environment.render().submit();
  environment.saves[0].response.reject(new Error('offline'));
  assert.equal(await pending, null);
  const failed = environment.render();
  assert.equal(failed.saveState, 'UNSAVED'); assert.equal(failed.pending, false);
  assert.match(failed.error ?? '', /offline/); assert.equal(environment.submits.length, 0);
  assert.equal(failed.draftAnswers.get('q'), 'latest');
  failed.setAnswer('q', 'retry');
  const retry = environment.render().submit();
  assert.equal(environment.saves[1].input.answers[0].value, 'retry');
  environment.saves[1].response.resolve(environment.saved(1)); await Promise.resolve(); await Promise.resolve();
  environment.submits[0].response.resolve(environment.submitted); await retry;
});

it('blocks submission after a revision conflict', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.render().setAnswer('q', 'latest');
  const pending = environment.render().submit();
  environment.saves[0].response.reject(new Error('409 conflict')); await pending;
  assert.equal(environment.render().saveState, 'CONFLICT');
  assert.equal(await environment.render().submit(), null);
  assert.equal(environment.submits.length, 0);
});

it('unlocks a failed submit and saves subsequent edits before retrying', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  const pending = environment.render().submit();
  environment.submits[0].response.reject(new Error('submit offline')); await pending;
  const view = environment.render();
  assert.equal(view.pending, false); assert.match(view.error ?? '', /submit offline/);
  view.setAnswer('q', 'retry');
  const retry = environment.render().submit();
  environment.saves[0].response.resolve(environment.saved()); await Promise.resolve(); await Promise.resolve();
  environment.submits[1].response.resolve(environment.submitted); await retry;
});

it('retries a failed final submit without resaving unchanged acknowledged answers', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext);
  environment.render().setAnswer('q', 'latest');
  const pending = environment.render().submit();
  environment.saves[0].response.resolve(environment.saved());
  await Promise.resolve(); await Promise.resolve();
  assert.equal(environment.submits[0].revision, 5);
  environment.submits[0].response.reject(new Error('submit offline'));
  assert.equal(await pending, null);
  const failed = environment.render();
  assert.equal(failed.saveState, 'SAVED');
  assert.equal(failed.pending, false);
  assert.equal(failed.draftAnswers.get('q'), 'latest');
  const retry = failed.submit();
  assert.equal(environment.saves.length, 1, 'acknowledged answers need no second save');
  assert.equal(environment.submits.length, 2);
  assert.equal(environment.submits[1].revision, 5);
  assert.equal(await failed.submit(), null, 'retry must also acquire the submit lock');
  environment.submits[1].response.resolve(environment.submitted);
  assert.equal((await retry)?.status, 'NEEDS_REVIEW');
});

const elements = (node: React.ReactNode): React.ReactElement<Record<string, unknown>>[] => {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement(child)) return [];
    const element = child as React.ReactElement<{ children?: React.ReactNode }>;
    return [element, ...elements(element.props.children)];
  });
}

it('disables answer fields, saving and closing confirmation while submission is pending', { timeout: 5000 }, async testContext => {
  const environment = await fixture(testContext, true);
  const button = (text: string) => {
    const found = elements(environment.renderPage()).find(e => e.type === 'button' && e.props.children === text);
    assert.ok(found, text); return found;
  };
  (button('تسليم الاختبار النهائي').props.onClick as () => void)();
  const pending = (button('نعم، تسليم نهائي').props.onClick as () => Promise<void>)();
  const input = elements(environment.renderPage()).find(e => e.type === 'textarea'); assert.ok(input);
  assert.equal(input.props.disabled, true);
  assert.equal(button('حفظ الإجابات').props.disabled, true);
  assert.equal(button('متابعة الإجابة').props.disabled, true);
  environment.submits[0].response.resolve(environment.submitted); await pending;
});
