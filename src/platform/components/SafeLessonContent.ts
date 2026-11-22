import React from 'react';

// Convert untrusted lesson markup into permitted React elements only.
const ALLOWED_TAGS = new Set([
  'P', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'STRONG', 'B',
  'EM', 'I', 'U', 'BLOCKQUOTE', 'CODE', 'PRE', 'A', 'TABLE', 'THEAD', 'TBODY',
  'TR', 'TH', 'TD',
]);
const BLOCKED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED',
  'LINK', 'META', 'BASE', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'OPTION', 'TEXTAREA',
]);
const TABLE_CELL_TAGS = new Set(['TH', 'TD']);
const SAFE_LINK_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);

const safeHref = (value: string | null): string | undefined => {
  try {
    const url = new URL(value?.trim() ?? '');
    return SAFE_LINK_PROTOCOLS.has(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
};

const safeSpan = (element: Element, attribute: 'colspan' | 'rowspan'): number | undefined => {
  const value = element.getAttribute(attribute);
  return value !== null && /^[1-9][0-9]{0,2}$/.test(value) ? Number(value) : undefined;
};

const safeLinkAttributes = (element: Element): Record<string, string> => {
  const href = safeHref(element.getAttribute('href'));
  return href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {};
};

const safeCellAttributes = (element: Element): Record<string, number> => {
  const colSpan = safeSpan(element, 'colspan');
  const rowSpan = safeSpan(element, 'rowspan');
  return {
    ...(colSpan === undefined ? {} : { colSpan }),
    ...(rowSpan === undefined ? {} : { rowSpan }),
  };
};

const safeAttributes = (element: Element, tag: string, key: string): Record<string, string | number> => {
  const props: Record<string, string | number> = { key };
  const title = element.getAttribute('title');
  if (title !== null) props.title = title;
  if (tag === 'A') Object.assign(props, safeLinkAttributes(element));
  if (TABLE_CELL_TAGS.has(tag)) Object.assign(props, safeCellAttributes(element));
  return props;
};

type ChildRenderer = (nodes: NodeListOf<ChildNode>, parentKey: string) => React.ReactNode[];

const safeElement = (element: Element, key: string, renderChildren: ChildRenderer): React.ReactNode[] => {
  const tag = element.tagName.toUpperCase();
  if (BLOCKED_TAGS.has(tag)) return [];
  const children = renderChildren(element.childNodes, key);
  return ALLOWED_TAGS.has(tag)
    ? [React.createElement(tag.toLowerCase(), safeAttributes(element, tag, key), ...children)]
    : children;
};

const safeNode = (node: ChildNode, key: string, renderChildren: ChildRenderer): React.ReactNode[] => {
  if (node.nodeType === 3) return [node.textContent ?? ''];
  return node.nodeType === 1 ? safeElement(node as Element, key, renderChildren) : [];
};

const safeNodes = (nodes: NodeListOf<ChildNode>, parentKey: string): React.ReactNode[] =>
  Array.from(nodes).flatMap((node, index) => safeNode(node, [parentKey, index].join('-'), safeNodes));

/** Escape text through React while retaining a small subset of semantic HTML. */
export const renderSafeLessonContent = (html: string): React.ReactNode => {
  if (!html || typeof DOMParser === 'undefined') return null;
  const document = new DOMParser().parseFromString(html, 'text/html');
  return safeNodes(document.body.childNodes, 'lesson');
};
