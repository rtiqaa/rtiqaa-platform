import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcademicGradesClassroomsSection } from '../src/platform/pages/academic/AcademicGradesClassroomsSection.tsx';

it('groups sections beneath their matching academic level and provides edit controls', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicGradesClassroomsSection, {
    grades: [
      { id: 'g1', organizationId: 'org1', name: 'Level One', sequenceOrder: 1 },
      { id: 'g2', organizationId: 'org1', name: 'Level Two', sequenceOrder: 2 },
    ],
    classrooms: [
      { id: 'c1', organizationId: 'org1', gradeLevelId: 'g1', name: 'Section A', capacity: 25 },
      { id: 'c2', organizationId: 'org1', gradeLevelId: 'g2', name: 'Section B', capacity: 20 },
    ],
    onRefresh: async () => {},
  }));
  const a = html.indexOf('Level One');
  const b = html.indexOf('Section A');
  const c = html.indexOf('Level Two');
  const d = html.indexOf('Section B');
  assert.ok(a >= 0 && a < b && b < c && c < d);
  assert.match(html, /تعديل المرحلة Level One/);
  assert.match(html, /تعديل الشعبة Section B/);
  assert.match(html, /السعة: 25 طالب/);
});

it('disables section creation when no academic levels exist', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicGradesClassroomsSection, {
    grades: [], classrooms: [], onRefresh: async () => {},
  }));
  assert.match(html, /لم تُنشأ مراحل أو مستويات أكاديمية بعد/);
  assert.match(html, /أضف مستوى أكاديميًا أولًا/);
  assert.match(html, /disabled/);
});

it('does not invent a capacity for a classroom with no stored capacity', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicGradesClassroomsSection, {
    grades: [{ id: 'grade', organizationId: 'org', name: 'Level', sequenceOrder: 1 }],
    classrooms: [{ id: 'room', organizationId: 'org', gradeLevelId: 'grade', name: 'Section' }],
    onRefresh: async () => {},
  }));
  assert.match(html, /السعة: غير محددة/);
  assert.doesNotMatch(html, /السعة: 30 طالب/);
});

it('does not silently hide a classroom whose grade reference is unavailable', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicGradesClassroomsSection, {
    grades: [], classrooms: [{ id: 'orphan', organizationId: 'org',
      gradeLevelId: 'unknown', name: 'Unlinked Section' }],
    onRefresh: async () => {},
  }));
  assert.match(html, /توجد 1 شعب لا تظهر مراحلها الأكاديمية/);
  assert.match(html, /راجع المراجع وصلاحية الوصول/);
});
