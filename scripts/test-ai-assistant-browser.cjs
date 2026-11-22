// Run against the local development server. Install Playwright separately or
// set RTIQA_PLAYWRIGHT_MODULE to its module path; no application dependency change.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const nodePath = require('node:path');
const { build } = require('esbuild');

let chromium = null;
const base = process.env.RTIQA_ASSISTANT_BASE_URL || 'http://127.0.0.1:3000';
let browser = null;
let fixtureScript = '';
let stylesheets = [];


const buildAssistantFixture = async () => {
  const result = await build({
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.DEV': 'false' },
    stdin: {
      resolveDir: nodePath.resolve(__dirname, '..'),
      loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { AIChat } from './src/platform/components/ai/AIChat.tsx';
        import { AIAssistantPage } from './src/platform/pages/AIAssistantPage.tsx';
        const { role, identityPage } = document.body.dataset;
        window.assistantIdentity = { user: { id: 'user-1', role }, organization: { id: 'school-1' } };
        function Fixture() {
          const [, refresh] = React.useState(0);
          window.changeIdentity = identity => {
            window.assistantIdentity = identity;
            refresh(value => value + 1);
          };
          return identityPage === 'true'
            ? <AIAssistantPage />
            : <AIChat userRole={role} userName="مستخدم تجريبي" />;
        }
        createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture /></React.StrictMode>);
      `,
    },
    plugins: [{
      name: 'assistant-test-identity',
      setup(builder) {
        builder.onResolve({ filter: /PlatformAuthContext$/ }, () => ({ path: 'identity', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: 'export const usePlatformAuth = () => window.assistantIdentity;',
        }));
      },
    }],
  });
  return result.outputFiles[0].text;
};

before(async () => {
  ({ chromium } = await import(process.env.RTIQA_PLAYWRIGHT_MODULE || 'playwright'));
  const homepage = await fetch(base);
  assert.ok(homepage.ok, 'the local app must be running');
  stylesheets = (await homepage.text()).match(/<link\b[^>]*rel="stylesheet"[^>]*>/g) || [];
  assert.ok(stylesheets.length, 'the frontend must expose compiled styles');
  fixtureScript = await buildAssistantFixture();
  browser = await chromium.launch({
    headless: true,
    ...(process.env.RTIQA_CHROMIUM_PATH ? { executablePath: process.env.RTIQA_CHROMIUM_PATH } : {}),
    args: ['--no-sandbox'],
  });
});
after(async () => { await browser?.close(); });

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const conversation = (id, title) => ({ id, title, systemPromptType: 'teacher_assistant' });
const message = (id, content) => ({
  id, content, role: 'assistant', createdAt: '2026-10-11T12:00:00Z', inputTokens: 0, outputTokens: 0,
});
const reply = (text = 'استجابة المساعد') => ({
  text, conversationId: 'new-conversation', messageId: 'reply-1', inputTokens: 10, outputTokens: 20,
});
const json = (route, data, status = 200) => route.fulfill({ status, json: { success: status < 400, ...data } });

const openAssistant = async ({ history = [], role = 'TEACHER', handle, viewport, identityPage = false } = {}) => {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/v1/**', async route => {
    const requestPath = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (await handle?.(route, requestPath)) return;
    if (requestPath === '/ai/conversations') return json(route, { data: history });
    if (requestPath === '/courses') return json(route, { data: [{ id: 'course-1', title: 'الرياضيات' }, { id: 'course-2', title: 'العلوم' }] });
    if (requestPath === '/courses/course-1') return json(route, { data: { id: 'course-1', title: 'الرياضيات', lessons: [{ id: 'lesson-1', courseId: 'course-1', title: 'الدوال' }] } });
    if (requestPath === '/courses/course-2') return json(route, { data: { id: 'course-2', title: 'العلوم', lessons: [{ id: 'lesson-2', courseId: 'course-2', title: 'الطاقة' }] } });
    if (requestPath === '/ai/usage') return json(route, { data: { summary: { usedQuotaPercentage: 20, totalTokens: 100, requestsCount: 2, totalCostUsd: 0.01 } } });
    if (requestPath === '/ai/chat') return json(route, { data: reply() });
    return json(route, { data: { messages: [message(requestPath, `رسالة ${requestPath.split('/').pop()}`)] } });
  });
  await page.route('**/assistant-browser-fixture.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: fixtureScript,
  }));
  await page.route('**/assistant-browser-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="ar" dir="rtl"><head>${stylesheets.join('')}</head>
      <body data-role="${role}" data-identity-page="${identityPage}"><main id="root"></main>
      <script type="module" src="/assistant-browser-fixture.js"></script></body></html>`,
  }));
  await page.goto(base + '/assistant-browser-fixture');
  await page.getByRole('log', { name: 'رسائل المساعد الذكي' }).waitFor();
  return {
    page, errors, context,
    input: page.getByRole('textbox', { name: 'سؤالك للمساعد الذكي' }),
    close: async () => { assert.deepEqual(errors, []); await context.close(); },
  };
};

test('the application renders the invitation page from a direct platform URL', async () => {
  const page = await browser.newPage();
  try {
    const response = await page.goto(base + '/platform/accept-invite');
    assert.equal(response.status(), 200);
    await page.getByRole('heading', { name: 'قبول دعوة الانضمام' }).waitFor({ timeout: 10000 });
  } finally {
    await page.close();
  }
});

test('a delayed initial history response cannot undo a new conversation', async () => {
  const gate = deferred();
  const ui = await openAssistant({ handle: async (route, path) => {
    if (path !== '/ai/conversations') return false;
    await gate.promise;
    await json(route, { data: [conversation('a', 'المحادثة الأولى')] });
    return true;
  } });
  await ui.page.getByRole('button', { name: 'محادثة ذكية جديدة' }).click();
  gate.resolve();
  const first = ui.page.getByRole('button', { name: 'المحادثة الأولى', exact: true });
  await first.waitFor();
  assert.equal(await first.getAttribute('aria-pressed'), 'false');
  assert.equal(await ui.page.getByRole('log').getByText('رسالة a').count(), 0);
  await ui.close();
});

test('switching conversations ignores stale message responses and supports keyboard selection', async () => {
  const gate = deferred();
  const ui = await openAssistant({
    history: [conversation('a', 'المحادثة الأولى'), conversation('b', 'المحادثة الثانية')],
    handle: async (route, path) => {
      if (path !== '/ai/conversations/a') return false;
      await gate.promise;
      await json(route, { data: { messages: [message('old-a', 'رد قديم لا يجب عرضه')] } });
      return true;
    },
  });
  const second = ui.page.getByRole('button', { name: 'المحادثة الثانية', exact: true });
  await second.focus();
  await ui.page.keyboard.press('Enter');
  await ui.page.getByText('رسالة b', { exact: true }).waitFor();
  gate.resolve();
  await ui.page.waitForLoadState('networkidle');
  assert.equal(await ui.page.getByText('رد قديم لا يجب عرضه', { exact: true }).count(), 0);
  assert.equal(await second.getAttribute('aria-pressed'), 'true');
  await ui.close();
});

test('failed submissions preserve the draft; retry sends once with the selected context', async () => {
  const gate = deferred();
  const requests = [];
  let details = 0;
  const ui = await openAssistant({ handle: async (route, path) => {
    if (path.startsWith('/ai/conversations/')) { details++; return false; }
    if (path !== '/ai/chat') return false;
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) await json(route, { message: 'تعذر الاتصال مؤقتًا' }, 503);
    else { await gate.promise; await json(route, { data: reply('تم إعداد الخطة') }); }
    return true;
  } });
  await ui.input.waitFor({ state: 'visible' });
  await ui.page.getByRole('combobox', { name: 'المقرر الدراسي' }).selectOption('course-1');
  await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).selectOption('lesson-1');
  await ui.page.getByRole('button', { name: 'تحضير الدروس', exact: true }).click();
  await ui.input.fill('  أعد خطة درس عن الدوال  ');
  await ui.input.press('Enter');
  await ui.page.getByRole('alert').getByText('تعذر الاتصال مؤقتًا').waitFor();
  assert.equal((await ui.input.inputValue()).trim(), 'أعد خطة درس عن الدوال');
  assert.equal(await ui.page.getByRole('log').getByText('أعد خطة درس عن الدوال', { exact: true }).count(), 0);
  await ui.page.getByRole('button', { name: 'إعادة الإرسال', exact: true }).click();
  await ui.page.getByText('مرشد رتقاء يفكّر ويحلل المخرجات...').waitFor();
  assert.equal(await ui.input.isDisabled(), true);
  assert.equal(await ui.page.getByRole('button', { name: 'محادثة ذكية جديدة' }).isDisabled(), true);
  gate.resolve();
  await ui.page.getByText('تم إعداد الخطة', { exact: true }).waitFor();
  await ui.page.waitForLoadState('networkidle');
  assert.equal(await ui.input.inputValue(), '');
  assert.equal(requests.length, 2);
  assert.equal(details, 0, 'successful new replies must not be replaced by a redundant history detail request');
  assert.deepEqual(requests[1], { prompt: 'أعد خطة درس عن الدوال', courseId: 'course-1', lessonId: 'lesson-1', feature: 'lesson_planner' });
  await ui.close();
});

test('history and message failures are visible and recoverable without sending into an unloaded chat', async () => {
  let historyFails = true;
  let messagesFail = true;
  const ui = await openAssistant({ handle: async (route, path) => {
    if (path === '/ai/conversations') {
      if (historyFails) await json(route, { message: 'network error' }, 503);
      else await json(route, { data: [conversation('a', 'المحادثة الأولى')] });
      return true;
    }
    if (path === '/ai/conversations/a' && messagesFail) { await json(route, { message: 'network error' }, 503); return true; }
    return false;
  } });
  await ui.page.getByRole('button', { name: 'إعادة تحميل السجل' }).waitFor();
  historyFails = false;
  await ui.page.getByRole('button', { name: 'إعادة تحميل السجل' }).click();
  await ui.page.getByRole('button', { name: 'المحادثة الأولى', exact: true }).click();
  await ui.page.getByRole('button', { name: 'إعادة تحميل الرسائل' }).waitFor();
  assert.equal(await ui.input.isDisabled(), true);
  messagesFail = false;
  await ui.page.getByRole('button', { name: 'إعادة تحميل الرسائل' }).click();
  await ui.page.getByText('رسالة a', { exact: true }).waitFor();
  assert.equal(await ui.input.isDisabled(), false);
  await ui.close();
});

test('Shift+Enter and IME composition do not submit; parent suggestions match the parent role', async () => {
  let sent = 0;
  const ui = await openAssistant({ role: 'PARENT', handle: (_route, path) => {
    if (path === '/ai/chat') sent++;
    return false;
  } });
  await ui.page.getByRole('button', { name: 'دعم التعلم في المنزل', exact: true }).click();
  assert.match(await ui.input.inputValue(), /أنشطة منزلية/);
  await ui.input.fill('سؤال تعليمي');
  await ui.input.press('Shift+Enter');
  assert.equal(await ui.input.inputValue(), 'سؤال تعليمي\n');
  await ui.input.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })));
  assert.equal(sent, 0);
  await ui.input.press('Enter');
  await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
  assert.equal(sent, 1);
  await ui.close();
});

test('clipboard failure is announced; copied status waits for actual clipboard completion', async () => {
  const ui = await openAssistant({ history: [conversation('a', 'المحادثة الأولى')] });
  await ui.page.getByText('رسالة a', { exact: true }).waitFor();
  await ui.page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: () => Promise.reject(new Error('Permission denied')) },
  }));
  const copy = ui.page.getByRole('button', { name: 'نسخ رد المساعد' });
  await copy.click();
  await ui.page.getByRole('alert').getByText('تعذر نسخ الرد. يمكنك تحديد النص ونسخه يدويًا.').waitFor();
  assert.equal(await ui.page.getByText('تم نسخ الرد.', { exact: true }).count(), 0);
  await ui.page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: text => new Promise(resolve => { window.finishCopy = () => { window.copiedText = text; resolve(); }; }) },
  }));
  await copy.click();
  assert.equal(await copy.isDisabled(), true);
  assert.equal(await ui.page.getByText('تم نسخ الرد.', { exact: true }).count(), 0);
  await ui.page.evaluate(() => window.finishCopy());
  await ui.page.getByRole('status').getByText('تم نسخ الرد.', { exact: true }).waitFor();
  assert.equal(await ui.page.evaluate(() => window.copiedText), 'رسالة a');
  await ui.close();
});

test('mobile assistant fits its viewport and retains visible deletion controls', async () => {
  const ui = await openAssistant({ history: [conversation('a', 'المحادثة الأولى')], viewport: { width: 390, height: 844 } });
  await ui.page.getByText('رسالة a', { exact: true }).waitFor();
  assert.equal(await ui.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const remove = ui.page.getByRole('button', { name: 'حذف المحادثة: المحادثة الأولى' });
  assert.equal(await remove.evaluate(element => getComputedStyle(element).opacity), '1');
  await remove.click();
  await ui.page.getByText('لا توجد محادثات سابقة بعد. ابدأ بطرح سؤالك الآن!').waitFor();
  assert.equal(await ui.page.getByText('رسالة a', { exact: true }).count(), 0);
  await ui.close();
});

test('course details supply lessons; stale details and failed loads cannot select an old lesson', async () => {
  const gate = deferred();
  let fail = true;
  const requests = [];
  const ui = await openAssistant({ handle: async (route, path) => {
    if (path === '/courses/course-1') {
      await gate.promise;
      await json(route, { data: { id: 'course-1', lessons: [{ id: 'old', title: 'درس قديم' }] } });
      return true;
    }
    if (path === '/courses/course-2' && fail) {
      await json(route, { message: 'Forbidden' }, 403);
      return true;
    }
    if (path === '/ai/chat') requests.push(route.request().postDataJSON());
    return false;
  } });
  const courses = ui.page.getByRole('combobox', { name: 'المقرر الدراسي' });
  await ui.input.fill('مسودة لا ينبغي استبدالها');
  await courses.selectOption('course-1');
  await ui.page.getByText('جاري تحميل دروس المقرر...').waitFor();
  assert.equal(await ui.input.isDisabled(), true);
  assert.equal(await ui.page.getByRole('button', { name: /خطة درس خماسية نموذجية/ }).isDisabled(), true);
  assert.equal(await ui.input.inputValue(), 'مسودة لا ينبغي استبدالها');
  await courses.selectOption('course-2');
  await ui.page.getByRole('button', { name: 'إعادة تحميل الدروس' }).waitFor();
  gate.resolve();
  await ui.page.waitForLoadState('networkidle');
  assert.equal(await ui.page.getByRole('option', { name: 'درس قديم' }).count(), 0);
  assert.equal(await ui.input.isDisabled(), true);
  fail = false;
  await ui.page.getByRole('button', { name: 'إعادة تحميل الدروس' }).click();
  await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).selectOption('lesson-2');
  await ui.input.fill('اشرح الطاقة');
  await ui.input.press('Enter');
  await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].courseId, 'course-2');
  assert.equal(requests[0].lessonId, 'lesson-2');
  await courses.selectOption('');
  assert.equal(await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).count(), 0);
  await ui.close();
});

test('pending send blocks duplicate send, conversation switching and deletion', async () => {
  const gate = deferred();
  let sent = 0;
  let deleted = 0;
  const ui = await openAssistant({ history: [conversation('a', 'المحادثة الأولى')], handle: async (route, path) => {
    if (route.request().method() === 'DELETE') deleted++;
    if (path !== '/ai/chat') return false;
    sent++;
    await gate.promise;
    await json(route, { data: reply() });
    return true;
  } });
  await ui.page.getByText('رسالة a', { exact: true }).waitFor();
  await ui.input.fill('سؤال واحد');
  await ui.input.press('Enter');
  await ui.page.getByText('مرشد رتقاء يفكّر ويحلل المخرجات...').waitFor();
  await ui.input.evaluate(element => {
    element.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    element.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  assert.equal(await ui.page.getByRole('button', { name: 'المحادثة الأولى', exact: true }).isDisabled(), true);
  assert.equal(await ui.page.getByRole('button', { name: 'حذف المحادثة: المحادثة الأولى' }).isDisabled(), true);
  gate.resolve();
  await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
  assert.equal(sent, 1);
  assert.equal(deleted, 0);
  await ui.close();
});

test('pending deletion blocks sends and duplicate deletion; failure preserves messages and history', async () => {
  const gate = deferred();
  let deleted = 0;
  let sent = 0;
  const ui = await openAssistant({ history: [conversation('a', 'المحادثة الأولى')], handle: async (route, path) => {
    if (path === '/ai/chat') sent++;
    if (route.request().method() !== 'DELETE') return false;
    deleted++;
    await gate.promise;
    await json(route, { message: 'Temporary failure' }, 503);
    return true;
  } });
  await ui.page.getByText('رسالة a', { exact: true }).waitFor();
  await ui.input.fill('مسودة محفوظة');
  const remove = ui.page.getByRole('button', { name: 'حذف المحادثة: المحادثة الأولى' });
  await remove.click();
  assert.equal(await remove.isDisabled(), true);
  assert.equal(await ui.input.isDisabled(), true);
  await remove.evaluate(element => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await ui.input.evaluate(element => element.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  gate.resolve();
  await ui.page.getByRole('alert').getByText('تعذر حذف المحادثة. لم يُحذف سجلها.').waitFor();
  assert.equal(deleted, 1);
  assert.equal(sent, 0);
  assert.equal(await ui.input.inputValue(), 'مسودة محفوظة');
  assert.equal(await ui.input.isDisabled(), false);
  assert.equal(await ui.page.getByText('رسالة a', { exact: true }).count(), 1);
  assert.equal(await ui.page.getByRole('button', { name: 'المحادثة الأولى', exact: true }).count(), 1);
  await ui.close();
});

test('deleting another conversation preserves recovery for a failed active message load', async () => {
  let fail = true;
  const ui = await openAssistant({ history: [conversation('a', 'المحادثة الأولى'), conversation('b', 'المحادثة الثانية')], handle: async (route, path) => {
    if (path === '/ai/conversations/a' && fail) {
      await json(route, { message: 'Temporary failure' }, 503);
      return true;
    }
    return false;
  } });
  await ui.page.getByRole('button', { name: 'إعادة تحميل الرسائل' }).waitFor();
  await ui.page.getByRole('button', { name: 'حذف المحادثة: المحادثة الثانية' }).click();
  await ui.page.getByRole('button', { name: 'المحادثة الثانية', exact: true }).waitFor({ state: 'detached' });
  fail = false;
  await ui.page.getByRole('button', { name: 'إعادة تحميل الرسائل' }).click();
  await ui.page.getByText('رسالة a', { exact: true }).waitFor();
  assert.equal(await ui.input.isDisabled(), false);
  await ui.close();
});

test('account, organization and role changes discard drafts and late send replies', async () => {
  const identities = [
    { user: { id: 'user-2', role: 'TEACHER' }, organization: { id: 'school-1' } },
    { user: { id: 'user-1', role: 'TEACHER' }, organization: { id: 'school-2' } },
    { user: { id: 'user-1', role: 'STUDENT' }, organization: { id: 'school-1' } },
  ];
  for (const identity of identities) {
    const gate = deferred();
    const ui = await openAssistant({ identityPage: true, handle: async (route, path) => {
      if (path !== '/ai/chat') return false;
      await gate.promise;
      await json(route, { data: reply('رد الحساب السابق') });
      return true;
    } });
    await ui.input.fill('مسودة الحساب السابق');
    await ui.input.press('Enter');
    await ui.page.getByText('مرشد رتقاء يفكّر ويحلل المخرجات...').waitFor();
    await ui.page.evaluate(currentIdentity => window.changeIdentity(currentIdentity), identity);
    await ui.page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    gate.resolve();
    await ui.page.waitForLoadState('networkidle');
    assert.equal(await ui.page.getByText('رد الحساب السابق', { exact: true }).count(), 0);
    assert.equal(await ui.input.inputValue(), '');
    assert.equal(await ui.input.isDisabled(), false);
    await ui.close();
  }
});

test('all supported roles send with their mode on a narrow RTL viewport', async () => {
  for (const [role, feature] of [['STUDENT', 'student_tutor'], ['TEACHER', 'teacher_assistant'], ['PARENT', 'parent_assistant'], ['ORG_ADMIN', 'teacher_assistant']]) {
    const requests = [];
    const ui = await openAssistant({ role, viewport: { width: 390, height: 844 }, handle: (route, path) => {
      if (path === '/ai/chat') requests.push(route.request().postDataJSON());
      return false;
    } });
    await ui.input.fill('سؤال تعليمي');
    await ui.input.press('Enter');
    await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].feature, feature);
    assert.equal(await ui.page.evaluate(() => document.documentElement.dir), 'rtl');
    assert.equal(await ui.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.equal(await ui.page.getByRole('log').getAttribute('aria-live'), 'polite');
    await ui.close();
  }
});

test('parent uses general context without protected selectors or academic requests on mobile RTL', async () => {
  const academic = [];
  const requests = [];
  const ui = await openAssistant({ role: 'PARENT', viewport: { width: 390, height: 844 }, handle: (route, path) => {
    if (path.startsWith('/courses')) academic.push(path);
    if (path === '/ai/chat') requests.push(route.request().postDataJSON());
    return false;
  } });
  assert.equal(await ui.page.getByRole('combobox', { name: 'المقرر الدراسي' }).count(), 0);
  assert.equal(await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).count(), 0);
  await ui.page.getByText('سياق عام لدعم الأسرة').waitFor();
  await ui.input.fill('كيف أدعم التعلم في المنزل؟');
  await ui.input.press('Enter');
  await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
  assert.deepEqual(academic, []);
  assert.equal(requests[0].courseId, undefined);
  assert.equal(requests[0].lessonId, undefined);
  assert.equal(await ui.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.documentElement.dir === 'rtl'), true);
  await ui.close();
});

test('student, primary/assigned teacher and admins display exactly the API-authorized options', async () => {
  for (const role of ['STUDENT', 'TEACHER', 'ORG_ADMIN', 'SUPER_ADMIN']) {
    const allowed = role === 'TEACHER'
      ? [{ id: 'primary', title: 'مقرر أساسي' }, { id: 'assigned', title: 'مقرر بتكليف حالي' }]
      : [{ id: 'allowed', title: 'مقرر مصرح' }];
    const details = [];
    const ui = await openAssistant({ role, handle: async (route, path) => {
      if (path === '/courses') { await json(route, { data: allowed }); return true; }
      if (path.startsWith('/courses/')) {
        const id = path.split('/').pop();
        details.push(id);
        assert.ok(allowed.some(course => course.id === id));
        await json(route, { data: { id, lessons: [{ id: `lesson-${id}`, title: 'درس مصرح' }] } });
        return true;
      }
      return false;
    } });
    const selector = ui.page.getByRole('combobox', { name: 'المقرر الدراسي' });
    await selector.selectOption(allowed[0].id);
    assert.deepEqual(await selector.locator('option').evaluateAll(options => options.map(option => option.value)), ['', ...allowed.map(course => course.id)]);
    const lessons = ui.page.getByRole('combobox', { name: 'الدرس', exact: true });
    await lessons.selectOption(`lesson-${allowed[0].id}`);
    assert.deepEqual(await lessons.locator('option').evaluateAll(options => options.map(option => option.value)), ['', `lesson-${allowed[0].id}`]);
    assert.ok(details.length > 0);
    await ui.close();
  }
});

test('course list loading, failure and empty states keep general chat available', async () => {
  const gate = deferred();
  let fail = true;
  const ui = await openAssistant({ handle: async (route, path) => {
    if (path !== '/courses') return false;
    await gate.promise;
    await json(route, fail ? { message: 'Unavailable' } : { data: [] }, fail ? 503 : 200);
    return true;
  } });
  await ui.page.getByText('جاري تحميل المقررات المتاحة...').waitFor();
  assert.equal(await ui.page.getByRole('combobox', { name: 'المقرر الدراسي' }).isDisabled(), true);
  gate.resolve();
  await ui.page.getByRole('button', { name: 'إعادة تحميل المقررات' }).waitFor();
  assert.equal(await ui.input.isDisabled(), false);
  fail = false;
  await ui.page.getByRole('button', { name: 'إعادة تحميل المقررات' }).click();
  await ui.page.getByText('لا توجد مقررات متاحة لحسابك. يمكنك استخدام السياق العام.').waitFor();
  assert.equal(await ui.page.getByRole('combobox', { name: 'المقرر الدراسي' }).isDisabled(), true);
  await ui.input.fill('سؤال عام');
  await ui.input.press('Enter');
  await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
  await ui.close();
});

test('course changes clear the prior lesson while new details load and in the next request', async () => {
  const gate = deferred();
  const requests = [];
  const ui = await openAssistant({ handle: async (route, path) => {
    if (path === '/courses/course-2') await gate.promise;
    if (path === '/ai/chat') requests.push(route.request().postDataJSON());
    return false;
  } });
  const courses = ui.page.getByRole('combobox', { name: 'المقرر الدراسي' });
  await courses.selectOption('course-1');
  await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).selectOption('lesson-1');
  await courses.selectOption('course-2');
  await ui.page.getByText('جاري تحميل دروس المقرر...').waitFor();
  assert.equal(await ui.page.getByRole('option', { name: 'الدوال', exact: true }).count(), 0);
  assert.equal(await ui.input.isDisabled(), true);
  gate.resolve();
  const lessons = ui.page.getByRole('combobox', { name: 'الدرس', exact: true });
  await lessons.waitFor();
  assert.equal(await lessons.inputValue(), '');
  await ui.input.fill('سؤال في المقرر الثاني');
  await ui.input.press('Enter');
  await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
  assert.equal(requests[0].courseId, 'course-2');
  assert.equal(requests[0].lessonId, undefined);
  await ui.close();
});

test('role and institution changes discard academic IDs while new course options load', async () => {
  for (const next of [
    { user: { id: 'user-1', role: 'PARENT' }, organization: { id: 'school-1' } },
    { user: { id: 'user-1', role: 'ORG_ADMIN' }, organization: { id: 'school-2' } },
  ]) {
    const gate = deferred();
    let changed = false;
    const requests = [];
    const ui = await openAssistant({ identityPage: true, handle: async (route, path) => {
      if (path === '/courses') {
        if (changed) await gate.promise;
        await json(route, { data: changed ? [{ id: 'new-course', title: 'مقرر المؤسسة الجديدة' }] : [{ id: 'course-1', title: 'مقرر المؤسسة السابقة' }] });
        return true;
      }
      if (path === '/ai/chat') requests.push(route.request().postDataJSON());
      return false;
    } });
    await ui.page.getByRole('combobox', { name: 'المقرر الدراسي' }).selectOption('course-1');
    await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).selectOption('lesson-1');
    changed = true;
    await ui.page.evaluate(nextIdentity => window.changeIdentity(nextIdentity), next);
    if (next.user.role === 'PARENT') await ui.page.getByText('سياق عام لدعم الأسرة').waitFor();
    else await ui.page.getByText('جاري تحميل المقررات المتاحة...').waitFor();
    assert.equal(await ui.page.getByRole('option', { name: 'مقرر المؤسسة السابقة', exact: true }).count(), 0);
    assert.equal(await ui.page.getByRole('combobox', { name: 'الدرس', exact: true }).count(), 0);
    gate.resolve();
    await ui.input.fill('سؤال بعد تبديل السياق');
    await ui.input.press('Enter');
    await ui.page.getByText('استجابة المساعد', { exact: true }).waitFor();
    assert.equal(requests[0].courseId, undefined);
    assert.equal(requests[0].lessonId, undefined);
    await ui.close();
  }
});

test('late course lists from the previous institution never replace the current options', async () => {
  const gate = deferred();
  let changed = false;
  const ui = await openAssistant({ identityPage: true, handle: async (route, path) => {
    if (path !== '/courses') return false;
    const old = !changed;
    if (old) await gate.promise;
    await json(route, { data: [{ id: old ? 'old' : 'new', title: old ? 'مقرر قديم متأخر' : 'مقرر المؤسسة الجديدة' }] });
    return true;
  } });
  await ui.page.getByText('جاري تحميل المقررات المتاحة...').waitFor();
  changed = true;
  await ui.page.evaluate(() => window.changeIdentity({ user: { id: 'user-1', role: 'ORG_ADMIN' }, organization: { id: 'school-2' } }));
  await ui.page.getByRole('option', { name: 'مقرر المؤسسة الجديدة', exact: true }).waitFor({ state: 'attached' });
  gate.resolve();
  await ui.page.waitForLoadState('networkidle');
  assert.equal(await ui.page.getByRole('option', { name: 'مقرر قديم متأخر', exact: true }).count(), 0);
  assert.equal(await ui.page.getByRole('combobox', { name: 'المقرر الدراسي' }).inputValue(), '');
  await ui.close();
});
