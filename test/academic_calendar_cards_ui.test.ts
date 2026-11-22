import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcademicCalendarSection } from '../src/platform/pages/academic/AcademicCalendarSection.tsx';
import { AcademicCalendarCards } from '../src/platform/pages/academic/AcademicCalendarCards.tsx';
import type { AcademicYear, Term } from '../src/platform/types.ts';

it('renders periods inside the owning academic year, not in a flat list', () => {
  const years: AcademicYear[] = [
    { id: '1', organizationId: 'o', name: 'السنة ألف', startDate: '2026-09-01', endDate: '2027-06-30', isCurrent: true },
    { id: '2', organizationId: 'o', name: 'السنة باء', startDate: '2027-09-01', endDate: '2028-06-30', isCurrent: false },
  ];
  const terms: Term[] = [
    { id: 'a', organizationId: 'o', academicYearId: '1', name: 'فترة ألف', startDate: '2026-09-01', endDate: '2027-01-15', isCurrent: true },
    { id: 'b', organizationId: 'o', academicYearId: '2', name: 'فترة باء', startDate: '2027-09-01', endDate: '2028-01-15', isCurrent: false },
  ];
  const html = renderToStaticMarkup(React.createElement(AcademicCalendarCards, {
    years, terms, onDeleteYear: () => {}, onDeleteTerm: () => {},
    onEditYear: () => {}, onEditTerm: () => {},
  }));
  const i1 = html.indexOf('السنة ألف');
  const i2 = html.indexOf('فترة ألف');
  const i3 = html.indexOf('السنة باء');
  const i4 = html.indexOf('فترة باء');
  assert.ok(i1 < i2 && i2 < i3 && i3 < i4);
  assert.match(html, /تعديل السنة السنة ألف/);
  assert.match(html, /تعديل الفترة فترة باء/);
  assert.match(html, /حذف السنة السنة ألف/);
  assert.match(html, /حذف الفترة فترة باء/);
});

it('calendar section includes create operations without relying on the parent page', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicCalendarSection, {
    years: [], terms: [], onRefresh: async () => {},
  }));
  assert.match(html, /سنة أكاديمية/);
  assert.match(html, /أضف سنة أكاديمية أولًا/);
  assert.match(html, /disabled/);
});

it('disables edit and delete while a year or term write is pending', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicCalendarCards, {
    years: [{ id: 'year', organizationId: 'org', name: '2028', startDate: '2028-01-01', endDate: '2028-12-31', isCurrent: true }],
    terms: [], busy: true,
    onDeleteYear: () => {}, onDeleteTerm: () => {}, onEditYear: () => {}, onEditTerm: () => {},
  }));
  assert.match(html, /disabled=""/);
  assert.match(html, /تعديل السنة 2028/);
});
