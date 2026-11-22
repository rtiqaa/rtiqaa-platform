import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderSafeLessonContent } from '../src/platform/components/SafeLessonContent';

type MockNode = {
  nodeType: number;
  textContent: string | null;
  childNodes: MockNode[];
  tagName?: string;
  getAttribute(name: string): string | null;
};

const text = (content: string): MockNode => ({
  nodeType: 3,
  textContent: content,
  childNodes: [],
  getAttribute: () => null,
});

const element = (
  tagName: string,
  attributes: Record<string, string>,
  ...children: MockNode[]
): MockNode => ({
  nodeType: 1,
  textContent: null,
  childNodes: children,
  tagName,
  getAttribute: (name) => attributes[name] ?? null,
});

// Test the rendering boundary with a controlled DOMParser tree. Production
// parsing is performed by the browser; no new HTML parser dependency is needed.
const renderHtml = (html: string, nodes: MockNode[]): string => {
  const previous = globalThis.DOMParser;
  globalThis.DOMParser = class {
    private readonly expectedHtml = html;
    private readonly expectedNodes = nodes;

    parseFromString(input: string, mimeType: DOMParserSupportedType): Document {
      assert.equal(input, this.expectedHtml);
      assert.equal(mimeType, 'text/html');
      return { body: { childNodes: this.expectedNodes } } as unknown as Document;
    }
  } as typeof DOMParser;
  try {
    const result = renderSafeLessonContent(html);
    return renderToStaticMarkup(React.createElement(React.Fragment, null, result));
  } finally {
    if (previous) globalThis.DOMParser = previous;
    else delete (globalThis as { DOMParser?: typeof DOMParser }).DOMParser;
  }
};

it('keeps semantic lesson HTML, Arabic text, tables, and safe external links', () => {
  const markup = renderHtml('<lesson>', [
    element('H2', {}, text('مقدمة الدرس')),
    element('P', {}, text('شرح '), element('STRONG', {}, text('مهم'))),
    element('UL', {}, element('LI', {}, text('الهدف الأول'))),
    element('TABLE', {}, element('TBODY', {}, element('TR', {},
      element('TD', { colspan: '2', rowspan: '1' }, text('نتيجة'))))),
    element('A', { href: 'https://example.org/lesson', title: 'مصدر' }, text('مرجع الدرس')),
  ]);
  assert.match(markup, /<h2>مقدمة الدرس<\/h2>/);
  assert.match(markup, /<p>شرح <strong>مهم<\/strong><\/p>/);
  assert.match(markup, /<ul><li>الهدف الأول<\/li><\/ul>/);
  assert.match(markup, /<td colSpan="2" rowSpan="1">نتيجة<\/td>/);
  assert.match(markup, /href="https:\/\/example\.org\/lesson"/);
  assert.match(markup, /target="_blank" rel="noopener noreferrer"/);
});

it('drops executable HTML, event handlers, unsafe links, and invalid spans', () => {
  const markup = renderHtml('<unsafe-lesson>', [
    element('DIV', { onclick: 'alert(1)' },
      element('P', { onmouseover: 'alert(2)', style: 'color:red' },
        text('محتوى آمن '),
        element('SCRIPT', {}, text('EXECUTE_SCRIPT')),
        element('IFRAME', { src: 'https://evil.example' }, text('EXECUTE_IFRAME')),
        element('IMG', { src: 'x', onerror: 'alert(3)' }),
        element('A', { href: [['ja', 'va', 'sc', 'ript'].join(''), 'alert(4)'].join(':'), onclick: 'alert(5)' }, text('رابط مرفوض')),
        element('A', { href: 'data:text/html,evil' }, text('رابط بيانات')),
        element('TD', { colspan: '1" onclick="alert(6)' }, text('جدول')),
        text('<img src=x onerror=alert(7)>'),
      )),
  ]);
  assert.match(markup, /<p>محتوى آمن /);
  assert.match(markup, /<a>رابط مرفوض<\/a>/);
  assert.match(markup, /<a>رابط بيانات<\/a>/);
  assert.match(markup, /&lt;img src=x onerror=alert\(7\)&gt;/);
  assert.doesNotMatch(markup, /<script|<iframe|<img|EXECUTE_|javascript:|data:text| onclick=| onmouseover=| style=| colSpan=/i);
});

it('renders plain text and empty content safely', () => {
  assert.equal(renderHtml('plain', [text('نص عادي & <آمن>')]), 'نص عادي &amp; &lt;آمن&gt;');
  assert.equal(renderHtml('', []), '');
});
