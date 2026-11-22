import { it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcademicParentLinksSection } from '../src/platform/pages/academic/AcademicParentLinksSection.tsx';

it('renders parent-child relationship, guardian and emergency contact status', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicParentLinksSection, {
    parentLinks: [{
      id: 'link-1', organizationId: 'org-1', parentId: 'parent-1', studentId: 'student-1',
      parentName: 'Guardian One', studentName: 'Student One',
      relationship: 'GUARDIAN', isEmergencyContact: true, createdAt: '2026-10-01',
    }],
    parents: [], students: [], onRefresh: async () => {},
  }));
  assert.match(html, /Guardian One/);
  assert.match(html, /Student One/);
  assert.match(html, /جهة طوارئ معتمدة/);
  assert.match(html, /فك الارتباط/);
});

it('prevents opening link creation without eligible parent and student options', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicParentLinksSection, {
    parentLinks: [], parents: [], students: [], onRefresh: async () => {},
  }));
  assert.match(html, /أضف ولي أمر وطالبًا أولًا/);
  assert.match(html, /disabled/);
});

it('distinguishes OTHER from the legally defined guardian relationship', () => {
  const html = renderToStaticMarkup(React.createElement(AcademicParentLinksSection, {
    parentLinks: [{
      id: 'link-2', organizationId: 'org-1', parentId: 'parent-2',
      studentId: 'student-1', relationship: 'OTHER', isEmergencyContact: false,
      createdAt: '2026-10-01',
    }],
    parents: [], students: [], onRefresh: async () => {},
  }));
  assert.match(html, /صلة أخرى/);
});
