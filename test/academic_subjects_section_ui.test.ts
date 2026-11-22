import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcademicSubjectsSection } from '../src/platform/pages/academic/AcademicSubjectsSection.tsx';

it('renders subject identity, description, edit and delete actions', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicSubjectsSection, {
    subjects: [{
      id: 'subject-1', organizationId: 'org-1', name: 'Mathematics',
      code: 'MATH-101', description: 'Foundation math', color: '#10b981',
    }],
    onRefresh: async () => {},
  }));
  assert.match(html, /Mathematics/);
  assert.match(html, /MATH-101/);
  assert.match(html, /Foundation math/);
  assert.match(html, /title="تعديل المادة"/);
  assert.match(html, /title="حذف المادة"/);
});

it('shows a truthful empty subject catalog without pretending curricula are defined', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicSubjectsSection, {
    subjects: [], onRefresh: async () => {},
  }));
  assert.match(html, /لا توجد مواد دراسية/);
  assert.match(html, /إضافة مادة دراسية/);
});
