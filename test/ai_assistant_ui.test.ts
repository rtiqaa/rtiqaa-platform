import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { AIInput } from '../src/platform/components/ai/AIInput';
import { AIMessage } from '../src/platform/components/ai/AIMessage';
import type { AIMessage as Message } from '../src/platform/types';

const inputProps = { value: '', onChange() {}, onSend: async () => true, isLoading: false };
const message: Message = {
  id: 'reply-1', conversationId: 'conversation-1', organizationId: 'school-1', userId: 'user-1',
  role: 'assistant', content: '', inputTokens: 0, outputTokens: 0, createdAt: '2026-10-11T12:00:00Z',
};

it('assistant composer has a connected label and keyboard instructions', () => {
  const html = renderToStaticMarkup(React.createElement(AIInput, inputProps));
  const labelId = html.match(/<label for="([^"]+)"/)?.[1];
  assert.ok(labelId);
  assert.ok(html.includes(`id="${labelId}"`));
  assert.ok(html.includes(`aria-describedby="${labelId}-hint"`));
  assert.match(html, /Enter للإرسال/);
  assert.match(html, /Shift \+ Enter لسطر جديد/);
});

it('parent composer suggests family support rather than student exercises', () => {
  const html = renderToStaticMarkup(React.createElement(AIInput, { ...inputProps, userRole: 'PARENT' }));
  assert.match(html, /دعم التعلم في المنزل/);
  assert.match(html, /التواصل مع المعلم/);
  assert.doesNotMatch(html, /اختبر فهمي بسؤال توجيهي/);
});

it('composer prevents submission and changing suggestions while history is loading', () => {
  const html = renderToStaticMarkup(React.createElement(AIInput, { ...inputProps, value: 'سؤال محفوظ', disabled: true }));
  assert.match(html, /<textarea[^>]*disabled=""/);
  for (const button of html.matchAll(/<button([^>]*)>/g)) assert.match(button[1], /disabled=""/);
  assert.match(html, /سؤال محفوظ/);
});

it('assistant Markdown uses semantic lists and preserves numbered list starts', () => {
  const html = renderToStaticMarkup(React.createElement(AIMessage, {
    message: { ...message, content: '## خطوات التعلم\n- **اقرأ** المثال\n- جرب بنفسك\n\n3. راجع الإجابة\n4. اسأل المعلم' },
  }));
  assert.match(html, /<h3[^>]*>خطوات التعلم<\/h3>/);
  assert.match(html, /<ul[^>]*><li[^>]*><strong[^>]*>اقرأ<\/strong> المثال<\/li><li[^>]*>جرب بنفسك<\/li><\/ul>/);
  assert.match(html, /<ol start="3"[^>]*><li[^>]*>راجع الإجابة<\/li><li[^>]*>اسأل المعلم<\/li><\/ol>/);
});

it('assistant fenced and inline code render as escaped text, including an unclosed fence', () => {
  const html = renderToStaticMarkup(React.createElement(AIMessage, {
    message: { ...message, content: 'استخدم `x < 3`\n```html\n<script>alert("test")</script>\n- literal code' },
  }));
  assert.match(html, /<code[^>]*>x &lt; 3<\/code>/);
  assert.match(html, /<pre[^>]*dir="ltr"[^>]*><code>&lt;script&gt;/);
  assert.match(html, /- literal code<\/code><\/pre>/);
  assert.doesNotMatch(html, /<script>|<li/);
});

it('user messages preserve literal Markdown and escape HTML', () => {
  const html = renderToStaticMarkup(React.createElement(AIMessage, {
    message: { ...message, role: 'user', content: '**نص**\n<img src=x onerror=alert(1)>' },
  }));
  assert.match(html, /\*\*نص\*\*/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img|<strong/);
});

it('assistant defaults non-teacher roles to the visible student mode and exposes accessible history', async () => {
  const bundled = await build({
    entryPoints: ['src/platform/components/ai/AIChat.tsx'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external',
    plugins: [{ name: 'assistant-api-fixture', setup(builder) {
      builder.onResolve({ filter: /services\/api$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const platformApi = {};' }));
    } }],
  });
  const module = { exports: {} as { AIChat: React.ComponentType<{ userRole?: string; initialCourseId?: string; initialLessonId?: string }> } };
  new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
  const html = renderToStaticMarkup(React.createElement(module.exports.AIChat));
  assert.match(html, /aria-pressed="true"[^>]*>[\s\S]*?المرشد السقراطي/);
  assert.match(html, /role="log" aria-label="رسائل المساعد الذكي"/);
  assert.match(html, /aria-label="سجل المحادثات" aria-busy="true"/);
  assert.doesNotMatch(html, /aria-label="المقرر الدراسي"/);
  const student = renderToStaticMarkup(React.createElement(module.exports.AIChat, { userRole: 'STUDENT' }));
  assert.match(student, /aria-label="المقرر الدراسي" disabled=""/);
  const parent = renderToStaticMarkup(React.createElement(module.exports.AIChat, {
    userRole: 'PARENT', initialCourseId: 'old-course', initialLessonId: 'old-lesson',
  }));
  assert.doesNotMatch(parent, /aria-label="المقرر الدراسي"|aria-label="الدرس"/);
  assert.match(parent, /سياق عام لدعم الأسرة/);
});

it('assistant page remounts chat state when the account, institution, or role changes', async () => {
  const keys = [];
  for (const [id, organizationId, role] of [
    ['user-1', 'school-1', 'TEACHER'], ['user-2', 'school-1', 'TEACHER'],
    ['user-1', 'school-2', 'TEACHER'], ['user-1', 'school-1', 'STUDENT'],
  ]) {
    const bundled = await build({
      entryPoints: ['src/platform/pages/AIAssistantPage.tsx'], bundle: true, write: false,
      platform: 'node', format: 'cjs', packages: 'external',
      plugins: [{ name: 'assistant-context-fixture', setup(builder) {
        builder.onResolve({ filter: /PlatformAuthContext$|components\/ai\/AIChat$/ }, args => ({ path: args.path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
          contents: args.path.includes('PlatformAuthContext')
            ? `export const usePlatformAuth = () => (${JSON.stringify({ user: { id, role }, organization: { id: organizationId } })});`
            : 'export const AIChat = () => null;',
        }));
      } }],
    });
    const module = { exports: {} as { AIAssistantPage: () => React.ReactElement<{ children: React.ReactElement[] }> } };
    new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
    keys.push(module.exports.AIAssistantPage().props.children[1].key);
  }
  assert.ok(keys.every(Boolean), 'Every assistant context needs a stable remount key');
  assert.equal(new Set(keys).size, 4, 'A different account, institution, or role must discard prior chat state');
});
